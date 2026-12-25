import test from "node:test";
import assert from "node:assert/strict";
import { expandLocalReferenceImages, findProtectedRanges, isWithinRanges } from "../src/core/source.ts";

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

test("local reference images become inline images", () => {
  const content = "[shot]: assets/shot.png\n![图][shot]\n";
  assert.equal(expandLocalReferenceImages(content), "[shot]: assets/shot.png\n![图](assets/shot.png)\n");
});

test("shortcut reference images become inline images", () => {
  const content = "[shot]: assets/shot.png\n![shot]\n";
  assert.equal(expandLocalReferenceImages(content), "[shot]: assets/shot.png\n![shot](assets/shot.png)\n");
});

test("remote reference definitions are left alone", () => {
  const content = "[web]: https://example.com/a.png\n![图][web]\n";
  assert.equal(expandLocalReferenceImages(content), content);
});

test("reference images inside code are not expanded", () => {
  const content = "```md\n[shot]: assets/shot.png\n![图][shot]\n```\n";
  assert.equal(expandLocalReferenceImages(content), content);
});

test("reference destinations with spaces keep angle brackets", () => {
  const content = "[shot]: <assets/my shot.png>\n![图][shot]\n";
  assert.equal(expandLocalReferenceImages(content), "[shot]: <assets/my shot.png>\n![图](<assets/my shot.png>)\n");
});

test("inline images and wikilink embeds are not treated as references", () => {
  const content = "[shot]: assets/shot.png\n![图](assets/shot.png)\n![[shot.png]]\n";
  assert.equal(expandLocalReferenceImages(content), content);
});

test("a line starting with inline triple-backtick code does not open a fence", () => {
  const content = "```code``` 在行首\n\n[[双链]]\n\n[外链](https://example.com)";
  const ranges = findProtectedRanges(content);
  assert.equal(isWithinRanges(content.indexOf("[[双链]]"), ranges), false);
  assert.equal(isWithinRanges(content.indexOf("https://example.com"), ranges), false);
});
