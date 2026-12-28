import test from "node:test";
import assert from "node:assert/strict";
import { findProtectedRanges, isWithinRanges } from "../src/core/source.ts";

test("fenced and inline code are protected from image substitution", () => {
  const content = "前言\n\n```md\n![[code.png]]\n```\n\n`![[inline.png]]`\n\n![[real.png]]\n";
  const ranges = findProtectedRanges(content);
  assert.equal(isWithinRanges(content.indexOf("code.png"), ranges), true);
  assert.equal(isWithinRanges(content.indexOf("inline.png"), ranges), true);
  assert.equal(isWithinRanges(content.indexOf("real.png"), ranges), false);
});

test("indented code blocks are protected without swallowing paragraph lazy continuations", () => {
  const content = "示例：\n\n    ![图](code.png)\n    <!-- 代码注释 -->\n\n段落\n    <!-- 段落续行注释 -->\n";
  const ranges = findProtectedRanges(content);
  assert.equal(isWithinRanges(content.indexOf("code.png"), ranges), true);
  assert.equal(isWithinRanges(content.indexOf("代码注释"), ranges), true);
  assert.equal(isWithinRanges(content.indexOf("段落续行注释"), ranges), false);
});

test("unclosed fences protect the rest of the document", () => {
  const content = "正文\n\n~~~md\n![[code.png]]\n";
  const ranges = findProtectedRanges(content);
  assert.equal(isWithinRanges(content.indexOf("code.png"), ranges), true);
});

test("frontmatter is protected", () => {
  const content = "---\ncover: assets/cover.png\n---\n\n![[assets/cover.png]]";
  const ranges = findProtectedRanges(content);
  assert.equal(isWithinRanges(content.indexOf("cover.png"), ranges), true);
  assert.equal(isWithinRanges(content.lastIndexOf("cover.png"), ranges), false);
});

test("a line starting with inline triple-backtick code does not open a fence", () => {
  const content = "```code``` 在行首\n\n[[双链]]\n\n[外链](https://example.com)";
  const ranges = findProtectedRanges(content);
  assert.equal(isWithinRanges(content.indexOf("[[双链]]"), ranges), false);
  assert.equal(isWithinRanges(content.indexOf("https://example.com"), ranges), false);
});

test("empty YAML frontmatter protects only lines 1-2 and not following body text", () => {
  const content = "---\n---\n\n第一段\n\n---\n\n第二段";
  const ranges = findProtectedRanges(content);
  assert.equal(isWithinRanges(0, ranges), true);
  assert.equal(isWithinRanges(content.indexOf("第一段"), ranges), false);
});

test("loose nested lists and tab sub-lists are NOT treated as indented code", () => {
  const content = "- Step 1\n\n    ![nested](a.png)\n\n- Step 2\n\n\t- Sub ![tabbed](b.png)\n";
  const ranges = findProtectedRanges(content);
  assert.equal(isWithinRanges(content.indexOf("a.png"), ranges), false);
  assert.equal(isWithinRanges(content.indexOf("b.png"), ranges), false);
});

test("fenced code blocks inside blockquotes ARE protected", () => {
  const content = "> ```md\n> ![example](a.png)\n> ```\n\n![real](b.png)\n";
  const ranges = findProtectedRanges(content);
  assert.equal(isWithinRanges(content.indexOf("a.png"), ranges), true);
  assert.equal(isWithinRanges(content.indexOf("b.png"), ranges), false);
});

test("multi-line inline code spans ARE protected", () => {
  const content = "before `line 1\n![[inside.png]]\nline 3` after\n\n![[outside.png]]\n";
  const ranges = findProtectedRanges(content);
  assert.equal(isWithinRanges(content.indexOf("inside.png"), ranges), true);
  assert.equal(isWithinRanges(content.indexOf("outside.png"), ranges), false);
});

test("inline code spans inside Markdown tables are protected without crossing cell boundaries", () => {
  const table = [
    "| `[[hdr.png]]` | Normal |",
    "| --- | --- |",
    "| `![[code.png]]` | `==not highlight==` |",
    "| `a \\| b` | `c` |",
    "| foo ` left | middle ` right |",
    "",
    "> | `![[q.png]]` | normal |",
    "> | --- | --- |",
    "> | body | cell |",
    "",
    "![[real.png]]",
  ].join("\n");
  const ranges = findProtectedRanges(table);
  assert.equal(isWithinRanges(table.indexOf("hdr.png"), ranges), true);
  assert.equal(isWithinRanges(table.indexOf("code.png"), ranges), true);
  assert.equal(isWithinRanges(table.indexOf("not highlight"), ranges), true);
  assert.equal(isWithinRanges(table.indexOf("a \\| b"), ranges), true);
  assert.equal(isWithinRanges(table.indexOf("`c`") + 1, ranges), true);
  assert.equal(isWithinRanges(table.indexOf("middle"), ranges), false);
  assert.equal(isWithinRanges(table.indexOf("q.png"), ranges), true);
  assert.equal(isWithinRanges(table.indexOf("real.png"), ranges), false);
});
