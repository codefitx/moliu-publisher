import test from "node:test";
import assert from "node:assert/strict";
import { computePreviewScrollTop, extractTopLevelHeadingLines, rawLineToBodyLine } from "../src/core/sync-scroll.ts";

test("extractTopLevelHeadingLines returns 1-based top-level headings and ignores fenced code comments", () => {
  const md = [
    "前言段落",
    "",
    "## 第一节",
    "",
    "```python",
    "# 不是标题",
    "print(1)",
    "```",
    "",
    "> ### 引用内标题",
    "",
    "### 第二节",
    "",
    "Setext 标题",
    "---------",
  ].join("\n");
  assert.deepEqual(extractTopLevelHeadingLines(md), [3, 12, 14]);
});

test("rawLineToBodyLine maps raw note lines via lineMap and falls back when empty", () => {
  const lineMap = [4, 5, 8, 9, 10];
  assert.equal(rawLineToBodyLine(1, lineMap, 3), 1);
  assert.equal(rawLineToBodyLine(4, lineMap, 3), 1);
  assert.equal(rawLineToBodyLine(6, lineMap, 3), 3);
  assert.equal(rawLineToBodyLine(10, lineMap, 3), 5);
  assert.equal(rawLineToBodyLine(20, lineMap, 3), 5);
  assert.equal(rawLineToBodyLine(7, [], 3), 4);
  assert.equal(rawLineToBodyLine(1, [], 3), 1);
});

test("computePreviewScrollTop aligns heading anchors, interpolates cleanly, and falls back proportionally", () => {
  const params = {
    totalBodyLines: 100,
    headingBodyLines: [20, 60],
    headingOffsets: [300, 1200],
    maxScrollTop: 2000,
  };
  assert.equal(computePreviewScrollTop({ ...params, bodyLine: 1 }), 0);
  assert.equal(computePreviewScrollTop({ ...params, bodyLine: 20 }), 300);
  assert.equal(computePreviewScrollTop({ ...params, bodyLine: 40 }), 750);
  assert.equal(computePreviewScrollTop({ ...params, bodyLine: 60 }), 1200);
  assert.equal(computePreviewScrollTop({ ...params, bodyLine: 80 }), 1600);
  assert.equal(computePreviewScrollTop({ ...params, bodyLine: 100 }), 2000);

  // Fallback when heading counts do not match or are absent.
  assert.equal(computePreviewScrollTop({
    bodyLine: 51,
    totalBodyLines: 101,
    headingBodyLines: [20],
    headingOffsets: [],
    maxScrollTop: 1000,
  }), 500);
  assert.equal(computePreviewScrollTop({
    bodyLine: 50,
    totalBodyLines: 100,
    headingBodyLines: [],
    headingOffsets: [],
    maxScrollTop: 0,
  }), 0);
});
