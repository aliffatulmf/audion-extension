<div align="center">

# Audion

Audion is a Chromium-based extension. It mutes tabs by hostname, URL, or regex rule, and unmutes them when no rule matches. All matching is local: no rule or URL leaves your computer.

[![Chromium](https://img.shields.io/badge/Chromium-Manifest%20V3-1e4b4e?style=for-the-badge&labelColor=0f2b2d)](extension/manifest.json) [![Node](https://img.shields.io/badge/Node.js-22%2B-2a6b6f?style=for-the-badge&labelColor=0f2b2d)](package.json) [![Privacy](https://img.shields.io/badge/Privacy-local%20only-4b8f86?style=for-the-badge&labelColor=0f2b2d)](#privacy) [![Tests](https://img.shields.io/badge/Tests-mocha-c96f5f?style=for-the-badge&labelColor=0f2b2d)](tests/)

</div>

## Features

### Mute behavior

- Rule match: mute. No match: unmute.
- After a manual unmute, domain, subdomain, and exact URL rules mute again. Regex-only match: manual unmute stays when both broader preferences are off.
- **Mute All Tabs**: mutes every accessible tab in every window, private windows included. Overrides rules.
- **Incognito Auto-Mute**: mutes private-window tabs on open. On by default after private-window access is allowed.

### Popup

- Speaker icon per mute state, mirrored by an **On** / **Off** pill.
- Autosaves each edit, applies rules on editor exit. Closing the popup never loses work.
- Rule syntax in a dismissible help dialog, opened from the info icon by the editor label.

## Privacy

- Audion checks your rules inside the extension. It sends no URL, rule, or tab data to a server.
- No telemetry. Audion collects no analytics, usage data, or crash reports, and it has no tracking.
- Audion keeps raw tab URLs and rules out of the log. The popup shows only a shortened URL.
- Audion saves only your rules, recovered drafts, the **Mute All Tabs** preference, and the **Incognito Auto-Mute** preference.
