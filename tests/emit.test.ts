import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { emitExtension } from "../scripts/emit.ts";

const withWorkspace = async <T>(run: (directory: string) => Promise<T>): Promise<T> => {
  const directory = await mkdtemp(join(tmpdir(), "audion-emit-"));
  try {
    return await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

const writeSource = async (source: string): Promise<void> => {
  await mkdir(join(source, "background"), { recursive: true });
  await writeFile(
    join(source, "background", "worker.ts"),
    'import { helper } from "./helper.ts";\n\nconst count: number = helper();\nexport { count };\n'
  );
  await writeFile(join(source, "background", "helper.ts"), "export const helper = (): number => 1;\n");
  await writeFile(join(source, "popup.html"), '<script src="background/worker.ts" type="module"></script>');
};

describe("emitting the browser build", () => {
  it("transpiles TypeScript and rewrites specifiers, markup, and the manifest", async () => {
    await withWorkspace(async (directory) => {
      const source = join(directory, "extension");
      const output = join(directory, "dist");
      await writeSource(source);

      assert.equal(await emitExtension({ source, output }), 4);

      const worker = await readFile(join(output, "background", "worker.js"), "utf-8");
      assert.match(worker, /from "\.\/helper\.js"/u);
      assert.doesNotMatch(worker, /: number/u);
      assert.equal(existsSync(join(output, "background", "worker.ts")), false);
      assert.match(await readFile(join(output, "popup.html"), "utf-8"), /src="background\/worker\.js"/u);
      const manifest = JSON.parse(await readFile(join(output, "manifest.json"), "utf-8"));
      const pkg = JSON.parse(await readFile(join(import.meta.dirname, "..", "package.json"), "utf-8"));
      assert.equal(manifest.background.service_worker, "background/service-worker.js");
      assert.equal(manifest.version, pkg.version);
    });
  });

  it("copies binary assets byte-for-byte", async () => {
    await withWorkspace(async (directory) => {
      const source = join(directory, "extension");
      const output = join(directory, "dist");
      await writeSource(source);
      const icon = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00, 0x80]);
      await mkdir(join(source, "assets"), { recursive: true });
      await writeFile(join(source, "assets", "icon.png"), icon);

      await emitExtension({ source, output });

      assert.deepEqual(await readFile(join(output, "assets", "icon.png")), icon);
    });
  });

  it("drops stale output", async () => {
    await withWorkspace(async (directory) => {
      const source = join(directory, "extension");
      const output = join(directory, "dist", "unpacked");
      await writeSource(source);
      await mkdir(output, { recursive: true });
      await writeFile(join(output, "stale.js"), "stale");

      await emitExtension({ source, output });

      assert.deepEqual((await readdir(output)).toSorted(), ["background", "manifest.json", "popup.html"]);
    });
  });
});
