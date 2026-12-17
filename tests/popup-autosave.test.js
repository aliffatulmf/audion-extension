import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";

import { ERROR_MESSAGES as E } from "../extension/core/error-messages.js";
import { createAutosave } from "../extension/popup/autosave.js";

const drain = async () => {
  for (let index = 0; index < 20; index += 1) {
    await setImmediate();
  }
};

function fixture({ deferred = false, fail = () => false } = {}) {
  const messages = [];
  const statuses = [];
  const applied = [];
  const control = { deferred, failing: fail, gate: null, lost: false };
  const autosave = createAutosave({
    async send(message) {
      messages.push(message);
      if (control.failing(message)) {
        throw new Error("send failed");
      }
      if (message.type === "apply-staged-edit") {
        if (control.gate) {
          await control.gate.promise;
        }
        if (control.lost) {
          return { applied: false, state: { revision: 1, text: "stored" } };
        }
        return { applied: true, state: { revision: 1, text: "stored" } };
      }
      return {};
    },
    onStatus: (text, options) => statuses.push({ text, ...options }),
    onApplied: (state, meta) => applied.push({ state, ...meta }),
    onRender: () => {},
    onSettled: () => {},
    isDeferred: () => control.deferred,
  });
  return {
    autosave,
    control,
    messages,
    statuses,
    applied,
    lastStatus: () => statuses.at(-1)?.text,
    types: () => messages.map(({ type }) => type),
    holdApply: () => (control.gate = Promise.withResolvers()),
  };
}

describe("popup autosave", () => {
  it("stages a keystroke, applies on editing end", async () => {
    const { autosave, control, types, lastStatus } = fixture({
      deferred: true,
    });

    await autosave.save({ base: "", text: "alpha.test" });
    assert.deepEqual(types(), ["stage-edit"]);
    assert.equal(lastStatus(), "Changes will save when you leave");

    control.deferred = false;
    assert.ok(await autosave.flush());
    assert.deepEqual(types(), ["stage-edit", "apply-staged-edit"]);
    assert.equal(lastStatus(), "Saved");
    assert.equal(autosave.pendingEdit, null);
    assert.equal(autosave.localTextWins, false);
  });

  it("keeps a newer edit pending over an old apply", async () => {
    const { autosave, control, applied, types, holdApply } = fixture({
      deferred: true,
    });
    await autosave.save({ base: "", text: "one.test" });

    holdApply();
    const flushing = autosave.flush();
    await drain();
    await autosave.save({ base: "one.test", text: "one.test\ntwo.test" });
    control.gate.resolve();
    await flushing;

    assert.deepEqual(applied, []);
    assert.equal(autosave.pendingEdit.text, "one.test\ntwo.test");
    assert.equal(autosave.localTextWins, true);
    assert.deepEqual(types(), ["stage-edit", "apply-staged-edit", "stage-edit"]);
  });

  it("retries only the failed stage", async () => {
    const { autosave, control, types, lastStatus, statuses } = fixture({
      deferred: true,
      fail: ({ type }) => type === "stage-edit",
    });

    await autosave.save({ base: "", text: "alpha.test" });
    assert.equal(lastStatus(), E.stagedEditSaveFailed);
    assert.equal(statuses.at(-1).retry, true);
    assert.equal(await autosave.flush(), false);

    control.failing = () => false;
    control.deferred = false;
    await autosave.retry();
    await drain();
    assert.deepEqual(types(), ["stage-edit", "stage-edit", "apply-staged-edit"]);
    assert.equal(lastStatus(), "Saved");
    assert.equal(autosave.pendingEdit, null);
  });

  it("retries only the failed apply", async () => {
    const { autosave, control, types, lastStatus } = fixture({
      fail: ({ type }) => type === "apply-staged-edit",
    });

    await autosave.save({ base: "", text: "alpha.test" });
    await drain();
    assert.equal(lastStatus(), E.stagedEditSaveFailed);
    assert.ok(autosave.pendingEdit);

    control.failing = () => false;
    await autosave.retry();
    await drain();
    assert.deepEqual(types(), ["stage-edit", "apply-staged-edit", "apply-staged-edit"]);
    assert.equal(lastStatus(), "Saved");
    assert.equal(autosave.pendingEdit, null);
  });

  it("retries a lost staged edit instead of saving", async () => {
    const { autosave, control, types, lastStatus, statuses } = fixture({
      deferred: true,
    });
    await autosave.save({ base: "", text: "alpha.test" });

    control.lost = true;
    control.deferred = false;
    assert.equal(await autosave.flush(), false);
    assert.equal(lastStatus(), E.stagedEditSaveFailed);
    assert.equal(statuses.at(-1).retry, true);
    assert.ok(autosave.pendingEdit, "The edit stays pending so retry can replay it");

    control.lost = false;
    await autosave.retry();
    await drain();
    assert.equal(lastStatus(), "Saved");
    assert.equal(autosave.pendingEdit, null);
  });

  it("queues a rule write behind an in-flight apply", async () => {
    const { autosave, control, holdApply } = fixture({ deferred: true });
    await autosave.save({ base: "", text: "alpha.test" });

    holdApply();
    const flushing = autosave.flush();
    await drain();

    let wrote = false;
    const queued = autosave.run(async () => {
      wrote = true;
    });
    await drain();
    assert.equal(wrote, false);
    assert.equal(autosave.active, 2);

    control.gate.resolve();
    await flushing;
    await queued;
    assert.equal(wrote, true);
    assert.equal(autosave.active, 0);
  });

  it("flushes a queued edit before its dependent write", async () => {
    const { autosave, control, types, lastStatus } = fixture({
      deferred: true,
    });
    await autosave.save({ base: "", text: "alpha.test" });

    let flushed;
    await autosave.run(async () => {
      flushed = await autosave.flushUnqueued();
    });
    await drain();

    assert.equal(flushed, true);
    assert.deepEqual(types(), ["stage-edit", "apply-staged-edit"]);
    assert.equal(lastStatus(), "Saved");
    assert.equal(autosave.pendingEdit, null);
  });
});
