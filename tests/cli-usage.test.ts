import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const scripts = join(import.meta.dirname, "..", "scripts");

const USAGE_PATTERN = /Usage: node scripts\/\w+\.ts(?<flags>(?: \[[^\]]+\])*)/u;

const usageFlags = (source: string): string[] => {
  const usage = source.match(USAGE_PATTERN);
  assert.ok(usage, "The script documents no usage line");
  return usage.groups?.flags?.match(/--[\w-]+/gu) ?? [];
};

describe("CLI usage text", () => {
  it("documents only the flags its parser accepts", async () => {
    for (const name of ["compile", "verify"]) {
      const source = await readFile(join(scripts, `${name}.ts`), "utf-8");
      const parser = source.slice(source.indexOf("const parseArguments"));
      assert.ok(parser.length > 0, `${name}.ts has no parseArguments`);
      for (const flag of usageFlags(source)) {
        assert.ok(parser.includes(`"${flag}"`), `${name}.ts documents ${flag} but does not parse it`);
      }
    }
  });
});
