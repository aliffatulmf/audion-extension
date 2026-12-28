import { ERROR_MESSAGES as E } from "../core/error-messages.ts";
import { compileRules, setRuleMembership } from "../core/rule-matcher.ts";
import type { CompiledRules } from "../core/rule-matcher.ts";
import { parseWebUrl } from "../core/url-utils.ts";
import { createRuleStorage, RULE_STORAGE_KEY } from "../storage/rule-storage.ts";
import type { RuleState, StagedEditInput } from "../storage/rule-storage.ts";
import { createTabAudioIcon } from "./tab-audio-icon.ts";
import { createTabController } from "./tab-controller.ts";
import { createTabEvents } from "./tab-events.ts";

interface WorkerMessage {
  type?: string;
  tabId?: number;
  editorId?: string;
  sequence?: number;
  base?: string;
  fallbackBase?: string;
  text?: string;
  enabled?: boolean;
  page?: string;
  kind?: string;
  draftId?: string;
  draftText?: string;
  expectedText?: string;
  apply?: boolean;
}

const popupUrl = chrome.runtime.getURL("popup/popup.html");
const workerId = crypto.randomUUID();

// Editor IDs are `crypto.randomUUID()` values, so a canonical UUID shape is
// enough to reject a malformed message before it reaches storage.
const EDITOR_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

let backgroundError = "";

const reportFailure = (message: string): void => {
  if (message !== backgroundError) {
    console.warn(`Audion: ${message}`);
  }
  backgroundError = message;
};

const reportIconFailure = (): void => {
  console.warn("Audion: Could not update the tab audio icon.");
};

let compiled: CompiledRules | undefined;
let compiledText: string | undefined;

const rulesFor = (text: string): CompiledRules => {
  if (compiledText !== text || !compiled) {
    compiled = compileRules(text);
    compiledText = text;
  }
  return compiled;
};

const storage = createRuleStorage(chrome.storage.local, ({ scope }) => {
  backgroundError = "";
  void tabs.reconcileAll({ incognitoOnly: scope === "incognito" });
});

const tabs = createTabController(
  chrome.tabs,
  chrome.runtime.id,
  {
    async readPolicy() {
      const { text, incognitoAutoMute, muteAll } = await storage.read();
      return { text, rules: rulesFor(text), incognitoAutoMute, muteAll };
    },
    isCurrent: ({ text, incognitoAutoMute, muteAll }) =>
      storage.isCurrentPolicy(text, incognitoAutoMute, muteAll),
  },
  reportFailure
);

const audioIcon = createTabAudioIcon(chrome.tabs, chrome.action, reportIconFailure);

void (async () => {
  try {
    const recovered = await storage.recoverStagedEdits();
    for (const editorId of recovered) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- edits must apply in recovery order
        await storage.applyStagedEdit(editorId);
      } catch {
        reportFailure(E.recoveredEditApplyFailed);
      }
    }
  } catch {
    reportFailure(E.stagedEditsRecoverFailed);
  }
})();

const inspect = async (tabId: number | undefined) => {
  const target = typeof tabId === "number" && Number.isInteger(tabId) && tabId >= 0 ? tabId : undefined;
  const [tab, privateAccess] = await Promise.allSettled([
    target === undefined ? undefined : chrome.tabs.get(target),
    chrome.extension.isAllowedIncognitoAccess(),
  ]);
  const state = await storage.read();
  const rules = rulesFor(state.text);
  const current = tab.status === "fulfilled" ? tab.value : undefined;
  const url = parseWebUrl(current?.url);

  return {
    workerId,
    state,
    issues: rules.issues,
    issueCount: rules.issueCount,
    tab: {
      id: current?.id,
      page: url?.href ?? current?.url,
      hostnameLabel: url?.hostname,
      supported: Boolean(url),
      incognito: current?.incognito === true,
      muted: current?.mutedInfo?.muted,
      matches: Boolean(url && rules.matches(url)),
      ...rules.membership(url),
    },
    privateAccess: privateAccess.status === "fulfilled" ? privateAccess.value : null,
    warning: tab.status === "rejected" ? E.tabUnavailable : backgroundError,
  };
};

const validEdit = (message: WorkerMessage): message is WorkerMessage & StagedEditInput =>
  typeof message.editorId === "string" &&
  EDITOR_ID_PATTERN.test(message.editorId) &&
  typeof message.sequence === "number" &&
  Number.isSafeInteger(message.sequence) &&
  message.sequence > 0 &&
  typeof message.base === "string" &&
  typeof message.fallbackBase === "string" &&
  typeof message.text === "string";

const setMembership = async (message: WorkerMessage): Promise<{ state: RuleState; stale: boolean }> => {
  const { tabId, page, kind, enabled } = message;
  if (
    typeof tabId !== "number" ||
    !Number.isInteger(tabId) ||
    typeof page !== "string" ||
    typeof enabled !== "boolean" ||
    (kind !== "hostname" && kind !== "url" && kind !== "exclude-hostname" && kind !== "exclude-url")
  ) {
    throw new Error("Invalid rule change.");
  }

  let stale = false;
  const state = await storage.update(async (text) => {
    const tab = await chrome.tabs.get(tabId);
    const url = parseWebUrl(tab.url);
    if (!url || url.href !== page) {
      stale = true;
      return text;
    }
    return setRuleMembership(text, kind, url, enabled);
  });
  return { state, stale };
};

const handleMessage = async (message: WorkerMessage): Promise<unknown> => {
  switch (message.type) {
    case "inspect": {
      const { tabId } = message;
      if (tabId !== undefined && typeof tabId !== "number") {
        throw new TypeError("Invalid tab ID.");
      }
      return inspect(tabId);
    }

    case "stage-edit": {
      if (!validEdit(message)) {
        throw new Error("Invalid staged edit.");
      }
      return storage.stageEdit(message);
    }

    case "apply-staged-edit": {
      if (typeof message.editorId !== "string") {
        throw new TypeError("Invalid editor ID.");
      }
      return storage.applyStagedEdit(message.editorId);
    }

    case "set-incognito-auto-mute": {
      if (typeof message.enabled !== "boolean") {
        throw new TypeError("Invalid Incognito Auto-Mute preference.");
      }
      return { state: await storage.setIncognitoAutoMute(message.enabled) };
    }

    case "set-mute-all": {
      if (typeof message.enabled !== "boolean") {
        throw new TypeError("Invalid Mute All Tabs preference.");
      }
      return { state: await storage.setMuteAll(message.enabled) };
    }

    case "set-membership": {
      return setMembership(message);
    }

    case "resolve-draft": {
      const { draftId, draftText, expectedText, apply } = message;
      if (
        typeof draftId !== "string" ||
        typeof draftText !== "string" ||
        typeof expectedText !== "string" ||
        typeof apply !== "boolean"
      ) {
        throw new TypeError("Invalid draft action.");
      }
      return storage.resolveDraft({ draftId, draftText, expectedText, apply });
    }

    default: {
      throw new Error("Unknown request.");
    }
  }
};

const initializeTabs = async (): Promise<void> => {
  backgroundError = "";
  void tabs.reconcileAll();
  try {
    const activeTabs = await chrome.tabs.query({ active: true });
    for (const { id, ...tab } of activeTabs) {
      if (id !== undefined) {
        void audioIcon.refresh(id, { id, ...tab });
      }
    }
  } catch {
    reportIconFailure();
  }
};

createTabEvents({
  tabs: chrome.tabs,
  extensionId: chrome.runtime.id,
  controller: tabs,
  audioIcon,
  async shouldRemute(tab) {
    const { text, incognitoAutoMute, muteAll } = await storage.read();
    const url = parseWebUrl(tab?.url);
    if (rulesFor(text).excluded(url)) {
      return false;
    }
    return (
      muteAll || (tab?.incognito === true && incognitoAutoMute) || rulesFor(text).matchesDomainOrUrl(url)
    );
  },
  reportFailure,
});

chrome.runtime.onInstalled.addListener(() => {
  void initializeTabs();
});
chrome.runtime.onStartup.addListener(() => {
  void initializeTabs();
});

chrome.storage.onChanged.addListener((changes, area) => {
  const change = changes[RULE_STORAGE_KEY];
  if (area !== "local" || !change) {
    return;
  }
  void storage.refresh(change.newValue).catch(() => {
    reportFailure(E.rulesRefreshFailed);
  });
});

chrome.runtime.onMessage.addListener((message: WorkerMessage, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== popupUrl) {
    return false;
  }
  void (async () => {
    try {
      respond({ ok: true, data: await handleMessage(message) });
    } catch {
      const error = message?.type === "inspect" ? E.popupLoadFailed : E.ruleSaveFailed;
      console.warn(`Audion: ${error}`);
      respond({ ok: false, error });
    }
  })();
  return true;
});
