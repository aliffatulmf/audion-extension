import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

import { TAB_ICON_SIZES } from "../extension/background/tab-audio-icon.js";

const root = resolve(import.meta.dirname, "..");
const extension = resolve(root, "extension");

const PACKAGE_MANIFEST = resolve(root, "package.json");
const EXTENSION_MANIFEST = resolve(extension, "manifest.json");
const CHECKED_DIRECTORIES = [extension, resolve(root, "scripts"), resolve(root, "tests")];

const UNSUPPORTED_MANIFEST_FIELDS = [
  "host_permissions",
  "optional_host_permissions",
  "optional_permissions",
  "content_scripts",
  "web_accessible_resources",
  "sandbox",
];

const LABEL_ATTRIBUTES = ["aria-describedby", "aria-labelledby"];

interface PackageJson {
  dependencies?: Record<string, string>;
}

interface ExtensionManifest {
  manifest_version: number;
  incognito?: string;
  permissions: string[];
  background?: { service_worker?: string; type?: string };
  action?: { default_popup?: string; default_icon?: Record<string, string> };
  icons?: Record<string, string>;
  [field: string]: unknown;
}

const readJson = async <T>(path: string): Promise<T> => JSON.parse(await readFile(path, "utf-8")) as T;

const extensionRelativeName = (path: string): string => relative(extension, path).split(sep).join("/");

const assertShipsWithoutRuntimeDependencies = (pkg: PackageJson): void => {
  assert.deepEqual(pkg.dependencies ?? {}, {}, "The extension must ship without runtime dependencies");
};

const assertManifestIsMinimal = (manifest: ExtensionManifest): void => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.incognito, "spanning");
  assert.equal(manifest.background?.type, "module");
  assert.deepEqual([...manifest.permissions].sort(), ["storage", "tabs"]);
  for (const field of UNSUPPORTED_MANIFEST_FIELDS) {
    assert.equal(Object.hasOwn(manifest, field), false, `Unexpected manifest field ${field}`);
  }
};

const resolveExtensionAsset = async (
  from: string,
  target: string | undefined,
  suffix: string
): Promise<string> => {
  assert.equal(typeof target, "string");
  const path = resolve(from, target);
  const insideExtension = relative(extension, path);
  const escapes =
    isAbsolute(insideExtension) || insideExtension === ".." || insideExtension.startsWith(`..${sep}`);
  assert.ok(!isAbsolute(target) && !escapes, `Extension asset escapes extension/: ${target}`);
  assert.ok(path.endsWith(suffix) && (await stat(path)).isFile(), `Invalid extension file ${target}`);
  return path;
};

const assertBackgroundWorker = async (manifest: ExtensionManifest): Promise<void> => {
  await resolveExtensionAsset(extension, manifest.background?.service_worker, ".js");
};

interface LabelReferences {
  markup: string;
  scriptSource: string;
  markupName: string;
  scriptName: string;
}

const assertLabelReferencesExist = ({
  markup,
  scriptSource,
  markupName,
  scriptName,
}: LabelReferences): void => {
  const markupIds = new Set([...markup.matchAll(/\bid="([^"]+)"/gu)].map((match) => match[1]));
  for (const attribute of LABEL_ATTRIBUTES) {
    const usage = new RegExp(`"${attribute}",\\s*([^)\\n]*)\\)`, "gu");
    for (const [, expression] of scriptSource.matchAll(usage)) {
      for (const [, idList] of expression.matchAll(/"([^"]+)"/gu)) {
        for (const id of idList.split(/\s+/u)) {
          assert.ok(
            markupIds.has(id),
            `${scriptName} points ${attribute} at #${id}, which ${markupName} does not define`
          );
        }
      }
    }
  }
};

const assertPopupWiring = async (manifest: ExtensionManifest): Promise<void> => {
  const popupPath = await resolveExtensionAsset(extension, manifest.action?.default_popup, ".html");
  const markup = await readFile(popupPath, "utf-8");

  const scriptTag = markup.match(/<script\s+src="([^"]+)"\s+type="module"\s*>\s*<\/script>/u);
  const stylesheetTag = markup.match(/<link\s+rel="stylesheet"\s+href="([^"]+)"\s*\/?>/u);
  assert.ok(scriptTag && stylesheetTag, "Missing popup module or stylesheet");

  const scriptPath = await resolveExtensionAsset(dirname(popupPath), scriptTag[1], ".js");
  await resolveExtensionAsset(dirname(popupPath), stylesheetTag[1], ".css");

  assertLabelReferencesExist({
    markup,
    scriptSource: await readFile(scriptPath, "utf-8"),
    markupName: extensionRelativeName(popupPath),
    scriptName: extensionRelativeName(scriptPath),
  });
};

const declaredIconPaths = (manifest: ExtensionManifest): string[] => [
  ...Object.values(manifest.icons ?? {}),
  ...Object.values(manifest.action?.default_icon ?? {}),
  ...TAB_ICON_SIZES.flatMap((size) => [`assets/icons/muted-${size}.png`, `assets/icons/unmuted-${size}.png`]),
];

const assertIconAssets = async (manifest: ExtensionManifest): Promise<void> => {
  for (const path of declaredIconPaths(manifest)) {
    await resolveExtensionAsset(extension, path, ".png");
  }
};

const javascriptFiles = async (): Promise<string[]> => {
  const files: string[] = [];
  for (const directory of CHECKED_DIRECTORIES) {
    const entries = await readdir(directory, {
      recursive: true,
      withFileTypes: true,
    });
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith(".js")) {
        files.push(resolve(entry.parentPath, entry.name));
      }
    }
  }
  return files;
};

const assertJavaScriptSyntax = async (): Promise<void> => {
  for (const path of await javascriptFiles()) {
    const syntax = spawnSync(process.execPath, ["--check", path], {
      stdio: "inherit",
    });
    if (syntax.error) {
      throw syntax.error;
    }
    if (syntax.status !== 0) {
      process.exit(syntax.status ?? 1);
    }
  }
};

const pkg = await readJson<PackageJson>(PACKAGE_MANIFEST);
const manifest = await readJson<ExtensionManifest>(EXTENSION_MANIFEST);

assertShipsWithoutRuntimeDependencies(pkg);
assertManifestIsMinimal(manifest);

await assertBackgroundWorker(manifest);
await assertPopupWiring(manifest);
await assertIconAssets(manifest);

await assertJavaScriptSyntax();

console.log("Manifest, dependencies, extension assets, and JavaScript syntax passed.");
