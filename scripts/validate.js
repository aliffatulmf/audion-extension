import { spawnSync } from "node:child_process";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import assert from "node:assert/strict";
import { TAB_ICON_SIZES } from "../extension/background/tab-audio-icon.js";

const root = resolve(import.meta.dirname, "..");
const extension = resolve(root, "extension");
const pkg = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
const manifest = JSON.parse(await readFile(resolve(extension, "manifest.json"), "utf8"));

assert.deepEqual(pkg.dependencies ?? {}, {}, "The extension must ship without runtime dependencies");

assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.incognito, "spanning");
assert.equal(manifest.background?.type, "module");
assert.deepEqual([...manifest.permissions].sort(), ["storage", "tabs"]);
for (const key of [
  "host_permissions",
  "optional_host_permissions",
  "optional_permissions",
  "content_scripts",
  "web_accessible_resources",
  "sandbox",
]) {
  assert.equal(Object.hasOwn(manifest, key), false, "Unexpected manifest field " + key);
}

async function localFile(from, target, suffix) {
  assert.equal(typeof target, "string");
  const path = resolve(from, target);
  const local = relative(extension, path);
  assert(!isAbsolute(target) && !isAbsolute(local) && local !== ".." && !local.startsWith(".." + sep));
  assert(path.endsWith(suffix) && (await stat(path)).isFile(), "Invalid extension file " + target);
  return path;
}

await localFile(extension, manifest.background.service_worker, ".js");
const popup = await localFile(extension, manifest.action?.default_popup, ".html");
const html = await readFile(popup, "utf8");
const script = html.match(/<script\s+src="([^"]+)"\s+type="module"\s*>\s*<\/script>/u);
const stylesheet = html.match(/<link\s+rel="stylesheet"\s+href="([^"]+)"\s*\/?>/u);
assert(script && stylesheet, "Missing popup module or stylesheet");
await localFile(dirname(popup), script[1], ".js");
await localFile(dirname(popup), stylesheet[1], ".css");

const markupIds = new Set([...html.matchAll(/\bid="([^"]+)"/gu)].map((match) => match[1]));
const popupSource = await readFile(resolve(dirname(popup), script[1]), "utf8");
for (const attribute of ["aria-describedby", "aria-labelledby"]) {
  const references = new RegExp(`"${attribute}",\\s*([^)\\n]*)\\)`, "gu");
  for (const match of popupSource.matchAll(references)) {
    for (const [, ids] of match[1].matchAll(/"([^"]+)"/gu)) {
      for (const id of ids.split(/\s+/u)) {
        assert(markupIds.has(id), `popup.js points ${attribute} at #${id}, which popup.html does not define`);
      }
    }
  }
}

for (const path of [
  ...Object.values(manifest.icons ?? {}),
  ...Object.values(manifest.action?.default_icon ?? {}),
  ...TAB_ICON_SIZES.flatMap((size) => [`assets/icons/muted-${size}.png`, `assets/icons/unmuted-${size}.png`]),
]) {
  await localFile(extension, path, ".png");
}

for (const directory of [extension, resolve(root, "scripts"), resolve(root, "tests")]) {
  for (const entry of await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile() || !entry.name.endsWith(".js")) continue;
    const path = resolve(entry.parentPath, entry.name);
    const syntax = spawnSync(process.execPath, ["--check", path], {
      stdio: "inherit",
    });
    if (syntax.error) throw syntax.error;
    if (syntax.status !== 0) process.exit(syntax.status ?? 1);
  }
}

console.log("Manifest, dependencies, extension assets, and JavaScript syntax passed.");
