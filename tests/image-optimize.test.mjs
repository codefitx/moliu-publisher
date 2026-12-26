import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { isAnimatedGif, optimizeImage, readImageDimensions } from "../src/core/image-optimize.ts";

const previousBitmap = globalThis.createImageBitmap;
const previousCreateEl = globalThis.createEl;
afterEach(() => {
  globalThis.createImageBitmap = previousBitmap;
  globalThis.createEl = previousCreateEl;
});

function makePngHeader(width, height, totalSize = 64) {
  const bytes = new Uint8Array(Math.max(totalSize, 24));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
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
