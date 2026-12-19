import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";

import { TAB_ICON_SIZES } from "../extension/background/tab-audio-icon.ts";

const icons = resolve(import.meta.dirname, "..", "extension", "assets", "icons");

const backdrop = (svg: string): string => {
  const match = svg.match(/<rect\b[^>]*\/>/u);
  assert.ok(match, "Icon has no backdrop rect");
  return match[0].replace(/\bfill="[^"]*"/u, "");
};

const pngSize = (buffer: Buffer): { width: number; height: number } => {
  assert.equal(buffer.subarray(1, 4).toString("latin1"), "PNG", "Not a PNG");
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
};

describe("toolbar icons", () => {
  it("shares one backdrop across state icons", async () => {
    const [defaultIcon, muted, unmuted] = await Promise.all(
      ["icon.svg", "muted.svg", "unmuted.svg"].map((name) => readFile(resolve(icons, name), "utf-8"))
    );
    assert.equal(backdrop(muted), backdrop(defaultIcon));
    assert.equal(backdrop(unmuted), backdrop(defaultIcon));
  });

  it("ships every declared icon size", async () => {
    for (const status of ["muted", "unmuted"]) {
      for (const size of TAB_ICON_SIZES) {
        const buffer = await readFile(resolve(icons, `${status}-${size}.png`));
        assert.deepEqual(pngSize(buffer), { width: size, height: size }, `${status}-${size}.png`);
      }
    }
    const files = await readdir(icons);
    for (const status of ["muted", "unmuted"]) {
      for (const file of files.filter((name) => name.startsWith(`${status}-`) && name.endsWith(".png"))) {
        assert.ok(
          TAB_ICON_SIZES.includes(Number(file.slice(status.length + 1, -4))),
          `Undeclared icon size ${file}`
        );
      }
    }
  });
});
