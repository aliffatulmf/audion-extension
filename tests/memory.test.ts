import assert from "node:assert/strict";

import { createTabAudioIcon } from "../extension/background/tab-audio-icon.ts";
import { createTabController } from "../extension/background/tab-controller.ts";
import { compileRules } from "../extension/core/rule-matcher.ts";

const batchSize = 2000;
const rounds = 4;
const retainedHeapLimit = 2 * 1024 * 1024;

const collectHeap = (): number => {
  globalThis.gc?.();
  return process.memoryUsage().heapUsed;
};

const assertHeapDoesNotAccumulate = async (runBatch: (round: number) => Promise<void>): Promise<void> => {
  const samples: number[] = [];
  for (let round = 0; round < rounds; round += 1) {
    await runBatch(round);
    samples.push(collectHeap());
  }
  const first = samples[0] as number;
  const last = samples.at(-1) as number;
  assert.ok(
    last - first < retainedHeapLimit,
    `Retained heap grew by ${last - first} bytes across churn batches`
  );
};

describe("lifecycle memory", () => {
  before(() => {
    assert.equal(typeof globalThis.gc, "function", "Run with --expose-gc");
  });

  it("releases reconcile jobs after churn", async () => {
    const controller = createTabController(
      {
        async get() {
          return {
            url: "https://unmatched.test/",
            mutedInfo: { muted: false },
          };
        },
        async update() {
          // The heap check only ever mutes; the returned snapshot is unused.
          return {};
        },
        async query() {
          return [];
        },
      },
      "audion-test",
      {
        async readPolicy() {
          return {
            text: "quiet.test",
            rules: compileRules("quiet.test"),
            incognitoAutoMute: false,
            muteAll: false,
          };
        },
        isCurrent: () => true,
      },
      () => assert.fail("Unexpected reconciliation failure")
    );

    await assertHeapDoesNotAccumulate(async (round) => {
      const start = round * batchSize;
      await Promise.all(
        Array.from({ length: batchSize }, (_, index) => controller.reconcileTab(start + index))
      );
      for (let index = 0; index < batchSize; index += 1) {
        controller.forgetTab(start + index);
      }
    });
  });

  it("releases icon jobs after churn", async () => {
    const icon = createTabAudioIcon(
      {
        async get() {
          return { mutedInfo: { muted: false } };
        },
      },
      {
        async setIcon() {},
        async setTitle() {},
      },
      () => assert.fail("Unexpected icon update failure")
    );

    await assertHeapDoesNotAccumulate(async (round) => {
      const start = round * batchSize;
      await Promise.all(Array.from({ length: batchSize }, (_, index) => icon.refresh(start + index)));
      for (let index = 0; index < batchSize; index += 1) {
        icon.forget(start + index);
      }
    });
  });
});
