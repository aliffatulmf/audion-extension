# Popup autosave seam and text-only rule editing

Status: Accepted. Does not change [ADR 0005](./0005-focus-triggered-rule-autosave.md).

## Context

Three problems shared one cause: the popup held coordination state that outlived a single event handler, and other modules held state derived from the **Rule text** rather than from the text itself.

1. `popup.ts` carried the **Editor session** id, the pending **Staged edit**, and four failure flags (`busy`, `keepLocal`, `stagingFailed`, `applyingFailed`) as module-level bindings threaded through `saveEdit`, `changeRules`, `togglePreference`, and the blur handlers. A rule write that arrived while an apply was in flight was dropped and then retried by polling `busy` every 25 ms for up to 2 s — a timer that existed only to work around state the module could have serialized itself.
2. `rule-storage.ts` decided whether a state had changed in three places, each with a slightly different comparison, and two of them compared `drafts` with `JSON.stringify`, which reports a change when the same drafts are merely reordered.
3. `compileRules` returned `setMembership`, a closure that spliced **Rule text** using the line indices captured at compile time. A caller holding a compiled object from before an intervening write edited stale line numbers, so toggling a rule could delete the wrong line.

## Decision

**Move the autosave state into `extension/popup/autosave.ts`.** `createAutosave({ send, onStatus, onApplied, onRender, onSettled, isDeferred })` owns the **Editor session**, the pending **Staged edit**, and the flags that drive retry. The popup keeps the DOM and the accepted state. Every edit, rule write, and preference write runs on one promise chain, so a write that arrives during an apply queues behind it instead of being dropped. This replaces `busy` and both polling loops: the serialization that ADR 0001 places in the spanning service worker now also exists inside a single popup, because two popups are serialized by the worker and one popup's own writes are serialized by its chain.

ADR 0005's contract is untouched. Every change is still staged durably as it happens, applied only on blur or close, and the status line still claims success only after storage confirms the write. Retry stays split by failure: a failed stage replays the stage, a failed apply replays the apply.

**Give `rule-storage.ts` one change detector.** A private `diffState(before, after)` compares two decoded states and returns `{ rules, incognitoAutoMute, muteAll, drafts, changed, scope }`. `commit`, `refresh`, and `isCurrentPolicy` consume it. It deliberately does not decide the revision: `commit` increments, `refresh` follows an external revision or bumps past a divergent one, and `isCurrentPolicy` ignores the revision entirely. Drafts are normalized to `{ id, text }` in `decode` and compared by content, which also makes `refresh`'s echo check sound — storage may omit a default the in-memory state spells out.

**Make membership a function of the text.** `setRuleMembership(text, kind, url, enabled)` is exported from `rule-matcher.ts` and calls `parseRules` itself, so its line indices always come from the text being edited. `compileRules` no longer returns `text` or `setMembership`; the worker keeps the compiled object beside the text it came from.

`applyStagedEdit` also stops reporting a no-op as a save. A miss in the in-memory staged map now reads the durable record before giving up, and a genuine `applied: false` is treated as a retryable failure rather than a save, so the popup cannot print **Saved** for text storage never received.

## Consequences

- A rule write during an apply is queued, not dropped, and no code path polls for another write to finish.
- The status vocabulary is unchanged and now lives in one module.
- Only the text decides whether the active rules changed; a reordered draft list no longer looks like a rule change.
- Toggling a rule always edits the line that rule occupies in the current text, at the cost of re-parsing on each toggle. That is one parse per click against the parse already performed per write.
- The compiled object is smaller, and no caller can reach a stale line index through it.
- Browser verification of the popup, in normal and authorized private windows, is still required: the automated suite covers the seam with a fake `send`, not a live worker.
