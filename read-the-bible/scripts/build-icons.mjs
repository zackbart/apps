// Generates every PNG icon in public/icons from one geometry definition.
//
// The mark is the ten reading lists: ten vertical strokes in two groups of
// five, on a surface. It is the same geometry as public/favicon.svg, and the
// only thing that changes between variants is which surface it sits on.
//
//   node scripts/build-icons.mjs
//
// Surfaces come from DESIGN.md: paper (#ffffff / #000000) and night
// (#14120f / #e9e5dd). The monochrome variant is an alpha glyph — Android
// discards its color and uses only the alpha channel as a mask.

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const OUT = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.resolve(fileURLToPath(new URL("../public/icons", import.meta.url)));

// --- geometry -------------------------------------------------------------
// Authored in a 64-unit square. Ten 3-unit strokes running y 13 -> 51, at
// x centers 9..29 and 35..55, so the mark's box is 49 x 38 centered on 32,32.
const STROKES = [9, 14, 19, 24, 29, 35, 40, 45, 50, 55];
const STROKE_WIDTH = 3;
const TOP = 13;
const BOTTOM = 51;

// Full-bleed icons use the 64-unit square directly. Maskable and monochrome
// icons pad it out to 95.75 units so the mark occupies 262/512 of the canvas,
// well inside the 80% safe-zone circle Android masks to. (Half-diagonal of the
// scaled mark is ~165px against a 204.8px safe radius.)
const VIEW_BLEED = 64;
const VIEW_PADDED = 95.75;

function markup({ view, paper, ink }) {
  const offset = view / 2 - 32;
  const paths = STROKES.map((x) => `M${x} ${TOP}v${BOTTOM - TOP}`).join("");
  const ground = paper ? `<rect width="${view}" height="${view}" fill="${paper}"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${view} ${view}">${ground}<g transform="translate(${offset} ${offset})" stroke="${ink}" stroke-width="${STROKE_WIDTH}"><path d="${paths}"/></g></svg>`;
}

// --- surfaces -------------------------------------------------------------
const PAPER = { paper: "#ffffff", ink: "#000000" };
const NIGHT = { paper: "#14120f", ink: "#e9e5dd" };
const ALPHA = { paper: null, ink: "#ffffff" };

const ICONS = [
  // Manifest icons, light.
  { file: "icon-192.png", size: 192, view: VIEW_BLEED, ...PAPER },
  { file: "icon-512.png", size: 512, view: VIEW_BLEED, ...PAPER },
  { file: "icon-maskable-512.png", size: 512, view: VIEW_PADDED, ...PAPER },

  // Dark counterparts on the night surface.
  { file: "icon-192-dark.png", size: 192, view: VIEW_BLEED, ...NIGHT },
  { file: "icon-512-dark.png", size: 512, view: VIEW_BLEED, ...NIGHT },
  { file: "icon-maskable-512-dark.png", size: 512, view: VIEW_PADDED, ...NIGHT },

  // Android themed icons / notification badge: alpha glyph, no ground.
  { file: "icon-monochrome-512.png", size: 512, view: VIEW_PADDED, ...ALPHA },

  // iOS home screen. Night ground on purpose — iOS auto-generates the Dark,
  // Tinted and Clear appearances from this single image and a dark ground
  // survives all four. See DESIGN.md and the icon notes in README.
  { file: "apple-touch-icon.png", size: 180, view: VIEW_BLEED, ...NIGHT },
];

await mkdir(OUT, { recursive: true });

for (const { file, size, view, paper, ink } of ICONS) {
  const svg = markup({ view, paper, ink });
  const png = await sharp(Buffer.from(svg), { density: 384 })
    .resize(size, size, { fit: "fill" })
    .png({ compressionLevel: 9, palette: true })
    .toBuffer();
  await writeFile(path.join(OUT, file), png);
  console.log(`${file}  ${size}x${size}  ${paper ?? "transparent"} / ${ink}`);
}
