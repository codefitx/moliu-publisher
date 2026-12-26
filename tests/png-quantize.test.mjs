import test from "node:test";
import assert from "node:assert/strict";
import { unzlibSync } from "fflate";
import { analyzeImagePixels, encodeQuantizedPng } from "../src/core/png-quantize.ts";

function decodeIndexedPngPixel(chunks, x, y) {
  const ihdr = chunks.find((c) => c.type === "IHDR");
  const plte = chunks.find((c) => c.type === "PLTE");
  const trns = chunks.find((c) => c.type === "tRNS");
  const idat = chunks.find((c) => c.type === "IDAT");
  const width = new DataView(ihdr.data.buffer, ihdr.data.byteOffset, ihdr.data.byteLength).getUint32(0, false);
  const raw = unzlibSync(idat.data);
  const rowOffset = y * (width + 1);
  assert.equal(raw[rowOffset], 0); // Filter 0 (None)
  const idx = raw[rowOffset + 1 + x];
  const r = plte.data[idx * 3];
  const g = plte.data[idx * 3 + 1];
  const b = plte.data[idx * 3 + 2];
  const a = trns && idx < trns.data.byteLength ? trns.data[idx] : 255;
  return [r, g, b, a];
}

function parseChunks(png) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks = [];
  let offset = 8;
  while (offset + 8 <= png.byteLength) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(png[offset + 4], png[offset + 5], png[offset + 6], png[offset + 7]);
    const data = png.subarray(offset + 8, offset + 8 + length);
    chunks.push({ type, data });
    offset += 12 + length;
  }
  return chunks;
}

test("analyzeImagePixels detects flat UI graphic vs noisy photo and alpha channel", () => {
  const w = 40, h = 40;
  const ui = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const isStripe = i % w < 4;
    ui[i * 4] = isStripe ? 20 : 255;
    ui[i * 4 + 1] = isStripe ? 80 : 255;
    ui[i * 4 + 2] = isStripe ? 200 : 255;
    ui[i * 4 + 3] = 255;
  }
  const uiAnalysis = analyzeImagePixels(ui, w, h);
  assert.equal(uiAnalysis.hasAlpha, false);
  assert.equal(uiAnalysis.exactColors, 2);
  assert.equal(uiAnalysis.isGraphic, true);

  const photo = new Uint8ClampedArray(w * h * 4);
  let seed = 42;
  const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 16) & 0xff; };
  for (let i = 0; i < w * h; i += 1) {
    photo[i * 4] = next();
    photo[i * 4 + 1] = next();
    photo[i * 4 + 2] = next();
    photo[i * 4 + 3] = 255;
  }
  const photoAnalysis = analyzeImagePixels(photo, w, h);
  assert.equal(photoAnalysis.hasAlpha, false);
  assert.equal(photoAnalysis.exactColors, null);
  assert.equal(photoAnalysis.isGraphic, false);

  ui[3] = 0;
  assert.equal(analyzeImagePixels(ui, w, h).hasAlpha, true);
});

test("encodeQuantizedPng produces valid lossless indexed PNG-8 with tRNS for transparent palette", () => {
  const w = 16, h = 16;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      if (x < 4) {
        rgba[i] = 0; rgba[i + 1] = 0; rgba[i + 2] = 0; rgba[i + 3] = 0;
      } else if (x < 10) {
        rgba[i] = 30; rgba[i + 1] = 100; rgba[i + 2] = 200; rgba[i + 3] = 255;
      } else {
        rgba[i] = 255; rgba[i + 1] = 255; rgba[i + 2] = 255; rgba[i + 3] = 255;
      }
    }
  }
  const png = encodeQuantizedPng(rgba, w, h, 256);
  const chunks = parseChunks(png);
  const ihdr = chunks.find((c) => c.type === "IHDR");
  const plte = chunks.find((c) => c.type === "PLTE");
  const trns = chunks.find((c) => c.type === "tRNS");
  assert.ok(ihdr && plte && trns);
  assert.equal(ihdr.data[8], 8); // bit depth
  assert.equal(ihdr.data[9], 3); // color type indexed
  assert.equal(plte.data.byteLength, 3 * 3);
  assert.equal(chunks.at(-1)?.type, "IEND");
});

test("encodeQuantizedPng quantizes >256 colors via median-cut into a valid <=256 palette without tRNS for opaque image", () => {
  const w = 32, h = 32;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      rgba[i] = (x * 8) & 0xff;
      rgba[i + 1] = (y * 8) & 0xff;
      rgba[i + 2] = ((x + y) * 4) & 0xff;
      rgba[i + 3] = 255;
    }
  }
  const png = encodeQuantizedPng(rgba, w, h, 64);
  const chunks = parseChunks(png);
  const plte = chunks.find((c) => c.type === "PLTE");
  const trns = chunks.find((c) => c.type === "tRNS");
  assert.ok(plte);
  assert.equal(trns, undefined);
  assert.ok(plte.data.byteLength <= 64 * 3);
  assert.equal(plte.data.byteLength % 3, 0);
});

test("encodeQuantizedPng keeps tRNS minimal by placing translucent entries first and isolates opaque white from translucent corner pixels", () => {
  // Build a >256-color image where top-left pixel is near-white translucent (249,249,249,242),
  // most of the canvas is pure opaque white (255,255,255,255), and a strip has #f8f8f8 + color ramp.
  const w = 32, h = 24;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      if (y === 0 && x === 0) {
        rgba[i] = 249; rgba[i + 1] = 249; rgba[i + 2] = 249; rgba[i + 3] = 242;
      } else if (y < 10) {
        rgba[i] = 255; rgba[i + 1] = 255; rgba[i + 2] = 255; rgba[i + 3] = 255;
      } else if (y < 12) {
        rgba[i] = 248; rgba[i + 1] = 248; rgba[i + 2] = 248; rgba[i + 3] = 255;
      } else {
        rgba[i] = (x * 8) & 0xff;
        rgba[i + 1] = ((y - 12) * 20) & 0xff;
        rgba[i + 2] = ((x + y) * 7) & 0xff;
        rgba[i + 3] = 255;
      }
    }
  }
  const png = encodeQuantizedPng(rgba, w, h, 128);
  const chunks = parseChunks(png);
  const plte = chunks.find((c) => c.type === "PLTE");
  const trns = chunks.find((c) => c.type === "tRNS");
  assert.ok(plte && trns);
  // Only the translucent entry should be in tRNS (placed at index 0), never opaque entries.
  assert.equal(trns.data.byteLength, 1);
  assert.ok(trns.data[0] < 255);
  // Confirm #ffffff and #f8f8f8 decode pixel-for-pixel as exact opaque entries.
  assert.deepEqual(decodeIndexedPngPixel(chunks, 5, 5), [255, 255, 255, 255]);
  assert.deepEqual(decodeIndexedPngPixel(chunks, 5, 10), [248, 248, 248, 255]);
});

test("encodeQuantizedPng splits cleanly on alpha boundary so opaque pixels stay strictly opaque", () => {
  const w = 32, h = 24;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      if (y === 0 && x < 4) {
        rgba[i] = 120; rgba[i + 1] = 120; rgba[i + 2] = 120; rgba[i + 3] = 180 + x * 10;
      } else if (y === 0 && x < 6) {
        rgba[i] = 0; rgba[i + 1] = 0; rgba[i + 2] = 0; rgba[i + 3] = 0;
      } else {
        rgba[i] = (x * 8) & 0xff;
        rgba[i + 1] = (y * 10) & 0xff;
        rgba[i + 2] = ((x * 3 + y * 5) * 4) & 0xff;
        rgba[i + 3] = 255;
      }
    }
  }
  const png = encodeQuantizedPng(rgba, w, h, 32);
  const chunks = parseChunks(png);
  for (let y = 1; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const pixel = decodeIndexedPngPixel(chunks, x, y);
      assert.equal(pixel[3], 255, `opaque pixel (${x},${y}) became translucent: ${pixel.join(",")}`);
    }
  }
  assert.equal(decodeIndexedPngPixel(chunks, 4, 0)[3], 0);
});

test("analyzeImagePixels samples odd columns on large even-width images and marks exactColors null when subsampled", () => {
  const w = 512, h = 512; // > 250_000 pixels, even width
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    rgba[i * 4] = 255;
    rgba[i * 4 + 1] = 255;
    rgba[i * 4 + 2] = 255;
    rgba[i * 4 + 3] = 255;
  }
  // Place translucent edge pixel exclusively in the rightmost odd column on an odd row (y=1, x=511).
  const target = (1 * w + (w - 1)) * 4;
  rgba[target + 3] = 120;
  const analysis = analyzeImagePixels(rgba, w, h);
  assert.equal(analysis.hasAlpha, true);
  assert.equal(analysis.exactColors, null);
  assert.equal(analysis.isGraphic, true);
});
