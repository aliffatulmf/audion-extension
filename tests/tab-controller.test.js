import assert from "node:assert/strict";
import {
  createTabController,
  desiredMute,
} from "../extension/background/tab-controller.js";
import { compileRules } from "../extension/core/rule-matcher.js";

const extensionId = "audio-muter";
const ownMute = { muted: true, reason: "extension", extensionId };
const unmuted = { muted: false };
const userMute = { muted: true, reason: "user" };
const otherMute = {
  muted: true,
  reason: "extension",
  extensionId: "other-muter",
};
const quiet = "https://quiet.test/";
const loud = "https://loud.test/";

describe("only unmutes tabs owned by this extension and avoids redundant updates", () => {
  it("should only unmute tabs owned by this extension and avoid redundant updates", () => {
    const rules = compileRules("quiet.test");
    assert.equal(
      desiredMute({ url: quiet, mutedInfo: unmuted }, rules, extensionId),
      true
    );
    assert.equal(
      desiredMute({ url: loud, mutedInfo: ownMute }, rules, extensionId),
      false
    );
    assert.equal(
      desiredMute(
        { url: "chrome://settings", mutedInfo: ownMute },
        rules,
        extensionId
      ),
      false
    );
    for (const mutedInfo of [userMute, otherMute, { muted: true }, undefined]) {
      assert.equal(
        desiredMute({ url: quiet, mutedInfo }, rules, extensionId),
        undefined
      );
      assert.equal(
        desiredMute({ url: loud, mutedInfo }, rules, extensionId),
        undefined
      );
    }
    assert.equal(
      desiredMute({ url: quiet, mutedInfo: ownMute }, rules, extensionId),
      undefined
    );
  });
});

describe("Incognito Auto-Mute applies without a URL and preserves mute ownership", () => {
  it("should apply Incognito Auto-Mute without a URL and preserve mute ownership", () => {
    const rules = compileRules("quiet.test");
    function privateMute(mutedInfo, enabled, url) {
      return desiredMute(
        { url, mutedInfo, incognito: true },
        rules,
        extensionId,
        enabled
      );
    }
    assert.equal(privateMute(unmuted, true), true);
    assert.equal(privateMute(unmuted, true, "chrome://newtab/"), true);
    assert.equal(privateMute(ownMute, false), false);
    for (const mutedInfo of [userMute, otherMute]) {
      assert.equal(privateMute(mutedInfo, true), undefined);
      assert.equal(privateMute(mutedInfo, false), undefined);
    }
    assert.equal(privateMute(ownMute, false, quiet), undefined);
    assert.equal(
      desiredMute({ url: loud, mutedInfo: unmuted }, rules, extensionId, true),
      undefined
    );
  });
});

function setup() {
  const records = new Map([
    [1, { id: 1, url: quiet, windowId: 1, mutedInfo: unmuted }],
    [
      2,
      { id: 2, url: quiet, windowId: 2, mutedInfo: unmuted, incognito: true },
    ],
    [3, { id: 3, url: loud, windowId: 1, mutedInfo: userMute }],
    [4, { id: 4, url: loud, windowId: 1, mutedInfo: otherMute }],
  ]);
  const calls = [];
  const errors = [];
  const api = {
    query: async () => Array.from(records.values()),
    get: async (id) => {
      if (!records.has(id)) throw new Error("No tab with id: " + id);
      return structuredClone(records.get(id));
    },
    update: async (id, { muted }) => {
      calls.push([id, muted]);
      const tab = records.get(id);
      tab.mutedInfo = { ...ownMute, muted };
      return structuredClone(tab);
    },
  };
  let policy = { rules: compileRules("quiet.test"), incognitoAutoMute: false };
  const controller = createTabController(
    api,
    extensionId,
    {
      readPolicy: async () => policy,
      isCurrent: (snapshot) => snapshot === policy,
    },
    (error) => errors.push(error)
  );
  return {
    records,
    calls,
    errors,
    api,
    controller,
    changeRules: (text) => {
      policy = { ...policy, rules: compileRules(text) };
    },
  };
}

describe("reconciles accessible tabs across windows and restores only owned mute states", () => {
  it("should reconcile accessible tabs across windows and restore only owned mute states", async () => {
    const { controller, calls, changeRules } = setup();
    await controller.reconcileAll();
    changeRules("");
    await controller.reconcileAll();
    assert.deepEqual(calls, [
      [1, true],
      [2, true],
      [1, false],
      [2, false],
    ]);
  });
});

describe("ignores stale snapshots after navigation or a rule change during a read", () => {
  it("should ignore stale snapshots after navigation or a rule change during a read", async () => {
    const { controller, records, calls, api, changeRules } = setup();
    const original = api.get;
    const ready = Promise.withResolvers();
    const gate = Promise.withResolvers();
    api.get = async (id) => {
      const tab = await original(id);
      ready.resolve();
      await gate.promise;
      return tab;
    };
    const pending = controller.reconcileTab(1);
    await ready.promise;
    records.get(1).url = loud;
    controller.reconcileTab(1);
    changeRules("other.test");
    gate.resolve();
    await pending;
    assert.deepEqual(calls, []);
  });
});

describe("reconciles a newer navigation after a mute request was already sent", () => {
  it("should reconcile a newer navigation after a mute request was already sent", async () => {
    const { controller, records, calls, api } = setup();
    const original = api.update;
    const ready = Promise.withResolvers();
    const gate = Promise.withResolvers();
    api.update = async (...args) => {
      ready.resolve();
      await gate.promise;
      return original(...args);
    };
    const pending = controller.reconcileTab(1);
    await ready.promise;
    records.get(1).url = loud;
    controller.reconcileTab(1);
    gate.resolve();
    await pending;
    assert.deepEqual(calls, [
      [1, true],
      [1, false],
    ]);
  });
});

describe("rechecks mute ownership if the user changes it while a read is in flight", () => {
  it("should recheck mute ownership if the user changes it while a read is in flight", async () => {
    const { controller, records, calls, api } = setup();
    const original = api.get;
    const ready = Promise.withResolvers();
    const gate = Promise.withResolvers();
    api.get = async (id) => {
      const tab = await original(id);
      ready.resolve();
      await gate.promise;
      return tab;
    };
    const pending = controller.reconcileTab(1);
    await ready.promise;
    records.get(1).mutedInfo = userMute;
    controller.ownershipChanged(1);
    gate.resolve();
    await pending;
    assert.deepEqual(calls, []);
  });
});

describe("ignores closed tabs and reports unexpected browser failures without URLs", () => {
  it("should ignore closed tabs and report unexpected browser failures without URLs", async () => {
    const { controller, api, errors, records } = setup();
    records.delete(1);
    await controller.reconcileTab(1);
    assert.deepEqual(errors, []);
    api.update = async () => {
      throw new Error("Failure on https://private.example");
    };
    await controller.reconcileTab(2);
    assert.equal(errors.length, 1);
    assert(!errors[0].includes("private.example"));
  });
});
