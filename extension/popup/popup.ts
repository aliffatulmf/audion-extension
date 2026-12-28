import { ERROR_MESSAGES as E } from "../core/error-messages.ts";
import type { MembershipKind } from "../core/rule-matcher.ts";
import type { RuleIssue } from "../core/rule-parser.ts";
import { truncateUrlForDisplay } from "../core/url-utils.ts";
import { editTextareaText } from "../storage/rule-edits.ts";
import { RULE_STORAGE_KEY } from "../storage/rule-storage.ts";
import type { RuleState } from "../storage/rule-storage.ts";
import { createAutosave } from "./autosave.ts";
import type { ApplyStagedEditMessage, AutosaveView, StagedEditMessage, StatusOptions } from "./autosave.ts";
import { actionLabels } from "./labels.ts";

interface InspectRequest {
  type: "inspect";
  tabId: number | undefined;
}

interface MembershipRequest {
  type: "set-membership";
  tabId: number | undefined;
  page: string | undefined;
  kind: MembershipKind;
  enabled: boolean;
}

interface PreferenceRequest {
  type: "set-incognito-auto-mute" | "set-mute-all";
  enabled: boolean;
}

interface DraftRequest {
  type: "resolve-draft";
  draftId: string;
  draftText: string;
  expectedText: string;
  apply: boolean;
}

type WorkerRequest =
  | InspectRequest
  | MembershipRequest
  | PreferenceRequest
  | DraftRequest
  | StagedEditMessage
  | ApplyStagedEditMessage;

interface WorkerResponse<T> {
  ok: boolean;
  error?: string;
  data?: T;
}

interface TabInfo {
  id?: number;
  page?: string;
  hostnameLabel?: string;
  supported: boolean;
  incognito: boolean;
  muted?: boolean;
  matches: boolean;
  hostname: boolean;
  url: boolean;
  canToggleHostname: boolean;
  excludeHostname: boolean;
  excludeUrl: boolean;
  excluded: boolean;
}

interface Inspection {
  workerId: string;
  state: RuleState;
  issues: RuleIssue[];
  issueCount: number;
  tab: TabInfo;
  privateAccess: boolean | null;
  warning: string;
}

interface StateResponse {
  state: RuleState;
  stale?: boolean;
}

interface PreferenceToggle {
  toggle: HTMLInputElement;
  field: "incognitoAutoMute" | "muteAll";
  type: PreferenceRequest["type"];
  failure: string;
}

const $ = <T extends Element>(id: string): T => {
  const found = document.querySelector<T>(`#${id}`);
  if (found === null) {
    throw new Error(`Missing element #${id}.`);
  }
  return found;
};

const rules = $<HTMLTextAreaElement>("rules");
const hostnameButton = $<HTMLButtonElement>("toggle-hostname");
const urlButton = $<HTMLButtonElement>("toggle-url");
const excludeHostnameButton = $<HTMLButtonElement>("toggle-exclude-hostname");
const excludeUrlButton = $<HTMLButtonElement>("toggle-exclude-url");
const incognitoToggle = $<HTMLInputElement>("toggle-incognito-auto-mute");
const muteAllToggle = $<HTMLInputElement>("toggle-mute-all");
const retryButton = $<HTMLButtonElement>("retry");
const applyDraftButton = $<HTMLButtonElement>("apply-draft");
const discardDraftButton = $<HTMLButtonElement>("discard-draft");
const draftPanel = $<HTMLElement>("draft-panel");
const draftChoice = $<HTMLSelectElement>("draft-choice");
const draftText = $<HTMLTextAreaElement>("draft-text");
const saveStatus = $<HTMLElement>("save-status");
const notice = $<HTMLElement>("tab-notice");
const infoButton = $<HTMLButtonElement>("info-button");
const infoModal = $<HTMLDialogElement>("info-modal");
const closeModal = $<HTMLButtonElement>("close-modal");

let state: RuleState | undefined;
let workerId: string | undefined;
let tabId: number | undefined;
let currentTab: TabInfo | undefined;
let currentTabRevision: number | undefined;
let shownText = "";
let refreshSequence = 0;
let tabSequence = 0;
let removedRuleNotice = false;
let editorFocused = false;
let closing = false;

const request = async <T>(message: WorkerRequest): Promise<T> => {
  const response = await chrome.runtime.sendMessage<WorkerRequest, WorkerResponse<T> | undefined>(message);
  if (response?.ok !== true || response.data === undefined) {
    throw new Error(response?.error ?? "Audion did not respond. Try again.");
  }
  return response.data;
};

const status = (text: string, { error = false, retry = false }: StatusOptions = {}): void => {
  saveStatus.textContent = text;
  saveStatus.dataset.error = String(error);
  retryButton.hidden = !retry;
};

const renderActions = (save: AutosaveView): void => {
  const writing = save.active > 0;
  const unavailable =
    currentTab?.supported !== true || writing || save.localTextWins || currentTabRevision !== state?.revision;
  const labels = actionLabels(currentTab);
  hostnameButton.textContent = labels.hostname;
  urlButton.textContent = labels.url;
  excludeHostnameButton.textContent = labels.excludeHostname;
  excludeUrlButton.textContent = labels.excludeUrl;
  const excluded = currentTab?.excluded === true;
  const domainUnavailable = unavailable || currentTab?.canToggleHostname !== true;
  hostnameButton.disabled = unavailable || excluded || currentTab?.canToggleHostname !== true;
  urlButton.disabled = unavailable || excluded;
  excludeHostnameButton.disabled = domainUnavailable;
  excludeUrlButton.disabled = unavailable;
  applyDraftButton.disabled = writing || save.localTextWins;
  discardDraftButton.disabled = writing || save.localTextWins;
  for (const { toggle } of preferenceToggles) {
    toggle.disabled = state === undefined || writing;
  }
};

const autosave = createAutosave({
  send: request,
  onStatus: status,
  isDeferred: () => editorFocused && !closing,
  onRender: (save) => renderActions(save),
  onSettled: () => {
    void refresh();
  },
  onApplied(next, { conflict, editorId }) {
    acceptState(next);
    if (conflict) {
      renderDraft(editorId);
    }
  },
});

const renderDraft = (preferredId: string = draftChoice.value): void => {
  const drafts = state?.drafts ?? [];
  draftPanel.hidden = drafts.length === 0;
  draftChoice.replaceChildren(...drafts.map(({ id }, index) => new Option(`Draft ${index + 1}`, id)));
  if (drafts.some(({ id }) => id === preferredId)) {
    draftChoice.value = preferredId;
  }
  draftText.value = drafts.find(({ id }) => id === draftChoice.value)?.text ?? "";
};

const acceptState = (next: RuleState): void => {
  if (!state || next.revision > state.revision) {
    state = next;
    incognitoToggle.checked = state.incognitoAutoMute;
    muteAllToggle.checked = state.muteAll;
    renderDraft();
    renderActions(autosave);
  }
  const current = state ?? next;
  if (!autosave.localTextWins && shownText !== current.text) {
    shownText = current.text;
    rules.value = shownText;
    autosave.adopt(shownText);
    status("");
  }
};

const renderTabState = (data: Inspection): void => {
  const { tab, state: ruleState } = data;
  currentTab = tab;
  currentTabRevision = ruleState.revision;
  const hostname = $<HTMLElement>("hostname");
  hostname.textContent = tab.hostnameLabel ?? (tab.id === undefined ? "No active tab" : "Unsupported URL");
  hostname.title = tab.hostnameLabel ?? "";
  const preview = $<HTMLElement>("url");
  const page = tab.page ?? "";
  const trimmedPage = truncateUrlForDisplay(page);
  if (preview.textContent !== trimmedPage) {
    preview.textContent = trimmedPage;
  }
  preview.hidden = page === "";

  const mute = $<HTMLElement>("mute-state");
  mute.hidden = typeof tab.muted !== "boolean";
  if (!mute.hidden) {
    const muted = tab.muted === true;
    $<HTMLElement>("mute-label").textContent = muted ? "On" : "Off";
    mute.setAttribute("aria-label", muted ? "Muted" : "Unmuted");
    mute.dataset.tone = muted ? "muted" : "unmuted";
  }
  let tabMessage = data.warning;
  if (tab.excluded) {
    tabMessage = "Excluded from muting.";
  } else if (removedRuleNotice && tab.matches) {
    tabMessage = "Another rule still matches.";
  } else if (removedRuleNotice && tab.incognito && state?.incognitoAutoMute === true) {
    tabMessage = "Incognito Auto-Mute keeps this tab muted.";
  }
  notice.textContent = tabMessage;
  notice.hidden = tabMessage === "";
};

const renderIssues = (data: Inspection): void => {
  const hasIssues = data.issueCount > 0;
  $<HTMLElement>("rule-issues").hidden = !hasIssues;
  $<HTMLElement>("rule-issues-label").textContent =
    data.issueCount > data.issues.length
      ? `Showing ${data.issues.length} of ${data.issueCount} skipped lines`
      : "Invalid rules skipped";
  rules.setAttribute("aria-invalid", String(hasIssues));
  rules.setAttribute(
    "aria-describedby",
    hasIssues ? "info-button rule-issues-label issue-list" : "info-button"
  );
  $<HTMLElement>("issue-list").replaceChildren(
    ...data.issues.map(({ line, message }) => {
      const item = document.createElement("li");
      item.textContent = `Line ${line}: ${message}`;
      return item;
    })
  );
  rules.disabled = autosave.applying;
};

const renderInspection = (data: Inspection): void => {
  if (workerId !== undefined && data.workerId !== workerId) {
    state = undefined;
  }
  ({ workerId } = data);
  acceptState(data.state);
  if (data.state.revision < (state?.revision ?? 0)) {
    return;
  }

  $<HTMLElement>("private-access").hidden = data.privateAccess !== false;
  if (data.privateAccess === false) {
    incognitoToggle.setAttribute("aria-describedby", "private-access");
  } else {
    incognitoToggle.removeAttribute("aria-describedby");
  }

  renderTabState(data);
  renderIssues(data);
  renderActions(autosave);
};

const refresh = async (): Promise<void> => {
  refreshSequence += 1;
  const sequence = refreshSequence;
  try {
    const data = await request<Inspection>({ type: "inspect", tabId });
    if (sequence !== refreshSequence) {
      return;
    }
    renderInspection(data);
  } catch {
    if (sequence !== refreshSequence) {
      return;
    }
    if (state === undefined) {
      status(E.rulesLoadFailed, { error: true });
    } else {
      notice.textContent = E.refreshFailed;
      notice.hidden = false;
    }
  }
};

const saveEdit = (): void => {
  const base = shownText;
  const text = editTextareaText(base, rules.value);
  shownText = text;
  removedRuleNotice = false;
  void autosave.save({ base, text });
};

const changeRules = (
  buildMessage: () => MembershipRequest | PreferenceRequest | DraftRequest,
  onSuccess: () => void
): Promise<void> => {
  if (autosave.localTextWins && autosave.pendingEdit === null) {
    return Promise.resolve();
  }

  return autosave.run(async () => {
    if (!(await autosave.flushUnqueued())) {
      return;
    }

    rules.disabled = true;
    status("Saving…");
    try {
      const result = await request<StateResponse>(buildMessage());
      acceptState(result.state);
      if (result.stale === true) {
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
};

const toggle = (kind: "hostname" | "url"): void => {
  const tab = currentTab;
  if (tab?.supported !== true || currentTabRevision !== state?.revision) {
    return;
  }
  const enabled = !(kind === "hostname" ? tab.hostname : tab.url);
  const { id, page } = tab;
  void changeRules(
    () => ({ type: "set-membership", tabId: id, page, kind, enabled }),
    () => {
      removedRuleNotice = !enabled && currentTab?.id === id && currentTab?.page === page;
    }
  );
};

const toggleExclude = (kind: "exclude-hostname" | "exclude-url"): void => {
  const tab = currentTab;
  if (tab?.supported !== true || currentTabRevision !== state?.revision) {
    return;
  }
  const enabled = !(kind === "exclude-hostname" ? tab.excludeHostname : tab.excludeUrl);
  const { id, page } = tab;
  void changeRules(
    () => ({ type: "set-membership", tabId: id, page, kind, enabled }),
    () => {
      removedRuleNotice = false;
    }
  );
};

const preferenceToggles: PreferenceToggle[] = [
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

const togglePreference = ({ toggle: input, field, type, failure }: PreferenceToggle): Promise<void> => {
  const enabled = input.checked;
  if (state === undefined || input.disabled) {
    input.checked = state?.[field] ?? false;
    return Promise.resolve();
  }

  return autosave.run(async () => {
    if (!(await autosave.flushUnqueued())) {
      input.checked = state?.[field] ?? false;
      return;
    }

    try {
      const { state: saved } = await request<StateResponse>({ type, enabled });
      acceptState(saved);
    } catch {
      input.checked = state?.[field] ?? false;
      status(failure, { error: true });
    } finally {
      void refresh();
    }
  });
};

const resolveDraft = (apply: boolean): Promise<void> => {
  const current = state;
  if (current === undefined) {
    return Promise.resolve();
  }
  const draft = current.drafts.find(({ id }) => id === draftChoice.value);
  if (draft === undefined) {
    return Promise.resolve();
  }

  return changeRules(
    () => ({
      type: "resolve-draft",
      draftId: draft.id,
      draftText: draft.text,
      expectedText: current.text,
      apply,
    }),
    () => {
      removedRuleNotice = false;
    }
  );
};

const selectTab = (id: number | undefined): void => {
  tabId = id;
  currentTab = undefined;
  removedRuleNotice = false;
  renderActions(autosave);
  void refresh();
};

rules.addEventListener("focus", () => {
  editorFocused = true;
});
rules.addEventListener("input", saveEdit);
rules.addEventListener("blur", () => {
  editorFocused = false;
  if (autosave.pendingEdit !== null) {
    void autosave.flush();
  }
});
retryButton.addEventListener("click", () => {
  void autosave.retry();
});
hostnameButton.addEventListener("click", () => toggle("hostname"));
urlButton.addEventListener("click", () => toggle("url"));
excludeHostnameButton.addEventListener("click", () => toggleExclude("exclude-hostname"));
excludeUrlButton.addEventListener("click", () => toggleExclude("exclude-url"));
for (const preference of preferenceToggles) {
  preference.toggle.addEventListener("change", () => {
    void togglePreference(preference);
  });
}
draftChoice.addEventListener("change", () => renderDraft());
applyDraftButton.addEventListener("click", () => {
  void resolveDraft(true);
});
discardDraftButton.addEventListener("click", () => {
  void resolveDraft(false);
});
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

const initializeTab = async (): Promise<void> => {
  tabSequence += 1;
  const sequence = tabSequence;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (sequence === tabSequence) {
      selectTab(tab?.id);
    }
  } catch {
    if (sequence === tabSequence) {
      selectTab(undefined);
    }
  }
};

chrome.tabs.onActivated.addListener(() => {
  void initializeTab();
});
void initializeTab();

const closeEditor = (): void => {
  closing = true;
  if (autosave.pendingEdit !== null) {
    void autosave.flush();
  }
};

window.addEventListener("pagehide", closeEditor);
window.addEventListener("beforeunload", closeEditor);
