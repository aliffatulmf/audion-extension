import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setImmediate } from "node:timers/promises";

import { createTabAudioIcon } from "../extension/background/tab-audio-icon.ts";
import { RULE_STORAGE_KEY } from "../extension/storage/rule-storage.ts";

const iconUrl = (status: string): string =>
  new URL(`../extension/assets/icons/${status}-16.png`, import.meta.url).href;

type Handler = (...args: unknown[]) => unknown;

interface FakeEvent {
  addListener: (handler: Handler) => void;
  fire: (...args: unknown[]) => unknown[];
  clear: () => void;
}

const event = (): FakeEvent => {
  const listeners = new Set<Handler>();
  return {
    addListener: (handler) => listeners.add(handler),
    fire: (...args) => Array.from(listeners, (handler) => handler(...args)),
    clear: () => listeners.clear(),
  };
};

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

describe("popup saves", () => {
  it("dispatches saves, restores rules", async () => {
    const id = "audion-test";
    const popupUrl = `chrome-extension://${id}/popup/popup.html`;
    const normal = {
      id: 1,
      url: "https://quiet.test/episode",
      mutedInfo: { muted: false } as { muted: boolean; reason?: string; extensionId?: string },
    };
    const privateTab = {
      id: 2,
      url: normal.url,
      mutedInfo: { muted: false } as { muted: boolean; reason?: string; extensionId?: string },
      incognito: true,
    };
    const records = new Map<number, typeof normal & { incognito?: boolean }>([
      [1, normal],
      [2, privateTab],
    ]);
    let disk: Record<string, { text: string } | undefined> = {};
    let queryCount = 0;
    let getCount = 0;
    let updateCount = 0;
    let pauseWrite: Promise<void> | undefined;
    const runtime = {
      id,
      getURL: () => popupUrl,
      onInstalled: event(),
      onStartup: event(),
      onMessage: event(),
    };
    const tabs = {
      onCreated: event(),
      onActivated: event(),
      onUpdated: event(),
      onReplaced: event(),
      onRemoved: event(),
      async query(): Promise<unknown[]> {
        queryCount += 1;
        return structuredClone([...records.values()]);
      },
      async get(tabId: number) {
        getCount++;
        return structuredClone(records.get(tabId));
      },
      async update(tabId: number, { muted }: { muted: boolean }) {
        updateCount++;
        const tab = records.get(tabId) as typeof normal;
        tab.mutedInfo = { muted, reason: "extension", extensionId: id };
        tabs.onUpdated.fire(tabId, { mutedInfo: tab.mutedInfo }, tab);
        return structuredClone(tab);
      },
    };
    const icons = new Map<number, unknown>();
    const titles = new Map<number, unknown>();
    const action = {
      async setIcon({ tabId, path }: { tabId: number; path: Record<string, unknown> }) {
        icons.set(tabId, path[16]);
      },
      async setTitle({ tabId, title }: { tabId: number; title: string }) {
        titles.set(tabId, title);
      },
    };
    const storage = {
      onChanged: event(),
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
          disk = structuredClone(value) as typeof disk;
          storage.onChanged.fire({ [RULE_STORAGE_KEY]: { newValue: disk[RULE_STORAGE_KEY] } }, "local");
        },
      },
    };
    (globalThis as Record<string, unknown>).chrome = {
      action,
      runtime,
      tabs,
      storage,
      extension: { isAllowedIncognitoAccess: async () => true },
    };

    const popup = (message: Record<string, unknown>) =>
      new Promise<{
        ok: boolean;
        data: { state: Record<string, unknown>; tab: Record<string, unknown>; [key: string]: unknown };
        error?: string;
      }>((resolve) => {
        assert.deepEqual(runtime.onMessage.fire(message, { id, url: popupUrl }, resolve), [true]);
      });

    await import(instanceUrl(1));
    assert.deepEqual(
      runtime.onMessage.fire({ type: "inspect" }, { id, url: "https://unrelated.test/" }, () => {
        assert.fail("A different page received an extension response");
      }),
      [false]
    );
    const initial = (await popup({ type: "inspect", tabId: 1 })).data;
    assert.ok(initial.privateAccess);
    assert.equal(initial.state.incognitoAutoMute, true);
    assert.equal(initial.state.muteAll, false);
    runtime.onStartup.fire();
    await waitFor(() => privateTab.mutedInfo.muted);
    assert.equal(normal.mutedInfo.muted, false);
    tabs.onActivated.fire({ tabId: 1 });
    await waitFor(() => titles.get(1) === "Audion — Unmuted");
    assert.equal(icons.get(1), iconUrl("unmuted"));

    const newPrivateTab = {
      id: 4,
      incognito: true,
      mutedInfo: { muted: false },
    };
    const newWindowTab = {
      id: 5,
      windowId: 3,
      incognito: true,
      url: "chrome://newtab/",
      mutedInfo: { muted: false },
    };
    for (const tab of [newPrivateTab, newWindowTab]) {
      records.set(tab.id, tab as never);
      tabs.onCreated.fire(tab);
    }
    await waitFor(() => newPrivateTab.mutedInfo.muted && newWindowTab.mutedInfo.muted);
    newPrivateTab.mutedInfo = { muted: false, reason: "user" } as never;
    tabs.onUpdated.fire(4, { mutedInfo: newPrivateTab.mutedInfo }, newPrivateTab);
    await waitFor(() => newPrivateTab.mutedInfo.muted);

    const write = Promise.withResolvers<void>();
    pauseWrite = write.promise;
    const editorId = randomUUID();
    const makeEdit = (sequence: number, base: string, text: string) => ({
      type: "stage-edit",
      editorId,
      sequence,
      base,
      fallbackBase: "",
      text,
    });
    void popup(makeEdit(1, "", "quiet"));
    void popup(makeEdit(2, "quiet", "quiet.test"));
    void popup(makeEdit(3, "quiet.test", "quiet.test\n# keep"));
    void popup({ type: "apply-staged-edit", editorId });
    assert.equal(disk[RULE_STORAGE_KEY], undefined);
    write.resolve();
    await waitFor(
      () =>
        disk[RULE_STORAGE_KEY]?.text === "quiet.test\n# keep" &&
        normal.mutedInfo.muted &&
        privateTab.mutedInfo.muted
    );
    await waitFor(() => [1, 2].every((tabId) => icons.get(tabId) === iconUrl("muted")));

    const inspected = (await popup({ type: "inspect", tabId: 1 })).data;
    assert.equal(inspected.tab.page, normal.url);
    assert.equal(inspected.tab.hostnameLabel, "quiet.test");
    assert.equal(inspected.tab.matches, true);
    assert.equal(inspected.tab.hostname, true);
    assert.equal(inspected.tab.url, false);
    assert.equal(inspected.tab.muted, true);

    assert.equal(queryCount, 3, "New tabs reconcile individually and staged keystrokes apply once");
    for (let attempt = 0; attempt < 2; attempt++) {
      normal.mutedInfo = { muted: false, reason: "user" };
      tabs.onUpdated.fire(1, { mutedInfo: normal.mutedInfo }, normal);
      await waitFor(() => normal.mutedInfo.muted, "A domain rule restores the mute after each unmute");
    }
    assert.equal(queryCount, 3, "Restoring the mute never scans other tabs");
    const setAutoMute = (enabled: boolean) => popup({ type: "set-incognito-auto-mute", enabled });
    assert.equal((await setAutoMute(false)).data.state.incognitoAutoMute, false);
    await waitFor(() => !newPrivateTab.mutedInfo.muted && !newWindowTab.mutedInfo.muted);
    assert.ok(privateTab.mutedInfo.muted, "A matching rule still applies");
    assert.equal(normal.mutedInfo.muted, true, "The domain rule still applies in normal windows");
    assert.equal((await setAutoMute(true)).data.state.incognitoAutoMute, true);
    await waitFor(() => newPrivateTab.mutedInfo.muted && newWindowTab.mutedInfo.muted);
    assert.equal((await setAutoMute(false)).data.state.incognitoAutoMute, false);
    await waitFor(() => !newPrivateTab.mutedInfo.muted && !newWindowTab.mutedInfo.muted);

    const setMuteAll = (enabled: unknown) => popup({ type: "set-mute-all", enabled });
    assert.equal((await setMuteAll("yes")).ok, false, "A non-boolean preference is rejected");
    assert.equal((await setMuteAll(true)).data.state.muteAll, true);
    await waitFor(() => [1, 2, 4, 5].every((tabId) => records.get(tabId)?.mutedInfo?.muted));
    normal.mutedInfo = { muted: false, reason: "user" };
    tabs.onUpdated.fire(1, { mutedInfo: normal.mutedInfo }, normal);
    await waitFor(
      () => normal.mutedInfo.muted,
      "Mute All Tabs re-mutes a manual unmute outside private windows"
    );
    assert.equal((await setMuteAll(false)).data.state.muteAll, false);
    await waitFor(
      () =>
        !newPrivateTab.mutedInfo.muted &&
        !newWindowTab.mutedInfo.muted &&
        privateTab.mutedInfo.muted &&
        normal.mutedInfo.muted,
      "Turning Mute All Tabs off restores rule-based behavior"
    );

    for (const browserEvent of [
      runtime.onMessage,
      runtime.onInstalled,
      runtime.onStartup,
      tabs.onCreated,
      tabs.onActivated,
      tabs.onUpdated,
      tabs.onReplaced,
      tabs.onRemoved,
      storage.onChanged,
    ]) {
      browserEvent.clear();
    }
    await import(instanceUrl(2));
    const restarted = (await popup({ type: "inspect", tabId: 2 })).data.state;
    assert.equal(restarted.incognitoAutoMute, false);
    assert.equal(restarted.muteAll, false);

    normal.mutedInfo = { muted: true, reason: "extension", extensionId: id };
    const queriesBeforeNavigation = queryCount;
    normal.url = "https://unmatched.test/";
    tabs.onUpdated.fire(1, { url: normal.url });
    await waitFor(() => normal.mutedInfo.muted === false);
    normal.url = "https://quiet.test/new";
    tabs.onUpdated.fire(1, { url: normal.url });
    await waitFor(() => normal.mutedInfo.muted);
    assert.equal(queryCount, queriesBeforeNavigation, "Individual navigation should never query all tabs");

    const removed = await popup({
      type: "set-membership",
      kind: "hostname",
      enabled: false,
      tabId: 1,
      page: normal.url,
    });
    assert.equal(removed.data.state.text, "# keep");
    await waitFor(
      () =>
        !normal.mutedInfo.muted &&
        !privateTab.mutedInfo.muted &&
        [1, 2].every((tabId) => titles.get(tabId) === "Audion — Unmuted")
    );

    normal.mutedInfo = { muted: true, reason: "user" };
    tabs.onUpdated.fire(1, { mutedInfo: normal.mutedInfo });
    await waitFor(() => titles.get(1) === "Audion — Muted" && icons.get(2) === iconUrl("unmuted"));
    assert.equal(icons.get(1), iconUrl("muted"));

    const newTab = { id: 3, active: true } as {
      id: number;
      active: boolean;
      url?: string;
      mutedInfo?: { muted: boolean };
    };
    records.set(3, newTab as never);
    tabs.onCreated.fire(newTab);
    tabs.onActivated.fire({ tabId: 3 });
    await setImmediate();
    assert.equal(icons.has(3), false);
    newTab.url = "https://new.test/";
    newTab.mutedInfo = { muted: false };
    tabs.onUpdated.fire(3, { url: newTab.url }, newTab);
    await waitFor(() => titles.get(3) === "Audion — Unmuted");
    assert.equal(icons.get(3), iconUrl("unmuted"));

    await popup({
      type: "set-membership",
      kind: "url",
      enabled: true,
      tabId: 2,
      page: privateTab.url,
    });
    await waitFor(() => privateTab.mutedInfo.muted);
    await setImmediate();
    const before = {
      reads: getCount,
      writes: updateCount,
      queries: queryCount,
    };
    const unmute = (tab: typeof normal): void => {
      tab.mutedInfo = { muted: false, reason: "user" };
      tabs.onUpdated.fire(tab.id, { mutedInfo: tab.mutedInfo }, structuredClone(tab));
    };
    unmute(normal);
    await setImmediate();
    assert.equal(normal.mutedInfo.muted, false, "A different path on the same domain stays unmuted");
    assert.equal(getCount, before.reads);
    unmute(privateTab);
    await setImmediate();
    assert.equal(privateTab.mutedInfo.muted, true, "An exact URL stays muted with both preferences off");
    assert.equal(getCount, before.reads + 1);
    assert.equal(updateCount, before.writes + 1);
    assert.equal(queryCount, before.queries);

    delete (globalThis as Record<string, unknown>).chrome;
  });
});

describe("delayed toolbar write", () => {
  it("cannot overwrite a newer mute state", async () => {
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
