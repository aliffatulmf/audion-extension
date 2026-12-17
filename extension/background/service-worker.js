import { ERROR_MESSAGES as E } from "../core/error-messages.js";
import { compileRules, setRuleMembership } from "../core/rule-matcher.js";
import { parseWebUrl } from "../core/url-utils.js";
import { createRuleStorage, RULE_STORAGE_KEY } from "../storage/rule-storage.js";
import { createTabAudioIcon } from "./tab-audio-icon.js";
import { createTabController } from "./tab-controller.js";
import { createTabEvents } from "./tab-events.js";

const popupUrl = chrome.runtime.getURL("popup/popup.html");
const workerId = crypto.randomUUID();

let backgroundError = "";

function reportFailure(message) {
  if (message !== backgroundError) {
    console.warn(`Audion: ${message}`);
  }
  backgroundError = message;
}

function reportIconFailure() {
  console.warn("Audion: Could not update the tab audio icon.");
}

let compiled;
let compiledText;

function rulesFor(text) {
  if (compiledText !== text) {
    compiled = compileRules(text);
    compiledText = text;
  }
  return compiled;
}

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
        await storage.applyStagedEdit(editorId);
      } catch {
        reportFailure(E.recoveredEditApplyFailed);
      }
    }
  } catch {
    reportFailure(E.stagedEditsRecoverFailed);
  }
})();

async function inspect(tabId) {
  const [tab, privateAccess] = await Promise.allSettled([
    Number.isInteger(tabId) && tabId >= 0 ? chrome.tabs.get(tabId) : undefined,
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
}

function validEdit(message) {
  return (
    typeof message.editorId === "string" &&
    message.editorId.length === 36 &&
    Number.isSafeInteger(message.sequence) &&
    message.sequence > 0 &&
    typeof message.base === "string" &&
    typeof message.fallbackBase === "string" &&
    typeof message.text === "string"
  );
}

async function handleMessage(message) {
  switch (message?.type) {
    case "inspect": {
      return inspect(message.tabId);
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
      const { tabId, page, kind, enabled } = message;
      if (
        !Number.isInteger(tabId) ||
        typeof enabled !== "boolean" ||
        (kind !== "hostname" && kind !== "url")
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
    }

    case "resolve-draft": {
      if (
        typeof message.draftId !== "string" ||
        typeof message.draftText !== "string" ||
        typeof message.expectedText !== "string" ||
        typeof message.apply !== "boolean"
      ) {
        throw new TypeError("Invalid draft action.");
      }
      return storage.resolveDraft(message);
    }

    default: {
      throw new Error("Unknown request.");
    }
  }
}

async function initializeTabs() {
  backgroundError = "";
  void tabs.reconcileAll();
  try {
    const activeTabs = await chrome.tabs.query({ active: true });
    for (const tab of activeTabs) {
      void audioIcon.refresh(tab.id, tab);
    }
  } catch {
    reportIconFailure();
  }
}

createTabEvents({
  tabs: chrome.tabs,
  extensionId: chrome.runtime.id,
  controller: tabs,
  audioIcon,
  async shouldRemute(tab) {
    const { text, incognitoAutoMute, muteAll } = await storage.read();
    return (
      muteAll ||
      (tab?.incognito && incognitoAutoMute) ||
      rulesFor(text).matchesDomainOrUrl(parseWebUrl(tab?.url))
    );
  },
  reportFailure,
});

chrome.runtime.onInstalled.addListener(initializeTabs);
chrome.runtime.onStartup.addListener(initializeTabs);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes[RULE_STORAGE_KEY]) {
    return;
  }
  void storage.refresh(changes[RULE_STORAGE_KEY].newValue).catch(() => {
    reportFailure(E.rulesRefreshFailed);
  });
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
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
