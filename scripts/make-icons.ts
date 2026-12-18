import { resolve } from "node:path";

import sharp from "sharp";

const root = resolve(import.meta.dirname, "..");
const icons = resolve(root, "extension", "assets", "icons");

interface IconSource {
  svg: string;
  png: (size: number) => string;
  sizes: number[];
}

const sources: IconSource[] = [
  {
    svg: "icon.svg",
    png: (size) => `icon-${size}.png`,
    sizes: [16, 24, 32, 48, 128],
  },
  { svg: "muted.svg", png: (size) => `muted-${size}.png`, sizes: [16, 24, 32] },
  {
    svg: "unmuted.svg",
    png: (size) => `unmuted-${size}.png`,
    sizes: [16, 24, 32],
  },
];

for (const { svg, png, sizes } of sources) {
  for (const size of sizes) {
    await sharp(resolve(icons, svg))
      .resize(size, size)
      .png()
      .toFile(resolve(icons, png(size)));
  }
  console.log(`Wrote ${sizes.map(png).join(", ")}`);
}
