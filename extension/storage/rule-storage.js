import { mergeRuleText } from "./rule-edits.js";

export const RULE_STORAGE_KEY = "audioMuterRules";

function decode(value) {
  return {
    revision:
      Number.isSafeInteger(value?.revision) && value.revision >= 0
        ? value.revision
        : 0,
    text: typeof value?.text === "string" ? value.text : "",
    incognitoAutoMute: value?.incognitoAutoMute !== false,
    drafts: Array.isArray(value?.drafts)
      ? value.drafts.filter(
          (draft) =>
            typeof draft?.id === "string" && typeof draft?.text === "string"
        )
      : [],
  };
}

export function createRuleStorage(area, onPolicyChanged) {
  const lastSequence = new Map();
  let state;
  let queue = Promise.resolve();

  async function load() {
    const data = await area.get(RULE_STORAGE_KEY);
    return decode(data[RULE_STORAGE_KEY]);
  }

  function serialize(operation) {
    const result = queue.then(async () => {
      state ??= await load();
      return operation();
    });
    // Keep the queue usable if an individual read or write fails.
    queue = result.catch(() => {});
    return result;
  }

  async function commit({
    text = state.text,
    drafts = state.drafts,
    incognitoAutoMute = state.incognitoAutoMute,
  }) {
    const rulesChanged = text !== state.text;
    const preferenceChanged = incognitoAutoMute !== state.incognitoAutoMute;
    if (!rulesChanged && !preferenceChanged && drafts === state.drafts)
      return state;
    const next = {
      text,
      drafts,
      incognitoAutoMute,
      revision: state.revision + 1,
    };
    await area.set({ [RULE_STORAGE_KEY]: next });
    state = next;
    if (rulesChanged || preferenceChanged) onPolicyChanged({ rulesChanged });
    return state;
  }

  function read() {
    return serialize(() => state);
  }

  function isCurrentPolicy(text, incognitoAutoMute) {
    return (
      state?.text === text && state.incognitoAutoMute === incognitoAutoMute
    );
  }

  function refresh(value) {
    return serialize(async () => {
      // Reads are needed for external changes. Ignore echoes and old notifications
      // from our own serialized writes, including those arriving during a write.
      if (
        value?.revision === state.revision &&
        value.text === state.text &&
        (value.incognitoAutoMute !== false) === state.incognitoAutoMute &&
        JSON.stringify(value.drafts) === JSON.stringify(state.drafts)
      )
        return;
      const latest = await load();
      const rulesChanged = latest.text !== state.text;
      const preferenceChanged =
        latest.incognitoAutoMute !== state.incognitoAutoMute;
      const draftsChanged =
        JSON.stringify(latest.drafts) !== JSON.stringify(state.drafts);
      if (latest.revision > state.revision) state = latest;
      else if (rulesChanged || preferenceChanged || draftsChanged)
        state = { ...latest, revision: state.revision + 1 };
      if (rulesChanged || preferenceChanged) onPolicyChanged({ rulesChanged });
    });
  }

  function edit({ editorId, sequence, base, fallbackBase, text }) {
    return serialize(async () => {
      const previous = lastSequence.get(editorId) ?? 0;
      if (sequence <= previous) return { state, ignored: true };

      const draft = state.drafts.find(({ id }) => id === editorId);
      const ancestor = sequence === previous + 1 ? base : fallbackBase;
      const merged = draft ? null : mergeRuleText(ancestor, state.text, text);
      if (merged === null) {
        const drafts = state.drafts.filter(({ id }) => id !== editorId);
        await commit({ drafts: [...drafts, { id: editorId, text }] });
      } else {
        await commit({ text: merged });
      }
      lastSequence.set(editorId, sequence);
      return { state, conflict: merged === null };
    });
  }

  function update(transform) {
    return serialize(async () => commit({ text: await transform(state.text) }));
  }

  function setIncognitoAutoMute(incognitoAutoMute) {
    return serialize(() => commit({ incognitoAutoMute }));
  }

  function resolveDraft({ draftId, draftText, expectedText, apply }) {
    return serialize(async () => {
      const draft = state.drafts.find(({ id }) => id === draftId);
      if (
        !draft ||
        draft.text !== draftText ||
        (apply && state.text !== expectedText)
      ) {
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
    edit,
    update,
    setIncognitoAutoMute,
    resolveDraft,
  };
}
