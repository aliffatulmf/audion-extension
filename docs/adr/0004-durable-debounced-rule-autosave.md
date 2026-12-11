# Durable debounced rule autosave

Status: Superseded by [ADR 0005](./0005-focus-triggered-rule-autosave.md)

## Context

The popup should wait until typing pauses before applying rule changes, while preserving the existing guarantee that edits survive popup closure and worker restarts. A popup-only debounce would keep changes only in volatile UI state and could silently discard them. Applying every keystroke directly to the active rules would not provide the requested pause.

## Decision

Stage every editor change immediately in local extension storage through the spanning service worker. The worker applies the latest staged text after 500 ms without another edit. A later edit replaces the staged text and restarts the delay. Blur and explicit pre-close handling request immediate application; worker startup also recovers and immediately applies durable staged edits. Writes remain serialized with normal rule operations, and overlapping edits continue to use the existing recoverable-draft behavior.

The popup reports **Waiting to save…**, **Saving…**, and **Saved** according to staging and application. A saved status is shown only after the worker confirms the storage write. Failures retain the popup's local text and expose retry behavior.

## Consequences

- Each input causes a small durable staging write; applying the final edit atomically updates rules and removes its pending record.
- A worker restart can discard its in-memory timer, but cannot discard the staged text. Recovery applies it immediately rather than restarting the delay.
- Debouncing reduces writes to the active rule document and rule reconciliation, not the durable staging writes.
- The debounce timer is owned by the worker; staging provides recovery if the worker terminates before the timer fires.
