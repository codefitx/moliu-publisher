import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { normalizeWechatImage, WECHAT_COVER_LIMIT, WECHAT_IMAGE_LIMIT } from "../src/core/wechat-image.ts";

const previousBitmap = globalThis.createImageBitmap;
const previousCreateEl = globalThis.createEl;
afterEach(() => {
  globalThis.createImageBitmap = previousBitmap;
  globalThis.createEl = previousCreateEl;
});

test("small PNG and JPEG files pass through without re-encoding", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  assert.deepEqual(await normalizeWechatImage(bytes, "image/png"), { bytes, mime: "image/png", transformed: false });
  assert.deepEqual(await normalizeWechatImage(bytes, "image/jpeg"), { bytes, mime: "image/jpeg", transformed: false });
});

test("an oversized PNG is reduced below the WeChat limit", async () => {
  const widths = [];
  const blobs = [WECHAT_IMAGE_LIMIT, 1024];
  globalThis.createImageBitmap = async () => ({ width: 1600, height: 1200, close() {} });
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({ drawImage() {}, clearRect() {}, fillRect() {}, fillStyle: "" }),
    toBlob(resolve, mime) {
      widths.push(this.width);
      const size = blobs.shift() ?? 1024;
      resolve(new Blob([new Uint8Array(size)], { type: mime }));
    },
  });
  const result = await normalizeWechatImage(new Uint8Array(WECHAT_IMAGE_LIMIT), "image/png");
  assert.equal(result.mime, "image/png");
  assert.equal(result.transformed, true);
  assert.ok(result.bytes.byteLength < WECHAT_IMAGE_LIMIT);
  assert.deepEqual(widths, [1600, 1280]);
});

test("an unsupported source format is converted to a static PNG", async () => {
  globalThis.createImageBitmap = async () => ({ width: 32, height: 32, close() {} });
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({ drawImage() {}, clearRect() {}, fillRect() {}, fillStyle: "" }),
    toBlob(resolve, mime) { resolve(new Blob([new Uint8Array([1, 2, 3])], { type: mime })); },
  });
  const result = await normalizeWechatImage(new Uint8Array([1, 2, 3]), "image/gif");
  assert.equal(result.mime, "image/png");
  assert.equal(result.transformed, true);
  assert.deepEqual([...result.bytes], [1, 2, 3]);
});

test("an oversized WebP cover falls back to JPEG under the cover limit", async () => {
  const mimes = [];
  globalThis.createImageBitmap = async () => ({ width: 1800, height: 766, close() {} });
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({ drawImage() {}, clearRect() {}, fillRect() {}, fillStyle: "" }),
    toBlob(resolve, mime) {
      mimes.push(mime);
      const size = mime === "image/png" ? WECHAT_COVER_LIMIT + 1 : 512;
      resolve(new Blob([new Uint8Array(size)], { type: mime }));
    },
  });
  const result = await normalizeWechatImage(new Uint8Array([1, 2, 3]), "image/webp", WECHAT_COVER_LIMIT);
  assert.equal(result.mime, "image/jpeg");
  assert.equal(result.transformed, true);
  assert.ok(result.bytes.byteLength < WECHAT_COVER_LIMIT);
  assert.ok(mimes.includes("image/png"));
  assert.equal(mimes.at(-1), "image/jpeg");
  assert.equal(result.width, 1800);
});
