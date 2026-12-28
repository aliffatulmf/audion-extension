import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setImmediate } from "node:timers/promises";

import { createTabAudioIcon } from "../extension/background/tab-audio-icon.ts";
import type { TabSnapshot } from "../extension/background/tab-controller.ts";
import { RULE_STORAGE_KEY } from "../extension/storage/rule-storage.ts";
import type { RuleState } from "../extension/storage/rule-storage.ts";
import { fakeEvent } from "./helpers/events.ts";

const iconUrl = (status: string): string =>
  new URL(`../extension/assets/icons/${status}-16.png`, import.meta.url).href;

// A distinct query suffix makes Node evaluate the service worker afresh, as a restart would.
const instanceUrl = (instance: number): string =>
  new URL(`../extension/background/service-worker.ts?instance=${instance}`, import.meta.url).href;

const waitFor = async (
  predicate: () => boolean,
  message = "The expected service worker effect did not happen"
): Promise<void> => {
  for (let i = 0; i < 30; i += 1) {
    if (predicate()) {
      return;
    }
    await setImmediate();
  }
  assert.ok(predicate(), message);
};

interface PopupReply {
  ok: boolean;
  data: { state: Record<string, unknown>; tab: Record<string, unknown>; [key: string]: unknown };
  error?: string;
}

const workerId = "audion-test";
const popupUrl = `chrome-extension://${workerId}/popup/popup.html`;

// Every test boots a fresh module instance, or Node would reuse the worker whose
// listeners are bound to an earlier test's fakes.
let instance = 0;

const harness = () => {
  const normal: TabSnapshot = {
    id: 1,
    url: "https://quiet.test/episode",
    mutedInfo: { muted: false },
  };
  const privateTab: TabSnapshot = {
    ...normal,
    id: 2,
    url: "https://quiet.test/private-episode",
    incognito: true,
  };
  const records = new Map<number, TabSnapshot>([
    [1, normal],
    [2, privateTab],
  ]);
  const counts = { queries: 0, reads: 0, writes: 0 };
  const icons = new Map<number, unknown>();
  const titles = new Map<number, unknown>();
  const disk: Record<string, unknown> = {};
  const storedRules = (): Partial<RuleState> | undefined => {
    const value = disk[RULE_STORAGE_KEY];
    return typeof value === "object" && value !== null ? value : undefined;
  };
  let pauseWrite: Promise<void> | undefined;

  const runtime = {
    id: workerId,
    getURL: () => popupUrl,
    onInstalled: fakeEvent(),
    onStartup: fakeEvent(),
    onMessage: fakeEvent(),
  };
  const tabs = {
    onCreated: fakeEvent(),
    onActivated: fakeEvent(),
    onUpdated: fakeEvent(),
    onReplaced: fakeEvent(),
    onRemoved: fakeEvent(),
    async query(): Promise<TabSnapshot[]> {
      counts.queries += 1;
      return structuredClone([...records.values()]);
    },
    async get(tabId: number): Promise<TabSnapshot | undefined> {
      counts.reads += 1;
      return structuredClone(records.get(tabId));
    },
    async update(tabId: number, { muted }: { muted: boolean }): Promise<TabSnapshot> {
      counts.writes += 1;
      const tab = records.get(tabId);
      if (!tab) {
        throw new Error(`No tab with id: ${tabId}`);
      }
      tab.mutedInfo = { muted, reason: "extension", extensionId: workerId };
      tabs.onUpdated.fire(tabId, { mutedInfo: tab.mutedInfo }, tab);
      return structuredClone(tab);
    },
  };
  const action = {
    async setIcon({ tabId, path }: { tabId: number; path: Record<string, unknown> }) {
      icons.set(tabId, path[16]);
    },
    async setTitle({ tabId, title }: { tabId: number; title: string }) {
      titles.set(tabId, title);
    },
  };
  const storage = {
    onChanged: fakeEvent(),
    local: {
      async get() {
        return structuredClone(disk);
      },
      async set(value: Record<string, unknown>) {
        if (pauseWrite) {
          const pause = pauseWrite;
          pauseWrite = undefined;
          await pause;
        }
        Object.assign(disk, structuredClone(value));
        storage.onChanged.fire({ [RULE_STORAGE_KEY]: { newValue: disk[RULE_STORAGE_KEY] } }, "local");
      },
    },
  };

  const browserEvents = [
    runtime.onMessage,
    runtime.onInstalled,
    runtime.onStartup,
    tabs.onCreated,
    tabs.onActivated,
    tabs.onUpdated,
    tabs.onReplaced,
    tabs.onRemoved,
    storage.onChanged,
  ];
  const popup = (message: Record<string, unknown>): Promise<PopupReply> =>
    new Promise((resolve) => {
      assert.deepEqual(runtime.onMessage.fire(message, { id: workerId, url: popupUrl }, resolve), [true]);
    });
  const boot = async (state?: Partial<RuleState>): Promise<void> => {
    if (state) {
      disk[RULE_STORAGE_KEY] = {
        revision: 0,
        text: "",
        incognitoAutoMute: true,
        muteAll: false,
        drafts: [],
        ...state,
      };
    }
    instance += 1;
    await import(instanceUrl(instance));
  };
  const restart = async (): Promise<void> => {
    for (const browserEvent of browserEvents) {
      browserEvent.clear();
    }
    await boot();
  };
  const open = (tab: TabSnapshot): void => {
    if (tab.id === undefined) {
      throw new Error("An opened tab needs an ID.");
    }
    records.set(tab.id, tab);
    tabs.onCreated.fire(tab);
  };
  const pauseNextWrite = (): (() => void) => {
    const write = Promise.withResolvers<void>();
    pauseWrite = write.promise;
    return write.resolve;
  };

  Object.assign(globalThis, {
    chrome: {
      action,
      runtime,
      tabs,
      storage,
      extension: { isAllowedIncognitoAccess: async () => true },
    },
  });

  return {
    normal,
    privateTab,
    records,
    counts,
    icons,
    titles,
    runtime,
    tabs,
    popup,
    boot,
    restart,
    open,
    readRules: () => storedRules()?.text,
    pauseNextWrite,
  };
};

afterEach(() => {
  delete (globalThis as Record<string, unknown>).chrome;
});

describe("service worker startup", () => {
  it("answers only the popup and applies private-window defaults", async () => {
    const { normal, privateTab, runtime, tabs, titles, icons, popup, boot } = harness();

    await boot();
    assert.deepEqual(
      runtime.onMessage.fire({ type: "inspect" }, { id: workerId, url: "https://unrelated.test/" }, () => {
        assert.fail("A different page received an extension response");
      }),
      [false]
    );
    const initial = (await popup({ type: "inspect", tabId: 1 })).data;
    assert.ok(initial.privateAccess);
    assert.equal(initial.state.incognitoAutoMute, true);
    assert.equal(initial.state.muteAll, false);

    runtime.onStartup.fire();
    await waitFor(() => privateTab.mutedInfo?.muted === true);
    assert.equal(normal.mutedInfo?.muted, false);
    tabs.onActivated.fire({ tabId: 1 });
    await waitFor(() => titles.get(1) === "Audion — Unmuted");
    assert.equal(icons.get(1), iconUrl("unmuted"));
  });

  it("rejects an inspect for a non-numeric tab ID", async () => {
    const { popup, boot } = harness();

    await boot();
    const reply = await popup({ type: "inspect", tabId: "1" });
    assert.equal(reply.ok, false);
  });
});

describe("tabs created in private windows", () => {
  it("mutes them and re-mutes a manual unmute", async () => {
    const { tabs, open, boot } = harness();
    const newPrivateTab: TabSnapshot = { id: 4, incognito: true, mutedInfo: { muted: false } };
    const newWindowTab: TabSnapshot = {
      id: 5,
      incognito: true,
      url: "chrome://newtab/",
      mutedInfo: { muted: false },
    };

    await boot();
    for (const tab of [newPrivateTab, newWindowTab]) {
      open(tab);
    }
    await waitFor(() => newPrivateTab.mutedInfo?.muted === true && newWindowTab.mutedInfo?.muted === true);

    newPrivateTab.mutedInfo = { muted: false, reason: "user" };
    tabs.onUpdated.fire(4, { mutedInfo: newPrivateTab.mutedInfo }, newPrivateTab);
    await waitFor(() => newPrivateTab.mutedInfo?.muted === true);
  });
});

describe("staged rule edits", () => {
  it("queues keystrokes behind one write and applies them once", async () => {
    const { normal, privateTab, icons, popup, boot, readRules, pauseNextWrite } = harness();
    const editorId = randomUUID();
    const makeEdit = (sequence: number, base: string, text: string) => ({
      type: "stage-edit",
      editorId,
      sequence,
      base,
      fallbackBase: "",
      text,
    });

    await boot();
    const release = pauseNextWrite();
    void popup(makeEdit(1, "", "quiet"));
    void popup(makeEdit(2, "quiet", "quiet.test"));
    void popup(makeEdit(3, "quiet.test", "quiet.test\n# keep"));
    void popup({ type: "apply-staged-edit", editorId });
    assert.equal(readRules(), undefined);

    release();
    await waitFor(
      () =>
        readRules() === "quiet.test\n# keep" &&
        normal.mutedInfo?.muted === true &&
        privateTab.mutedInfo?.muted === true
    );
    await waitFor(() => [1, 2].every((tabId) => icons.get(tabId) === iconUrl("muted")));

    const inspected = (await popup({ type: "inspect", tabId: 1 })).data;
    assert.equal(inspected.tab.page, normal.url);
    assert.equal(inspected.tab.hostnameLabel, "quiet.test");
    assert.equal(inspected.tab.matches, true);
    assert.equal(inspected.tab.hostname, true);
    assert.equal(inspected.tab.url, false);
    assert.equal(inspected.tab.muted, true);
  });
});

describe("restoring a mute", () => {
  it("re-mutes a manual unmute without scanning other tabs", async () => {
    const { normal, counts, runtime, tabs, boot } = harness();

    await boot({ text: "quiet.test" });
    runtime.onStartup.fire();
    await waitFor(() => normal.mutedInfo?.muted === true);
    const { queries } = counts;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      normal.mutedInfo = { muted: false, reason: "user" };
      tabs.onUpdated.fire(1, { mutedInfo: normal.mutedInfo }, normal);
      // oxlint-disable-next-line no-await-in-loop -- each attempt asserts the previous restore
      await waitFor(
        () => normal.mutedInfo?.muted === true,
        "A domain rule restores the mute after each unmute"
      );
    }
    assert.equal(counts.queries, queries, "Restoring the mute never scans other tabs");
  });
});

describe("preferences", () => {
  it("toggles private-window muting and Mute All Tabs", async () => {
    const { normal, privateTab, records, tabs, open, popup, boot } = harness();
    const newPrivateTab: TabSnapshot = { id: 4, incognito: true, mutedInfo: { muted: false } };
    const newWindowTab: TabSnapshot = {
      id: 5,
      incognito: true,
      url: "chrome://newtab/",
      mutedInfo: { muted: false },
    };

    await boot();
    for (const tab of [newPrivateTab, newWindowTab]) {
      open(tab);
    }
    const editorId = randomUUID();
    await popup({
      type: "stage-edit",
      editorId,
      sequence: 1,
      base: "",
      fallbackBase: "",
      text: "quiet.test",
    });
    await popup({ type: "apply-staged-edit", editorId });
    await waitFor(() => normal.mutedInfo?.muted === true && privateTab.mutedInfo?.muted === true);

    const setAutoMute = (enabled: boolean): Promise<PopupReply> =>
      popup({ type: "set-incognito-auto-mute", enabled });
    assert.equal((await setAutoMute(false)).data.state.incognitoAutoMute, false);
    await waitFor(() => newPrivateTab.mutedInfo?.muted !== true && newWindowTab.mutedInfo?.muted !== true);
    assert.equal(privateTab.mutedInfo?.muted, true, "A matching rule still applies");
    assert.equal(normal.mutedInfo?.muted, true, "The domain rule still applies in normal windows");
    assert.equal((await setAutoMute(true)).data.state.incognitoAutoMute, true);
    await waitFor(() => newPrivateTab.mutedInfo?.muted === true && newWindowTab.mutedInfo?.muted === true);

    const setMuteAll = (enabled: unknown): Promise<PopupReply> => popup({ type: "set-mute-all", enabled });
    assert.equal((await setMuteAll("yes")).ok, false, "A non-boolean preference is rejected");
    assert.equal((await setMuteAll(true)).data.state.muteAll, true);
    await waitFor(() => [...records.values()].every((tab) => tab.mutedInfo?.muted === true));
    normal.mutedInfo = { muted: false, reason: "user" };
    tabs.onUpdated.fire(1, { mutedInfo: normal.mutedInfo }, normal);
    await waitFor(
      () => normal.mutedInfo?.muted === true,
      "Mute All Tabs re-mutes a manual unmute outside private windows"
    );
    assert.equal((await setMuteAll(false)).data.state.muteAll, false);
  });
});

describe("restart", () => {
  it("keeps the saved preferences and reconciles navigation per tab", async () => {
    const { normal, counts, tabs, popup, boot, restart } = harness();

    await boot({ text: "quiet.test" });
    await popup({ type: "set-incognito-auto-mute", enabled: false });
    await popup({ type: "set-mute-all", enabled: false });

    await restart();
    const restarted = (await popup({ type: "inspect", tabId: 2 })).data.state;
    assert.equal(restarted.incognitoAutoMute, false);
    assert.equal(restarted.muteAll, false);

    normal.mutedInfo = { muted: true, reason: "extension", extensionId: workerId };
    const { queries } = counts;
    normal.url = "https://unmatched.test/";
    tabs.onUpdated.fire(1, { url: normal.url });
    await waitFor(() => normal.mutedInfo?.muted === false);
    normal.url = "https://quiet.test/new";
    tabs.onUpdated.fire(1, { url: normal.url });
    await waitFor(() => normal.mutedInfo?.muted === true);
    assert.equal(counts.queries, queries, "Individual navigation should never query all tabs");
  });
});

describe("rule membership from the popup", () => {
  it("removes a hostname rule and clears the mutes it caused", async () => {
    const { normal, privateTab, titles, popup, boot, runtime } = harness();

    await boot({ text: "quiet.test", incognitoAutoMute: false });
    runtime.onStartup.fire();
    await waitFor(() => normal.mutedInfo?.muted === true && privateTab.mutedInfo?.muted === true);
    const removed = await popup({
      type: "set-membership",
      kind: "hostname",
      enabled: false,
      tabId: 1,
      page: normal.url,
    });
    assert.equal(removed.data.state.text, "");
    await waitFor(() => normal.mutedInfo?.muted !== true && privateTab.mutedInfo?.muted !== true);
    await waitFor(() => [1, 2].every((tabId) => titles.get(tabId) === "Audion — Unmuted"));
  });

  it("keeps an exact URL muted while a domain path stays unmuted", async () => {
    const { normal, privateTab, counts, tabs, popup, boot } = harness();

    await boot({ incognitoAutoMute: false });
    await popup({
      type: "set-membership",
      kind: "url",
      enabled: true,
      tabId: 2,
      page: privateTab.url,
    });
    await waitFor(() => privateTab.mutedInfo?.muted === true);
    await setImmediate();
    const before = { ...counts };
    const unmute = (tab: TabSnapshot): void => {
      tab.mutedInfo = { muted: false, reason: "user" };
      tabs.onUpdated.fire(tab.id, { mutedInfo: tab.mutedInfo }, structuredClone(tab));
    };

    unmute(normal);
    await setImmediate();
    assert.equal(normal.mutedInfo?.muted, false, "A different path on the same domain stays unmuted");
    assert.equal(counts.reads, before.reads);
    unmute(privateTab);
    await setImmediate();
    assert.equal(privateTab.mutedInfo?.muted, true, "An exact URL stays muted with both preferences off");
    assert.equal(counts.reads, before.reads + 1);
    assert.equal(counts.writes, before.writes + 1);
    assert.equal(counts.queries, before.queries);
  });
});

describe("exclusions", () => {
  it("keeps an excluded tab unmuted even with Mute All Tabs on", async () => {
    const { normal, privateTab, popup, boot, runtime } = harness();
    await boot({ text: "!quiet.test\nquiet.test", incognitoAutoMute: true, muteAll: true });
    runtime.onStartup.fire();
    await waitFor(() => normal.mutedInfo?.muted === false && privateTab.mutedInfo?.muted === false);
    normal.mutedInfo = { muted: false, reason: "user" };
    const inspected = (await popup({ type: "inspect", tabId: 1 })).data;
    assert.equal(inspected.tab.excluded, true);
    assert.equal(inspected.tab.matches, false);
  });

  it("excludes and unexcludes a tab through set-membership", async () => {
    const { normal, popup, boot } = harness();
    await boot({ incognitoAutoMute: false, muteAll: true });
    await popup({
      type: "set-membership",
      kind: "exclude-hostname",
      enabled: true,
      tabId: 1,
      page: normal.url,
    });
    await waitFor(() => normal.mutedInfo?.muted === false);
    const excluded = (await popup({ type: "inspect", tabId: 1 })).data;
    assert.equal(excluded.tab.excluded, true);
    assert.equal(excluded.tab.excludeHostname, true);
    await popup({
      type: "set-membership",
      kind: "exclude-hostname",
      enabled: false,
      tabId: 1,
      page: normal.url,
    });
    await waitFor(() => normal.mutedInfo?.muted === true);
    const restored = (await popup({ type: "inspect", tabId: 1 })).data;
    assert.equal(restored.tab.excluded, false);
    assert.equal(restored.tab.excludeHostname, false);
  });
});

describe("toolbar icon", () => {
  it("waits for a tab to have a URL before showing its state", async () => {
    const { records, icons, titles, tabs, boot } = harness();
    const newTab: TabSnapshot = { id: 3, active: true };

    await boot();
    records.set(3, newTab);
    tabs.onCreated.fire(newTab);
    tabs.onActivated.fire({ tabId: 3 });
    await setImmediate();
    assert.equal(icons.has(3), false);

    newTab.url = "https://new.test/";
    newTab.mutedInfo = { muted: false };
    tabs.onUpdated.fire(3, { url: newTab.url }, newTab);
    await waitFor(() => titles.get(3) === "Audion — Unmuted");
    assert.equal(icons.get(3), iconUrl("unmuted"));
  });

  it("does not overwrite a newer mute state with a delayed write", async () => {
    const firstWrite = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const paths: unknown[] = [];
    const titles: unknown[] = [];
    let muted = false;
    const tabIcon = createTabAudioIcon(
      {
        async get() {
          return { mutedInfo: { muted } };
        },
      },
      {
        async setIcon({ path }: { tabId: number; path: Record<string, string> }) {
          if (!paths.length) {
            firstWrite.resolve();
            await release.promise;
          }
          paths.push(path[16]);
        },
        async setTitle({ title }: { tabId: number; title: string }) {
          titles.push(title);
        },
      },
      () => assert.fail("Unexpected icon update failure")
    );

    const old = tabIcon.refresh(1);
    await firstWrite.promise;
    muted = true;
    const current = tabIcon.refresh(1);
    release.resolve();
    await Promise.all([old, current]);

    assert.deepEqual(paths, [iconUrl("unmuted"), iconUrl("muted")]);
    assert.deepEqual(titles, ["Audion — Muted"]);
  });
});
