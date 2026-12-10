import { compileRules } from "../core/rule-matcher.js";
import { parseWebUrl } from "../core/url-utils.js";
import {
  createRuleStorage,
  RULE_STORAGE_KEY,
} from "../storage/rule-storage.js";
import { createTabAudioIcon } from "./tab-audio-icon.js";
import { createTabController } from "./tab-controller.js";

const popupUrl = chrome.runtime.getURL("popup/popup.html");
const workerId = crypto.randomUUID();
let compiled;
let backgroundError = "";

const storage = createRuleStorage(chrome.storage.local, ({ rulesChanged }) => {
  backgroundError = "";
  void tabs.reconcileAll({ incognitoOnly: !rulesChanged });
});

function rulesFor(text) {
  if (compiled?.text !== text) compiled = compileRules(text);
  return compiled;
}

const tabs = createTabController(
  chrome.tabs,
  chrome.runtime.id,
  {
    async readPolicy() {
      const { text, incognitoAutoMute } = await storage.read();
      return { rules: rulesFor(text), incognitoAutoMute };
    },
    isCurrent: ({ rules, incognitoAutoMute }) =>
      storage.isCurrentPolicy(rules.text, incognitoAutoMute),
  },
  reportFailure
);

function reportIconFailure() {
  console.warn("Audio Muter: Could not update the tab audio icon.");
}

const audioIcon = createTabAudioIcon(
  chrome.tabs,
  chrome.action,
  reportIconFailure
);

function reportFailure(message) {
  if (message !== backgroundError) console.warn("Audio Muter: " + message);
  backgroundError = message;
}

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
    privateAccess:
      privateAccess.status === "fulfilled" ? privateAccess.value : null,
    warning:
      tab.status === "rejected"
        ? "The current tab is unavailable."
        : backgroundError,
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
    case "inspect":
      return inspect(message.tabId);
    case "edit":
      if (!validEdit(message)) throw new Error("Invalid edit.");
      return storage.edit(message);
    case "set-incognito-auto-mute":
      if (typeof message.enabled !== "boolean")
        throw new Error("Invalid Incognito Auto-Mute preference.");
      return { state: await storage.setIncognitoAutoMute(message.enabled) };
    case "set-membership": {
      const { tabId, page, kind, enabled } = message;
      if (
        !Number.isInteger(tabId) ||
        typeof enabled !== "boolean" ||
        (kind !== "hostname" && kind !== "url")
      )
        throw new Error("Invalid rule change.");
      let stale = false;
      const state = await storage.update(async (text) => {
        const tab = await chrome.tabs.get(tabId);
        const url = parseWebUrl(tab.url);
        if (!url || url.href !== page) {
          stale = true;
          return text;
        }
        return rulesFor(text).setMembership(kind, url, enabled);
      });
      return { state, stale };
    }
    case "resolve-draft":
      if (
        typeof message.draftId !== "string" ||
        typeof message.draftText !== "string" ||
        typeof message.expectedText !== "string" ||
        typeof message.apply !== "boolean"
      ) {
        throw new Error("Invalid draft action.");
      }
      return storage.resolveDraft(message);
    default:
      throw new Error("Unknown request.");
  }
}

async function initializeTabs() {
  backgroundError = "";
  void tabs.reconcileAll();
  try {
    const activeTabs = await chrome.tabs.query({ active: true });
    for (const { id } of activeTabs) void audioIcon.refresh(id);
  } catch {
    reportIconFailure();
  }
}

chrome.runtime.onInstalled.addListener(initializeTabs);
chrome.runtime.onStartup.addListener(initializeTabs);
chrome.tabs.onCreated.addListener(({ id, active }) => {
  void tabs.reconcileTab(id);
  if (active) void audioIcon.refresh(id);
});
chrome.tabs.onActivated.addListener(({ tabId }) => {
  void audioIcon.refresh(tabId);
});
chrome.tabs.onUpdated.addListener((id, changes, tab) => {
  if (changes.mutedInfo || (changes.url !== undefined && tab?.active))
    void audioIcon.refresh(id);
  if (changes.url !== undefined) void tabs.reconcileTab(id);
  else if (
    changes.mutedInfo &&
    changes.mutedInfo.extensionId !== chrome.runtime.id
  ) {
    tabs.ownershipChanged(id);
    if (tab?.incognito && changes.mutedInfo.muted === false) {
      void storage
        .read()
        .then(({ incognitoAutoMute }) => {
          if (incognitoAutoMute) return tabs.reconcileTab(id);
        })
        .catch(() => {
          reportFailure("Could not read the Incognito Auto-Mute preference.");
        });
    }
  }
});
chrome.tabs.onReplaced.addListener((added, removed) => {
  tabs.forgetTab(removed);
  audioIcon.forget(removed);
  void tabs.reconcileTab(added);
  void audioIcon.refresh(added);
});
chrome.tabs.onRemoved.addListener((id) => {
  tabs.forgetTab(id);
  audioIcon.forget(id);
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes[RULE_STORAGE_KEY]) return;
  void storage.refresh(changes[RULE_STORAGE_KEY].newValue).catch(() => {
    reportFailure("Could not refresh rules from local storage.");
  });
});
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== popupUrl) return false;
  void (async () => {
    try {
      respond({ ok: true, data: await handleMessage(message) });
    } catch {
      // Never propagate browser errors, which can include browsing or rule data.
      const error =
        message?.type === "inspect"
          ? "Could not load Audio Muter. Reopen the popup to try again."
          : "Could not save the change. Check local storage space and try again.";
      console.warn("Audio Muter: " + error);
      respond({ ok: false, error });
    }
  })();
  return true;
});
