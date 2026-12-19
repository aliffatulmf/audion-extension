# Sound-bar icon identity

Status: Accepted. Supersedes the artwork in [ADR 0007](./0007-one-icon-silhouette.md); the one-silhouette rule still holds.

## Context

The toolbar icons drew a speaker with sound waves (Unmuted) or a speaker with a slash (Muted). At 16px the two states differed only by a few thin strokes and a fill colour, so they were easy to confuse. The speaker is also generic: it says "volume", not "audio rules for tabs". The popup already brands itself with a three-bar mark, and the backdrop's `rx="4.5"` read as a hard app tile rather than a soft mark.

## Decision

- **Sound bars.** The glyph is three rounded bars, short, tall, medium, matching the popup brand mark. The default and Unmuted icons show all three in paper on teal.
- **Soft backdrop.** The shared backdrop is the same square in every source, now `rx="6.5"`, filled teal for default and Unmuted and flare for Muted.
- **Muted reads as a different silhouette.** Muted dims the first two bars and draws a 2.5px slash across them in ink. The state no longer depends on colour alone, and the slash stays legible at 16px instead of choking three full-height bars.
- **Palette unchanged.** Teal marks active or unmuted, flare marks muted, and the glyph is ink or paper for contrast.

## Consequences

- `tests/icons.test.ts` still compares the first `rect` with the fill stripped, so all three states must keep drawing the same backdrop geometry.
- `npm run icons` regenerates every PNG from the SVG sources; no raster is hand-edited.
- The brand mark in the popup and the toolbar glyph now share one motif.
- Legibility at 16px was checked by rasterising the PNGs and reading their pixel maps; final judgment on the rendered artwork remains manual.
