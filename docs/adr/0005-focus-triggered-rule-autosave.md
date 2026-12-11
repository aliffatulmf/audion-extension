# Focus-triggered rule autosave

Status: Accepted. Supersedes [ADR 0004](./0004-durable-debounced-rule-autosave.md).

## Context

ADR 0004 applied rule edits after 500 ms without another keystroke, with the timer owned by the spanning service worker. That kept the active rules in step with typing, but it also changed mute behavior in the middle of a sentence and made the applied point depend on how long someone paused. Rule editing is a discrete task: people finish a line, then leave the editor or close the popup.

The reliability constraints did not change. The popup cannot be the only home of unsaved text, the worker can be terminated between events, and a status may claim success only after storage confirms the write.

## Decision

Stage every editor change durably as it happens, but apply the staged text only when the editor loses focus or the popup closes. Both signals run the same coalescing apply, so a blur that precedes dismissal produces one write rather than two. The popup shows **Changes will save when you leave** while the editor is focused and staged text is not yet active, then **Saving…** and **Saved** around the apply.

Remove the worker's timer entirely. `stage-edit` only persists the staged record; `apply-staged-edit` applies whatever is staged at that moment. Worker startup still recovers staged edits and applies them, which covers a popup that closes while its apply is in flight or a worker that is terminated before the message arrives.

Close handling listens to `pagehide` and `beforeunload` as best-effort prompts to apply immediately. Neither is a persistence guarantee: the durable staged record is what makes a closed popup recoverable, so a dropped teardown message costs a delayed apply, not the edit.

## Consequences

- The active rules change at one predictable point per editing session instead of mid-sentence, so muting does not flap while someone types.
- Staging writes are unchanged in count; only writes to the active rule document and the reconciliation they trigger are now deferred to the leave event.
- The popup owns no timer, so there is no popup-side state that can silently expire. The service worker owns no timer either, which removes the MV3 hazard of a `setTimeout` that dies with the worker.
- An edit that is staged but never applied is still recovered by the next worker startup, so a lost close signal degrades to a late save rather than a lost edit.
- Retry is split by failure: a failed stage retries the stage, and a failed apply retries the apply, so a retry does not re-stage text that is already durable.
