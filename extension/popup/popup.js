import { ERROR_MESSAGES as E } from "../core/error-messages.js";
import { truncateUrlForDisplay } from "../core/url-utils.js";
import { editTextareaText } from "../storage/rule-edits.js";
import { RULE_STORAGE_KEY } from "../storage/rule-storage.js";
import { createAutosave } from "./autosave.js";
import { actionLabels } from "./labels.js";

const $ = (id) => document.querySelector(`#${id}`);
const rules = $("rules");
const hostnameButton = $("toggle-hostname");
const urlButton = $("toggle-url");
const incognitoToggle = $("toggle-incognito-auto-mute");
const muteAllToggle = $("toggle-mute-all");
const retryButton = $("retry");
const applyDraftButton = $("apply-draft");
const discardDraftButton = $("discard-draft");
const draftPanel = $("draft-panel");
const draftChoice = $("draft-choice");
const draftText = $("draft-text");
const saveStatus = $("save-status");
const notice = $("tab-notice");
const infoButton = $("info-button");
const infoModal = $("info-modal");
const closeModal = $("close-modal");

let state;
let workerId;
let tabId;
let currentTab;
let currentTabRevision;
let shownText = "";
let refreshSequence = 0;
let tabSequence = 0;
let removedRuleNotice = false;
let editorFocused = false;
let closing = false;

async function request(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) {
    throw new Error(response?.error ?? "Audion did not respond. Try again.");
  }
  return response.data;
}

function status(text, { error = false, retry = false } = {}) {
  saveStatus.textContent = text;
  saveStatus.dataset.error = String(error);
  retryButton.hidden = !retry;
}

const autosave = createAutosave({
  send: request,
  onStatus: status,
  isDeferred: () => editorFocused && !closing,
  onRender: () => renderActions(),
  onSettled: () => void refresh(),
  onApplied(next, { conflict, editorId }) {
    acceptState(next);
    if (conflict) {
      renderDraft(editorId);
    }
  },
});

function renderActions() {
  const { supported, hostname, url, canToggleHostname } = currentTab ?? {};
  const writing = autosave.active > 0;
  const unavailable =
    !supported || writing || autosave.localTextWins || currentTabRevision !== state?.revision;
  const labels = actionLabels(currentTab);
  hostnameButton.textContent = labels.hostname;
  urlButton.textContent = labels.url;
  hostnameButton.disabled = unavailable || !canToggleHostname;
  urlButton.disabled = unavailable;
  applyDraftButton.disabled = writing || autosave.localTextWins;
  discardDraftButton.disabled = writing || autosave.localTextWins;
  for (const { toggle } of preferenceToggles) {
    toggle.disabled = !state || writing;
  }
}

function renderDraft(preferredId = draftChoice.value) {
  const drafts = state?.drafts ?? [];
  draftPanel.hidden = drafts.length === 0;
  draftChoice.replaceChildren(...drafts.map(({ id }, index) => new Option(`Draft ${index + 1}`, id)));
  if (drafts.some(({ id }) => id === preferredId)) {
    draftChoice.value = preferredId;
  }
  draftText.value = drafts.find(({ id }) => id === draftChoice.value)?.text ?? "";
}

function acceptState(next) {
  if (!state || next.revision > state.revision) {
    state = next;
    incognitoToggle.checked = state.incognitoAutoMute;
    muteAllToggle.checked = state.muteAll;
    renderDraft();
    renderActions();
  }
  if (!autosave.localTextWins && shownText !== state.text) {
    shownText = state.text;
    rules.value = shownText;
    autosave.adopt(shownText);
    status("");
  }
}

function renderInspection(data) {
  if (workerId && data.workerId !== workerId) {
    state = undefined;
  }
  workerId = data.workerId;
  acceptState(data.state);
  if (data.state.revision < state.revision) {
    return;
  }

  $("private-access").hidden = data.privateAccess !== false;
  if (data.privateAccess === false) {
    incognitoToggle.setAttribute("aria-describedby", "private-access");
  } else {
    incognitoToggle.removeAttribute("aria-describedby");
  }

  const { tab } = data;
  currentTab = tab;
  currentTabRevision = data.state.revision;
  const hostname = $("hostname");
  hostname.textContent = tab.hostnameLabel ?? (tab.id === undefined ? "No active tab" : "Unsupported URL");
  hostname.title = tab.hostnameLabel ?? "";
  const preview = $("url");
  const page = tab.page ?? "";
  const trimmedPage = truncateUrlForDisplay(page);
  if (preview.textContent !== trimmedPage) {
    preview.textContent = trimmedPage;
  }
  preview.hidden = !page;

  const mute = $("mute-state");
  mute.hidden = typeof tab.muted !== "boolean";
  if (!mute.hidden) {
    const { muted } = tab;
    $("mute-label").textContent = muted ? "On" : "Off";
    mute.setAttribute("aria-label", muted ? "Muted" : "Unmuted");
    mute.dataset.tone = muted ? "muted" : "unmuted";
  }
  let tabMessage = data.warning;
  if (removedRuleNotice && tab.matches) {
    tabMessage = "Another rule still matches.";
  } else if (removedRuleNotice && tab.incognito && state.incognitoAutoMute) {
    tabMessage = "Incognito Auto-Mute keeps this tab muted.";
  }
  notice.textContent = tabMessage;
  notice.hidden = !tabMessage;

  const hasIssues = data.issueCount > 0;
  $("rule-issues").hidden = !hasIssues;
  $("rule-issues-label").textContent =
    data.issueCount > data.issues.length
      ? `Showing ${data.issues.length} of ${data.issueCount} skipped lines`
      : "Invalid rules skipped";
  rules.setAttribute("aria-invalid", String(hasIssues));
  rules.setAttribute(
    "aria-describedby",
    hasIssues ? "info-button rule-issues-label issue-list" : "info-button"
  );
  $("issue-list").replaceChildren(
    ...data.issues.map(({ line, message }) => {
      const item = document.createElement("li");
      item.textContent = `Line ${line}: ${message}`;
      return item;
    })
  );
  rules.disabled = autosave.applying;
  renderActions();
}

async function refresh() {
  const sequence = ++refreshSequence;
  try {
    const data = await request({ type: "inspect", tabId });
    if (sequence !== refreshSequence) {
      return;
    }
    renderInspection(data);
  } catch {
    if (sequence !== refreshSequence) {
      return;
    }
    if (state) {
      notice.textContent = E.refreshFailed;
      notice.hidden = false;
    } else {
      status(E.rulesLoadFailed, { error: true });
    }
  }
}

function saveEdit() {
  const base = shownText;
  const text = editTextareaText(base, rules.value);
  shownText = text;
  removedRuleNotice = false;
  void autosave.save({ base, text });
}

async function changeRules(buildMessage, onSuccess) {
  if (autosave.localTextWins && !autosave.pendingEdit) {
    return;
  }

  return autosave.run(async () => {
    if (!(await autosave.flushUnqueued())) {
      return;
    }

    rules.disabled = true;
    status("Saving…");
    try {
      const result = await request(buildMessage());
      acceptState(result.state);
      if (result.stale) {
        status(E.staleChange, { error: true });
      } else {
        onSuccess();
        status("Saved");
      }
    } catch {
      status(E.changeSaveFailed, { error: true });
    } finally {
      rules.disabled = false;
      void refresh();
    }
  });
}

function toggle(kind) {
  if (!currentTab?.supported || currentTabRevision !== state?.revision) {
    return;
  }
  const enabled = !currentTab[kind];
  const { id, page } = currentTab;
  void changeRules(
    () => ({ type: "set-membership", tabId: id, page, kind, enabled }),
    () => {
      removedRuleNotice = !enabled && currentTab?.id === id && currentTab?.page === page;
    }
  );
}

const preferenceToggles = [
  {
    toggle: incognitoToggle,
    field: "incognitoAutoMute",
    type: "set-incognito-auto-mute",
    failure: E.incognitoAutoMuteSaveFailed,
  },
  {
    toggle: muteAllToggle,
    field: "muteAll",
    type: "set-mute-all",
    failure: E.muteAllSaveFailed,
  },
];

async function togglePreference({ toggle, field, type, failure }) {
  const enabled = toggle.checked;
  if (!state || toggle.disabled) {
    toggle.checked = state?.[field] ?? false;
    return;
  }

  return autosave.run(async () => {
    if (!(await autosave.flushUnqueued())) {
      toggle.checked = state[field];
      return;
    }

    try {
      const { state: saved } = await request({ type, enabled });
      acceptState(saved);
    } catch {
      toggle.checked = state[field];
      status(failure, { error: true });
    } finally {
      void refresh();
    }
  });
}

async function resolveDraft(apply) {
  const draft = state?.drafts.find(({ id }) => id === draftChoice.value);
  if (!draft) {
    return;
  }

  void changeRules(
    () => ({
      type: "resolve-draft",
      draftId: draft.id,
      draftText: draft.text,
      expectedText: state.text,
      apply,
    }),
    () => {
      removedRuleNotice = false;
    }
  );
}

function selectTab(id) {
  tabId = id;
  currentTab = undefined;
  removedRuleNotice = false;
  renderActions();
  void refresh();
}

rules.addEventListener("focus", () => {
  editorFocused = true;
});
rules.addEventListener("input", saveEdit);
rules.addEventListener("blur", () => {
  editorFocused = false;
  if (autosave.pendingEdit) {
    void autosave.flush();
  }
});
retryButton.addEventListener("click", () => void autosave.retry());
hostnameButton.addEventListener("click", () => toggle("hostname"));
urlButton.addEventListener("click", () => toggle("url"));
for (const preference of preferenceToggles) {
  preference.toggle.addEventListener("change", () => void togglePreference(preference));
}
draftChoice.addEventListener("change", () => renderDraft());
applyDraftButton.addEventListener("click", () => resolveDraft(true));
discardDraftButton.addEventListener("click", () => resolveDraft(false));
infoButton.addEventListener("click", () => infoModal.showModal());
closeModal.addEventListener("click", () => infoModal.close());

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[RULE_STORAGE_KEY]) {
    void refresh();
  }
});
chrome.tabs.onUpdated.addListener((id, changes) => {
  if (id !== tabId) {
    return;
  }
  if (changes.url !== undefined) {
    selectTab(id);
  } else if (changes.mutedInfo !== undefined) {
    void refresh();
  }
});
chrome.tabs.onRemoved.addListener((id) => {
  if (id === tabId) {
    selectTab(undefined);
  }
});
chrome.tabs.onReplaced.addListener((added, removed) => {
  if (removed === tabId) {
    selectTab(added);
  }
});

async function initializeTab() {
  const sequence = ++tabSequence;
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (sequence === tabSequence) {
      selectTab(tab?.id);
    }
  } catch {
    if (sequence === tabSequence) {
      selectTab(undefined);
    }
  }
}

chrome.tabs.onActivated.addListener(() => {
  void initializeTab();
});
void initializeTab();

function closeEditor() {
  closing = true;
  if (autosave.pendingEdit) {
    void autosave.flush();
  }
}

window.addEventListener("pagehide", closeEditor);
window.addEventListener("beforeunload", closeEditor);
