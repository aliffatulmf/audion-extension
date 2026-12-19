import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";

import { API, ModuleKind, ScriptTarget } from "typescript/sync";

import { runIfMain } from "./cli.ts";
import { generateManifest } from "./manifest.ts";

const api = new API();

const root = resolve(import.meta.dirname, "..");
export const defaultSource = resolve(root, "extension");
// The packed artifacts live in a sibling directory, so a re-emit keeps them.
export const defaultOutput = resolve(root, "dist", "unpacked");

// Node and the browser resolve explicit extensions, so the emitted JavaScript
// must import its siblings by their new .js names.
const rewriteSpecifiers = (code: string): string =>
  code.replaceAll(
    /(\bfrom\s*|\bimport\s*\(\s*)(["'])(\.{1,2}\/[^"']+)\.ts\2/gu,
    (_match, lead: string, quote: string, specifier: string) => `${lead}${quote}${specifier}.js${quote}`
  );

const rewriteMarkup = (html: string): string => html.replaceAll(/(\b(?:src|href)="[^"]+)\.ts"/gu, '$1.js"');

const rewriteManifest = (manifest: Record<string, unknown>): string => {
  const rewrite = (value: unknown): unknown => {
    if (typeof value === "string") {
      return value.replace(/\.ts$/u, ".js");
    }
    if (Array.isArray(value)) {
      return value.map(rewrite);
    }
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, rewrite(entry)]));
    }
    return value;
  };
  return `${JSON.stringify(rewrite(manifest), null, 2)}\n`;
};

const transpile = (path: string, code: string): string =>
  api.transpileModule(code, {
    fileName: path,
    compilerOptions: {
      target: ScriptTarget.ES2022,
      module: ModuleKind.ESNext,
      verbatimModuleSyntax: true,
      isolatedModules: true,
    },
  }).outputText;

const clean = async (output: string): Promise<void> => {
  let entries: string[];
  try {
    entries = await readdir(output);
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
        ? error.code
        : undefined;
    if (code === "ENOENT") {
      return;
    }
    throw error;
  }
  for (const entry of entries) {
    await rm(join(output, entry), { recursive: true, force: true });
  }
};

export interface EmitOptions {
  source?: string;
  output?: string;
}

export const emitExtension = async (options: EmitOptions = {}): Promise<number> => {
  const source = options.source ?? defaultSource;
  const output = options.output ?? defaultOutput;

  await clean(output);
  let emitted = 0;
  for (const entry of await readdir(source, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const path = join(entry.parentPath, entry.name);
    const name = relative(source, path).split(sep).join("/");
    const target = join(output, name.replace(/\.ts$/u, ".js"));
    await mkdir(dirname(target), { recursive: true });
    if (entry.name.endsWith(".ts")) {
      await writeFile(target, rewriteSpecifiers(transpile(path, await readFile(path, "utf-8"))));
    } else if (entry.name.endsWith(".html")) {
      await writeFile(target, rewriteMarkup(await readFile(path, "utf-8")));
    } else {
      // Binary assets (icons, fonts) must keep their exact bytes.
      await copyFile(path, target);
    }
    emitted += 1;
  }
  await writeFile(join(output, "manifest.json"), rewriteManifest(await generateManifest()));
  return emitted + 1;
};

const main = async (): Promise<void> => {
  const count = await emitExtension();
  console.log(`Emitted ${count} files to ${relative(root, defaultOutput).split(sep).join("/")}`);
};

await runIfMain(import.meta.filename, main);
