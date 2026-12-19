import { ERROR_MESSAGES as E } from "../core/error-messages.ts";
import type { RuleState } from "../storage/rule-storage.ts";

export const LEAVE_TO_SAVE = "Changes will save when you leave";

export interface StagedEditMessage {
  type: "stage-edit";
  editorId: string;
  sequence: number;
  base: string;
  fallbackBase: string;
  text: string;
}

export interface ApplyStagedEditMessage {
  type: "apply-staged-edit";
  editorId: string;
}

export interface ApplyStagedEditResponse {
  applied: boolean;
  state: RuleState;
  conflict?: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isApplyStagedEditResponse = (value: unknown): value is ApplyStagedEditResponse =>
  isRecord(value) &&
  typeof value.applied === "boolean" &&
  isRecord(value.state) &&
  (value.conflict === undefined || typeof value.conflict === "boolean");

export interface StatusOptions {
  error?: boolean;
  retry?: boolean;
}

export interface AutosaveView {
  readonly active: number;
  readonly localTextWins: boolean;
}

export interface AppliedMeta {
  conflict: boolean;
  editorId: string;
}

interface EditorSession {
  id: string;
  sequence: number;
  acknowledgedText: string;
}

interface PendingEdit {
  editorId: string;
  sequence: number;
  base: string;
  fallbackBase: string;
  text: string;
}

interface AutosaveOptions {
  send: (message: StagedEditMessage | ApplyStagedEditMessage) => Promise<unknown>;
  onStatus: (text: string, options?: StatusOptions) => void;
  onApplied: (state: RuleState, meta: AppliedMeta) => void;
  onRender: (view: AutosaveView) => void;
  onSettled: () => void;
  isDeferred: () => boolean;
}

export interface Autosave {
  save: (edit: { base: string; text: string }) => Promise<void>;
  flush: () => Promise<boolean>;
  flushUnqueued: () => Promise<boolean>;
  run: <T>(operation: () => Promise<T>) => Promise<T>;
  retry: () => Promise<void>;
  adopt: (text: string) => void;
  readonly active: number;
  readonly applying: boolean;
  readonly pendingEdit: PendingEdit | null;
  readonly localTextWins: boolean;
}

const noop = (): void => undefined;

const createEditorSession = (text = ""): EditorSession => ({
  id: crypto.randomUUID(),
  sequence: 0,
  acknowledgedText: text,
});

export const createAutosave = ({
  send,
  onStatus,
  onApplied,
  onRender,
  onSettled,
  isDeferred,
}: AutosaveOptions): Autosave => {
  let editor = createEditorSession();
  let pendingEdit: PendingEdit | null = null;
  let localTextWins = false;
  let stagingFailed = false;
  let applyingFailed = false;
  let applying = false;
  let active = 0;
  let chain: Promise<void> = Promise.resolve();
  const stagesInFlight = new Set<Promise<void>>();

  const run = <T>(operation: () => Promise<T>): Promise<T> => {
    active += 1;
    onRender(autosave);
    const result = chain.then(operation);
    chain = result.then(noop).catch(noop);
    return result.finally(() => {
      active -= 1;
      onRender(autosave);
    });
  };

  const flushUnqueued = async (): Promise<boolean> => {
    // Each round awaits the stages queued so far; staging can add more.
    while (stagesInFlight.size) {
      // oxlint-disable-next-line no-await-in-loop -- drains a set that grows while awaiting
      await Promise.all(stagesInFlight);
    }
    if (stagingFailed) {
      return false;
    }
    if (!pendingEdit) {
      return true;
    }

    const edit = pendingEdit;
    const { editorId, sequence } = edit;
    applying = true;
    applyingFailed = false;
    onStatus("Saving…");
    onRender(autosave);

    try {
      const result = await send({
        type: "apply-staged-edit",
        editorId,
      });
      if (!isApplyStagedEditResponse(result) || !result.applied) {
        throw new Error("Staged edit missing.");
      }

      if (editorId === editor.id && sequence === editor.sequence) {
        localTextWins = false;
        onApplied(result.state, {
          conflict: Boolean(result.conflict),
          editorId,
        });
        if (result.conflict) {
          editor = createEditorSession(result.state.text);
          onStatus("Edit saved as a draft");
        } else {
          onStatus("Saved");
        }
      }
      if (pendingEdit === edit) {
        pendingEdit = null;
        stagingFailed = false;
      }
      applyingFailed = false;
      return true;
    } catch {
      applyingFailed = true;
      onStatus(E.stagedEditSaveFailed, { error: true, retry: true });
      return false;
    } finally {
      applying = false;
    }
  };

  const flush = async (): Promise<boolean> => {
    try {
      return await run(flushUnqueued);
    } catch {
      return false;
    } finally {
      onSettled();
    }
  };

  const stage = (edit: PendingEdit): Promise<void> => {
    const stageEdit = async (): Promise<void> => {
      try {
        await send({ type: "stage-edit", ...edit });
      } catch {
        if (pendingEdit === edit) {
          stagingFailed = true;
          onStatus(E.stagedEditSaveFailed, { error: true, retry: true });
        }
        return;
      }
      if (pendingEdit !== edit) {
        return;
      }
      stagingFailed = false;
      editor.acknowledgedText = edit.text;
      if (isDeferred()) {
        onStatus(LEAVE_TO_SAVE);
      } else {
        void flush();
      }
    };

    const operation: Promise<void> = stageEdit().finally(() => stagesInFlight.delete(operation));
    stagesInFlight.add(operation);
    return operation;
  };

  const retry = (): Promise<void> => {
    if (!pendingEdit) {
      return Promise.resolve();
    }
    if (applyingFailed && !stagingFailed) {
      return flush().then(noop);
    }
    if (!stagingFailed) {
      return Promise.resolve();
    }
    return stage(pendingEdit);
  };

  const adopt = (text: string): void => {
    editor.acknowledgedText = text;
    if (pendingEdit && pendingEdit.text === text && !stagingFailed) {
      pendingEdit = null;
    }
    if (!pendingEdit) {
      stagingFailed = false;
    }
  };

  const autosave: Autosave = {
    save({ base, text }) {
      const edit: PendingEdit = {
        editorId: editor.id,
        sequence: (editor.sequence += 1),
        base,
        fallbackBase: editor.acknowledgedText,
        text,
      };
      pendingEdit = edit;
      localTextWins = true;
      if (isDeferred()) {
        onStatus(LEAVE_TO_SAVE);
      }
      onRender(autosave);
      return stage(edit);
    },
    flush,
    flushUnqueued,
    run,
    retry,
    adopt,
    get active() {
      return active;
    },
    get applying() {
      return applying;
    },
    get pendingEdit() {
      return pendingEdit;
    },
    get localTextWins() {
      return localTextWins;
    },
  };
  return autosave;
};
