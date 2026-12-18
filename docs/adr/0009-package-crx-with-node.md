# Package the extension with a dependency-free Node script

Status: Accepted.

## Context

The extension loads unpacked from `extension/`, which is enough for development. Handing someone a `.crx` needs a signed CRX3 archive, and the signing key decides the extension ID: a different key produces a different ID, which the browser treats as a different extension and which breaks an existing install's stored rules.

The repository already contained a signed `extension.crx` and its `extension.pem`, but nothing produced them. Regenerating by hand meant either installing a packaging dependency, or using a browser's `--pack-extension` flag, which ties packaging to a browser being installed on the machine and to a manual step that cannot run in `npm run check`.

The project avoids new dependencies without a concrete requirement, and the static gate `scripts/check.js` runs on Node alone.

## Decision

`scripts/compile.js` builds the archive with `node:crypto` and `node:zlib` only, and `npm run build` runs it.

The script writes the zip itself: deflate-raw at level 9, storing entries whose deflate output is not smaller, the UTF-8 name flag, and `manifest.json` sorted first. It then emits the CRX3 prefix, the `CrxFileHeader` proof (public key and RSA-SHA256 signature), and the `SignedHeaderData` holding the 16-byte ID, and signs `"CRX3 SignedData\0"` + `u32le(len(SignedHeaderData))` + `SignedHeaderData` + payload.

- **Key.** `dist/packed/audion-<version>.pem` is the signing identity and is gitignored along with `*.crx` and `dist/`. When it is missing the script generates an RSA-2048 key, writes it with `0o600`, and prints the new ID, because a silently reused or silently replaced identity is worse than a loud one. Every build also tries to restrict the key to the current user: `chmod 0o600` on POSIX, where a failure fails the build, and an owner-only `icacls` ACL on Windows, where a non-elevated process cannot change a file ACL at all, so a failure warns with the exact elevated command instead of blocking every build.
- **Output.** `npm run build` first transpiles `extension/` into `dist/unpacked/` (the unpacked extension) and then writes `dist/packed/audion-<version>.crx` beside its signing key `dist/packed/audion-<version>.pem`. `--out` moves the archive directory and `--key` moves the signing identity with it. The packer skips its own output directory, so the artifacts are never packaged into the extension.
- **Manifest.** `scripts/manifest.ts` holds the manifest as typed data and `scripts/emit.ts` writes it to `dist/unpacked/manifest.json`, rewriting the `.ts` entry points to `.js`. Its version is read from `package.json`, so no checked-in `manifest.json` can drift from the release.
- **Gate.** The build runs `scripts/check.js` first and refuses to package a manifest that fails it. `--no-verify` exists for tests.
- **Self-check.** Before writing anything, the build re-parses its own output, verifies the signature against the public key it just embedded, and compares the entry count with the file list on disk.
- **Reproducibility.** DOS timestamps come from the newest source mtime, so two default builds differ byte-wise. Setting `SOURCE_DATE_EPOCH` pins them and makes the output identical.

## Consequences

- `npm run build` needs only Node 22 or newer; no dependency is added and no browser has to be installed.
- The ID is derived from the public key in `dist/packed/audion-<version>.pem`: the SHA-256 of its SPKI DER encoding, first 16 bytes, each nibble mapped to `a`–`p`. `npm run build` prints it. The pem decides the ID, so losing or regenerating that file silently changes the ID and orphans already-installed copies; it is ignored by git rather than untracked by accident, and the build prints the path whenever it creates one.
- Packaging used to mirror the archive over the root `extension.crx` and keep its key in the root `extension.pem`, so a build wrote outside its output directory and left two identity-bearing files in the working tree. Both rooted copies are gone: the build writes only under `dist/packed/`, and the key lives there with the archive as `audion-<version>.pem`. Because the key name carries the version, bumping the manifest version starts a new identity unless the previous key is renamed to the new version's name; keep the pem with the release it signed.
- `tests/compile.test.ts` guards the format rather than restating the implementation: it emits the unpacked build first, then checks the ID and entry list against it, that a second build keeps the same identity, that the packaged `manifest.json` is byte-identical to the emitted one, that a pinned `SOURCE_DATE_EPOCH` yields identical bytes, and that a tampered payload fails verification.
- The hand-rolled zip is deliberately minimal: no zip64, no data descriptors, and no extended timestamp field. An earlier cross-check against Edge's own `--pack-extension` produced the same ID and the same payload contents, differing only in that Chromium adds directory entries and its own compression choices. The extension ships a few dozen files and no entry near 4 GB, so zip64 stays out.
- `npm run build:verify` verifies the signature and the extension ID of the packed archive and byte-compares every packaged entry against `extension/`. It runs on Node alone. Browser interaction (re-packing with a Chromium browser and probing the loaded service worker over the DevTools protocol) used to live in the same script, but CI runners have no Chrome or Edge and every browser-dependent step had to be skipped there, so it was removed: verification is now the same everywhere and needs no browser. The evidence it produced is recorded above (identical ID and payload contents, matching signature layout), so re-running it is not part of the build.
- Chromium still installs `.crx` files only from the Web Store or an enterprise policy on most platforms, so the artifact is for distribution and archival rather than local testing. Local testing stays on **Load unpacked** against `dist/unpacked/`, the transpiled build: Chromium does not strip TypeScript types, so the `.ts` sources in `extension/` cannot be loaded directly.
