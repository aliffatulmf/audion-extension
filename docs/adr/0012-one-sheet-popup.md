# One-sheet popup with always-visible preferences

Status: Accepted. Refines the mute-state presentation described in [ADR 0007](./0007-one-icon-silhouette.md).

## Context

The popup stacked separate cards for the current tab, the Advanced disclosure, and the Rules editor, each with its own fill and shadow, plus a second surface for the mute pill and a third for issues. Two preferences that most users never touch were hidden behind a disclosure while the two mute actions competed as equal buttons. The result read as several unrelated widgets rather than one page, and the colour budget was spent on fills instead of state.

## Decision

- **One sheet.** Sections sit directly on the page ground, separated by 1px hairlines, with no card fill or shadow outside the dialog. One inline gutter (`--gutter`) holds the column.
- **Order follows the job.** Brand and mute state, then the current tab and its two mute actions, then the Rules editor, then the preferences. Preferences are always visible; the Advanced disclosure is gone.
- **Segmented mute actions.** Mute Domain and Mute URL share one bordered control so they read as one choice.
- **State as dot and word.** The mute state is a coloured dot with the word On when the tab is muted and Off when it is not, not a filled pill. The toolbar tooltip spells the state out (`Audion — Muted` / `Audion — Unmuted`), and the accessible name of the dot is Muted or Unmuted. Teal marks active or unmuted state, flare marks muted state and warnings, and neutral hairlines carry everything else.
- **Quieter warnings.** Issues and notices are margin notes with a leading accent rather than filled warning boxes.
- **Slimmer switches.** The switch keeps the fixed label-slot geometry but shrinks to a 44x24 track so the label leads.

The icon glyph is covered by [ADR 0013](./0013-sound-bar-icon-identity.md), which supersedes the artwork in ADR 0007 while keeping its one-silhouette rule.

## Consequences

- Every control, status message, and workflow is preserved, and so is every id the scripts reference; the only id removed is `mute-settings`, the Advanced disclosure wrapper, and only presentation changed.
- The popup is taller because nothing collapses, and the preferences are two short rows at the end.
- Colour now means state, so a themed tint is no longer used for decoration.
- `tests/icons.test.ts` still guards the shared silhouette, and the PNGs are regenerated from the SVG sources by `npm run icons`.
- Browser verification in normal and authorized private windows remains manual, as the automated suite covers logic against a chrome mock, not rendering.
