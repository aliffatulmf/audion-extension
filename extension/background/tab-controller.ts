import { ERROR_MESSAGES as E } from "../core/error-messages.ts";
import type { CompiledRules } from "../core/rule-matcher.ts";
import { parseWebUrl } from "../core/url-utils.ts";

export interface MutedInfoSnapshot {
  muted: boolean;
  reason?: string;
  extensionId?: string;
}

export interface TabSnapshot {
  id?: number;
  url?: string;
  active?: boolean;
  incognito?: boolean;
  mutedInfo?: MutedInfoSnapshot;
}

export interface MutePolicy {
  text: string;
  rules: CompiledRules;
  incognitoAutoMute: boolean;
  muteAll: boolean;
}

export interface TabApi {
  get(tabId: number): Promise<TabSnapshot>;
  update(tabId: number, properties: { muted: boolean }): Promise<TabSnapshot | undefined>;
  query(queryInfo: object): Promise<TabSnapshot[]>;
}

export interface TabController {
  reconcileTab(tabId: number | undefined, knownTab?: TabSnapshot): Promise<void> | undefined;
  reconcileAll(options?: { incognitoOnly?: boolean }): Promise<void>;
  forgetTab(tabId: number): void;
  ownershipChanged(tabId: number): void;
}

interface ReconcileJob {
  again: boolean;
  removed: boolean;
  done?: Promise<void>;
}

interface ControllerDependencies {
  readPolicy: () => Promise<MutePolicy>;
  isCurrent: (policy: MutePolicy) => boolean;
}

const closedTab = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null || !("message" in error)) {
    return false;
  }
  const { message } = error;
  return (
    typeof message === "string" &&
    /No tab with id|Invalid tab ID|No current window|Tab was closed/iu.test(message)
  );
};

export const desiredMute = (
  tab: TabSnapshot,
  rules: CompiledRules,
  extensionId: string,
  incognitoAutoMute = false,
  muteAll = false
): boolean | undefined => {
  const { mutedInfo } = tab;
  if (typeof mutedInfo?.muted !== "boolean") {
    return;
  }
  const shouldMute =
    muteAll || (incognitoAutoMute && tab.incognito === true) || rules.matches(parseWebUrl(tab.url));
  if (!mutedInfo.muted && shouldMute) {
    return true;
  }
  if (
    mutedInfo.muted &&
    !shouldMute &&
    mutedInfo.reason === "extension" &&
    mutedInfo.extensionId === extensionId
  ) {
    return false;
  }
  return;
};

export const createTabController = (
  tabs: TabApi,
  extensionId: string,
  { readPolicy, isCurrent }: ControllerDependencies,
  reportFailure: (message: string) => void
): TabController => {
  const pending = new Map<number, ReconcileJob>();

  const wanted = (tab: TabSnapshot, policy: MutePolicy): boolean | undefined =>
    desiredMute(tab, policy.rules, extensionId, policy.incognitoAutoMute, policy.muteAll);

  const reconcile = async (
    tabId: number,
    job: ReconcileJob,
    knownTab: TabSnapshot | undefined
  ): Promise<void> => {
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

      let tab: TabSnapshot | undefined;
      try {
        tab = await tabs.get(tabId);
      } catch (error) {
        if (!job.removed && !closedTab(error)) {
          throw error;
        }
        return;
      }

      if (job.removed || !tab) {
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
  };

  const reconcileTab = (tabId: number | undefined, knownTab?: TabSnapshot): Promise<void> | undefined => {
    if (typeof tabId !== "number" || !Number.isInteger(tabId) || tabId < 0) {
      return;
    }

    const existing = pending.get(tabId);
    if (existing) {
      existing.again = true;
      return existing.done;
    }

    const job: ReconcileJob = { again: true, removed: false };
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
  };

  const reconcileAll = async ({ incognitoOnly = false }: { incognitoOnly?: boolean } = {}) => {
    try {
      const openTabs = await tabs.query({});
      const relevantTabs = incognitoOnly ? openTabs.filter((tab) => tab.incognito) : openTabs;
      await Promise.all(relevantTabs.map((tab) => reconcileTab(tab.id, tab)));
    } catch {
      reportFailure(E.tabsReadFailed);
    }
  };

  const forgetTab = (tabId: number): void => {
    const job = pending.get(tabId);
    if (job) {
      job.removed = true;
    }
    pending.delete(tabId);
  };

  const ownershipChanged = (tabId: number): void => {
    const job = pending.get(tabId);
    if (job) {
      job.again = true;
    }
  };

  return { reconcileTab, reconcileAll, forgetTab, ownershipChanged };
};
