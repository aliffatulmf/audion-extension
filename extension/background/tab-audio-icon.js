export const TAB_ICON_SIZES = [16, 24, 32];

const MUTED_TITLE = "Audion — Muted";
const UNMUTED_TITLE = "Audion — Unmuted";

function iconPath(status) {
  return Object.freeze(
    Object.fromEntries(
      TAB_ICON_SIZES.map((size) => [
        size,
        new URL(`../assets/icons/${status}-${size}.png`, import.meta.url).href,
      ])
    )
  );
}

const ICON_PATHS = { muted: iconPath("muted"), unmuted: iconPath("unmuted") };

export function createTabAudioIcon(tabs, action, reportFailure) {
  const pending = new Map();
  const shownTitles = new Map();

  function refresh(tabId, knownTab) {
    if (!Number.isInteger(tabId) || tabId < 0) {
      return;
    }

    const previous = pending.get(tabId);
    const update = (async () => {
      await previous;
      const latest = () => pending.get(tabId) === update;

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
  }

  function forget(tabId) {
    pending.delete(tabId);
    shownTitles.delete(tabId);
  }

  return { refresh, forget };
}
