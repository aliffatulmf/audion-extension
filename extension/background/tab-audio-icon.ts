import type { TabSnapshot } from "./tab-controller.ts";

export const TAB_ICON_SIZES = [16, 24, 32];

const MUTED_TITLE = "Audion — Muted";
const UNMUTED_TITLE = "Audion — Unmuted";

export interface TabActionApi {
  setIcon: (details: { tabId: number; path: Record<string, string> }) => Promise<void>;
  setTitle: (details: { tabId: number; title: string }) => Promise<void>;
}

export interface IconTabsApi {
  get: (tabId: number) => Promise<TabSnapshot>;
}

export interface TabAudioIcon {
  refresh: (tabId: number, knownTab?: TabSnapshot) => Promise<void> | undefined;
  forget: (tabId: number) => void;
}

const iconPath = (status: string): Record<string, string> =>
  Object.freeze(
    Object.fromEntries(
      TAB_ICON_SIZES.map((size) => [
        size,
        new URL(`../assets/icons/${status}-${size}.png`, import.meta.url).href,
      ])
    )
  );

const ICON_PATHS = { muted: iconPath("muted"), unmuted: iconPath("unmuted") };

export const createTabAudioIcon = (
  tabs: IconTabsApi,
  action: TabActionApi,
  reportFailure: () => void
): TabAudioIcon => {
  const pending = new Map<number, Promise<void>>();
  const shownTitles = new Map<number, string>();

  const refresh = (tabId: number, knownTab?: TabSnapshot): Promise<void> | undefined => {
    if (!Number.isInteger(tabId) || tabId < 0) {
      return;
    }

    const previous = pending.get(tabId);
    const latest = (): boolean => pending.get(tabId) === update;
    const update: Promise<void> = (async () => {
      await previous;

      try {
        if (!latest()) {
          return;
        }

        const tab = knownTab ?? (await tabs.get(tabId));
        const muted = tab?.mutedInfo?.muted;
        if (typeof muted !== "boolean" || !latest()) {
          return;
        }

        await action.setIcon({
          tabId,
          path: muted ? ICON_PATHS.muted : ICON_PATHS.unmuted,
        });
        if (!latest()) {
          return;
        }

        const title = muted ? MUTED_TITLE : UNMUTED_TITLE;
        if (shownTitles.get(tabId) === title) {
          return;
        }

        await action.setTitle({ tabId, title });
        if (latest()) {
          shownTitles.set(tabId, title);
        }
      } catch {
        if (latest()) {
          reportFailure();
        }
      } finally {
        if (latest()) {
          pending.delete(tabId);
        }
      }
    })();

    pending.set(tabId, update);
    return update;
  };

  const forget = (tabId: number): void => {
    pending.delete(tabId);
    shownTitles.delete(tabId);
  };

  return { refresh, forget };
};
