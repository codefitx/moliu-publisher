import test from "node:test";
import assert from "node:assert/strict";
import { copyImageToClipboard, copyRichText } from "../src/core/clipboard.ts";

test("rich clipboard uses the view window's navigator and constructors", async () => {
  let written;
  class WindowClipboardItem { constructor(data) { this.data = data; } }
  const owner = { Blob, ClipboardItem: WindowClipboardItem, navigator: { clipboard: { write: async items => { written = items; } } } };
  assert.equal(await copyRichText("<b>Article</b>", "Article", owner), "rich");
  assert.ok(written[0] instanceof WindowClipboardItem);
  assert.equal(await written[0].data["text/html"].text(), "<b>Article</b>");
});

test("clipboard falls back to plain text when rich and Electron are unavailable", async () => {
  let written;
  const owner = { navigator: { clipboard: { writeText: async text => { written = text; } } } };
  assert.equal(await copyRichText("<b>Article</b>", "Article", owner), "plain");
  assert.equal(written, "Article");
});

test("image clipboard writes the original mime type and bytes", async () => {
  let written;
  class WindowClipboardItem { constructor(data) { this.data = data; } }
  const owner = { Blob, ClipboardItem: WindowClipboardItem, navigator: { clipboard: { write: async (items) => { written = items; } } } };
  await copyImageToClipboard("data:image/png;base64,AAEC", owner);
  assert.ok(written[0] instanceof WindowClipboardItem);
  assert.equal(written[0].data["image/png"].type, "image/png");
  assert.equal(written[0].data["image/png"].size, 3);
});

test("unsupported image data is rejected before touching the clipboard", async () => {
  let written;
  const owner = { navigator: { clipboard: { write: async (items) => { written = items; } } } };
  await assert.rejects(() => copyImageToClipboard("data:image/svg+xml;base64,AA==", owner), /PNG、JPEG/);
  assert.equal(written, undefined);
});

function pngTranscodeHost(written, { rejectNonPng = false } = {}) {
  let closed = false, drawn = 0;
  class WindowClipboardItem { constructor(data) { this.data = data; } }
  const pngBytes = new Uint8Array([137, 80, 78, 71]);
  const previousCreateEl = globalThis.createEl;
  globalThis.createEl = (tag) => {
    assert.equal(tag, "canvas");
    return {
      width: 0, height: 0,
      getContext: () => ({ drawImage: () => { drawn += 1; } }),
      toBlob: (cb, type) => { assert.equal(type, "image/png"); cb(new Blob([pngBytes], { type })); },
    };
  };
  const owner = {
    Blob,
    ClipboardItem: WindowClipboardItem,
    navigator: { clipboard: { write: async (items) => {
      if (rejectNonPng && !items[0].data["image/png"]) throw new Error("Type not supported");
      written.push(items[0]);
    } } },
    createImageBitmap: async (blob) => {
      assert.equal(blob.type, "image/webp");
      return { width: 4, height: 2, close() { closed = true; } };
    },
  };
  return { owner, wasClosed: () => closed, drawnCount: () => drawn, restore: () => { globalThis.createEl = previousCreateEl; } };
}

test("webp clipboard images are rasterized to PNG for Chromium clipboard", async () => {
  const written = [];
  const host = pngTranscodeHost(written);
  try {
    await copyImageToClipboard("data:image/webp;base64,AAEC", host.owner);
    assert.equal(written.length, 1);
    assert.equal(written[0].data["image/png"].type, "image/png");
    assert.equal(written[0].data["image/png"].size, 4);
    assert.equal(host.drawnCount(), 1);
    assert.equal(host.wasClosed(), true);
  } finally { host.restore(); }
});

test("jpeg falls back to PNG when the browser clipboard only accepts PNG", async () => {
  const written = [];
  const host = pngTranscodeHost(written, { rejectNonPng: true });
  try {
    host.owner.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });
    await copyImageToClipboard("data:image/jpeg;base64,AAEC", host.owner);
    assert.equal(written.length, 1);
    assert.equal(written[0].data["image/png"].size, 4);
  } finally { host.restore(); }
});

test("copyImageToClipboard prefers ownerWindow.createEl when available", async () => {
  const written = [];
  const host = pngTranscodeHost(written);
  let ownerCanvasCalls = 0;
  const globalCreateEl = globalThis.createEl;
  globalThis.createEl = () => { throw new Error("should use ownerWindow.createEl"); };
  host.owner.createEl = (tag) => { ownerCanvasCalls += 1; return globalCreateEl(tag); };
  try {
    await copyImageToClipboard("data:image/webp;base64,AAEC", host.owner);
    assert.equal(ownerCanvasCalls, 1);
    assert.equal(written.length, 1);
  } finally {
    host.restore();
  }
});
