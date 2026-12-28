# Exclude domains and URLs from muting

Status: Accepted.

## Context

Users need some tabs to stay audible even when a domain rule, a URL rule, a regex rule, Mute All Tabs, or Incognito Auto-Mute would mute them, and want to exclude the current tab's domain or URL from the popup.

## Decision

- Exclusions are lines in Rule text prefixed with `!`: `!example.com` (domain and its subdomains) and `!https://example.com/path` or `!example.com/path` (exact URL; the scheme-less form covers HTTP and HTTPS).
- Exclusions outrank Mute All Tabs, Incognito Auto-Mute, and every Domain, Exact URL, and Regex rule.
- Regex exclusions (`!/pattern/`) are rejected as invalid rule lines.
- An excluded tab is unmuted only when Audion owns the current mute; user and other-extension mutes are left alone.
- The popup gets a second segmented row, Exclude Domain and Exclude URL (flipping to Unexclude Domain / Unexclude URL). While the tab is excluded, Mute Domain and Mute URL are disabled and a notice says the tab is excluded.
- The Exclude Domain button reflects only an exact `!host` line; a parent `!example.com` still excludes `sub.example.com`.

## Consequences

- Storage needs no new field: Rule text carries the whole policy, so autosave, drafts, merging, and validation are reused.
- The rule parser and matcher gain exclusion kinds, `CompiledRules.excluded(url)`, and exclusion fields in `RuleMembership`.
- The help dialog documents the `!` syntax.
