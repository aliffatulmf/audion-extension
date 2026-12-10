import assert from "node:assert/strict";
import { createTabAudioIcon } from "../extension/background/tab-audio-icon.js";
import { compileRules } from "../extension/core/rule-matcher.js";
import { createTabController } from "../extension/background/tab-controller.js";

const batchSize = 2_000;
const rounds = 4;
const retainedHeapLimit = 2 * 1024 * 1024;

function collectHeap() {
  globalThis.gc();
  return process.memoryUsage().heapUsed;
}

async function assertHeapDoesNotAccumulate(runBatch) {
  const samples = [];
  for (let round = 0; round < rounds; round += 1) {
    await runBatch(round);
    samples.push(collectHeap());
  }
  assert(
    samples.at(-1) - samples[0] < retainedHeapLimit,
    `Retained heap grew by ${samples.at(-1) - samples[0]} bytes across churn batches`
  );
}

describe("background lifecycle memory", function () {
  before(function () {
    assert.equal(typeof globalThis.gc, "function", "Run with --expose-gc");
  });

  it("releases completed tab reconciliation jobs after tab churn", async function () {
    const controller = createTabController(
      {
        async get() {
          return {
            url: "https://unmatched.test/",
            mutedInfo: { muted: false },
          };
        },
      },
      "audio-muter-test",
      {
        async readPolicy() {
          return {
            rules: compileRules("quiet.test"),
            incognitoAutoMute: false,
          };
        },
        isCurrent: () => true,
      },
      () => assert.fail("Unexpected reconciliation failure")
    );

    await assertHeapDoesNotAccumulate(async (round) => {
      const start = round * batchSize;
      await Promise.all(
        Array.from({ length: batchSize }, (_, index) =>
          controller.reconcileTab(start + index)
        )
      );
      for (let index = 0; index < batchSize; index += 1)
        controller.forgetTab(start + index);
    });
  });

  it("releases completed toolbar icon refresh jobs after tab churn", async function () {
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
      await Promise.all(
        Array.from({ length: batchSize }, (_, index) =>
          icon.refresh(start + index)
        )
      );
      for (let index = 0; index < batchSize; index += 1)
        icon.forget(start + index);
    });
  });
});
