import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { basename, join, relative, resolve, sep } from "node:path";

import { parseCrx, readZipEntries, verifyCrx } from "./compile.ts";

const root = resolve(import.meta.dirname, "..");
const extension = resolve(root, "dist", "unpacked");
const SKIPPED_FILES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

const note = (label: string, value: string): void => {
  console.log(label.padEnd(22) + value);
};

const sourceFiles = async (directory: string): Promise<Map<string, Buffer>> => {
  const files = new Map<string, Buffer>();
  const artifacts = resolve(directory, "..", "packed");
  for (const entry of await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile() || SKIPPED_FILES.has(entry.name)) {
      continue;
    }
    const path = resolve(entry.parentPath, entry.name);
    if (path.startsWith(artifacts + sep)) {
      continue;
    }
    const name = relative(directory, path).split(sep).join("/");
    if (name.endsWith(".pem")) {
      continue;
    }
    files.set(name, await readFile(path));
  }
  return files;
};

interface CliOptions {
  crx?: string;
  help?: boolean;
}

const parseArguments = (argv: string[]): CliOptions => {
  const options: CliOptions = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (argument === "--crx") {
      const file = argv[(index += 1)];
      if (file === undefined || file.startsWith("--")) {
        throw new Error("--crx needs a value");
      }
      options.crx = resolve(file);
    } else if (argument === "--help" || argument === "-h") {
      options.help = true;
    } else {
      throw new Error(`Unknown argument ${argument}`);
    }
  }
  return options;
};

const main = async (): Promise<void> => {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(
      [
        "Usage: node scripts/verify.ts [--crx <file>] [--key <pem>]",
        "",
        "Verifies a packaged CRX against extension/ sources: the signature, the extension ID,",
        "and every packaged entry byte-for-byte.",
        "See docs/adr/0009-package-crx-with-node.md.",
      ].join("\n")
    );
    return;
  }

  const manifest = JSON.parse(await readFile(join(extension, "manifest.json"), "utf-8"));
  const crxPath = options.crx ?? resolve(root, "dist", "packed", `audion-${manifest.version}.crx`);
  const archive = await readFile(crxPath).catch(() => {
    throw new Error(`Cannot read ${crxPath}; run npm run build first`);
  });

  const parsed = parseCrx(archive);
  note("CRX", crxPath);
  note("Extension ID", verifyCrx(archive));
  note("Signature", "valid");

  const packed = readZipEntries(parsed.payload);
  note("Payload", `${packed.length} entries, ${parsed.payload.length} bytes`);

  const sources = await sourceFiles(extension);
  assert.deepEqual(
    packed.map((entry) => entry.name).sort(),
    [...sources.keys()].sort(),
    "The packaged entries do not match the extension sources"
  );
  for (const entry of packed) {
    assert.deepEqual(entry.data, sources.get(entry.name), `Packaged copy of ${entry.name} is stale`);
  }
  note("Contents", `all ${packed.length} entries match ${basename(extension)}/`);
  console.log("\nAll checks passed.");
};

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  try {
    await main();
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
