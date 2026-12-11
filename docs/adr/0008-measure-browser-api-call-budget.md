# Measure the browser API call budget, not rule matching

Status: Accepted.

## Context

The extension's only performance test, `tests/rule-performance.test.js`, measures rule matching. Matching costs 0.0001–0.0013 ms per rule at 100–5,000 rules, so the layer it guards is effectively free, and `npm test` excluded the file anyway, so neither `npm run validate` nor the pre-commit hook ran it.

The expensive layer is browser API calls: each one is a service worker round trip. Measurement of the real paths found five calls per muted tab — a `tabs.get` in the controller, a `tabs.update`, then a second `tabs.get`, an `action.setIcon`, and an unconditional `action.setTitle`. Mute All Tabs over 20 tabs therefore spent 101 calls, and two of those five per tab repeated a read of a tab the browser had already handed over.

## Decision

Browser API call count is the performance budget, and `tests/api-call-budget.test.js` asserts it. It runs as part of `npm test`, so `npm run validate` and the pre-commit hook enforce it.

The budget is one read, one write, one icon, and one tooltip per tab. Four changes keep the hot paths inside it:

- `createTabAudioIcon.refresh(tabId, knownTab)` accepts a tab the caller already holds. Callers that receive one from `chrome.tabs.onUpdated`, `onCreated`, or a `tabs.query` result pass it; callers that do not still read once.
- `tabs.reconcileTab(tabId, knownTab)` accepts the same snapshot, but only lets it prove that no write is needed. A write still reads the tab first, because a snapshot the browser handed over earlier can name a URL the tab has since navigated away from.
- Both icon `path` maps are built once at module scope and frozen, so every refresh of a state passes the same object instead of allocating a new one per call.
- The toolbar tooltip is memoised per tab. It is an accessibility affordance, so it stays, but it is written only when the state actually changes. `forget(tabId)` clears the memo alongside the pending-write guard.

## Consequences

- Measured Mute All Tabs over 20 tabs fell from 101 calls to 81, and the per-tab figure from 5.05 to 4.05. The saved call is the icon's redundant re-read of a tab the mute write had already returned.
- Startup over 50 tabs spends 54 calls: one tab-list query, 50 reads, and one icon plus one tooltip for the active tab. The icon no longer re-reads the active tab that `initializeTabs` just queried.
- The controller's own read is now skipped too, but only where the queried snapshot settles the tab with no write. Startup over 20 tabs that already match the rules spends no `tabs.get` at all, down from 20; a pass that does write still reads each tab once, because the snapshot alone cannot prove a write is safe.
- The guardrail is a real check, not a description: reverting the icon module to its previous form fails four of its seven assertions.
- Any future change that adds a browser call to a per-tab path must raise `CALLS_PER_TAB` deliberately, which turns an invisible cost into a reviewed decision.
- Rule matching stays measured by `npm run test:performance`, which is deliberately outside `npm test` because timings vary by machine. The call count is deterministic, so it belongs inside.
