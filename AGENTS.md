# Working on Audio Muter

- Use [GLOSSARY.md](GLOSSARY.md) for domain terms and record durable trade-offs in [docs/adr](docs/adr).
- `.agents/skills` is gitignored; restore the pinned skills with `npx skills install` after a fresh clone.
- A single script or bounded fix needs no design doc: settle the open decisions inline, then build. Reserve the design-doc gate for changes that alter extension/ behaviour or persisted storage.
- Keep the extension directly loadable from extension/ as Chromium MV3. Use native ES modules, HTML, and CSS, with npm and Node for local checks. Justify any new dependency or permission against a concrete requirement.
- Keep URL and matching logic independent of browser APIs. Put persistence and write ordering in storage, browser event coordination and mute ownership in background, and UI rendering and input in popup.
- Register worker listeners synchronously. Read the current tab and its mute ownership before setting audio state. Reconcile the affected tab on navigation and reconcile all accessible tabs when the rule text changes.
- Send each popup edit to the spanning service worker as it happens. Run writes through its queue, preserve overlapping input as recoverable drafts, and report success after storage confirms persistence.
- Keep popup UI in plain HTML and CSS with native platform primitives. Put short explanatory copy in a dismissible help dialog instead of permanent body text, label the editor Rules, and bound displayed URL length.
- Keep processing local. Persist only user-authored rules, recovered drafts, the Mute All Tabs preference, and the Incognito Auto-Mute preference. Render browser and rule text as text and keep raw tab URLs and rules out of logs.
- Load the installed browser-extension skill before changing or testing extension code. Apply modern-web-guidance to browser UI and platform work, and use the relevant manifest, testing, or audit skills for those changes. Verify browser behavior against official Chromium and Microsoft references where needed.
- Run npm run validate before calling a change done. Browser verification is manual: the automated suite runs against a hand-rolled chrome mock, so name every path that only a real Chrome or Edge run in normal and authorized private windows can cover.
