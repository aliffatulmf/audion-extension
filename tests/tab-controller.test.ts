import assert from "node:assert/strict";

import type { MuteOptions, TabSnapshot } from "../extension/background/tab-controller.ts";
import { createTabController, desiredMute } from "../extension/background/tab-controller.ts";
import { compileRules } from "../extension/core/rule-matcher.ts";

const extensionId = "audion";
const ownMute = { muted: true, reason: "extension", extensionId };
const unmuted = { muted: false };
const userMute = { muted: true, reason: "user" };
const otherMute = { muted: true, reason: "extension", extensionId: "other-muter" };
const quiet = "https://quiet.test/";
const loud = "https://loud.test/";
describe("mute ownership", () => {
  it("unmutes owned tabs, skips redundant writes", () => {
    const rules = compileRules("quiet.test");
    const mute = (tab: TabSnapshot, options: Omit<MuteOptions, "tab" | "rules" | "extensionId"> = {}) =>
      desiredMute({ tab, rules, extensionId, ...options });
    assert.equal(mute({ url: quiet, mutedInfo: unmuted }), true);
    assert.equal(mute({ url: loud, mutedInfo: ownMute }), false);
    assert.equal(mute({ url: "chrome://settings", mutedInfo: ownMute }), false);
    for (const mutedInfo of [userMute, otherMute, { muted: true }, undefined]) {
      assert.equal(mute({ url: quiet, mutedInfo }), undefined);
      assert.equal(mute({ url: loud, mutedInfo }), undefined);
    }
    assert.equal(mute({ url: quiet, mutedInfo: ownMute }), undefined);
  });
});
describe("incognito auto-mute", () => {
  it("applies without a URL, keeps ownership", () => {
    const rules = compileRules("quiet.test");
    const privateMute = (
      mutedInfo: TabSnapshot["mutedInfo"],
      enabled: boolean,
      url?: string
    ): boolean | undefined =>
      desiredMute({
        tab: { url, mutedInfo, incognito: true },
        rules,
        extensionId,
        incognitoAutoMute: enabled,
      });
    assert.equal(privateMute(unmuted, true), true);
    assert.equal(privateMute(unmuted, true, "chrome://newtab/"), true);
    assert.equal(privateMute(ownMute, false), false);
    for (const mutedInfo of [userMute, otherMute]) {
      assert.equal(privateMute(mutedInfo, true), undefined);
      assert.equal(privateMute(mutedInfo, false), undefined);
    }
    assert.equal(privateMute(ownMute, false, quiet), undefined);
    assert.equal(
      desiredMute({ tab: { url: loud, mutedInfo: unmuted }, rules, extensionId, incognitoAutoMute: true }),
      undefined
    );
  });
});
describe("mute all tabs", () => {
  it("applies to every accessible tab", () => {
    const rules = compileRules("quiet.test");
    const muteAll = (tab: TabSnapshot, enabled: boolean) =>
      desiredMute({ tab, rules, extensionId, muteAll: enabled });
    assert.equal(muteAll({ url: loud, mutedInfo: unmuted }, true), true);
    assert.equal(muteAll({ mutedInfo: unmuted }, true), true);
    assert.equal(muteAll({ url: "chrome://newtab/", mutedInfo: unmuted, incognito: true }, true), true);
    assert.equal(muteAll({ url: loud, mutedInfo: ownMute }, false), false);
    assert.equal(muteAll({ url: loud, mutedInfo: ownMute }, true), undefined);
    for (const mutedInfo of [userMute, otherMute, { muted: true }, undefined]) {
      assert.equal(muteAll({ url: loud, mutedInfo }, true), undefined);
    }
  });
});
describe("exclusions", () => {
  it("outranks mute all tabs, incognito auto-mute, and rules", () => {
    const rules = compileRules("!quiet.test\nquiet.test");
    const excluded = (tab: TabSnapshot, options: Omit<MuteOptions, "tab" | "rules" | "extensionId">) =>
      desiredMute({ tab, rules, extensionId, ...options });
    assert.equal(
      excluded({ url: quiet, mutedInfo: ownMute }, { muteAll: true, incognitoAutoMute: true }),
      false
    );
    assert.equal(excluded({ url: quiet, mutedInfo: ownMute, incognito: true }, { muteAll: true }), false);
    assert.equal(excluded({ url: quiet, mutedInfo: unmuted }, { muteAll: true }), undefined);
    assert.equal(excluded({ url: quiet, mutedInfo: userMute }, { muteAll: true }), undefined);
    assert.equal(excluded({ url: quiet, mutedInfo: otherMute }, { muteAll: true }), undefined);
  });

  it("releases an excluded tab when it is reconciled", async () => {
    const { controller, calls, changeRules } = setup();
    changeRules("quiet.test");
    await controller.reconcileAll();
    calls.length = 0;
    changeRules("!quiet.test\nquiet.test");
    await controller.reconcileAll();
    assert.deepEqual(calls, [
      [1, false],
      [2, false],
    ]);
  });
});

const setup = () => {
  type FixtureTab = TabSnapshot & { windowId?: number };
  const records = new Map<number, FixtureTab>([
    [1, { id: 1, url: quiet, windowId: 1, mutedInfo: unmuted }],
    [2, { id: 2, url: quiet, windowId: 2, mutedInfo: unmuted, incognito: true }],
    [3, { id: 3, url: loud, windowId: 1, mutedInfo: userMute }],
    [4, { id: 4, url: loud, windowId: 1, mutedInfo: otherMute }],
  ]);
  const requireTab = (id: number): FixtureTab => {
    const tab = records.get(id);
    if (!tab) {
      throw new Error(`No tab ${id} in the fixture.`);
    }
    return tab;
  };
  const calls: [number, boolean][] = [];
  const errors: string[] = [];
  const api = {
    query: async (): Promise<TabSnapshot[]> => [...records.values()],
    get: async (id: number): Promise<TabSnapshot> => {
      const tab = records.get(id);
      if (!tab) {
        throw new Error(`No tab with id: ${id}`);
      }
      return structuredClone(tab);
    },
    update: async (id: number, { muted }: { muted: boolean }): Promise<TabSnapshot> => {
      calls.push([id, muted]);
      const tab = requireTab(id);
      tab.mutedInfo = { ...ownMute, muted };
      return structuredClone(tab);
    },
  };
  let policy = {
    text: "quiet.test",
    rules: compileRules("quiet.test"),
    incognitoAutoMute: false,
    muteAll: false,
  };
  const controller = createTabController(
    api,
    extensionId,
    { readPolicy: async () => policy, isCurrent: (snapshot) => snapshot === policy },
    (error) => errors.push(error)
  );
  return {
    records,
    requireTab,
    calls,
    errors,
    api,
    controller,
    changeRules: (text: string) => {
      policy = { ...policy, text, rules: compileRules(text) };
    },
    changeMuteAll: (muteAll: boolean) => {
      policy = { ...policy, muteAll };
    },
  };
};
describe("cross-window reconciliation", () => {
  it("restores owned mutes, leaves others", async () => {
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
describe("mute all tabs off", () => {
  it("mutes every window, releases own mutes", async () => {
    const { controller, calls, changeRules, changeMuteAll } = setup();
    changeRules("");
    changeMuteAll(true);
    await controller.reconcileAll();
    assert.deepEqual(calls, [
      [1, true],
      [2, true],
    ]);
    calls.length = 0;
    changeMuteAll(false);
    await controller.reconcileAll();
    assert.deepEqual(calls, [
      [1, false],
      [2, false],
    ]);
  });
});
describe("stale snapshots", () => {
  it("is dropped after navigation or a rule change", async () => {
    const { controller, calls, api, changeRules, requireTab } = setup();
    const original = api.get;
    const ready = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    api.get = async (id: number) => {
      const tab = await original(id);
      ready.resolve();
      await gate.promise;
      return tab;
    };
    const pending = controller.reconcileTab(1);
    await ready.promise;
    requireTab(1).url = loud;
    void controller.reconcileTab(1);
    changeRules("other.test");
    gate.resolve();
    await pending;
    assert.deepEqual(calls, []);
  });
});
describe("navigation races", () => {
  it("reconciles navigation after a mute", async () => {
    const { controller, calls, api, requireTab } = setup();
    const original = api.update;
    const ready = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    api.update = async (...args: [number, { muted: boolean }]) => {
      ready.resolve();
      await gate.promise;
      return original(...args);
    };
    const pending = controller.reconcileTab(1);
    await ready.promise;
    requireTab(1).url = loud;
    void controller.reconcileTab(1);
    gate.resolve();
    await pending;
    assert.deepEqual(calls, [
      [1, true],
      [1, false],
    ]);
  });
});
describe("ownership changes", () => {
  it("rechecks ownership changed mid-read", async () => {
    const { controller, calls, api, requireTab } = setup();
    const original = api.get;
    const ready = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    api.get = async (id: number) => {
      const tab = await original(id);
      ready.resolve();
      await gate.promise;
      return tab;
    };
    const pending = controller.reconcileTab(1);
    await ready.promise;
    requireTab(1).mutedInfo = userMute;
    controller.ownershipChanged(1);
    gate.resolve();
    await pending;
    assert.deepEqual(calls, []);
  });
});
describe("browser failures", () => {
  it("ignores closed tabs, reports without URLs", async () => {
    const { controller, api, errors, records } = setup();
    records.delete(1);
    await controller.reconcileTab(1);
    assert.deepEqual(errors, []);
    api.update = async () => {
      throw new Error("Failure on https://private.example");
    };
    await controller.reconcileTab(2);
    assert.equal(errors.length, 1);
    assert.ok(!errors[0].includes("private.example"));
  });
});
