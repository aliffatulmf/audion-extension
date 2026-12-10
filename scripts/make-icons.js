import { resolve } from "node:path";
import sharp from "sharp";

const root = resolve(import.meta.dirname, "..");
const icons = resolve(root, "extension", "assets", "icons");
const source = resolve(icons, "icon.svg");
const sizes = [16, 32, 48, 128];

for (const size of sizes) {
  await sharp(source)
    .resize(size, size)
    .png()
    .toFile(resolve(icons, `icon-${size}.png`));
}
console.log(`Wrote icon-${sizes.join(", icon-")}.png`);
