import assert from "node:assert/strict";

import { createTabAudioIcon, TAB_ICON_SIZES } from "../extension/background/tab-audio-icon.ts";
import { createTabController } from "../extension/background/tab-controller.ts";
import type { TabSnapshot } from "../extension/background/tab-controller.ts";
import { compileRules } from "../extension/core/rule-matcher.ts";

const CALLS_PER_TAB = 4;
const extensionId = "audion";

interface HarnessOptions {
  tabCount?: number;
  rules?: string;
  muted?: boolean;
}

type FixtureTab = TabSnapshot & { active?: boolean };

const requireTab = (records: Map<number, FixtureTab>, id: number): FixtureTab => {
  const tab = records.get(id);
  if (!tab) {
    throw new Error(`No tab ${id} in the fixture.`);
  }
  return tab;
};

const harness = ({ tabCount = 20, rules = "unmatched.test", muted = false }: HarnessOptions = {}) => {
  const records = new Map<number, FixtureTab>();
  for (let id = 1; id <= tabCount; id += 1) {
    records.set(id, {
      id,
      url: "https://quiet.test/",
      active: id === 1,
      mutedInfo: { muted },
    });
  }

  const calls = { query: 0, get: 0, update: 0, setIcon: 0, setTitle: 0 };
  const iconPaths: { tabId: number; path: Record<string, string> }[] = [];
  const titles: { tabId: number; title: string }[] = [];
  const failures: string[] = [];
  const updates: ((id: number, changes: object, tab: TabSnapshot) => void)[] = [];
  const pending: Promise<void>[] = [];
  let policy = {
    text: rules,
    rules: compileRules(rules),
    incognitoAutoMute: false,
    muteAll: false,
  };

  const tabs = {
    onUpdated: {
      addListener: (handler: (id: number, changes: object, tab: TabSnapshot) => void) =>
        updates.push(handler),
    },
    async query(): Promise<TabSnapshot[]> {
      calls.query += 1;
      return structuredClone([...records.values()]);
    },
    async get(id: number): Promise<TabSnapshot> {
      calls.get += 1;
      const tab = records.get(id);
      if (!tab) {
        throw new Error(`No tab with id: ${id}`);
      }
      return structuredClone(tab);
    },
    async update(id: number, { muted: next }: { muted: boolean }): Promise<TabSnapshot> {
      calls.update += 1;
      const tab = requireTab(records, id);
      tab.mutedInfo = { muted: next, reason: "extension", extensionId };
      for (const handler of updates) {
        handler(id, { mutedInfo: tab.mutedInfo }, structuredClone(tab));
      }
      return structuredClone(tab);
    },
  };
  const action = {
    async setIcon({ tabId, path }: { tabId: number; path: Record<string, string> }): Promise<void> {
      calls.setIcon += 1;
      iconPaths.push({ tabId, path });
    },
    async setTitle({ tabId, title }: { tabId: number; title: string }): Promise<void> {
      calls.setTitle += 1;
      titles.push({ tabId, title });
    },
  };

  const controller = createTabController(
    tabs,
    extensionId,
    {
      readPolicy: async () => policy,
      isCurrent: (snapshot) => snapshot === policy,
    },
    (message) => failures.push(message)
  );
  const icon = createTabAudioIcon(tabs, action, () => failures.push("icon"));

  tabs.onUpdated.addListener((id, changes, tab) => {
    if ((changes as { mutedInfo?: unknown }).mutedInfo) {
      const refreshed = icon.refresh(id, tab);
      if (refreshed) {
        pending.push(refreshed);
      }
    }
  });

  const settle = async (): Promise<void> => {
    for (let pass = 0; pass < 20 && pending.length; pass += 1) {
      await Promise.all(pending.splice(0));
    }
  };

  return {
    records,
    calls,
    iconPaths,
    titles,
    failures,
    controller,
    icon,
    settle,
    setMuteAll: (muteAll: boolean) => {
      policy = { ...policy, muteAll };
    },
    total: () => calls.query + calls.get + calls.update + calls.setIcon + calls.setTitle,
  };
};

describe("toolbar icon call budget", () => {
  it("reads the tab when the caller has none", async () => {
    const { icon, records, calls } = harness({ tabCount: 1 });
    await icon.refresh(1, records.get(1));
    assert.equal(calls.get, 0, "A caller holding the tab avoids the read");
    await icon.refresh(1);
    assert.equal(calls.get, 1, "Without a tab the icon reads it once");
  });

  it("shares one icon path per state", async () => {
    const { icon, records, iconPaths } = harness({ tabCount: 2, muted: true });
    await icon.refresh(1, records.get(1));
    await icon.refresh(2, records.get(2));
    assert.equal(iconPaths[0].path, iconPaths[1].path, "Identical states share one path object");
    assert.deepEqual(
      Object.keys(iconPaths[0].path).map(Number),
      TAB_ICON_SIZES,
      "The shared path covers every declared size"
    );
  });

  it("rewrites the tooltip only on change", async () => {
    const { icon, records, calls } = harness({ tabCount: 1, muted: true });
    const tab: TabSnapshot = requireTab(records, 1);
    for (let pass = 0; pass < 3; pass += 1) {
      await icon.refresh(1, tab);
    }
    assert.equal(calls.setTitle, 1, "An unchanged tooltip is not rewritten");
    assert.equal(calls.setIcon, 3, "The icon still follows the tab state");
  });

  it("rewrites the tooltip on a mute flip", async () => {
    const { icon, records, calls, titles } = harness({
      tabCount: 1,
      muted: true,
    });
    const tab: TabSnapshot = requireTab(records, 1);
    await icon.refresh(1, tab);
    tab.mutedInfo = { muted: false };
    await icon.refresh(1, tab);
    assert.equal(calls.setTitle, 2, "A changed tooltip is rewritten");
    assert.deepEqual(
      titles.map(({ title }) => title),
      ["Audion — Muted", "Audion — Unmuted"]
    );
  });
});

describe("tab reconcile call budget", () => {
  it("startup reads each tab once, writes nothing", async () => {
    const { controller, calls } = harness({ tabCount: 20 });
    await controller.reconcileAll();
    assert.equal(calls.query, 1, "Startup reads the tab list once");
    assert.equal(calls.update, 0, "Startup writes nothing when every tab already matches");
    assert.equal(calls.get, 0, "Startup settles each tab from the queried list");
  });

  it("keeps a mute all burst in budget", async () => {
    const { controller, calls, setMuteAll, settle, total } = harness({
      tabCount: 20,
    });
    setMuteAll(true);
    await controller.reconcileAll();
    await settle();
    assert.equal(calls.update, 20, "Mute all writes each tab once");
    assert.equal(calls.get, 20, "The icon reuses the tab each write returned");
    assert.ok(
      total() <= 20 * CALLS_PER_TAB + 1,
      `Mute all spent ${(total() / 20).toFixed(2)} calls per tab, budget is ${CALLS_PER_TAB}`
    );
  });

  it("skips an already matching tab", async () => {
    const { controller, calls } = harness({
      tabCount: 20,
      rules: "quiet.test",
    });
    await controller.reconcileAll();
    assert.equal(calls.update, 20, "The first pass applies the rule");
    calls.update = 0;
    await controller.reconcileAll();
    assert.equal(calls.update, 0, "A second pass over settled tabs writes nothing");
  });
});
