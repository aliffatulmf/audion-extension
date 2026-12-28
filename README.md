<div align="center">

# Audion

Audion is a Chromium-based extension. It mutes tabs by hostname, URL, or regex rule, and unmutes them when no rule matches. All matching is local: no rule or URL leaves your computer.

[![Chromium](https://img.shields.io/badge/Chromium-Manifest%20V3-1e4b4e?style=for-the-badge&labelColor=0f2b2d)](scripts/manifest.ts) [![Node](https://img.shields.io/badge/Node.js-22%2B-2a6b6f?style=for-the-badge&labelColor=0f2b2d)](package.json) [![Privacy](https://img.shields.io/badge/Privacy-local%20only-4b8f86?style=for-the-badge&labelColor=0f2b2d)](#privacy) [![Tests](https://img.shields.io/badge/Tests-mocha-c96f5f?style=for-the-badge&labelColor=0f2b2d)](tests/)

</div>

## Features

### Mute behavior

- Rule match: mute. No match: unmute.
- After a manual unmute, domain, subdomain, and exact URL rules mute again. Regex-only match: manual unmute stays when both broader preferences are off.
- **Mute All Tabs**: mutes every accessible tab in every window, private windows included. Overrides rules.
- **Incognito Auto-Mute**: mutes private-window tabs on open. On by default after private-window access is allowed.
- Exclusions (`!example.com`, `!https://example.com/path` in Rule text) override all rules and both switches; an excluded tab is never muted by Audion.

### Popup

- Mute state shown as a coloured dot and word (**On** when muted, **Off** when not), matching the toolbar icon.
- Mute Domain and Mute URL share one segmented control for the current tab.
- Exclude Domain and Exclude URL sit in a second segmented row under them; while a tab is excluded, the Mute buttons are disabled.
- Autosaves each edit, applies rules on editor exit. Closing the popup never loses work.
- Mute All Tabs and Incognito Auto-Mute sit below the editor, always visible.
- Rule syntax in a dismissible help dialog, opened from the info icon by the editor label.

## Privacy

- Audion checks your rules inside the extension. It sends no URL, rule, or tab data to a server.
- No telemetry. Audion collects no analytics, usage data, or crash reports, and it has no tracking.
- Audion keeps raw tab URLs and rules out of the log. The popup shows only a shortened URL.
- Audion saves only your rules, recovered drafts, the **Mute All Tabs** preference, and the **Incognito Auto-Mute** preference.

## Development

Audion needs **Node.js 22 or newer**. There is no runtime dependency: npm only installs the build and test tooling.

### Setup

The toolchain is pinned in [mise.toml](./mise.toml), with resolved versions and checksums in `mise.lock`:

```sh
git clone https://github.com/aliffatulmf/auto-muter.git audion
cd audion
mise install        # installs the pinned Node
npm install
```

Without mise, any Node 22 or newer works: skip `mise install` and run `npm install`.

### Build

```sh
npm run build
```

The command writes two outputs:

- `dist/unpacked/` - the extension to load in the browser.
- `dist/packed/audion-<version>.crx` and `audion-<version>.pem` - the signed archive and its key.

### Load in the browser

1. Open `chrome://extensions` or `edge://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `dist/unpacked`.

Load `dist/unpacked`, not `extension/`. The sources are TypeScript, and the browser does not strip types. After a change, run `npm run build` and reload the extension.

### Checks

```sh
npm run check          # static checks, typecheck, lint, format, unit tests
npm run build:verify   # verify the packed CRX: signature, id, and every entry
```

`npm run build:verify` checks the signature and the extension ID of `dist/packed/audion-<version>.crx`, and compares every packaged entry byte-for-byte with `dist/unpacked/`. It runs on Node alone, so it needs no browser.

<details>
<summary>Other scripts</summary>

| Script              | Runs                               |
| ------------------- | ---------------------------------- |
| `npm test`          | Unit tests                         |
| `npm run typecheck` | `tsc` over the extension and tests |
| `npm run lint`      | oxlint                             |
| `npm run fmt:style` | oxfmt, rewrites files              |
| `npm run icons`     | Regenerates the toolbar icons      |

</details>
