# One icon silhouette for every toolbar state

Status: Accepted.

## Context

The extension ships a default `action` icon from `icon.svg` and replaces it per tab with `muted.svg` or `unmuted.svg`. The default artwork drew a rounded square, while the two state icons drew a full-bleed circle. Chromium therefore showed a square badge until the first `action.setIcon` call for the tab, then switched to a circular one, and back again after a service worker restart. Only the colour and the speaker glyph should change between states; the silhouette must not.

The same mismatch reached the popup, which rendered `unmuted.svg` inline at 15px beside the mute pill. The popup now shows the mute state as an ON/OFF pill with no icon.

## Decision

Every icon source draws the same `rect` backdrop (`width="24" height="24" rx="4.5"`), and only the fill colour distinguishes Muted from Unmuted. Each state keeps its own SVG and its own PNG per size, so the worker still picks a complete icon set per tab.

`scripts/make-icons.js` renders every PNG from its SVG — default, Muted, and Unmuted at 16, 24, and 32 — so the raster set cannot drift from the vector source. The manifest declares 16, 24, 32, 48, and 128 for the extension icon and 16, 24, and 32 for the default action icon, matching the sizes the worker requests at runtime.

## Consequences

- The toolbar badge keeps one outline while the mute state changes, including across worker restarts and the first paint of a fresh install.
- Regenerating icons is a single command (`npm run icons`) and no PNG is edited by hand, so a future artwork change cannot leave a stale size behind.
- The shape is now a manifest of intent rather than a convention: `tests/icons.test.js` fails when a state icon's backdrop differs from the default one, or when a shipped state PNG is missing at a size the worker asks for.
- `scripts/validate.js` also fails when the manifest or the runtime icon paths name a PNG that is not on disk.
