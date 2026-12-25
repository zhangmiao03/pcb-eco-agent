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

function generateLogoPng(size = 256) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const s = size / 64;
  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0;
    const ny = y / s;
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      const nx = x / s;
      const inChip = nx >= 16 && nx <= 47 && ny >= 16 && ny <= 47;
      const onSidePin =
        ((nx >= 9 && nx < 16) || (nx > 47 && nx <= 54)) && ny >= 20 && ny <= 44 && Math.floor(ny) % 6 < 3;
      const onVertPin =
        ((ny >= 9 && ny < 16) || (ny > 47 && ny <= 54)) && nx >= 20 && nx <= 44 && Math.floor(nx) % 6 < 3;
      const inCore = nx >= 24 && nx <= 39 && ny >= 24 && ny <= 39;

      if (inCore) {
        raw[px] = 16;
        raw[px + 1] = 185;
        raw[px + 2] = 129;
        raw[px + 3] = 255;
      } else if (inChip || onSidePin || onVertPin) {
        raw[px] = 244;
        raw[px + 1] = 244;
        raw[px + 2] = 245;
        raw[px + 3] = 255;
      } else {
        raw[px] = 24;
        raw[px + 1] = 24;
        raw[px + 2] = 27;
        raw[px + 3] = 255;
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
  writeFileSync(LOGO_PNG, generateLogoPng(256));

  rmSync(STAGE_DIR, { recursive: true, force: true });
  mkdirSync(STAGE_DIR, { recursive: true });

  const distFiles = [
    "extension.json",
    "dist/index.js",
    "iframe/index.html",
    "images/logo.png",
    "README.md",
    "CHANGELOG.md",
    "LICENSE",
  ];
  for (const rel of distFiles) {
    const src = join(PKG_ROOT, rel);
    const dst = join(STAGE_DIR, rel);
    mkdirSync(dirname(dst), { recursive: true });
    cpSync(src, dst);
  }

  mkdirSync(dirname(EEXT_PATH), { recursive: true });
  rmSync(EEXT_PATH, { force: true });
  execFileSync("/usr/bin/zip", ["-r", "-9", "-q", EEXT_PATH, "."], {
    cwd: STAGE_DIR,
  });

  console.log(`Packaged JLCEDA Pro extension: ${EEXT_PATH}`);
}

main();
