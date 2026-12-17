import { ERROR_MESSAGES as E } from "../core/error-messages.js";
import { parseWebUrl } from "../core/url-utils.js";

function closedTab(error) {
  return /No tab with id|Invalid tab ID|No current window|Tab was closed/i.test(error?.message ?? "");
}

export function desiredMute(tab, rules, extensionId, incognitoAutoMute = false, muteAll = false) {
  if (typeof tab.mutedInfo?.muted !== "boolean") {
    return;
  }
  const shouldMute = muteAll || (incognitoAutoMute && tab.incognito) || rules.matches(parseWebUrl(tab.url));
  if (!tab.mutedInfo.muted && shouldMute) {
    return true;
  }
  if (
    tab.mutedInfo.muted &&
    !shouldMute &&
    tab.mutedInfo.reason === "extension" &&
    tab.mutedInfo.extensionId === extensionId
  ) {
    return false;
  }
  return;
}

export function createTabController(tabs, extensionId, { readPolicy, isCurrent }, reportFailure) {
  const pending = new Map();

  const wanted = (tab, policy) =>
    desiredMute(tab, policy.rules, extensionId, policy.incognitoAutoMute, policy.muteAll);

  async function reconcile(tabId, job, knownTab) {
    while (job.again && !job.removed) {
      job.again = false;
      const snapshot = knownTab;
      knownTab = undefined;
      const policy = await readPolicy();
      if (job.removed) {
        return;
      }

      if (snapshot && !job.again && isCurrent(policy) && wanted(snapshot, policy) === undefined) {
        continue;
      }

      let tab;
      try {
        tab = await tabs.get(tabId);
      } catch (error) {
        if (!job.removed && !closedTab(error)) {
          throw error;
        }
        return;
      }

      if (job.removed) {
        return;
      }
      if (job.again || !isCurrent(policy)) {
        job.again = true;
        continue;
      }

      const muted = wanted(tab, policy);
      if (muted === undefined) {
        continue;
      }

      try {
        const updated = await tabs.update(tabId, { muted });
        if (updated?.url !== undefined && updated.url !== tab.url) {
          job.again = true;
        }
      } catch (error) {
        if (!job.removed && !closedTab(error)) {
          throw error;
        }
        return;
      }
    }
  }

  function reconcileTab(tabId, knownTab) {
    if (!Number.isInteger(tabId) || tabId < 0) {
      return;
    }

    const existing = pending.get(tabId);
    if (existing) {
      existing.again = true;
      return existing.done;
    }

    const job = { again: true, removed: false };
    pending.set(tabId, job);
    job.done = (async () => {
      try {
        do {
          await reconcile(tabId, job, knownTab);
          knownTab = undefined;
        } while (job.again && !job.removed);
      } catch {
        reportFailure(E.tabAudioUpdateFailed);
      } finally {
        if (pending.get(tabId) === job) {
          pending.delete(tabId);
        }
      }
    })();
    return job.done;
  }

  async function reconcileAll({ incognitoOnly = false } = {}) {
    try {
      const openTabs = await tabs.query({});
      const relevantTabs = incognitoOnly ? openTabs.filter((tab) => tab.incognito) : openTabs;
      await Promise.all(relevantTabs.map((tab) => reconcileTab(tab.id, tab)));
    } catch {
      reportFailure(E.tabsReadFailed);
    }
  }

  function forgetTab(tabId) {
    const job = pending.get(tabId);
    if (job) {
      job.removed = true;
    }
    pending.delete(tabId);
  }

  function ownershipChanged(tabId) {
    const job = pending.get(tabId);
    if (job) {
      job.again = true;
    }
  }

  return { reconcileTab, reconcileAll, forgetTab, ownershipChanged };
}
