# Package the extension with a dependency-free Node script

Status: Accepted.

## Context

The extension loads unpacked from `extension/`, which is enough for development. Handing someone a `.crx` needs a signed CRX3 archive, and the signing key decides the extension ID: a different key produces a different ID, which the browser treats as a different extension and which breaks an existing install's stored rules.

The repository already contained a signed `extension.crx` and its `extension.pem`, but nothing produced them. Regenerating by hand meant either installing a packaging dependency, or using a browser's `--pack-extension` flag, which ties packaging to a browser being installed on the machine and to a manual step that cannot run in `npm run check`.

The project avoids new dependencies without a concrete requirement, and the static gate `scripts/check.js` runs on Node alone.

## Decision

`scripts/build-crx.js` builds the archive with `node:crypto` and `node:zlib` only, and `npm run build` runs it.

The script writes the zip itself: deflate-raw at level 9, storing entries whose deflate output is not smaller, the UTF-8 name flag, and `manifest.json` sorted first. It then emits the CRX3 prefix, the `CrxFileHeader` proof (public key and RSA-SHA256 signature), and the `SignedHeaderData` holding the 16-byte ID, and signs `"CRX3 SignedData\0"` + `u32le(len(SignedHeaderData))` + `SignedHeaderData` + payload.

- **Key.** `dist/audion.pem` is the signing identity and is gitignored along with `*.crx` and `dist/`. When it is missing the script generates an RSA-2048 key, writes it with `0o600`, and prints the new ID, because a silently reused or silently replaced identity is worse than a loud one. Every build also tries to restrict the key to the current user: `chmod 0o600` on POSIX, where a failure fails the build, and an owner-only `icacls` ACL on Windows, where a non-elevated process cannot change a file ACL at all, so a failure warns with the exact elevated command instead of blocking every build.
- **Output.** The archive is written to `dist/audion-<version>.crx` and nowhere else. `--out` moves that directory and `--key` moves the signing identity with it.
- **Gate.** The build runs `scripts/check.js` first and refuses to package a manifest that fails it. `--no-verify` exists for tests.
- **Self-check.** Before writing anything, the build re-parses its own output, verifies the signature against the public key it just embedded, and compares the entry count with the file list on disk.
- **Reproducibility.** DOS timestamps come from the newest source mtime, so two default builds differ byte-wise. Setting `SOURCE_DATE_EPOCH` pins them and makes the output identical.

## Consequences

- `npm run build` needs only Node 22 or newer; no dependency is added and no browser has to be installed.
- The ID is derived from the public key in `dist/audion.pem`: the SHA-256 of its SPKI DER encoding, first 16 bytes, each nibble mapped to `a`–`p`. `npm run build` prints it. The pem decides the ID, so losing or regenerating that file silently changes the ID and orphans already-installed copies; it is ignored by git rather than untracked by accident, and the build prints the path whenever it creates one.
- Packaging used to mirror the archive over the root `extension.crx` and keep its key in the root `extension.pem`, so a build wrote outside its output directory and left two identity-bearing files in the working tree. Both rooted copies are gone: the build writes only under `dist/`, and the key lives there with the archive. The cost is that clearing `dist/` now also discards the signing identity, which the next build replaces with a newly generated one, so the printed ID has to be checked after any clean.
- `tests/build-crx.test.js` guards the format rather than restating the implementation: it checks the ID and entry list against `extension/`, that a second build keeps the same identity, that the packaged `manifest.json` is byte-identical to the source, that a pinned `SOURCE_DATE_EPOCH` yields identical bytes, and that a tampered payload fails verification.
- The hand-rolled zip is deliberately minimal: no zip64, no data descriptors, and no extended timestamp field. Cross-checking against Edge's own `--pack-extension` produced the same ID and the same payload contents, differing only in that Chromium adds directory entries and its own compression choices. The extension ships a few dozen files and no entry near 4 GB, so zip64 stays out.
- That cross-check is now `npm run build:verify`. It is a script rather than a test because it needs a Chromium browser and a live service worker, so it cannot run in `npm run check`. It verifies the signature, byte-compares every packaged entry against `extension/`, re-packs the same sources with the browser's own packer and asserts the header and signature bytes match, then loads the packaged payload and probes the service worker over the DevTools protocol. The signature comparison is the decisive one: RSA-SHA256 is deterministic, so re-signing the browser's payload and matching its signature byte-for-byte proves the signed message layout is exactly Chromium's. Keeping it in the repository stops the next packaging change from rediscovering this evidence from scratch.
- The verifier prefers Chrome and falls back to Edge, because a machine may have only one of them. `BROWSER_CANDIDATES` lists both installations of each browser and is ordered rather than filtered so the fallback survives. `--browser <path>` overrides the search, and a missing path there is an error rather than a silent skip. `tests/verify-crx.test.js` asserts the order, the override, and the browser label without needing either browser installed. Exit 0 means the packaged artifact was verified: when auto-discovery finds no Chromium browser the verifier fails with an actionable message and a non-zero exit, and the static-only pass is reachable only through the explicit `--skip-browser` flag, never through the absence of a browser. The container cross-check likewise fails when its signing key is missing, unless the explicit `--skip-chromium` opt-out was passed, so an archive from an unknown signing identity can never be reported as verified. `--skip-browser` and `--skip-chromium` remain deliberate opt-outs that exit 0, and no npm script passes either; `--skip-browser` skips the load-and-probe step only, while the container cross-check is controlled separately by `--skip-chromium`.
- Chrome is preferred, and the passing runs on this machine exercised that path (`Browser probe | Chrome loaded Audion 0.1.0`); Edge is reached by the fallback order when Chrome is absent.
- Chromium still installs `.crx` files only from the Web Store or an enterprise policy on most platforms, so the artifact is for distribution and archival rather than local testing. Local testing stays on **Load unpacked** against `extension/`.
