# Audio Muter

Audio Muter automatically mutes Chrome and Edge tabs that match your hostname, URL, or regular expression rules. The popup shows the active tab’s audio state, whether it matches any rule, and which hostname or URL rule its toggle will change.

The toolbar and popup show a red speaker icon for a muted tab and a green speaker icon for an unmuted tab.

## Install

1. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
2. Enable **Developer mode**, choose **Load unpacked**, and select the [extension](extension/) directory.
3. Open Audio Muter from the toolbar. For private windows, open the extension’s details and turn on **Allow in Incognito** or **Allow in InPrivate**.

Rules, drafts, and the Incognito Auto-Mute preference saved in a private window are shared with regular windows and persist after private windows close. [Chrome Incognito documentation](https://developer.chrome.com/docs/extensions/reference/manifest/incognito) · [Edge sideloading instructions](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading)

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

The popup submits each edit as you type. **Saved** confirms a successful local write. Independent edits from different windows can merge. When edits overlap, the saved rules stay active and the popup offers the other version under **Conflicting drafts**. Copy portions into the active rules, replace the active text with the draft, or discard the draft.

For rule-based muting, Audio Muter releases its own mute when the last matching rule stops applying. A manual unmute takes effect immediately. Audio Muter can mute the tab again on the next navigation or rule change. Chromium supplies mute ownership separately from the update operation, so changes made at the exact same time are best effort. [Chromium Tabs API](https://developer.chrome.com/docs/extensions/reference/api/tabs)

Chrome describes the **tabs** permission as “Read your browsing history.” Audio Muter uses it to read the current URLs of accessible tabs, including background tabs. **storage** keeps rule text, conflicting drafts, and the Incognito Auto-Mute preference in local extension storage. Audio Muter makes no network requests and keeps no browsing history or audio activity log. URLs entered in the editor or added with a toggle are saved as part of your rules. [Chrome permission descriptions](https://developer.chrome.com/docs/extensions/reference/permissions-list#tabs)

## Development and verification

Use Node.js 22 or newer. Run `npm test` for automated coverage, `npm run check` for manifest and syntax validation, or `npm run validate` for both. The extension has zero runtime and development dependencies and loads directly from extension/.

`npm run test:performance` is an opt-in benchmark of the rule engine in Node. It times parsing and matching for 100, 1,000, and 5,000 rules, covering an early match, a late regex match, and no match, and fails if normalized per-rule matching cost grows more than 4× between the smallest and largest rule set. Parsing timings are printed for information only. Because it measures timing ratios rather than fixed latency, run it on a quiet machine and outside CI; `npm run validate` does not include it. It covers the pure rule engine, not end-to-end browser latency.

The core normalizes and matches rules. The storage module handles durable edits. The background worker listens for rule and tab changes and reconciles mute ownership. The popup displays tab and save state. Rule compilation runs when the worker first needs the saved text and when that text changes. Hostname matching walks hostname suffixes, exact URLs use set lookups, and regex evaluation runs only when these checks do not match.

In each browser, add a rule with a working HTTP or HTTPS tab open across two windows. Check background muting, navigate a tab to an unmatched domain, and make sure rule removal leaves a separately muted tab alone. With both hostname and URL rules in place, remove them one at a time and check the popup’s overlap message. Type and immediately close the popup, then reopen it and check the saved text. Repeat in an authorized private window, and restart the browser and check that rules still apply.

With Incognito Auto-Mute On, open two private windows and an additional tab. Check that all three tabs are muted and that a manual unmute is reversed. Switch Off, check that a matching rule or an independently set mute still applies, then restart and check that the popup still shows Off.

If a tab stays muted, check **Incognito Auto-Mute**, the **Rule match** indicator, and the browser’s mute control. Rules apply to HTTP and HTTPS addresses. If saving fails, keep the popup open and retry after checking available storage.
