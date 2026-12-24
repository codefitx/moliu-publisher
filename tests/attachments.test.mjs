import test from "node:test";
import assert from "node:assert/strict";
import { safeImageExtension } from "../src/core/attachments.ts";

test("cover imports accept common image formats and normalize jpeg", () => {
  assert.equal(safeImageExtension("封面.JPEG"), "jpg");
  assert.equal(safeImageExtension("cover.webp"), "webp");
});

test("cover imports reject unsupported files", () => {
  assert.throws(() => safeImageExtension("cover.svg"), /PNG、JPEG 或 WebP/);
});
