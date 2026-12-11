# Audio Muter

Audio Muter automatically mutes Chrome and Edge tabs that match your hostname, URL, or regular expression rules. The popup shows the active tab’s audio state, whether it matches any rule, and which hostname or URL rule its toggle will change.

The toolbar shows a red speaker icon for a muted tab and a green speaker icon for an unmuted tab. The popup states the same thing as an **On** or **Off** pill beside the hostname.

## Install

1. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
2. Enable **Developer mode**, choose **Load unpacked**, and select the [extension](extension/) directory.
3. Open Audio Muter from the toolbar. For private windows, open the extension’s details and turn on **Allow in Incognito** or **Allow in InPrivate**.

Rules, drafts, and the mute preferences saved in a private window are shared with regular windows and persist after private windows close. [Chrome Incognito documentation](https://developer.chrome.com/docs/extensions/reference/manifest/incognito) · [Edge sideloading instructions](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading)

## Mute All Tabs

**Mute All Tabs** is Off by default. Open **Advanced** in the popup and switch it On to mute every accessible tab in every window, including private windows and tabs without a URL. It outranks rules and **Incognito Auto-Mute**, so while it is On a manual unmute is reversed and turning a rule off does not unmute a tab.

Switching it Off restores rule-based behavior and keeps tabs muted by a matching rule or by **Incognito Auto-Mute**. Mutes you set yourself, or that another extension set, are never changed. The choice survives browser restarts and is shared by every popup.

## Incognito Auto-Mute

**Incognito Auto-Mute** is On by default. Once you grant private-window access, it mutes existing and newly opened tabs across all Incognito or InPrivate windows, including browser New Tab pages. If you manually unmute a private tab while the feature is On, Audio Muter mutes it again.

Use the popup button in any window to switch between purple **On** and gray **Off**. The choice survives browser restarts. Switching Off releases Audio Muter’s mutes on private tabs that have no matching rule and preserves mutes set by you or another extension.

## Rules

Enter one rule per line. Blank lines and lines starting with # are allowed. The editor preserves your source text and reports invalid line numbers after saving. Valid rules continue to apply. The info icon beside the **Rules** label opens a short reminder of these rules.

| Rule             | Example                             | Matches                                                      |
| ---------------- | ----------------------------------- | ------------------------------------------------------------ |
| Hostname         | example.com                         | The hostname and its subdomains. IP addresses match exactly. |
| Subdomain        | api.example.com                     | The subdomain and its descendants.                           |
| Scheme-less URL  | example.com/api?v=1#top             | The normalized HTTP and HTTPS versions of that exact URL.    |
| Absolute URL     | https://example.com/api?v=1#top     | That exact normalized URL, including its scheme.             |
| JavaScript regex | `/^https?:\/\/.*\.example\.com\//i` | The matching complete serialized HTTP or HTTPS URL.          |

Hostnames are case-insensitive and normalized to ASCII for internationalized domains. Hostname rules treat a trailing dot as equivalent. URL rules use the browser’s normalization and preserve path case, queries, fragments, and non-default ports. The URL toggle removes any equivalent exact rule, including the whole scheme-less rule when it covers both schemes. A tab can stay muted if another rule still matches.

### Regex limits

Regex rules use JavaScript flags, including global and sticky flags with a fresh starting index for every match. The extension accepts up to 32 distinct regex rules of up to 256 pattern characters each. Regex matching applies to URLs up to 4,096 characters. Longer URLs remain eligible for hostname and exact URL rules.

Patterns with unbounded repetition must start with a non-multiline start anchor or use the sticky flag. Backreferences, nested repetitions, and some Unicode set escapes are restricted. The checks are conservative and may reject some inexpensive expressions. Native regex evaluation has no hard timeout.

## Autosave and audio

The popup durably stages each edit as you type, then applies the rules when the editor loses focus or the popup closes. While the editor is focused, **Changes will save when you leave** indicates that the staged text is not yet active. **Saving…** and **Saved** reflect the storage update. If the popup closes before the apply completes or the service worker restarts, the worker recovers and applies the durable staged edit. Independent edits from different windows can merge. When edits overlap, the saved rules stay active and the popup offers the other version under **Conflicting drafts**. Copy portions into the active rules, replace the active text with the draft, or discard the draft.

For rule-based muting, Audio Muter releases its own mute when the last matching rule stops applying. A manual unmute takes effect immediately. Audio Muter can mute the tab again on the next navigation or rule change. Chromium supplies mute ownership separately from the update operation, so changes made at the exact same time are best effort. [Chromium Tabs API](https://developer.chrome.com/docs/extensions/reference/api/tabs)

Chrome describes the **tabs** permission as “Read your browsing history.” Audio Muter uses it to read the current URLs of accessible tabs, including background tabs. **storage** keeps rule text, conflicting drafts, and the mute preferences in local extension storage. Audio Muter makes no network requests and keeps no browsing history or audio activity log. URLs entered in the editor or added with a toggle are saved as part of your rules. [Chrome permission descriptions](https://developer.chrome.com/docs/extensions/reference/permissions-list#tabs)

## Development and verification

Use Node.js 22 or newer. Run `npm test` for automated coverage, `npm run check` for manifest and syntax validation, or `npm run validate` for both. The extension has zero runtime and development dependencies and loads directly from extension/.

`npm test` also includes an automated browser API call budget. Rule matching costs microseconds, so `tests/api-call-budget.test.js` guards the expensive layer instead: it counts the `tabs` and `action` calls the reconcile and icon paths spend per tab, and fails when a change adds a call to a hot path. See [ADR 0008](docs/adr/0008-measure-browser-api-call-budget.md).

`npm run crx` packages `extension/` into a signed CRX3 archive at `dist/audio-muter-<version>.crx` and refreshes the `extension.crx` at the repository root. It runs `npm run check` first and signs with `extension.pem`, generating that key on first use and printing the extension ID it implies. The key is gitignored: keep it, because a new key means a new extension ID and a reinstall. Set `SOURCE_DATE_EPOCH` to make the archive byte-identical between runs. See [ADR 0009](docs/adr/0009-package-crx-with-node.md).

`npm run verify:crx` checks a packaged archive without trusting the packager: it verifies the signature, byte-compares every packaged entry against `extension/`, re-packs the same sources with an installed Chromium browser and asserts the header and signature bytes match, then loads the packaged payload and probes the live service worker over the DevTools protocol. It needs Chrome or Edge, prefers Chrome and falls back to Edge, and is deliberately outside `npm run validate`. Pass `--browser <path>` to override the search. The preference and the label are covered by `tests/verify-crx.test.js`; the Edge fallback is what runs end to end on a machine without Chrome. See [ADR 0009](docs/adr/0009-package-crx-with-node.md).

`npm run test:performance` is an opt-in benchmark of the rule engine in Node. It times parsing and matching for 100, 1,000, and 5,000 rules, covering an early match, a late regex match, and no match, and fails if normalized per-rule matching cost grows more than 4× between the smallest and largest rule set. Parsing timings are printed for information only. Because it measures timing ratios rather than fixed latency, run it on a quiet machine and outside CI; `npm run validate` does not include it. It covers the pure rule engine, not end-to-end browser latency.

The core normalizes and matches rules. The storage module handles durable edits. The background worker listens for rule and tab changes and reconciles mute ownership. The popup displays tab and save state. Rule compilation runs when the worker first needs the saved text and when that text changes. Hostname matching walks hostname suffixes, exact URLs use set lookups, and regex evaluation runs only when these checks do not match.

In each browser, add a rule with a working HTTP or HTTPS tab open across two windows. Check background muting, navigate a tab to an unmatched domain, and make sure rule removal leaves a separately muted tab alone. With both hostname and URL rules in place, remove them one at a time and check the popup’s overlap message. Type and immediately close the popup, then reopen it and check the saved text. Repeat in an authorized private window, and restart the browser and check that rules still apply.

With Incognito Auto-Mute On, open two private windows and an additional tab. Check that all three tabs are muted and that a manual unmute is reversed. Switch Off, check that a matching rule or an independently set mute still applies, then restart and check that the popup still shows Off.

Switch Mute All Tabs On with a tab open in each of two windows and a third tab that matches no rule. Check that every tab is muted, that a manual unmute is reversed in a regular window, and that turning a rule off leaves the tab muted. Switch Off and check that only tabs with a matching rule or with Incognito Auto-Mute still apply stay muted.

If a tab stays muted, check **Mute All Tabs**, **Incognito Auto-Mute**, the popup’s overlap message, and the browser’s mute control. Rules apply to HTTP and HTTPS addresses. If saving fails, keep the popup open and retry after checking available storage.
