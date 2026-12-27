import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { DEFAULT_SQUARE_LOGO_SRC } from "@/lib/brand-assets";

interface DecodedPng {
  width: number;
  height: number;
  colorType: number;
  bitDepth: number;
  channels: number;
  pixelAt: (x: number, y: number) => number[];
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(filePath: string): DecodedPng {
  const buf = readFileSync(filePath);
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < signature.length; i += 1) {
    if (buf[i] !== signature[i]) {
      throw new Error(`Invalid PNG signature in ${filePath}`);
    }
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks: Buffer[] = [];

  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const data = buf.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8] ?? 0;
      colorType = data[9] ?? 0;
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      break;
    }
  }

  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (bitDepth !== 8 || channels === 0) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth}, colorType=${colorType}`);
  }

  const raw = inflateSync(Buffer.concat(idatChunks));
  const stride = width * channels;
  const pixels = new Uint8Array(height * stride);

  let src = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[src++] ?? 0;
    const rowStart = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const value = raw[src++] ?? 0;
      const left = x >= channels ? (pixels[rowStart + x - channels] ?? 0) : 0;
      const up = y > 0 ? (pixels[rowStart - stride + x] ?? 0) : 0;
      const upLeft = y > 0 && x >= channels ? (pixels[rowStart - stride + x - channels] ?? 0) : 0;

      let recon = value;
      if (filter === 1) recon = (value + left) & 0xff;
      else if (filter === 2) recon = (value + up) & 0xff;
      else if (filter === 3) recon = (value + Math.floor((left + up) / 2)) & 0xff;
      else if (filter === 4) recon = (value + paethPredictor(left, up, upLeft)) & 0xff;

      pixels[rowStart + x] = recon;
    }
  }

  return {
    width,
    height,
    colorType,
    bitDepth,
    channels,
    pixelAt: (x, y) => {
      const idx = (y * width + x) * channels;
      return Array.from(pixels.subarray(idx, idx + channels));
    },
  };
}

describe("brand assets (ABS-24)", () => {
  const root = resolve(process.cwd());

  it("replaces the JPG square emblem with a transparent square PNG", () => {
    const pngPath = resolve(root, "public/brand/logo-smp-1-dawe-square.png");
    const jpgPath = resolve(root, "public/brand/logo-smp-1-dawe-square.jpg");

    expect(DEFAULT_SQUARE_LOGO_SRC).toBe("/brand/logo-smp-1-dawe-square.png");
    expect(existsSync(pngPath)).toBe(true);
    expect(existsSync(jpgPath)).toBe(false);

    const png = decodePng(pngPath);
    expect(png.width).toBe(png.height);
    expect(png.channels).toBe(4);
    expect(png.pixelAt(0, 0)[3]).toBe(0);
    expect(png.pixelAt(png.width - 1, 0)[3]).toBe(0);
    expect(png.pixelAt(0, png.height - 1)[3]).toBe(0);
    expect(png.pixelAt(png.width - 1, png.height - 1)[3]).toBe(0);
    expect(png.pixelAt(Math.floor(png.width / 2), Math.floor(png.height / 2))[3]).toBeGreaterThan(
      200,
    );
  });

  it("keeps favicon transparent and apple-touch-icon on solid white", () => {
    const favicon = decodePng(resolve(root, "public/favicon.png"));
    expect(favicon.width).toBe(favicon.height);
    expect(favicon.channels).toBe(4);
    expect(favicon.pixelAt(0, 0)[3]).toBe(0);
    expect(favicon.pixelAt(favicon.width - 1, 0)[3]).toBe(0);
    expect(favicon.pixelAt(0, favicon.height - 1)[3]).toBe(0);
    expect(favicon.pixelAt(favicon.width - 1, favicon.height - 1)[3]).toBe(0);

    const appleIcon = decodePng(resolve(root, "public/apple-touch-icon.png"));
    expect(appleIcon.width).toBe(180);
    expect(appleIcon.height).toBe(180);
    expect(appleIcon.pixelAt(0, 0).slice(0, 3)).toEqual([255, 255, 255]);
    expect(appleIcon.pixelAt(179, 0).slice(0, 3)).toEqual([255, 255, 255]);
    expect(appleIcon.pixelAt(0, 179).slice(0, 3)).toEqual([255, 255, 255]);
    expect(appleIcon.pixelAt(179, 179).slice(0, 3)).toEqual([255, 255, 255]);
  });
});
