import { mergeRuleText } from "./rule-edits.ts";

export const RULE_STORAGE_KEY = "audioMuterRules";
export const PENDING_EDITS_KEY = "audioMuterPendingEdits";

export interface RuleDraft {
  id: string;
  text: string;
}

export interface RuleState {
  revision: number;
  text: string;
  incognitoAutoMute: boolean;
  muteAll: boolean;
  drafts: RuleDraft[];
}

export interface StorageArea {
  get: <T>(key: string) => Promise<Record<string, T>>;
  set: (values: Record<string, unknown>) => Promise<void>;
}

export interface StagedEdit {
  sequence: number;
  base: string;
  fallbackBase: string;
  contiguous: boolean;
  text: string;
}

export type PendingEdits = Record<string, StagedEdit>;

export interface StagedEditInput {
  editorId: string;
  sequence: number;
  base: string;
  fallbackBase: string;
  text: string;
}

export interface ApplyStagedEditResult {
  applied: boolean;
  state: RuleState;
  conflict?: boolean;
}

export interface DraftResolution {
  draftId: string;
  draftText: string;
  expectedText: string;
  apply: boolean;
}

type PolicyScope = "all" | "incognito";

interface CommitOptions {
  text?: string;
  drafts?: RuleDraft[];
  incognitoAutoMute?: boolean;
  muteAll?: boolean;
  clearPendingEditor?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const decode = (value: unknown): RuleState => {
  const state = isRecord(value) ? value : {};
  const { revision } = state;
  const { drafts } = state;
  return {
    revision: typeof revision === "number" && Number.isSafeInteger(revision) && revision >= 0 ? revision : 0,
    text: typeof state.text === "string" ? state.text : "",
    incognitoAutoMute: state.incognitoAutoMute !== false,
    muteAll: state.muteAll === true,
    drafts: Array.isArray(drafts)
      ? drafts
          .filter(
            (draft): draft is RuleDraft =>
              isRecord(draft) && typeof draft.id === "string" && typeof draft.text === "string"
          )
          .map(({ id, text }) => ({ id, text }))
      : [],
  };
};

const sameDrafts = (before: RuleDraft[], after: RuleDraft[]): boolean =>
  before.length === after.length &&
  before.every(({ id, text }, index) => {
    const other = after[index];
    return other?.id === id && other.text === text;
  });

// The queue only needs to know when the previous write settled, not its value.
const ignore = (): void => undefined;

const diffState = (before: RuleState, after: RuleState) => {
  const rules = before.text !== after.text;
  const incognitoAutoMute = before.incognitoAutoMute !== after.incognitoAutoMute;
  const muteAll = before.muteAll !== after.muteAll;
  const drafts = !sameDrafts(before.drafts, after.drafts);
  const scope: PolicyScope = rules || muteAll ? "all" : "incognito";
  return {
    rules,
    incognitoAutoMute,
    muteAll,
    drafts,
    changed: rules || incognitoAutoMute || muteAll || drafts,
    scope,
  };
};

export const createRuleStorage = (
  area: StorageArea,
  onPolicyChanged: (change: { scope: PolicyScope }) => void
) => {
  const lastSequence = new Map<string, number>();
  const stagedEdits = new Map<string, StagedEdit>();
  let state: RuleState | undefined;
  let queue: Promise<void> = Promise.resolve();

  const requireState = (): RuleState => {
    if (!state) {
      throw new Error("Rule storage is not loaded.");
    }
    return state;
  };

  const load = async (): Promise<RuleState> => {
    const data = await area.get<RuleState | undefined>(RULE_STORAGE_KEY);
    return decode(data[RULE_STORAGE_KEY]);
  };

  const loadPending = async (): Promise<PendingEdits> => {
    const data = await area.get<PendingEdits>(PENDING_EDITS_KEY);
    return data[PENDING_EDITS_KEY] ?? {};
  };

  const savePending = async (pending: PendingEdits): Promise<void> => {
    await area.set({ [PENDING_EDITS_KEY]: pending });
  };

  const serialize = <T>(operation: () => T | Promise<T>): Promise<T> => {
    const result = queue.then(async () => {
      state ??= await load();
      return operation();
    });
    queue = result.then(ignore).catch(ignore);
    return result;
  };

  const commit = async (options: CommitOptions = {}): Promise<RuleState> => {
    const current = requireState();
    const {
      text = current.text,
      drafts = current.drafts,
      incognitoAutoMute = current.incognitoAutoMute,
      muteAll = current.muteAll,
      clearPendingEditor,
    } = options;
    const candidate: RuleState = { ...current, text, drafts, incognitoAutoMute, muteAll };
    const diff = diffState(current, candidate);
    if (!diff.changed && clearPendingEditor === undefined) {
      return current;
    }

    const next = diff.changed ? { ...candidate, revision: current.revision + 1 } : current;
    const values: Record<string, unknown> = {};
    if (diff.changed) {
      values[RULE_STORAGE_KEY] = next;
    }
    if (clearPendingEditor !== undefined) {
      const pending = await loadPending();
      const remaining = Object.fromEntries(
        Object.entries(pending).filter(([editorId]) => editorId !== clearPendingEditor)
      );
      values[PENDING_EDITS_KEY] = remaining;
    }
    await area.set(values);
    state = next;
    if (clearPendingEditor !== undefined) {
      stagedEdits.delete(clearPendingEditor);
    }
    if (diff.rules || diff.incognitoAutoMute || diff.muteAll) {
      onPolicyChanged({ scope: diff.scope });
    }
    return next;
  };

  const read = (): Promise<RuleState> => serialize(() => requireState());

  const isCurrentPolicy = (text: string, incognitoAutoMute: boolean, muteAll: boolean): boolean => {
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
  };

  const refresh = (value: unknown): Promise<void> =>
    serialize(async () => {
      const announced = decode(value);
      const current = requireState();
      if (announced.revision === current.revision && !diffState(current, announced).changed) {
        return;
      }

      const latest = await load();
      const diff = diffState(current, latest);
      if (latest.revision > current.revision) {
        state = latest;
      } else if (diff.changed) {
        state = { ...latest, revision: current.revision + 1 };
      }
      if (diff.rules || diff.incognitoAutoMute || diff.muteAll) {
        onPolicyChanged({ scope: diff.scope });
      }
    });

  const stageEdit = ({
    editorId,
    sequence,
    base,
    fallbackBase,
    text,
  }: StagedEditInput): Promise<{ staged: boolean }> =>
    serialize(async () => {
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

  const applyStagedEdit = (editorId: string): Promise<ApplyStagedEditResult> =>
    serialize(async () => {
      const pending = await loadPending();
      const staged = stagedEdits.get(editorId) ?? pending[editorId];
      const current = requireState();
      if (!staged) {
        return { applied: false, state: current };
      }
      stagedEdits.set(editorId, staged);
      lastSequence.set(editorId, Math.max(lastSequence.get(editorId) ?? 0, staged.sequence));

      const { sequence, base, fallbackBase, text } = staged;
      const draft = current.drafts.find(({ id }) => id === editorId);
      const ancestor = staged.contiguous === false ? fallbackBase : base;
      const merged = draft ? null : mergeRuleText(ancestor, current.text, text);
      if (merged === null) {
        const drafts = current.drafts.filter(({ id }) => id !== editorId);
        await commit({
          drafts: [...drafts, { id: editorId, text }],
          clearPendingEditor: editorId,
        });
      } else {
        await commit({ text: merged, clearPendingEditor: editorId });
      }
      lastSequence.set(editorId, sequence);
      return { applied: true, state: requireState(), conflict: merged === null };
    });

  const recoverStagedEdits = (): Promise<string[]> =>
    serialize(async () => {
      const pending = await loadPending();
      for (const [editorId, edit] of Object.entries(pending)) {
        stagedEdits.set(editorId, edit);
        lastSequence.set(editorId, Math.max(lastSequence.get(editorId) ?? 0, edit.sequence));
      }
      return Object.keys(pending);
    });

  const update = (transform: (text: string) => string | Promise<string>): Promise<RuleState> =>
    serialize(async () => commit({ text: await transform(requireState().text) }));

  const setIncognitoAutoMute = (incognitoAutoMute: boolean): Promise<RuleState> =>
    serialize(() => commit({ incognitoAutoMute }));

  const setMuteAll = (muteAll: boolean): Promise<RuleState> => serialize(() => commit({ muteAll }));

  const resolveDraft = ({
    draftId,
    draftText,
    expectedText,
    apply,
  }: DraftResolution): Promise<{ state: RuleState; stale?: boolean }> =>
    serialize(async () => {
      const current = requireState();
      const draft = current.drafts.find(({ id }) => id === draftId);
      if (!draft || draft.text !== draftText || (apply && current.text !== expectedText)) {
        return { state: current, stale: true };
      }
      const drafts = current.drafts.filter(({ id }) => id !== draftId);
      await commit({ text: apply ? draft.text : current.text, drafts });
      return { state: requireState() };
    });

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
};

export type RuleStorage = ReturnType<typeof createRuleStorage>;
