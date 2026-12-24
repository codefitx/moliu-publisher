import test from "node:test";
import assert from "node:assert/strict";
import { highlightColor } from "../src/core/syntax.ts";

test("highlight token classes expose inline colors", () => {
  assert.equal(highlightColor(["hljs-keyword"]), "#d0a5ef");
  assert.equal(highlightColor(["hljs-string"]), "#a5d6a7");
  assert.equal(highlightColor(["hljs-comment"]), "#a9b4c1");
});

test("compound highlight classes keep the mapped base color", () => {
  assert.equal(highlightColor(["hljs-title", "function_"]), "#97b9ff");
  assert.equal(highlightColor(["hljs-type", "class_"]), "#ffcb6b");
});

test("unmapped highlight classes return no inline color", () => {
  assert.equal(highlightColor(["hljs"]), null);
  assert.equal(highlightColor([]), null);
});
