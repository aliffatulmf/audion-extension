# Audio and mute icon assets

Status: Accepted. Supersedes the artwork in this ADR and [ADR 0007](./0007-one-icon-silhouette.md).

## Context

The toolbar needs a default extension icon and per-tab icons that clearly distinguish muted from unmuted audio. The project now uses the supplied `audio.png` and `mute.png` artwork rather than generated SVG illustrations.

## Decision

- The default extension icon and Unmuted tab icon are resized from `audio.png`.
- The Muted tab icon is resized from `mute.png`.
- Default icon sizes are 16, 24, 32, 48, and 128 pixels; per-tab icons use 16, 24, and 32 pixels.
- Generated raster sizes are produced by `npm run icons`; the original PNGs remain the source assets.

## Consequences

- The manifest and tab action consistently use the supplied audio artwork for the default and Unmuted states.
- `tests/icons.test.ts` verifies the manifest paths, generated dimensions, and matching default/Unmuted artwork at shared sizes.
- Final judgment on legibility at the smallest sizes remains manual.
