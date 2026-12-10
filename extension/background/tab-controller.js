import { parseWebUrl } from "../core/url-utils.js";

function closedTab(error) {
  return /No tab with id|Invalid tab ID|No current window|Tab was closed/i.test(
    error?.message ?? ""
  );
}

export function desiredMute(
  tab,
  rules,
  extensionId,
  incognitoAutoMute = false
) {
  if (typeof tab.mutedInfo?.muted !== "boolean") return undefined;
  const shouldMute =
    (incognitoAutoMute && tab.incognito) || rules.matches(parseWebUrl(tab.url));
  if (!tab.mutedInfo.muted && shouldMute) return true;
  if (
    tab.mutedInfo.muted &&
    !shouldMute &&
    tab.mutedInfo.reason === "extension" &&
    tab.mutedInfo.extensionId === extensionId
  )
    return false;
  return undefined;
}

export function createTabController(
  tabs,
  extensionId,
  { readPolicy, isCurrent },
  reportFailure
) {
  const pending = new Map();

  async function reconcile(tabId, job) {
    while (job.again && !job.removed) {
      job.again = false;
      const policy = await readPolicy();
      if (job.removed) return;

      let tab;
      try {
        tab = await tabs.get(tabId);
      } catch (error) {
        if (!job.removed && !closedTab(error)) throw error;
        return;
      }

      if (job.removed) return;
      if (job.again || !isCurrent(policy)) {
        job.again = true;
        continue;
      }
      const muted = desiredMute(
        tab,
        policy.rules,
        extensionId,
        policy.incognitoAutoMute
      );
      if (muted === undefined) continue;

      try {
        const updated = await tabs.update(tabId, { muted });
        // A navigation can commit while the browser handles tabs.update().
        if (updated?.url !== undefined && updated.url !== tab.url)
          job.again = true;
      } catch (error) {
        if (!job.removed && !closedTab(error)) throw error;
        return;
      }
    }
  }

  function reconcileTab(tabId) {
    if (!Number.isInteger(tabId) || tabId < 0) return;
    const existing = pending.get(tabId);
    if (existing) {
      existing.again = true;
      return existing.done;
    }

    const job = { again: true, removed: false };
    pending.set(tabId, job);
    job.done = (async () => {
      try {
        await reconcile(tabId, job);
        // An event may arrive as reconcile() settles, before this continuation.
        while (job.again && !job.removed) await reconcile(tabId, job);
      } catch {
        reportFailure(
          "Could not update tab audio. Navigate that tab or change a mute setting to retry."
        );
      } finally {
        if (pending.get(tabId) === job) pending.delete(tabId);
      }
    })();
    return job.done;
  }

  async function reconcileAll({ incognitoOnly = false } = {}) {
    try {
      const openTabs = await tabs.query({});
      const relevantTabs = incognitoOnly
        ? openTabs.filter((tab) => tab.incognito)
        : openTabs;
      await Promise.all(relevantTabs.map(({ id }) => reconcileTab(id)));
    } catch {
      reportFailure(
        "Could not read open tabs. Change a rule or reload the extension to retry."
      );
    }
  }

  function forgetTab(tabId) {
    const job = pending.get(tabId);
    if (job) job.removed = true;
    pending.delete(tabId);
  }

  function ownershipChanged(tabId) {
    const job = pending.get(tabId);
    if (job) job.again = true;
  }

  return { reconcileTab, reconcileAll, forgetTab, ownershipChanged };
}
