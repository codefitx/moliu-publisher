import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { deviceGeometry, layoutPreview } from "../src/ui/preview-layout.ts";

const iphone = deviceGeometry.iphone;
const webpSize = async (file) => {
  const bytes = await readFile(new URL(`../src/ui/assets/${file}`, import.meta.url));
  assert.equal(bytes.toString("latin1", 0, 4), "RIFF");
  assert.equal(bytes.toString("latin1", 8, 12), "WEBP");
  const chunk = bytes.toString("latin1", 12, 16);
  if (chunk === "VP8X") {
    const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
    const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
    return [width, height];
  }
  if (chunk === "VP8L") {
    const bits = bytes.readUInt32LE(21);
    return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
  }
  if (chunk === "VP8 ") {
    return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
  }
  throw new Error(`Unsupported WebP chunk: ${chunk}`);
};
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} ≈ ${expected}`);

test("device mode is sized by the visible body of the bezel and crops its transparent margin", () => {
  // A 494 x 768 stage cannot fit the 968px frame, but it fits the 886px body.
  const fit = layoutPreview(iphone, 494, 768, "device", false);
  assert.equal(fit.scale, (768 - 16) / 886);
  near(fit.box[0], 431.67 * fit.scale); near(fit.box[1], 886 * fit.scale);
  assert.deepEqual(fit.frame, [511, 968]);
  assert.equal(fit.transform, `translate(${-39.33 * fit.scale}px, ${-41 * fit.scale}px) scale(${fit.scale})`);
  // The cropped margin is real space: the old frame-based fit reached only 78% here.
  assert.ok(fit.scale > (768 - 16) / 968 + 0.05);
});

test("a stage narrower than the body limits the scale by width", () => {
  const fit = layoutPreview(iphone, 300, 1200, "device", false);
  assert.equal(fit.scale, (300 - 16) / 431.67);
  near(fit.box[1], 886 * fit.scale);
});

test("reading mode is limited by the screen width and always fills the stage height", () => {
  const fit = layoutPreview(iphone, 494, 768, "reading", false);
  assert.equal(fit.scale, 1);
  assert.deepEqual(fit.box, [393, 752]);
  assert.equal(fit.transform, "scale(1)");
  const narrow = layoutPreview(iphone, 300, 768, "reading", false);
  assert.equal(narrow.scale, (300 - 16) / 393);
  near(narrow.box[0], 393 * narrow.scale); near(narrow.box[1], 752);
  assert.equal(narrow.frame[1], 752 / narrow.scale);
});

test("100% mode never scales down and leaves scrolling to the stage", () => {
  const fit = layoutPreview(iphone, 300, 400, "device", true);
  assert.equal(fit.scale, 1);
  assert.deepEqual(fit.box, [431.67, 886]);
  assert.equal(fit.transform, "translate(-39.33px, -41px) scale(1)");
});

test("the body lies inside each bezel image and keeps the whole screen visible", () => {
  for (const device of Object.values(deviceGeometry)) {
    const [x, y, width, height] = device.body;
    assert.ok(x >= 0 && y >= 0 && x + width <= device.width + 1e-9 && y + height <= device.height + 1e-9);
    assert.ok(x <= device.x && y <= device.y && x + width >= device.x + device.screenWidth && y + height >= device.y + device.screenHeight);
  }
});

test("the frame geometry matches the bundled bezel images", async () => {
  // The body bounds are read off these images, so a replaced image must come with new bounds.
  assert.deepEqual(await webpSize("iphone.webp"), [deviceGeometry.iphone.width * 3, deviceGeometry.iphone.height * 3]);
  assert.deepEqual(await webpSize("android.webp"), [deviceGeometry.android.width * 2, deviceGeometry.android.height * 2]);
});
