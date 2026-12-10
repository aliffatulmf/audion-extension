import { editTextareaText } from "../storage/rule-edits.js";
import { RULE_STORAGE_KEY } from "../storage/rule-storage.js";

const $ = (id) => document.getElementById(id);
const rules = $("rules");
const hostnameButton = $("toggle-hostname");
const urlButton = $("toggle-url");
const incognitoToggle = $("toggle-incognito-auto-mute");
const incognitoError = $("incognito-auto-mute-error");
const retryButton = $("retry");
const draftPanel = $("draft-panel");
const draftChoice = $("draft-choice");
const draftText = $("draft-text");
const saveStatus = $("save-status");
const notice = $("tab-notice");
const infoButton = $("info-button");
const infoModal = $("info-modal");
const closeModal = $("close-modal");

let session = createEditorSession();
let state;
let workerId;
let tabId;
let currentTab;
let currentTabRevision;
let shownText = "";
let keepLocal = false;
let busy = false;
let refreshSequence = 0;
let tabSequence = 0;
let removedRuleNotice = false;

function createEditorSession(text = "") {
  return {
    id: crypto.randomUUID(),
    sequence: 0,
    acknowledgedSequence: 0,
    acknowledgedText: text,
  };
}

async function request(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok)
    throw new Error(
      response?.error ?? "Audio Muter did not respond. Try again."
    );
  return response.data;
}

function status(text, error = false, retry = false) {
  saveStatus.textContent = text;
  saveStatus.dataset.error = String(error);
  retryButton.hidden = !retry;
}

function renderActions() {
  const { supported, hostname, url, canToggleHostname } = currentTab ?? {};
  const unavailable =
    !supported || busy || keepLocal || currentTabRevision !== state?.revision;
  hostnameButton.textContent = hostname ? "Unmute hostname" : "Mute hostname";
  urlButton.textContent = url ? "Unmute URL" : "Mute URL";
  hostnameButton.disabled = unavailable || !canToggleHostname;
  urlButton.disabled = unavailable;
  $("apply-draft").disabled = busy || keepLocal;
  $("discard-draft").disabled = busy || keepLocal;
}

function renderDraft(preferredId = draftChoice.value) {
  const drafts = state?.drafts ?? [];
  draftPanel.hidden = drafts.length === 0;
  draftChoice.replaceChildren(
    ...drafts.map(({ id }, index) => new Option("Draft " + (index + 1), id))
  );
  if (drafts.some(({ id }) => id === preferredId))
    draftChoice.value = preferredId;
  draftText.value =
    drafts.find(({ id }) => id === draftChoice.value)?.text ?? "";
}

function acceptState(next) {
  if (!state || next.revision > state.revision) {
    state = next;
    incognitoToggle.disabled = false;
    incognitoToggle.checked = state.incognitoAutoMute;
    renderDraft();
  }
  if (!keepLocal && shownText !== state.text) {
    shownText = state.text;
    rules.value = shownText;
    session.acknowledgedText = shownText;
  }
}

function renderInspection(data) {
  if (workerId && data.workerId !== workerId) state = undefined;
  workerId = data.workerId;
  acceptState(data.state);
  if (data.state.revision < state.revision) return;

  $("private-access").hidden = data.privateAccess !== false;
  if (data.privateAccess === false)
    incognitoToggle.setAttribute("aria-describedby", "private-access");
  else incognitoToggle.removeAttribute("aria-describedby");

  const tab = data.tab;
  currentTab = tab;
  currentTabRevision = data.state.revision;
  const hostname = $("hostname");
  hostname.textContent =
    tab.hostnameLabel ??
    (tab.id === undefined ? "No active tab" : "Unsupported URL");
  hostname.title = tab.hostnameLabel ?? "";
  const address = $("tab-address");
  const preview = $("url");
  const page = tab.page ?? "";
  const trimmedPage = page.length > 500 ? page.substring(0, 500) : page;
  if (preview.textContent !== trimmedPage) {
    address.open = false;
    preview.textContent = trimmedPage;
    $("full-url").textContent = trimmedPage;
  }
  address.hidden = !page;

  const mute = $("mute-state");
  mute.hidden = typeof tab.muted !== "boolean";
  if (!mute.hidden) {
    $("mute-icon").src = tab.muted
      ? "../assets/icons/muted.svg"
      : "../assets/icons/unmuted.svg";
    $("mute-label").textContent = tab.muted ? "Muted" : "Unmuted";
    mute.dataset.tone = tab.muted ? "muted" : "unmuted";
  }
  const match = $("match-state");
  match.hidden = !tab.supported;
  match.textContent = tab.matches ? "Rule match" : "No match";
  match.dataset.active = String(tab.matches);

  let tabMessage = data.warning;
  if (removedRuleNotice && tab.matches)
    tabMessage = "Another rule still matches.";
  else if (removedRuleNotice && tab.incognito && state.incognitoAutoMute)
    tabMessage = "Incognito Auto-Mute keeps this tab muted.";
  notice.textContent = tabMessage;
  notice.hidden = !tabMessage;

  const hasIssues = data.issueCount > 0;
  $("rule-issues").hidden = !hasIssues;
  $("rule-issues-label").textContent =
    data.issueCount > data.issues.length
      ? "Showing " +
        data.issues.length +
        " of " +
        data.issueCount +
        " skipped lines"
      : "Invalid rules skipped";
  rules.setAttribute("aria-invalid", String(hasIssues));
  rules.setAttribute(
    "aria-describedby",
    hasIssues ? "rule-help rule-issues-label issue-list" : "rule-help"
  );
  $("issue-list").replaceChildren(
    ...data.issues.map(({ line, message }) => {
      const item = document.createElement("li");
      item.textContent = "Line " + line + ": " + message;
      return item;
    })
  );
  rules.disabled = busy;
  renderActions();
}

async function refresh() {
  const sequence = ++refreshSequence;
  try {
    const data = await request({ type: "inspect", tabId });
    if (sequence !== refreshSequence) return;
    renderInspection(data);
  } catch {
    if (sequence !== refreshSequence) return;
    if (!state)
      status("Could not load rules. Reopen the popup to try again.", true);
    else {
      notice.textContent = "Could not refresh the popup.";
      notice.hidden = false;
    }
  }
}

async function saveEdit() {
  const editor = session;
  const sequence = ++editor.sequence;
  const base = shownText;
  const text = editTextareaText(base, rules.value);
  shownText = text;
  keepLocal = true;
  removedRuleNotice = false;
  status("Saving…");
  renderActions();

  // Dispatch during the input event. The service worker owns persistence and
  // ordering after the popup closes, including writes waiting behind other edits.
  try {
    const result = await request({
      type: "edit",
      editorId: editor.id,
      sequence,
      base,
      fallbackBase: editor.acknowledgedText,
      text,
    });
    const latest = editor === session && sequence === editor.sequence;
    if (!result.ignored && sequence > editor.acknowledgedSequence) {
      editor.acknowledgedSequence = sequence;
      editor.acknowledgedText = text;
    }
    if (latest) keepLocal = false;
    acceptState(result.state);
    if (!latest) return;

    if (result.conflict) {
      session = createEditorSession(state.text);
      renderDraft(editor.id);
      status("Edit saved as a draft");
    } else {
      status("Saved");
    }
    renderActions();
    void refresh();
  } catch {
    if (editor === session && sequence === editor.sequence) {
      status("Save failed. Keep this popup open.", true, true);
    }
  }
}

async function changeRules(message, onSuccess) {
  if (busy || keepLocal) return;
  busy = true;
  rules.disabled = true;
  renderActions();
  status("Saving…");
  try {
    const result = await request(message);
    acceptState(result.state);
    if (result.stale) status("Tab or rules changed. Try again.", true);
    else {
      onSuccess();
      status("Saved");
    }
  } catch {
    status("Could not save the change. Try again.", true);
  } finally {
    busy = false;
    rules.disabled = false;
    renderActions();
    void refresh();
  }
}

function toggle(kind) {
  if (!currentTab?.supported || currentTabRevision !== state?.revision) return;
  const enabled = !currentTab[kind];
  const { id, page } = currentTab;
  void changeRules(
    { type: "set-membership", tabId: id, page, kind, enabled },
    () => {
      removedRuleNotice =
        !enabled && currentTab?.id === id && currentTab?.page === page;
    }
  );
}

async function toggleIncognitoAutoMute() {
  if (!state || incognitoToggle.disabled || busy) {
    incognitoToggle.checked = state?.incognitoAutoMute ?? false;
    return;
  }
  busy = true;
  incognitoToggle.disabled = true;
  incognitoError.textContent = "";
  try {
    const { state: saved } = await request({
      type: "set-incognito-auto-mute",
      enabled: incognitoToggle.checked,
    });
    acceptState(saved);
  } catch {
    incognitoToggle.checked = state.incognitoAutoMute;
    incognitoError.textContent =
      "Could not save Incognito Auto-Mute. Try again.";
  } finally {
    incognitoToggle.disabled = false;
    busy = false;
    void refresh();
  }
}

function resolveDraft(apply) {
  const draft = state?.drafts.find(({ id }) => id === draftChoice.value);
  if (!draft) return;
  void changeRules(
    {
      type: "resolve-draft",
      draftId: draft.id,
      draftText: draft.text,
      expectedText: state.text,
      apply,
    },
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

rules.addEventListener("input", saveEdit);
retryButton.addEventListener("click", saveEdit);
hostnameButton.addEventListener("click", () => toggle("hostname"));
urlButton.addEventListener("click", () => toggle("url"));
incognitoToggle.addEventListener("change", toggleIncognitoAutoMute);
draftChoice.addEventListener("change", () => renderDraft());
$("apply-draft").addEventListener("click", () => resolveDraft(true));
$("discard-draft").addEventListener("click", () => resolveDraft(false));
infoButton.addEventListener("click", () => infoModal.showModal());
closeModal.addEventListener("click", () => infoModal.close());

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[RULE_STORAGE_KEY]) void refresh();
});
chrome.tabs.onUpdated.addListener((id, changes) => {
  if (id !== tabId) return;
  if (changes.url !== undefined) selectTab(id);
  else if (changes.mutedInfo !== undefined) void refresh();
});
chrome.tabs.onRemoved.addListener((id) => {
  if (id === tabId) selectTab(undefined);
});
chrome.tabs.onReplaced.addListener((added, removed) => {
  if (removed === tabId) selectTab(added);
});

async function initializeTab() {
  const sequence = ++tabSequence;
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (sequence === tabSequence) selectTab(tab?.id);
  } catch {
    if (sequence === tabSequence) selectTab(undefined);
  }
}

chrome.tabs.onActivated.addListener(() => {
  void initializeTab();
});
void initializeTab();
