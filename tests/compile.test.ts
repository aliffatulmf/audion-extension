import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve, sep } from "node:path";

import {
  buildCrx,
  extensionId,
  parseCrx,
  readZipEntries,
  verifyCrx,
  versionedKeyPath,
} from "../scripts/compile.ts";
import { emitExtension } from "../scripts/emit.ts";

const root = resolve(import.meta.dirname, "..");
const sources = resolve(root, "extension");

interface BuildOptions {
  extensionDir: string;
  keyPath?: string;
  outDir: string;
  verify?: boolean;
}
type BuildSummary = Awaited<ReturnType<typeof buildCrx>>;

const withWorkspace = async <T>(run: (directory: string) => Promise<T>): Promise<T> => {
  const directory = await mkdtemp(join(tmpdir(), "audion-crx-"));
  try {
    return await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

const unpackedExtension = async (directory: string): Promise<string> => {
  const output = join(directory, "unpacked");
  await emitExtension({ source: sources, output });
  return output;
};

const sourceFiles = async (extension: string): Promise<string[]> => {
  const entries = await readdir(extension, {
    recursive: true,
    withFileTypes: true,
  });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(extension, resolve(entry.parentPath, entry.name)).split(sep).join("/"))
    .toSorted();
};

describe("crx packaging", () => {
  it("signs an archive matching the extension", async () => {
    await withWorkspace(async (directory) => {
      const extension = await unpackedExtension(directory);
      const summary: BuildSummary = await buildCrx({
        extensionDir: extension,
        keyPath: join(directory, "key.pem"),
        outDir: join(directory, "dist"),
        verify: false,
      } as BuildOptions);

      const archive = await readFile(summary.output);
      const { payload } = parseCrx(archive);
      const names = readZipEntries(payload)
        .map((entry) => entry.name)
        .toSorted();

      assert.deepEqual(names, await sourceFiles(extension));
      assert.equal(summary.id, verifyCrx(archive));
      assert.equal(summary.id, extensionId(parseCrx(archive).publicKey));
      assert.match(summary.id, /^[a-p]{32}$/u);
    });
  });

  it("reuses the versioned key across builds", async () => {
    await withWorkspace(async (directory) => {
      const extension = await unpackedExtension(directory);
      const options: BuildOptions = {
        extensionDir: extension,
        outDir: join(directory, "dist"),
        verify: false,
      };
      const first = await buildCrx(options);
      assert.equal(first.createdKey, versionedKeyPath(options.outDir, first.version));
      const second = await buildCrx(options);
      assert.equal(second.id, first.id);
      assert.equal(second.createdKey, undefined);
      assert.deepEqual((await readdir(options.outDir)).toSorted(), [
        `audion-${first.version}.crx`,
        `audion-${first.version}.pem`,
      ]);
    });
  });

  it("packs the manifest verbatim", async () => {
    await withWorkspace(async (directory) => {
      const extension = await unpackedExtension(directory);
      const summary = await buildCrx({
        extensionDir: extension,
        keyPath: join(directory, "key.pem"),
        outDir: join(directory, "dist"),
        verify: false,
      });
      const entries = readZipEntries(parseCrx(await readFile(summary.output)).payload);
      const packed = entries.find((entry) => entry.name === "manifest.json");
      assert.ok(packed);
      assert.deepEqual(
        JSON.parse(packed.data.toString("utf-8")),
        JSON.parse(await readFile(join(extension, "manifest.json"), "utf-8"))
      );
    });
  });

  it("packs identically with a pinned timestamp", async () => {
    await withWorkspace(async (directory) => {
      process.env.SOURCE_DATE_EPOCH = "1700000000";
      try {
        const extension = await unpackedExtension(directory);
        const options: BuildOptions = {
          extensionDir: extension,
          keyPath: join(directory, "key.pem"),
          outDir: join(directory, "dist"),
          verify: false,
        };
        const first = await buildCrx(options);
        const second = await buildCrx({
          ...options,
          outDir: join(directory, "again"),
        });
        assert.deepEqual(await readFile(first.output), await readFile(second.output));
      } finally {
        delete process.env.SOURCE_DATE_EPOCH;
      }
    });
  });

  it("rejects a tampered archive", async () => {
    await withWorkspace(async (directory) => {
      const extension = await unpackedExtension(directory);
      const summary = await buildCrx({
        extensionDir: extension,
        keyPath: join(directory, "key.pem"),
        outDir: join(directory, "dist"),
        verify: false,
      });
      const archive = await readFile(summary.output);
      const tampered = Buffer.concat([archive, Buffer.from([0])]);
      assert.throws(() => verifyCrx(tampered), /signature/u);
      assert.equal(verifyCrx(archive), summary.id);
    });
  });

  it("cleans the output directory but keeps the signing key", async () => {
    await withWorkspace(async (directory) => {
      const extension = await unpackedExtension(directory);
      const options: BuildOptions = {
        extensionDir: extension,
        keyPath: join(directory, "dist", "key.pem"),
        outDir: join(directory, "dist"),
        verify: false,
      };
      await buildCrx(options);
      await writeFile(join(options.outDir, "audion-0.0.1.crx"), "stale");
      await writeFile(join(options.outDir, "notes.txt"), "stale");

      const summary = await buildCrx(options);
      assert.deepEqual((await readdir(options.outDir)).toSorted(), [basename(summary.output), "key.pem"]);
    });
  });

  it("writes nothing outside the output directory", async () => {
    const stray = resolve(root, "extension.crx");
    assert.equal(existsSync(stray), false, `remove the stray ${stray} before running the tests`);
    await withWorkspace(async (directory) => {
      const extension = await unpackedExtension(directory);
      await buildCrx({
        extensionDir: extension,
        keyPath: join(directory, "key.pem"),
        outDir: join(directory, "dist"),
        verify: false,
      });
      assert.equal(existsSync(stray), false, "the build copied the archive into the repository root");
    });
  });

  it("skips artifacts nested inside the packed directory", async () => {
    await withWorkspace(async (directory) => {
      const outDir = join(directory, "crx");
      const options: BuildOptions = {
        extensionDir: directory,
        keyPath: join(outDir, "key.pem"),
        outDir,
        verify: false,
      };
      await writeFile(
        join(directory, "manifest.json"),
        JSON.stringify({ manifest_version: 3, version: "0.0.1" })
      );
      await writeFile(join(directory, "worker.js"), "self.onmessage = () => {};");

      const first = await buildCrx(options);
      const second = await buildCrx(options);
      assert.deepEqual(await readFile(first.output), await readFile(second.output));
      assert.deepEqual(
        readZipEntries(parseCrx(await readFile(second.output)).payload)
          .map((entry) => entry.name)
          .toSorted(),
        ["manifest.json", "worker.js"]
      );
    });
  });
});
