import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CJS_ENTRY = join(PKG_ROOT, "build", "cjs", "index.js");
const DIST_JS = join(PKG_ROOT, "dist", "index.js");
const LOGO_PNG = join(PKG_ROOT, "images", "logo.png");
const STAGE_DIR = join(PKG_ROOT, "build", "stage");
const EXT_CONFIG = JSON.parse(readFileSync(join(PKG_ROOT, "extension.json"), "utf8"));
const EEXT_PATH = join(
  PKG_ROOT,
  "build",
  "dist",
  `${EXT_CONFIG.name}_v${EXT_CONFIG.version}.eext`,
);

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function blendPixel(buf, offset, r, g, b, a) {
  if (a <= 0) return;
  const alpha = Math.min(1, a);
  const inv = 1 - alpha;
  buf[offset] = Math.round(buf[offset] * inv + r * alpha);
  buf[offset + 1] = Math.round(buf[offset + 1] * inv + g * alpha);
  buf[offset + 2] = Math.round(buf[offset + 2] * inv + b * alpha);
  buf[offset + 3] = 255;
}

function roundedRectSdf(px, py, cx, cy, hw, hh, radius) {
  const qx = Math.abs(px - cx) - hw + radius;
  const qy = Math.abs(py - cy) - hh + radius;
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0) -
    radius
  );
}

function generateLogoPng(size = 512) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const s = size / 512;

  // 4 symmetrical pin centers along each side (exact mirror around 256)
  const pinCenters = [166, 226, 286, 346];
  const pinHalfW = 14;
  const pinOuter = 432;
  const pinInner = 372;
  const leftCx = 512 - (pinInner + pinOuter) / 2;
  const rightCx = (pinInner + pinOuter) / 2;
  const pinLenHalf = (pinOuter - pinInner) / 2;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0;
    const ny = (y + 0.5) / s;
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      const nx = (x + 0.5) / s;

      // Subtle dark-slate gradient background (#0F172A -> #18181B)
      const grad = (nx + ny) / 1024;
      raw[px] = Math.round(15 + grad * 14);
      raw[px + 1] = Math.round(23 + grad * 10);
      raw[px + 2] = Math.round(42 - grad * 8);
      raw[px + 3] = 255;

      // Subtle emerald glow behind chip
      const distCenter = Math.hypot(nx - 256, ny - 256);
      if (distCenter < 230) {
        const glow = Math.pow(1 - distCenter / 230, 2) * 0.22;
        blendPixel(raw, px, 16, 185, 129, glow);
      }

      // Outer subtle border frame
      const frameSdf = roundedRectSdf(nx, ny, 256, 256, 226, 226, 56);
      if (Math.abs(frameSdf) < 3) {
        const edgeA = Math.max(0, 1 - Math.abs(frameSdf) / 3) * 0.35;
        blendPixel(raw, px, 52, 211, 153, edgeA);
      }

      // Symmetrical metallic IC pins (4 per side)
      for (const pc of pinCenters) {
        const sdfL = roundedRectSdf(nx, ny, leftCx, pc, pinLenHalf, pinHalfW, 6);
        const sdfR = roundedRectSdf(nx, ny, rightCx, pc, pinLenHalf, pinHalfW, 6);
        const sdfT = roundedRectSdf(nx, ny, pc, leftCx, pinHalfW, pinLenHalf, 6);
        const sdfB = roundedRectSdf(nx, ny, pc, rightCx, pinHalfW, pinLenHalf, 6);
        const pinSdf = Math.min(sdfL, sdfR, sdfT, sdfB);
        if (pinSdf < 1.5) {
          const a = Math.max(0, Math.min(1, 0.75 - pinSdf * 0.6));
          blendPixel(raw, px, 226, 232, 240, a);
        }
      }

      // Chip outer body (rounded square, clean white-silver)
      const bodySdf = roundedRectSdf(nx, ny, 256, 256, 126, 126, 28);
      if (bodySdf < 1.5) {
        const a = Math.max(0, Math.min(1, 0.75 - bodySdf * 0.6));
        blendPixel(raw, px, 248, 250, 252, a);
      }

      // Inner dark bezel ring inside chip body
      const bezelSdf = roundedRectSdf(nx, ny, 256, 256, 98, 98, 20);
      if (bezelSdf < 1.5) {
        const a = Math.max(0, Math.min(1, 0.75 - bezelSdf * 0.6));
        blendPixel(raw, px, 15, 23, 42, a);
      }

      // Emerald ECO core square with subtle diagonal highlight
      const coreSdf = roundedRectSdf(nx, ny, 256, 256, 80, 80, 16);
      if (coreSdf < 1.5) {
        const a = Math.max(0, Math.min(1, 0.75 - coreSdf * 0.6));
        const hi = Math.max(0, 1 - (nx + ny - 352) / 320);
        blendPixel(
          raw,
          px,
          Math.round(16 + hi * 36),
          Math.round(185 + hi * 35),
          Math.round(129 + hi * 34),
          a,
        );
      }

      // Crisp white checkmark / ECO loop glyph inside core
      // Segment 1: (216, 258) -> (246, 288)
      const t1 = Math.max(0, Math.min(1, ((nx - 216) * 30 + (ny - 258) * 30) / 1800));
      const d1 = Math.hypot(nx - (216 + 30 * t1), ny - (258 + 30 * t1));
      // Segment 2: (246, 288) -> (300, 226)
      const t2 = Math.max(0, Math.min(1, ((nx - 246) * 54 + (ny - 288) * -62) / (54 * 54 + 62 * 62)));
      const d2 = Math.hypot(nx - (246 + 54 * t2), ny - (288 - 62 * t2));
      const checkDist = Math.min(d1, d2) - 12;
      if (checkDist < 1.5) {
        const a = Math.max(0, Math.min(1, 0.75 - checkDist * 0.6));
        blendPixel(raw, px, 255, 255, 255, a);
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", deflateSync(raw)),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function main() {
  if (!existsSync(CJS_ENTRY)) {
    throw new Error(`Missing compiled CJS entry: ${CJS_ENTRY}`);
  }
  const cjsBody = readFileSync(CJS_ENTRY, "utf8");

  const iife = [
    `var edaEsbuildExportName = (() => {`,
    `  var exports = {};`,
    `  var module = { exports };`,
    cjsBody
      .split("\n")
      .map((line) => `  ${line}`)
      .join("\n"),
    `  return module.exports;`,
    `})();`,
    "",
  ].join("\n");

  mkdirSync(dirname(DIST_JS), { recursive: true });
  writeFileSync(DIST_JS, iife, "utf8");

  mkdirSync(dirname(LOGO_PNG), { recursive: true });
  writeFileSync(LOGO_PNG, generateLogoPng(512));

  rmSync(STAGE_DIR, { recursive: true, force: true });
  mkdirSync(STAGE_DIR, { recursive: true });

  // Place root manifest & docs first, then subdirectories (matching official pro-api-sdk archive order)
  const distFiles = [
    "CHANGELOG.md",
    "extension.json",
    "LICENSE",
    "README.md",
    "dist/index.js",
    "iframe/index.html",
    "images/logo.png",
  ];
  for (const rel of distFiles) {
    const src = join(PKG_ROOT, rel);
    const dst = join(STAGE_DIR, rel);
    mkdirSync(dirname(dst), { recursive: true });
    cpSync(src, dst);
  }

  mkdirSync(dirname(EEXT_PATH), { recursive: true });
  rmSync(EEXT_PATH, { force: true });
  execFileSync(
    "/usr/bin/zip",
    [
      "-9",
      "-q",
      EEXT_PATH,
      "CHANGELOG.md",
      "extension.json",
      "LICENSE",
      "README.md",
      "dist",
      "dist/index.js",
      "iframe",
      "iframe/index.html",
      "images",
      "images/logo.png",
    ],
    { cwd: STAGE_DIR },
  );

  console.log(`Packaged JLCEDA Pro extension: ${EEXT_PATH}`);
}

main();
