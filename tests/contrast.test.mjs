import test from "node:test";
import assert from "node:assert/strict";
import { composite, contrastRatio, formatRatio, parseCssColor, relativeLuminance } from "../src/core/contrast.ts";

const rgb = (value) => {
  const parsed = parseCssColor(value);
  assert.ok(parsed, value);
  return parsed.slice(0, 3);
};

test("black and white have the maximum contrast", () => {
  assert.equal(Math.round(contrastRatio(rgb("#000"), rgb("#fff"))), 21);
  assert.equal(Math.round(contrastRatio(rgb("rgb(0, 0, 0)"), rgb("rgb(255, 255, 255)"))), 21);
  assert.equal(contrastRatio(rgb("#777"), rgb("#777")), 1);
  assert.equal(formatRatio(4.567), "4.57:1");
});

test("hex, rgb, rgba and transparent colors parse consistently", () => {
  assert.deepEqual(parseCssColor("#0f0"), [0, 255, 0, 1]);
  assert.deepEqual(parseCssColor("#00ff0080"), [0, 255, 0, 128 / 255]);
  assert.deepEqual(parseCssColor("rgba(10, 20, 30, 0.5)"), [10, 20, 30, 0.5]);
  assert.deepEqual(parseCssColor("rgb(10 20 30 / 50%)"), [10, 20, 30, 0.5]);
  assert.deepEqual(parseCssColor("transparent"), [0, 0, 0, 0]);
  assert.equal(parseCssColor("not-a-color"), null);
});

test("semi-transparent text is composited before measuring", () => {
  assert.deepEqual(composite([255, 0, 0, 0.5], [255, 255, 255]).map(Math.round), [255, 128, 128]);
  assert.deepEqual(composite([0, 0, 0, 1], [255, 255, 255]), [0, 0, 0]);
  assert.equal(relativeLuminance([255, 255, 255]), 1);
  assert.equal(relativeLuminance([0, 0, 0]), 0);
});
