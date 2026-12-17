import { ERROR_MESSAGES as E } from "../core/error-messages.js";

export const LEAVE_TO_SAVE = "Changes will save when you leave";

const noop = () => {};

function createEditorSession(text = "") {
  return {
    id: crypto.randomUUID(),
    sequence: 0,
    acknowledgedText: text,
  };
}

export function createAutosave({ send, onStatus, onApplied, onRender, onSettled, isDeferred }) {
  let editor = createEditorSession();
  let pendingEdit = null;
  let localTextWins = false;
  let stagingFailed = false;
  let applyingFailed = false;
  let applying = false;
  let active = 0;
  let chain = Promise.resolve();
  const stagesInFlight = new Set();

  function run(operation) {
    active += 1;
    onRender();
    const result = chain.then(operation);
    chain = result.then(noop, noop);
    return result.finally(() => {
      active -= 1;
      onRender();
    });
  }

  function stage(edit) {
    let operation;
    operation = send({ type: "stage-edit", ...edit })
      .then(
        () => {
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
        },
        () => {
          if (pendingEdit !== edit) {
            return;
          }
          stagingFailed = true;
          onStatus(E.stagedEditSaveFailed, { error: true, retry: true });
        }
      )
      .finally(() => stagesInFlight.delete(operation));
    stagesInFlight.add(operation);
    return operation;
  }

  async function flushUnqueued() {
    while (stagesInFlight.size) {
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
    onRender();

    try {
      const result = await send({ type: "apply-staged-edit", editorId });
      if (!result.applied) {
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
  }

  function flush() {
    return run(flushUnqueued).then(
      (applied) => {
        onSettled();
        return applied;
      },
      () => {
        onSettled();
        return false;
      }
    );
  }

  return {
    save({ base, text }) {
      const edit = {
        editorId: editor.id,
        sequence: ++editor.sequence,
        base,
        fallbackBase: editor.acknowledgedText,
        text,
      };
      pendingEdit = edit;
      localTextWins = true;
      if (isDeferred()) {
        onStatus(LEAVE_TO_SAVE);
      }
      onRender();
      return stage(edit);
    },
    flush,
    flushUnqueued,
    run,
    retry() {
      if (!pendingEdit) {
        return Promise.resolve();
      }
      if (applyingFailed && !stagingFailed) {
        return flush();
      }
      if (!stagingFailed) {
        return Promise.resolve();
      }
      return stage(pendingEdit);
    },
    adopt(text) {
      editor.acknowledgedText = text;
      if (pendingEdit && pendingEdit.text === text && !stagingFailed) {
        pendingEdit = null;
      }
      if (!pendingEdit) {
        stagingFailed = false;
      }
    },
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
}
