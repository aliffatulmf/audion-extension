# Project: Audio Muter

## 1. Objective

Build a lightweight, reliable browser extension that automatically mutes and unmutes tabs based on configurable hostname, domain, URL, and regular expression rules.

Support Google Chrome and Microsoft Edge, including normal and Incognito/InPrivate windows.

## 2. Agent Skills

Actively discover, load, and use the relevant installed skills throughout planning, implementation, debugging, testing, and code review:

| Skill repository                   | Primary responsibilities                                                                                 |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `GoogleChrome/modern-web-guidance` | Chromium APIs, Manifest V3, permissions, service worker lifecycle, and modern web development practices. |
| `extensiondev/skill`               | Browser extension architecture, implementation patterns, and cross-browser compatibility.                |
| `quangpl/browser-extension-skills` | Extension implementation, debugging, testing, security auditing, and quality assurance.                  |

### Skill utilization policy

- Inspect the installed `SKILL.md` files and relevant supporting references before implementation.
- Proactively invoke applicable skills instead of relying exclusively on internal knowledge.
- Select skills according to their relevance to the current task.
- Combine complementary guidance from multiple skills when appropriate.
- Use the skills during architectural decisions, implementation, troubleshooting, verification, and final review.
- Prefer current official Chromium and Microsoft documentation when skill guidance conflicts, is outdated, or is technically ambiguous.
- Resolve conflicting recommendations through technical reasoning, documented API behavior, and reproducible tests.
- Do not blindly adopt suggested frameworks, dependencies, abstractions, or architectural patterns.
- Do not allow skill recommendations to override explicit project requirements.
- Do not install additional skills or third-party dependencies unless necessary and justified.
- Treat skills as development-time guidance, not extension runtime dependencies.
- Report unavailable skills, conflicting recommendations, and materially significant deviations.

## 3. Engineering Principles

- Use Manifest V3 exclusively.
- Use vanilla JavaScript, native ES modules, HTML5, and CSS3.
- Use npm as the primary package manager.
- Target zero runtime dependencies and preferably zero development dependencies.
- Prefer native browser and Node.js APIs.
- Avoid unnecessary frameworks, bundlers, transpilers, and build pipelines.
- Follow SOLID, KISS, YAGNI, DRY, and separation of concerns pragmatically.
- Prefer pure functions and composition over unnecessary classes and inheritance.
- Apply abstractions only when they solve actual problems.
- Prioritize correctness, maintainability, reliability, security, and resource efficiency.
- Use JSDoc where it meaningfully improves type safety and documentation.
- Keep the implementation straightforward, cohesive, and testable.

## 4. Functional Requirements

### 4.1 Automatic Audio Muting

Automatically mute tabs whose URLs match at least one configured rule.

- Support active, inactive, and background tabs.
- Support multiple browser windows.
- Support normal and authorized Incognito/InPrivate windows.
- Apply rules to existing and newly created tabs.
- Reevaluate tabs when their URLs change.
- Apply configuration changes immediately to accessible tabs.
- Unmute extension-muted tabs when they no longer match any rule.
- Preserve tabs manually muted by the user or muted by another extension.
- Keep every tab in authorized private windows muted while Incognito Auto-Mute is On, including newly opened tabs without a URL. Turning it Off restores rule-based behavior in private windows.
- Avoid redundant mute/unmute operations.
- Use `chrome.tabs.update()` with the `muted` property.
- Use `mutedInfo.reason` and `mutedInfo.extensionId` to determine mute ownership where supported.
- Do not inject content scripts or manipulate website media elements.

### 4.2 Rule Engine

Support the following rule types:

| Type               | Example                             |
| ------------------ | ----------------------------------- |
| Domain             | `example.com`                       |
| Subdomain          | `api.example.com`                   |
| Scheme-less URL    | `example.com/api/v1`                |
| Absolute URL       | `https://example.com/api/v1`        |
| Regular expression | `/^https?:\/\/.*\.example\.com\//i` |

Define deterministic matching semantics:

- Store one rule per line.
- Ignore blank lines and surrounding whitespace.
- Support comments beginning with `#`.
- Preserve the original textarea content.
- Deduplicate equivalent rules internally.
- Match hostnames case-insensitively.
- Match URL paths case-sensitively.
- Match domain boundaries correctly.
- Domain rules include their subdomains.
- URL rules match exact normalized URLs.
- Scheme-less URL rules match HTTP and HTTPS.
- Preserve query strings, fragments, and non-default ports for exact URL matching.
- Normalize internationalized domain names using native URL parsing.
- Evaluate regex rules against the complete serialized URL.
- Support JavaScript regex syntax and applicable flags.
- Ensure deterministic behavior for stateful regex flags.
- Compile regex expressions only when configuration changes or the service worker initializes.
- Report malformed rules and invalid regex expressions with line numbers.
- Ensure invalid rules do not prevent valid rules from functioning.
- Assess and mitigate catastrophic regex backtracking without introducing unnecessary dependencies.
- Document remaining regex execution limitations.

Example domain matching:

- `example.com`: match.
- `www.example.com`: match.
- `api.example.com`: match.
- `fakeexample.com`: no match.
- `example.com.evil.org`: no match.

Use the native `URL` API for parsing and normalization. Avoid regex-based parsing of ordinary URLs and hostnames.

### 4.3 Popup Interface

Create a compact, responsive, accessible popup using native HTML and CSS.

Include the following components:

**Current tab information**

- Display the current hostname and URL.
- Display whether the current tab is muted.
- Indicate whether configured rules match the current tab.
- Truncate the displayed URL to 500 characters. The popup shows a preview, never a URL of unbounded length.

**Mute/Unmute Hostname button**

- Detect the hostname of the active tab.
- Add or remove its corresponding hostname rule.
- Update the button label according to whether the corresponding rule exists.

**Mute/Unmute URL button**

- Detect the complete normalized URL of the active tab.
- Add or remove its corresponding exact URL rule.
- Recognize equivalent absolute and scheme-less URL rules.
- Update the button label according to whether the corresponding rule exists.

**Rules textarea**

- Display all configured rules.
- Allow direct multiline editing, addition, and deletion.
- Use a monospace font.
- Automatically persist modifications without a Save button.
- Preserve comments, whitespace, and formatting.
- Synchronize changes from other popup instances.
- Display validation errors without discarding user input.

**Rule format help**

- Label the editor **Rules**, not **Muted rules**.
- Explain the rule format in a help affordance next to the editor label rather than in permanent body copy.
- Use an info icon button beside the label that opens a modal dialog listing the rules one per line.
- Keep the help dialog dismissible by keyboard and by its close button.

**Status indicator**

- Display saving, saved, and error states.
- Display invalid rule line numbers.
- Clearly distinguish rule membership from effective tab mute state.

If removing a rule does not unmute the tab because another rule still matches, communicate this explicitly.

Additional UI requirements:

- Support native light and dark themes through `prefers-color-scheme`.
- Provide keyboard-accessible controls.
- Disable actions for unsupported URL schemes.
- Avoid unnecessary animations, external assets, and decorative components.

### 4.4 Autosave Reliability

Treat autosave as a critical functionality.

- Persist textarea changes through a reliable storage update mechanism.
- Serialize or otherwise coordinate concurrent writes.
- Prevent older asynchronous writes from overwriting newer input.
- Prevent conflicts between textarea edits and button operations.
- Handle simultaneous normal and private popup instances.
- Avoid relying on popup unload events to guarantee persistence.
- Do not implement popup-only debouncing that can silently discard pending edits when the popup closes.
- Use debouncing only when durability can be maintained.
- Ensure storage failures are communicated accurately.
- Display a saved state only after successful persistence.

Prefer correctness and durability over speculative storage-write optimizations.

## 5. Manifest and Permissions

Use the following baseline configuration:

- `manifest_version`: `3`
- `permissions`: `tabs`, `storage`
- `incognito`: `spanning`
- `background.service_worker`: module-based service worker
- `action.default_popup`: popup HTML

Apply the principle of least privilege.

Avoid requesting:

- `host_permissions`
- `scripting`
- `webRequest`
- `tabCapture`
- `offscreen`
- `unlimitedStorage`

Introduce additional permissions only when demonstrably necessary.

Detect private-window access using `chrome.extension.isAllowedIncognitoAccess()`.

The user must manually authorize Incognito/InPrivate access through browser extension settings. Do not attempt to bypass browser security restrictions.

Use installed browser extension skills to verify manifest configuration, permission requirements, and compatibility.

## 6. Project Architecture

Use a clean, cohesive directory structure with explicit module responsibilities.

    domain-audio-muter/
    ├── extension/
    │   ├── manifest.json
    │   ├── background/
    │   │   ├── service-worker.js
    │   │   └── tab-controller.js
    │   ├── core/
    │   │   ├── rule-parser.js
    │   │   ├── rule-matcher.js
    │   │   └── url-utils.js
    │   ├── storage/
    │   │   └── rule-storage.js
    │   ├── popup/
    │   │   ├── popup.html
    │   │   ├── popup.css
    │   │   └── popup.js
    │   └── assets/
    │       └── icons/
    ├── scripts/
    │   └── validate.js
    ├── tests/
    │   ├── rule-parser.test.js
    │   ├── rule-matcher.test.js
    │   ├── url-utils.test.js
    │   ├── rule-storage.test.js
    │   └── tab-controller.test.js
    ├── package.json
    ├── .gitignore
    ├── AGENTS.md
    └── README.md

Module responsibilities:

- `service-worker.js`: event registration, initialization, and application coordination.
- `tab-controller.js`: tab reconciliation and mute ownership management.
- `rule-parser.js`: rule classification, normalization, and validation.
- `rule-matcher.js`: rule compilation and deterministic matching.
- `url-utils.js`: URL parsing and normalization.
- `rule-storage.js`: persistence and storage consistency.
- `popup.js`: interface state, user interactions, and autosave coordination.
- `validate.js`: dependency-free syntax and manifest validation.

Treat the proposed structure as a baseline, not a rigid architectural mandate.

Adapt it when doing so improves cohesion, reduces complexity, or avoids redundant modules.

Keep business logic independent of browser APIs wherever practical.

## 7. State and Persistence

- Use `chrome.storage.local` as the persistent source of truth.
- Store the original rule text.
- Maintain compiled rules in memory while the service worker is active.
- Reinitialize state whenever the service worker restarts.
- Coordinate initialization with incoming events.
- Use `chrome.storage.onChanged` to react to configuration changes.
- Share explicitly configured rules between normal and private windows.
- Share and persist the Incognito Auto-Mute preference. Treat an absent preference as On.
- Avoid unnecessary persistent state.
- Prevent stale state, lost updates, and race conditions.
- Never automatically store browsing history, visited URLs, or audio activity.
- Disclose that rules explicitly saved in private windows persist beyond the private browsing session. The popup does not carry this copy; disclose it in the README and browser extension settings instead.

Do not assume that service worker memory remains available between events.

## 8. Event-Driven Execution

Register relevant extension event listeners synchronously at the service worker's top level.

Use appropriate APIs, including:

- `chrome.runtime.onInstalled`
- `chrome.runtime.onStartup`
- `chrome.tabs.onCreated`
- `chrome.tabs.onUpdated`
- `chrome.tabs.onReplaced`
- `chrome.storage.onChanged`

Execution requirements:

- Reconcile existing tabs during installation, browser startup, and configuration changes.
- Reevaluate individual tabs when relevant properties change.
- Avoid processing unrelated tab events.
- Avoid querying all tabs for individual navigation events.
- Handle service worker suspension and termination correctly.
- Ensure reconciliation operations are idempotent.
- Prevent recursive event loops.
- Prevent stale asynchronous operations from applying obsolete mute decisions.
- Handle tab removal and replacement during asynchronous operations.
- Avoid polling, artificial keep-alive mechanisms, and unnecessary timers.

Use `modern-web-guidance` to verify service worker lifecycle assumptions and event registration patterns.

## 9. Performance and Resource Efficiency

- Perform all processing locally.
- Do not make external network requests.
- Avoid content scripts and DOM injection.
- Minimize storage reads and writes without sacrificing durability.
- Reuse compiled rule data when valid.
- Use appropriate native data structures for hostname and URL matching.
- Evaluate regex rules only when necessary.
- Avoid redundant URL parsing and browser API calls.
- Minimize service worker wakeups.
- Avoid excessive memory allocation and background CPU usage.
- Prefer event-driven processing over continuous execution.
- Do not introduce speculative optimizations without measurable benefits.
- Document relevant complexity and performance trade-offs.

## 10. Security and Error Handling

- Comply with Manifest V3 Content Security Policy.
- Never use `eval()` or dynamic code execution.
- Do not load remotely hosted executable code.
- Prevent unsafe HTML injection.
- Handle malformed URLs and rules gracefully.
- Handle closed, discarded, replaced, and inaccessible tabs safely.
- Restrict rule matching to supported URL schemes.
- Assess regex denial-of-service risks.
- Avoid logging browsing activity and private URLs.
- Do not include analytics, telemetry, or tracking.
- Display actionable errors.
- Never silently suppress unexpected failures.

Use applicable security and auditing guidance from all three installed skills.

## 11. Testing and Verification

Use native Node.js testing capabilities:

- `node:test`
- `node:assert/strict`

Avoid third-party testing frameworks unless a concrete requirement cannot reasonably be satisfied using native tools.

Cover at least:

- Exact hostname and subdomain matching.
- Domain boundary validation.
- Absolute and scheme-less URL matching.
- URL normalization.
- HTTP and HTTPS behavior.
- Query strings, fragments, ports, and case sensitivity.
- Internationalized domain names.
- Valid and invalid regex expressions.
- Stateful regex behavior.
- Empty, duplicate, overlapping, and malformed rules.
- Rule addition and removal.
- Effective mute state and rule membership.
- Manual mute ownership preservation.
- Concurrent storage updates.
- Rapid textarea modifications.
- Popup closure immediately after editing.
- Concurrent button and textarea operations.
- Tab navigation during reconciliation.
- Service worker restart and reinitialization.
- Multiple browser windows.
- Storage and browser API failures.

Mock Chromium APIs where necessary for automated tests.

Use installed extension testing and debugging skills to establish a real-browser verification procedure.

Verify Chrome and Edge in normal and Incognito/InPrivate modes whenever the environment permits.

Do not represent mocked tests, static analysis, or unsupported assumptions as real-browser verification.

## 12. npm Configuration

Use a private npm package with native ES module support.

Provide meaningful scripts:

- `npm test`: execute automated tests.
- `npm run check`: perform syntax and manifest validation.
- `npm run validate`: execute all available verification checks.

Do not introduce a build process unless necessary.

The `extension/` directory must be directly loadable as an unpacked extension.

Do not add dependencies merely to implement functionality already provided by native APIs.

## 13. Documentation

Create a concise README covering:

- Project purpose and features.
- Chrome and Edge installation.
- Enabling Incognito/InPrivate access.
- Rule syntax and matching semantics.
- Regex examples and limitations.
- Autosave behavior.
- Mute ownership behavior.
- Privacy implications.
- Architecture overview.
- Development and testing commands.
- Known limitations and troubleshooting.

Create or update `AGENTS.md` with persistent repository-specific instructions covering:

- Engineering principles.
- Architectural boundaries.
- Installed skill utilization policy.
- Dependency restrictions.
- Browser API conventions.
- Testing and validation requirements.
- Definition of done.

Preserve existing valid repository instructions.

## 14. Agent Execution Strategy

Act autonomously within the authorized project scope.

### Phase 1: Discovery and planning

- Inspect the existing repository.
- Discover and load relevant installed skills.
- Identify applicable skill guidance.
- Verify current official browser extension documentation.
- Establish implementation requirements and acceptance criteria.
- Identify architectural, security, and compatibility risks.
- Choose the simplest reliable implementation strategy.

### Phase 2: Implementation

- Apply relevant skills throughout implementation.
- Implement complete, functional features rather than placeholders.
- Keep modules cohesive and loosely coupled.
- Write automated tests alongside implementation.
- Resolve conflicting skill recommendations using documented API behavior and evidence.
- Avoid unnecessary changes outside the project scope.

### Phase 3: Independent verification

Review the implementation from multiple perspectives:

- Chromium API correctness and compatibility.
- Functional correctness and edge cases.
- Asynchronous execution and state consistency.
- Security and privacy.
- CPU, memory, and storage efficiency.
- Maintainability and architectural simplicity.

Use relevant installed skills as review guidance.

Delegate independent investigation, testing, or auditing to specialized subagents when available and materially beneficial.

Avoid excessive agent orchestration and conflicting concurrent modifications.

### Phase 4: Validation and refinement

- Execute all automated tests and validation scripts.
- Perform browser verification when possible.
- Investigate and resolve discovered defects.
- Remove dead code, unnecessary permissions, dependencies, and abstractions.
- Reexecute affected tests after modifications.
- Verify the implementation against every acceptance criterion.
- Continue refinement until requirements are satisfied or a genuine blocker exists.

Do not stop at scaffolding, pseudocode, architectural proposals, or partially implemented features.

## 15. Acceptance Criteria

The project is complete when:

- Manifest V3 configuration is valid.
- The extension is directly loadable in Chrome and Edge.
- Normal and authorized private-window behavior is supported.
- Both hostname and URL toggle buttons work correctly.
- Textarea edits are automatically and reliably persisted.
- Hostname, URL, and regex matching behave deterministically.
- Existing and newly created tabs respond to rule changes.
- Removing rules correctly reconciles extension-owned mute states.
- Manually muted tabs are not unintentionally unmuted.
- Configuration survives browser and service worker restarts.
- Concurrent operations do not silently lose changes.
- No unnecessary permissions or dependencies exist.
- Automated tests and validation checks pass.
- Documentation accurately describes actual behavior.
- No known critical defects remain.

Explicitly identify any acceptance criteria that cannot be verified in the available environment.

## 16. Final Deliverables

Provide the completed implementation and a concise technical report containing:

- Implemented features.
- Skills used and their contributions.
- Important architectural decisions.
- Dependency and permission summary.
- Actual automated test results.
- Actual browser verification results.
- Security and performance findings.
- Unresolved issues and limitations.
- Installation instructions.

Never fabricate test results, skill usage, compatibility claims, or completed actions.

Prioritize verified outcomes over implementation volume or architectural sophistication.
