import { mergeRuleText } from "./rule-edits.js";

export const RULE_STORAGE_KEY = "audioMuterRules";
export const PENDING_EDITS_KEY = "audioMuterPendingEdits";

function decode(value) {
  return {
    revision: Number.isSafeInteger(value?.revision) && value.revision >= 0 ? value.revision : 0,
    text: typeof value?.text === "string" ? value.text : "",
    incognitoAutoMute: value?.incognitoAutoMute !== false,
    muteAll: value?.muteAll === true,
    drafts: Array.isArray(value?.drafts)
      ? value.drafts
          .filter((draft) => typeof draft?.id === "string" && typeof draft?.text === "string")
          .map(({ id, text }) => ({ id, text }))
      : [],
  };
}

function sameDrafts(before, after) {
  return (
    before.length === after.length &&
    before.every(({ id, text }, index) => after[index].id === id && after[index].text === text)
  );
}

function diffState(before, after) {
  const rules = before.text !== after.text;
  const incognitoAutoMute = before.incognitoAutoMute !== after.incognitoAutoMute;
  const muteAll = before.muteAll !== after.muteAll;
  const drafts = !sameDrafts(before.drafts, after.drafts);
  return {
    rules,
    incognitoAutoMute,
    muteAll,
    drafts,
    changed: rules || incognitoAutoMute || muteAll || drafts,
    scope: rules || muteAll ? "all" : "incognito",
  };
}

export function createRuleStorage(area, onPolicyChanged) {
  const lastSequence = new Map();
  const stagedEdits = new Map();
  let state;
  let queue = Promise.resolve();

  async function load() {
    const data = await area.get(RULE_STORAGE_KEY);
    return decode(data[RULE_STORAGE_KEY]);
  }

  async function loadPending() {
    const data = await area.get(PENDING_EDITS_KEY);
    return data[PENDING_EDITS_KEY] ?? {};
  }

  async function savePending(pending) {
    await area.set({ [PENDING_EDITS_KEY]: pending });
  }

  function serialize(operation) {
    const result = queue.then(async () => {
      state ??= await load();
      return operation();
    });
    queue = result.catch(() => {});
    return result;
  }

  async function commit({
    text = state.text,
    drafts = state.drafts,
    incognitoAutoMute = state.incognitoAutoMute,
    muteAll = state.muteAll,
    clearPendingEditor,
  }) {
    const candidate = { ...state, text, drafts, incognitoAutoMute, muteAll };
    const diff = diffState(state, candidate);
    if (!diff.changed && clearPendingEditor === undefined) {
      return state;
    }

    const next = diff.changed ? { ...candidate, revision: state.revision + 1 } : state;
    const values = {};
    let pending;
    if (diff.changed) {
      values[RULE_STORAGE_KEY] = next;
    }
    if (clearPendingEditor !== undefined) {
      pending = await loadPending();
      delete pending[clearPendingEditor];
      values[PENDING_EDITS_KEY] = pending;
    }
    await area.set(values);
    state = next;
    if (clearPendingEditor !== undefined) {
      stagedEdits.delete(clearPendingEditor);
    }
    if (diff.rules || diff.incognitoAutoMute || diff.muteAll) {
      onPolicyChanged({ scope: diff.scope });
    }
    return state;
  }

  function read() {
    return serialize(() => state);
  }

  function isCurrentPolicy(text, incognitoAutoMute, muteAll) {
    if (!state) {
      return false;
    }
    const {
      rules,
      incognitoAutoMute: incognito,
      muteAll: all,
    } = diffState(state, {
      ...state,
      text,
      incognitoAutoMute,
      muteAll,
    });
    return !rules && !incognito && !all;
  }

  function refresh(value) {
    return serialize(async () => {
      const announced = decode(value);
      if (announced.revision === state.revision && !diffState(state, announced).changed) {
        return;
      }

      const latest = await load();
      const diff = diffState(state, latest);
      if (latest.revision > state.revision) {
        state = latest;
      } else if (diff.changed) {
        state = { ...latest, revision: state.revision + 1 };
      }
      if (diff.rules || diff.incognitoAutoMute || diff.muteAll) {
        onPolicyChanged({ scope: diff.scope });
      }
    });
  }

  function stageEdit({ editorId, sequence, base, fallbackBase, text }) {
    return serialize(async () => {
      const previous = lastSequence.get(editorId) ?? 0;
      if (sequence <= previous) {
        return { staged: false };
      }

      const staged = stagedEdits.get(editorId);
      const pending = await loadPending();
      pending[editorId] = {
        sequence,
        base: staged?.base ?? base,
        fallbackBase: staged?.fallbackBase ?? fallbackBase,
        contiguous: (staged?.contiguous ?? true) && sequence === previous + 1,
        text,
      };
      await savePending(pending);
      stagedEdits.set(editorId, pending[editorId]);
      lastSequence.set(editorId, sequence);
      return { staged: true };
    });
  }

  function applyStagedEdit(editorId) {
    return serialize(async () => {
      const staged = stagedEdits.get(editorId) ?? (await loadPending())[editorId];
      if (!staged) {
        return { applied: false, state };
      }
      stagedEdits.set(editorId, staged);
      lastSequence.set(editorId, Math.max(lastSequence.get(editorId) ?? 0, staged.sequence));

      const { sequence, base, fallbackBase, text } = staged;
      const draft = state.drafts.find(({ id }) => id === editorId);
      const ancestor = staged.contiguous === false ? fallbackBase : base;
      const merged = draft ? null : mergeRuleText(ancestor, state.text, text);
      if (merged === null) {
        const drafts = state.drafts.filter(({ id }) => id !== editorId);
        await commit({
          drafts: [...drafts, { id: editorId, text }],
          clearPendingEditor: editorId,
        });
      } else {
        await commit({ text: merged, clearPendingEditor: editorId });
      }
      lastSequence.set(editorId, sequence);
      return { applied: true, state, conflict: merged === null };
    });
  }

  function recoverStagedEdits() {
    return serialize(async () => {
      const pending = await loadPending();
      for (const [editorId, edit] of Object.entries(pending)) {
        stagedEdits.set(editorId, edit);
        lastSequence.set(editorId, Math.max(lastSequence.get(editorId) ?? 0, edit.sequence));
      }
      return Object.keys(pending);
    });
  }

  function update(transform) {
    return serialize(async () => commit({ text: await transform(state.text) }));
  }

  function setIncognitoAutoMute(incognitoAutoMute) {
    return serialize(() => commit({ incognitoAutoMute }));
  }

  function setMuteAll(muteAll) {
    return serialize(() => commit({ muteAll }));
  }

  function resolveDraft({ draftId, draftText, expectedText, apply }) {
    return serialize(async () => {
      const draft = state.drafts.find(({ id }) => id === draftId);
      if (!draft || draft.text !== draftText || (apply && state.text !== expectedText)) {
        return { state, stale: true };
      }
      const drafts = state.drafts.filter(({ id }) => id !== draftId);
      await commit({ text: apply ? draft.text : state.text, drafts });
      return { state };
    });
  }

  return {
    read,
    isCurrentPolicy,
    refresh,
    update,
    setIncognitoAutoMute,
    setMuteAll,
    resolveDraft,
    stageEdit,
    applyStagedEdit,
    recoverStagedEdits,
  };
}
