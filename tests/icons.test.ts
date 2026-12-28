import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";

import sharp from "sharp";

import { TAB_ICON_SIZES } from "../extension/background/tab-audio-icon.ts";
import { generateManifest } from "../scripts/manifest.ts";

const icons = resolve(import.meta.dirname, "..", "extension", "assets", "icons");
const DEFAULT_ICON_SIZES = [16, 24, 32, 48, 128];

const pngSize = (buffer: Buffer): { width: number; height: number } => {
  assert.equal(buffer.subarray(1, 4).toString("latin1"), "PNG", "Not a PNG");
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
};

describe("toolbar icons", () => {
  it("uses the audio artwork for default and unmuted manifest icons", async () => {
    const manifest = await generateManifest();
    const expectedDefaultIcons = Object.fromEntries(
      DEFAULT_ICON_SIZES.map((size) => [size, `assets/icons/audio-${size}.png`])
    );
    const expectedActionIcons = Object.fromEntries(
      TAB_ICON_SIZES.map((size) => [size, `assets/icons/audio-${size}.png`])
    );

    assert.deepEqual(manifest.icons, expectedDefaultIcons);
    assert.deepEqual(manifest.action.default_icon, expectedActionIcons);

    for (const size of TAB_ICON_SIZES) {
      assert.deepEqual(
        await readFile(resolve(icons, `audio-${size}.png`)),
        await readFile(resolve(icons, `unmuted-${size}.png`))
      );
    }
  });

  it("ships every generated icon at its declared dimensions", async () => {
    for (const size of DEFAULT_ICON_SIZES) {
      const buffer = await readFile(resolve(icons, `audio-${size}.png`));
      assert.deepEqual(pngSize(buffer), { width: size, height: size }, `audio-${size}.png`);
      assert.deepEqual(buffer, await sharp(resolve(icons, "audio.png")).resize(size, size).png().toBuffer());
    }

    for (const status of ["muted", "unmuted"]) {
      for (const size of TAB_ICON_SIZES) {
        const buffer = await readFile(resolve(icons, `${status}-${size}.png`));
        assert.deepEqual(pngSize(buffer), { width: size, height: size }, `${status}-${size}.png`);
        assert.deepEqual(
          buffer,
          await sharp(resolve(icons, status === "muted" ? "mute.png" : "audio.png"))
            .resize(size, size)
            .png()
            .toBuffer()
        );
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

    for (const file of files.filter((name) => name.startsWith("audio-") && name.endsWith(".png"))) {
      assert.ok(
        DEFAULT_ICON_SIZES.includes(Number(file.slice("audio-".length, -4))),
        `Undeclared icon size ${file}`
      );
    }
  });
});
