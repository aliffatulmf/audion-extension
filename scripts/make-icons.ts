import { resolve } from "node:path";

import sharp from "sharp";

const root = resolve(import.meta.dirname, "..");
const icons = resolve(root, "extension", "assets", "icons");

interface IconSource {
  source: string;
  png: (size: number) => string;
  sizes: number[];
}

const sources: IconSource[] = [
  {
    source: "audio.png",
    png: (size) => `audio-${size}.png`,
    sizes: [16, 24, 32, 48, 128],
  },
  { source: "mute.png", png: (size) => `muted-${size}.png`, sizes: [16, 24, 32] },
  {
    source: "audio.png",
    png: (size) => `unmuted-${size}.png`,
    sizes: [16, 24, 32],
  },
];

for (const { source, png, sizes } of sources) {
  for (const size of sizes) {
    await sharp(resolve(icons, source))
      .resize(size, size)
      .png()
      .toFile(resolve(icons, png(size)));
  }
  console.log(`Wrote ${sizes.map(png).join(", ")}`);
}
