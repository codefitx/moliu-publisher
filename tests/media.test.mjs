import test from "node:test";
import assert from "node:assert/strict";
import { imageKind, imageMime } from "../src/core/media.ts";

test("raster images are recognized case-insensitively", () => {
  for (const path of ["a.png", "b.JPG", "c.jpeg", "d.GIF", "e.webp"]) {
    assert.equal(imageKind(path), "raster");
  }
});

test("svg is treated separately from raster images", () => {
  assert.equal(imageKind("assets/icon.SVG"), "svg");
  assert.equal(imageMime("assets/icon.svg"), null);
});

test("notes, pdfs and unsupported images are not inlined as images", () => {
  for (const path of ["note.md", "paper.pdf", "photo.avif", "canvas.canvas", "no-extension"]) {
    assert.equal(imageKind(path), null);
  }
});

test("mime types cover the supported raster formats", () => {
  assert.equal(imageMime("a.png"), "image/png");
  assert.equal(imageMime("a.jpg"), "image/jpeg");
  assert.equal(imageMime("folder.v1/a.webp"), "image/webp");
  assert.equal(imageMime("a.unknown"), null);
});
