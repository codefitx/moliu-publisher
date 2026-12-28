import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { isAnimatedGif, isIndexedPng, optimizeImage, readImageDimensions } from "../src/core/image-optimize.ts";

const previousBitmap = globalThis.createImageBitmap;
const previousCreateEl = globalThis.createEl;
afterEach(() => {
  globalThis.createImageBitmap = previousBitmap;
  globalThis.createEl = previousCreateEl;
});

function makePngHeader(width, height, totalSize = 64, colorType = 6) {
  const bytes = new Uint8Array(Math.max(totalSize, 26));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  bytes[24] = 8;
  bytes[25] = colorType;
  return bytes;
}

function makeJpegHeader(width, height, totalSize = 64) {
  const bytes = new Uint8Array(Math.max(totalSize, 20));
  bytes.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08], 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(7, height, false);
  view.setUint16(9, width, false);
  return bytes;
}

function makeGif(frameCount, width = 10, height = 10) {
  const parts = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, width & 0xff, width >> 8, height & 0xff, height >> 8, 0x00, 0x00, 0x00];
  for (let i = 0; i < frameCount; i += 1) {
    parts.push(0x2c, 0, 0, 0, 0, width & 0xff, width >> 8, height & 0xff, height >> 8, 0x00, 0x02, 0x01, 0x00, 0x00);
  }
  parts.push(0x3b);
  return new Uint8Array(parts);
}

test("readImageDimensions parses PNG, JPEG, and GIF headers", () => {
  assert.deepEqual(readImageDimensions(makePngHeader(1376, 768), "image/png"), { width: 1376, height: 768 });
  assert.deepEqual(readImageDimensions(makeJpegHeader(1440, 1080), "image/jpeg"), { width: 1440, height: 1080 });
  assert.deepEqual(readImageDimensions(makeGif(1, 640, 360), "image/gif"), { width: 640, height: 360 });
});

test("isAnimatedGif distinguishes single-frame from multi-frame GIF", () => {
  assert.equal(isAnimatedGif(makeGif(1)), false);
  assert.equal(isAnimatedGif(makeGif(2)), true);
  assert.equal(isAnimatedGif(makePngHeader(10, 10)), false);
});

test("already-optimal images pass through with zero re-encoding", async () => {
  let decoded = false;
  globalThis.createImageBitmap = async () => { decoded = true; return { width: 1376, height: 768, close() {} }; };
  const jpg = makeJpegHeader(1376, 768, 575 * 1024);
  const res = await optimizeImage(jpg, "image/jpeg", { preset: "wechat-hd" });
  assert.equal(decoded, false);
  assert.equal(res.transformed, false);
  assert.equal(res.skippedReason, "optimal");
  assert.equal(res.bytes, jpg);
});

test("animated GIFs pass through when allowAnimatedGif is true, and convert when forced for WeChat", async () => {
  const gif = makeGif(2, 320, 240);
  const preserved = await optimizeImage(gif, "image/gif", { preset: "wechat-hd", allowAnimatedGif: true });
  assert.equal(preserved.transformed, false);
  assert.equal(preserved.skippedReason, "animated-gif");

  globalThis.createImageBitmap = async () => ({ width: 320, height: 240, close() {} });
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({ drawImage() {}, clearRect() {}, fillRect() {}, fillStyle: "" }),
    toBlob(resolve, mime) { resolve(new Blob([new Uint8Array([1, 2, 3, 4])], { type: mime })); },
  });
  const forced = await optimizeImage(gif, "image/gif", { preset: "wechat-hd", forceWechatFormat: true });
  assert.equal(forced.transformed, true);
  assert.equal(forced.mime, "image/png");
});

test("oversized wide PNG screenshot is capped to 1440px and quantized to crisp PNG-8", async () => {
  const widths = [];
  const raw = makePngHeader(2880, 1440, 1500 * 1024);
  globalThis.createImageBitmap = async () => ({ width: 2880, height: 1440, close() {} });
  globalThis.createEl = () => {
    const canvas = { width: 0, height: 0 };
    return {
      get width() { return canvas.width; },
      set width(v) { canvas.width = v; },
      get height() { return canvas.height; },
      set height(v) { canvas.height = v; },
      getContext: () => ({
        imageSmoothingEnabled: true,
        imageSmoothingQuality: "high",
        drawImage() { widths.push(canvas.width); },
        clearRect() {},
        fillRect() {},
        fillStyle: "",
        getImageData: (_x, _y, w, h) => {
          const data = new Uint8ClampedArray(w * h * 4);
          data.fill(255); // flat white UI canvas
          return { data };
        },
      }),
      toBlob(resolve, mime) {
        resolve(new Blob([new Uint8Array(800 * 1024)], { type: mime }));
      },
    };
  };
  const result = await optimizeImage(raw, "image/png", { preset: "wechat-hd" });
  assert.equal(result.transformed, true);
  assert.equal(result.mime, "image/png");
  assert.equal(result.width, 1440);
  assert.equal(result.height, 720);
  assert.ok(result.optimizedBytes < result.originalBytes);
  assert.ok(widths.every((w) => w <= 1440));
});

test("monotonic guard keeps original bytes when re-encoding produces a larger file", async () => {
  const raw = makeJpegHeader(2000, 1000, 100 * 1024);
  globalThis.createImageBitmap = async () => ({ width: 2000, height: 1000, close() {} });
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      drawImage() {},
      clearRect() {},
      fillRect() {},
      fillStyle: "",
    }),
    toBlob(resolve, mime) {
      resolve(new Blob([new Uint8Array(300 * 1024)], { type: mime }));
    },
  });
  const result = await optimizeImage(raw, "image/jpeg", { preset: "wechat-hd" });
  assert.equal(result.transformed, false);
  assert.equal(result.skippedReason, "not-smaller");
  assert.equal(result.bytes, raw);
});

test("PNG-32 screenshots optimize above 200 KB while indexed PNG-8 skips below 750 KB", async () => {
  const indexed = makePngHeader(1200, 700, 400 * 1024, 3);
  const rgba32 = makePngHeader(1200, 700, 400 * 1024, 6);
  assert.equal(isIndexedPng(indexed), true);
  assert.equal(isIndexedPng(rgba32), false);

  let decodeCount = 0;
  globalThis.createImageBitmap = async () => { decodeCount += 1; return { width: 1200, height: 700, close() {} }; };
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      drawImage() {},
      clearRect() {},
      fillRect() {},
      fillStyle: "",
      getImageData: (_x, _y, w, h) => {
        const data = new Uint8ClampedArray(w * h * 4);
        data.fill(255);
        return { data };
      },
    }),
    toBlob(resolve, mime) {
      resolve(new Blob([new Uint8Array(300 * 1024)], { type: mime }));
    },
  });

  const indexedRes = await optimizeImage(indexed, "image/png", { preset: "wechat-hd" });
  assert.equal(indexedRes.skippedReason, "optimal");
  assert.equal(decodeCount, 0);

  const rgbaRes = await optimizeImage(rgba32, "image/png", { preset: "wechat-hd" });
  assert.equal(rgbaRes.transformed, true);
  assert.equal(rgbaRes.mime, "image/png");
  assert.equal(decodeCount, 1);
  assert.ok(rgbaRes.optimizedBytes < rgbaRes.originalBytes);
});

test("opaque WebP UI graphic routes to PNG-8 instead of blurry JPEG", async () => {
  const webp = new Uint8Array(500 * 1024);
  webp.set([0x52, 0x49, 0x46, 0x46], 0);
  webp.set([0x57, 0x45, 0x42, 0x50], 8);
  const blobMimes = [];
  globalThis.createImageBitmap = async () => ({ width: 800, height: 600, close() {} });
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      drawImage() {},
      clearRect() {},
      fillRect() {},
      fillStyle: "",
      getImageData: (_x, _y, w, h) => {
        const data = new Uint8ClampedArray(w * h * 4);
        data.fill(255);
        return { data };
      },
    }),
    toBlob(resolve, mime) {
      blobMimes.push(mime);
      resolve(new Blob([new Uint8Array(100 * 1024)], { type: mime }));
    },
  });
  const res = await optimizeImage(webp, "image/webp", { preset: "wechat-hd" });
  assert.equal(res.transformed, true);
  assert.equal(res.mime, "image/png");
  assert.equal(blobMimes.includes("image/jpeg"), false);
});

test("oversized opaque PNG exceeding maxBytes tries full-resolution JPEG before downscaling PNG", async () => {
  const raw = makePngHeader(1400, 900, 2 * 1024 * 1024, 6);
  const jpegSizes = [];
  globalThis.createImageBitmap = async () => ({ width: 1400, height: 900, close() {} });
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      drawImage() {},
      clearRect() {},
      fillRect() {},
      fillStyle: "",
      // No getImageData so PNG falls back to canvas.toBlob (simulating large opaque photo PNG)
    }),
    toBlob(resolve, mime) {
      if (mime === "image/png") {
        resolve(new Blob([new Uint8Array(1200 * 1024)], { type: mime }));
      } else {
        jpegSizes.push(this.width);
        resolve(new Blob([new Uint8Array(300 * 1024)], { type: mime }));
      }
    },
  });
  const res = await optimizeImage(raw, "image/png", { preset: "wechat-hd", maxBytes: 1024 * 1024 });
  assert.equal(res.transformed, true);
  assert.equal(res.mime, "image/jpeg");
  assert.equal(res.width, 1400);
  assert.deepEqual(jpegSizes, [1400]);
});

test("sub-MB maxBytes reports limit in KB instead of rounding to 0 MB", async () => {
  const raw = makePngHeader(800, 600, 500 * 1024, 6);
  globalThis.createImageBitmap = undefined;
  await assert.rejects(
    () => optimizeImage(raw, "image/png", { preset: "wechat-hd", maxBytes: 400 * 1024 }),
    /400 KB/,
  );
});

test("readImageDimensions parses compact 25-byte lossless VP8L WebP headers", () => {
  const webp = new Uint8Array(25);
  webp.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  webp.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  webp.set([0x56, 0x50, 0x38, 0x4c], 12); // VP8L
  webp[20] = 0x2f;
  const widthMinus1 = 319;
  const heightMinus1 = 179;
  const bits = widthMinus1 | (heightMinus1 << 14);
  new DataView(webp.buffer).setUint32(21, bits, true);
  assert.deepEqual(readImageDimensions(webp, "image/webp"), { width: 320, height: 180 });
});

test("oversized transparent PNG tries 0.55x PNG before falling back to white-matted JPEG", async () => {
  const raw = makePngHeader(1400, 900, 2 * 1024 * 1024, 6);
  const blobMimes = [];
  let imageDataCalls = 0;
  globalThis.createImageBitmap = async () => ({ width: 1400, height: 900, close() {} });
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      drawImage() {},
      clearRect() {},
      fillRect() {},
      fillStyle: "",
      getImageData: (_x, _y, w, h) => {
        imageDataCalls += 1;
        // Return alpha pixel for initial analyzeImagePixels, then throw during encodeQuantizedPng
        // (p=3 is untouched by checkerboard and sampleStep=21 neighbor sampling) so encodePngAt uses canvas.toBlob sizes.
        if (imageDataCalls > 1) throw new Error("force canvas png fallback");
        const data = new Uint8ClampedArray(w * h * 4);
        data.fill(255);
        data[3] = 0;
        // Seed >256 colors on sampled even columns so analyzeImagePixels exits early (fast Proxy).
        for (let k = 1; k <= 260; k += 1) {
          const i = k * 2 * 4;
          data[i] = k & 0xff;
          data[i + 1] = (k >> 8) & 0xff;
        }
        return {
          data: new Proxy(data, {
            get(target, prop) {
              if (prop === "12") throw new Error("force canvas png fallback");
              const value = target[prop];
              return typeof value === "function" ? value.bind(target) : value;
            },
          }),
        };
      },
    }),
    toBlob(resolve, mime) {
      blobMimes.push(`${mime}:${this.width}`);
      if (mime === "image/png") {
        // Too big at 1400, 1190 (0.85x), 980 (0.7x); fits under 1 MB at 770 (0.55x)
        const size = this.width <= 800 ? 600 * 1024 : 1200 * 1024;
        resolve(new Blob([new Uint8Array(size)], { type: mime }));
      } else {
        resolve(new Blob([new Uint8Array(200 * 1024)], { type: mime }));
      }
    },
  });
  const res = await optimizeImage(raw, "image/png", { preset: "wechat-hd", maxBytes: 1024 * 1024 });
  assert.equal(res.transformed, true);
  assert.equal(res.mime, "image/png");
  assert.equal(res.width, 770);
  assert.equal(blobMimes.some((entry) => entry.startsWith("image/jpeg")), false);
});

test("oversized opaque PNG reuses full-resolution JPEG candidate without encoding scale=1 JPEG twice", async () => {
  const raw = makePngHeader(1400, 900, 2 * 1024 * 1024, 6);
  const jpegSizes = [];
  globalThis.createImageBitmap = async () => ({ width: 1400, height: 900, close() {} });
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      drawImage() {},
      clearRect() {},
      fillRect() {},
      fillStyle: "",
    }),
    toBlob(resolve, mime) {
      if (mime === "image/png") {
        resolve(new Blob([new Uint8Array(1200 * 1024)], { type: mime }));
      } else {
        jpegSizes.push(this.width);
        // Fits under 1 MB, but >= 0.55 * 1200 KB (660 KB) so initial guard does not accept immediately.
        resolve(new Blob([new Uint8Array(800 * 1024)], { type: mime }));
      }
    },
  });
  const res = await optimizeImage(raw, "image/png", { preset: "wechat-hd", maxBytes: 1024 * 1024 });
  assert.equal(res.transformed, true);
  assert.equal(res.mime, "image/jpeg");
  assert.equal(res.width, 1400);
  assert.deepEqual(jpegSizes, [1400]);
});

test("first PNG encode reuses initial resized pixels without duplicate drawImage or getImageData", async () => {
  let drawCalls = 0;
  let imageDataCalls = 0;
  const raw = makePngHeader(2880, 1440, 1500 * 1024);
  globalThis.createImageBitmap = async () => ({ width: 2880, height: 1440, close() {} });
  globalThis.createEl = () => {
    const canvas = { width: 0, height: 0 };
    return {
      get width() { return canvas.width; },
      set width(v) { canvas.width = v; },
      get height() { return canvas.height; },
      set height(v) { canvas.height = v; },
      getContext: () => ({
        imageSmoothingEnabled: true,
        imageSmoothingQuality: "high",
        drawImage() { drawCalls += 1; },
        clearRect() {},
        fillRect() {},
        fillStyle: "",
        getImageData: (_x, _y, w, h) => {
          imageDataCalls += 1;
          const data = new Uint8ClampedArray(w * h * 4);
          data.fill(255);
          return { data };
        },
      }),
      toBlob(resolve, mime) {
        resolve(new Blob([new Uint8Array(800 * 1024)], { type: mime }));
      },
    };
  };
  const result = await optimizeImage(raw, "image/png", { preset: "wechat-hd" });
  assert.equal(result.transformed, true);
  assert.equal(result.mime, "image/png");
  assert.equal(result.width, 1440);
  assert.equal(drawCalls, 1);
  assert.equal(imageDataCalls, 1);
});

test("JPEG optimization skips redundant pre-draw and pixel readback", async () => {
  let drawCalls = 0;
  let imageDataCalls = 0;
  const raw = makeJpegHeader(2000, 1000, 900 * 1024);
  globalThis.createImageBitmap = async () => ({ width: 2000, height: 1000, close() {} });
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      drawImage() { drawCalls += 1; },
      clearRect() {},
      fillRect() {},
      fillStyle: "",
      getImageData() { imageDataCalls += 1; return { data: new Uint8ClampedArray(4) }; },
    }),
    toBlob(resolve, mime) {
      resolve(new Blob([new Uint8Array(250 * 1024)], { type: mime }));
    },
  });
  const result = await optimizeImage(raw, "image/jpeg", { preset: "wechat-hd" });
  assert.equal(result.transformed, true);
  assert.equal(result.mime, "image/jpeg");
  assert.equal(drawCalls, 1);
  assert.equal(imageDataCalls, 0);
});

test("preset off honors caller maxWidth when transcoding WebP for WeChat cover", async () => {
  const webp = new Uint8Array(200 * 1024);
  webp.set([0x52, 0x49, 0x46, 0x46], 0);
  webp.set([0x57, 0x45, 0x42, 0x50], 8);
  globalThis.createImageBitmap = async () => ({ width: 3600, height: 1800, close() {} });
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      drawImage() {},
      clearRect() {},
      fillRect() {},
      fillStyle: "",
    }),
    toBlob(resolve, mime) {
      resolve(new Blob([new Uint8Array(80 * 1024)], { type: mime }));
    },
  });
  const res = await optimizeImage(webp, "image/webp", { preset: "off", forceWechatFormat: true, maxWidth: 1800 });
  assert.equal(res.transformed, true);
  assert.equal(res.width, 1800);
  assert.equal(res.height, 900);
});

test("drawResized zeroes intermediate step canvases when a later drawImage throws", async () => {
  const canvases = [];
  let drawCount = 0;
  const raw = makeJpegHeader(6000, 3000, 2 * 1024 * 1024);
  globalThis.createImageBitmap = async () => ({ width: 6000, height: 3000, close() {} });
  globalThis.createEl = () => {
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        imageSmoothingEnabled: true,
        imageSmoothingQuality: "high",
        drawImage() {
          drawCount += 1;
          if (drawCount >= 2) throw new Error("draw boom");
        },
        clearRect() {},
        fillRect() {},
        fillStyle: "",
      }),
      toBlob(resolve, mime) {
        resolve(new Blob([new Uint8Array(100 * 1024)], { type: mime }));
      },
    };
    canvases.push(canvas);
    return canvas;
  };
  await assert.rejects(
    () => optimizeImage(raw, "image/jpeg", { preset: "wechat-hd" }),
    /draw boom/,
  );
  assert.ok(canvases.length >= 2);
  assert.ok(canvases.every((c) => c.width === 0 && c.height === 0));
});

function makeJpegWithExif(width, height, orientation, littleEndian, totalBytes = 64) {
  const bytes = new Uint8Array(Math.max(totalBytes, 64));
  const view = new DataView(bytes.buffer);
  let pos = 0;
  bytes[pos++] = 0xff; bytes[pos++] = 0xd8; // SOI
  bytes[pos++] = 0xff; bytes[pos++] = 0xe1; // APP1
  const app1PayloadLen = 6 + 8 + 2 + 12 + 4; // Exif\0\0 + TIFF header + count + 1 entry + next IFD
  view.setUint16(pos, app1PayloadLen + 2, false); pos += 2;
  bytes.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], pos); pos += 6; // Exif\0\0
  const tiff = pos;
  bytes.set(littleEndian ? [0x49, 0x49] : [0x4d, 0x4d], tiff);
  view.setUint16(tiff + 2, 42, littleEndian);
  view.setUint32(tiff + 4, 8, littleEndian);
  const ifd = tiff + 8;
  view.setUint16(ifd, 1, littleEndian);
  view.setUint16(ifd + 2, 0x0112, littleEndian); // Orientation
  view.setUint16(ifd + 4, 3, littleEndian); // SHORT
  view.setUint32(ifd + 6, 1, littleEndian); // count = 1
  view.setUint16(ifd + 10, orientation, littleEndian);
  view.setUint32(ifd + 14, 0, littleEndian);
  pos = tiff + 8 + 2 + 12 + 4;
  bytes[pos++] = 0xff; bytes[pos++] = 0xc0; // SOF0
  view.setUint16(pos, 17, false); pos += 2;
  bytes[pos++] = 8;
  view.setUint16(pos, height, false); pos += 2;
  view.setUint16(pos, width, false); pos += 2;
  return bytes;
}

test("readImageDimensions honors JPEG EXIF orientation 6 (II/MM) and optimizeImage does not skip rotated oversized JPEG", async () => {
  assert.deepEqual(readImageDimensions(makeJpegWithExif(1000, 2000, 6, true), "image/jpeg"), { width: 2000, height: 1000 });
  assert.deepEqual(readImageDimensions(makeJpegWithExif(1000, 2000, 6, false), "image/jpeg"), { width: 2000, height: 1000 });
  assert.deepEqual(readImageDimensions(makeJpegWithExif(1000, 2000, 1, true), "image/jpeg"), { width: 1000, height: 2000 });

  const rotated = makeJpegWithExif(1000, 2000, 6, true, 500 * 1024);
  let decodeCalls = 0;
  globalThis.createImageBitmap = async () => {
    decodeCalls += 1;
    // Browsers apply EXIF orientation when decoding ImageBitmap.
    return { width: 2000, height: 1000, close() {} };
  };
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      drawImage() {},
      clearRect() {},
      fillRect() {},
      fillStyle: "",
    }),
    toBlob(resolve, mime) {
      resolve(new Blob([new Uint8Array(200 * 1024)], { type: mime }));
    },
  });
  const res = await optimizeImage(rotated, "image/jpeg", { preset: "wechat-hd" });
  assert.equal(decodeCalls, 1);
  assert.equal(res.transformed, true);
  assert.equal(res.width, 1440);
});

test("readImageDimensions ignores invalid EXIF orientation 0 in first APP1 and reads orientation 6 from next APP1", () => {
  const makeExifSegment = (orientation, little = true) => {
    const segLen = 2 + 6 + 8 + 2 + 12 + 4;
    const seg = new Uint8Array(2 + segLen);
    const v = new DataView(seg.buffer);
    seg[0] = 0xff; seg[1] = 0xe1;
    v.setUint16(2, segLen, false);
    seg.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 4);
    const tiff = 10;
    seg.set(little ? [0x49, 0x49] : [0x4d, 0x4d], tiff);
    v.setUint16(tiff + 2, 42, little);
    v.setUint32(tiff + 4, 8, little);
    v.setUint16(tiff + 8, 1, little);
    v.setUint16(tiff + 10, 0x0112, little);
    v.setUint16(tiff + 12, 3, little);
    v.setUint32(tiff + 14, 1, little);
    v.setUint16(tiff + 18, orientation, little);
    return seg;
  };
  const bad = makeExifSegment(0, true);
  const good = makeExifSegment(6, false);
  const jpg = new Uint8Array(2 + bad.length + good.length + 13);
  const view = new DataView(jpg.buffer);
  let pos = 0;
  jpg[pos++] = 0xff; jpg[pos++] = 0xd8;
  jpg.set(bad, pos); pos += bad.length;
  jpg.set(good, pos); pos += good.length;
  jpg[pos++] = 0xff; jpg[pos++] = 0xc0;
  view.setUint16(pos, 11, false); pos += 2;
  jpg[pos++] = 8;
  view.setUint16(pos, 2000, false); pos += 2;
  view.setUint16(pos, 1000, false); pos += 2;
  assert.deepEqual(readImageDimensions(jpg, "image/jpeg"), { width: 2000, height: 1000 });
});

test("quantized PNG-8 that shrinks a PNG-32 skips redundant 32-bit canvas.toBlob('image/png')", async () => {
  let pngBlobCalls = 0;
  // Create a 200x200 image with >256 colors (so exactColors === null) and large flat areas (so isGraphic === true)
  const w = 200, h = 200;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      if (y < 20 && x < 20) {
        // 400 unique colors in top-left corner (> 256)
        rgba[i] = x * 12;
        rgba[i + 1] = y * 12;
        rgba[i + 2] = (x + y) * 5;
        rgba[i + 3] = 255;
      } else {
        rgba[i] = 248; rgba[i + 1] = 248; rgba[i + 2] = 248; rgba[i + 3] = 255;
      }
    }
  }
  const raw = makePngHeader(w, h, 250 * 1024, 6);
  globalThis.createImageBitmap = async () => ({ width: w, height: h, close() {} });
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      drawImage() {},
      clearRect() {},
      fillRect() {},
      fillStyle: "",
      getImageData: () => ({ data: rgba }),
    }),
    toBlob(resolve, mime) {
      if (mime === "image/png") pngBlobCalls += 1;
      resolve(new Blob([new Uint8Array(240 * 1024)], { type: mime }));
    },
  });
  const res = await optimizeImage(raw, "image/png", { preset: "wechat-hd" });
  assert.equal(res.transformed, true);
  assert.equal(res.mime, "image/png");
  assert.equal(pngBlobCalls, 0);
});

test("downscaled PNG tries canvas.toBlob('image/png') when quantized PNG-8 is larger than source", async () => {
  let pngBlobCalls = 0;
  const origW = 2000, origH = 1000;
  const raw = makePngHeader(origW, origH, 200 * 1024, 6);
  globalThis.createImageBitmap = async () => ({ width: origW, height: origH, close() {} });
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      drawImage() {},
      clearRect() {},
      fillRect() {},
      fillStyle: "",
      getImageData: (_x, _y, w, h) => {
        const data = new Uint8ClampedArray(w * h * 4);
        let seed = 0x12345678;
        for (let i = 0; i < data.length; i += 4) {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          data[i] = seed & 0xff;
          data[i + 1] = (seed >>> 8) & 0xff;
          data[i + 2] = (seed >>> 16) & 0xff;
          data[i + 3] = 255;
        }
        // Single translucent pixel forces hasAlpha=true -> preferPng=true with exactColors=null.
        data[3] = 200;
        return { data };
      },
    }),
    toBlob(resolve, mime) {
      if (mime === "image/png") {
        pngBlobCalls += 1;
        resolve(new Blob([new Uint8Array(100 * 1024)], { type: mime }));
        return;
      }
      resolve(new Blob([new Uint8Array(180 * 1024)], { type: mime }));
    },
  });
  const res = await optimizeImage(raw, "image/png", { preset: "wechat-hd" });
  assert.equal(pngBlobCalls, 1);
  assert.equal(res.transformed, true);
  assert.equal(res.mime, "image/png");
  assert.equal(res.width, 1440);
  assert.equal(res.bytes.byteLength, 100 * 1024);
});

test("matteColor fills canvas with the theme matte instead of white when flattening to JPEG", async () => {
  const fills = [];
  const raw = makePngHeader(1200, 800, 1200 * 1024, 6);
  globalThis.createImageBitmap = async () => ({ width: 1200, height: 800, close() {} });
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      drawImage() {},
      clearRect() {},
      fillRect() {},
      set fillStyle(v) { fills.push(v); },
      get fillStyle() { return fills.at(-1) ?? ""; },
      getImageData: (_x, _y, w, h) => {
        // Photographic noise -> preferPng = false -> JPEG path.
        const data = new Uint8ClampedArray(w * h * 4);
        let seed = 42;
        for (let i = 0; i < data.length; i += 4) {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          data[i] = seed & 0xff;
          data[i + 1] = (seed >>> 8) & 0xff;
          data[i + 2] = (seed >>> 16) & 0xff;
          data[i + 3] = 255;
        }
        return { data };
      },
    }),
    toBlob(resolve, mime) {
      resolve(new Blob([new Uint8Array(150 * 1024)], { type: mime }));
    },
  });
  const res = await optimizeImage(raw, "image/png", { preset: "wechat-hd", matteColor: "#efede7" });
  assert.equal(res.mime, "image/jpeg");
  assert.deepEqual(fills, ["#efede7"]);
});
