const sizes = [16, 24, 32];

export function createTabAudioIcon(tabs, action, reportFailure) {
  const pending = new Map();

  function refresh(tabId) {
    if (!Number.isInteger(tabId) || tabId < 0) return;
    const previous = pending.get(tabId);
    const update = (async () => {
      // Wait for the browser to finish any older icon write for this tab.
      await previous;
      try {
        if (pending.get(tabId) !== update) return;
        const tab = await tabs.get(tabId);
        const muted = tab.mutedInfo?.muted;
        if (typeof muted !== "boolean" || pending.get(tabId) !== update) return;

        const status = muted ? "muted" : "unmuted";
        // Chromium fetches icon paths from the service worker's location.
        const path = Object.fromEntries(
          sizes.map((size) => [
            size,
            new URL(
              "../assets/icons/" + status + "-" + size + ".png",
              import.meta.url
            ).href,
          ])
        );
        await action.setIcon({ tabId, path });
        if (pending.get(tabId) === update) {
          await action.setTitle({
            tabId,
            title: muted ? "Audio Muter — Muted" : "Audio Muter — Unmuted",
          });
        }
      } catch {
        if (pending.get(tabId) === update) reportFailure();
      } finally {
        if (pending.get(tabId) === update) pending.delete(tabId);
      }
    })();
    pending.set(tabId, update);
    return update;
  }

  function forget(tabId) {
    pending.delete(tabId);
  }

  return { refresh, forget };
}
