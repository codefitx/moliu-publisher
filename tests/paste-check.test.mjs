import test, { after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { comparePastedHtml, countsOf } from "../src/core/paste-check.ts";
import { renderDocument } from "../src/core/markdown.ts";

const dom = new JSDOM();
const previousParser = globalThis.DOMParser;
globalThis.DOMParser = dom.window.DOMParser;
after(() => { globalThis.DOMParser = previousParser; dom.window.close(); });

const original = [
  '<section style="color:#222;font-size:16px">',
  '<p style="line-height:1.8"><span leaf="">正文 <strong style="color:#222;font-weight:700">加粗</strong> <em>斜体</em> <code>code</code></span></p>',
  '<table style="table-layout:fixed"><tbody><tr><td>甲</td><td>乙</td></tr></tbody></table>',
  '<pre style="white-space:pre-wrap"><code>const x = 1;</code></pre>',
  '<img src="data:image/png;base64,AA==" data-w="2" style="width:100%">',
  '<a href="https://example.com">链接</a>',
  '<blockquote><span leaf="">引用</span></blockquote>',
  "</section>",
].join("");

test("an unchanged paste keeps text, structure and inline styles", () => {
  const report = comparePastedHtml(original, original);
  assert.equal(report.status, "pass");
  assert.equal(report.textMatch, true);
  assert.deepEqual(report.items, []);
  assert.equal(report.original.image, 1);
  assert.equal(report.original.table, 1);
  assert.equal(report.original.codeBlock, 1);
});

test("missing images, tables and code blocks are errors", () => {
  const noImage = comparePastedHtml(original, original.replace(/<img[^>]+>/, ""));
  assert.equal(noImage.status, "error");
  assert.ok(noImage.items.some((item) => item.id === "paste:images"));

  const noTable = comparePastedHtml(original, original.replace(/<table[\s\S]*?<\/table>/, ""));
  assert.ok(noTable.items.some((item) => item.id === "paste:table"));

  const noCode = comparePastedHtml(original, original.replace(/<pre[\s\S]*?<\/pre>/, ""));
  assert.ok(noCode.items.some((item) => item.id === "paste:code"));
});

test("changed text and an empty paste are errors", () => {
  const changed = comparePastedHtml(original, original.replace("正文", "改过的正文"));
  assert.equal(changed.textMatch, false);
  assert.ok(changed.items.some((item) => item.id === "paste:text"));

  const empty = comparePastedHtml(original, "");
  assert.equal(empty.status, "error");
  assert.ok(empty.items.some((item) => item.id === "paste:empty"));
});

test("strong rewritten as a font-weight span is visually preserved", () => {
  const rewritten = original.replace(
    '<strong style="color:#222;font-weight:700">加粗</strong>',
    '<span style="color:#222;font-weight:700">加粗</span>',
  );
  const report = comparePastedHtml(original, rewritten);
  assert.equal(report.textMatch, true);
  assert.equal(report.pasted.bold, 0);
  assert.equal(report.pasted.boldStyled, 1);
  assert.ok(report.items.some((item) => item.id === "paste:bold" && item.level === "info"));
  assert.equal(report.status, "pass");
});

test("class leaks and lost links are warnings", () => {
  const withClass = comparePastedHtml(original, original.replace("<section ", '<section class="x" '));
  assert.ok(withClass.items.some((item) => item.id === "paste:class" && item.level === "warn"));

  const noLink = comparePastedHtml(original, original.replace(/<a[\s\S]*?<\/a>/, "<span>链接</span>"));
  assert.ok(noLink.items.some((item) => item.id === "paste:links" && item.level === "warn"));
  assert.equal(noLink.status, "warn");
});

test("missing data-w is informational and whitespace is normalized", () => {
  const noDataW = comparePastedHtml(original, original.replace(' data-w="2"', ""));
  assert.ok(noDataW.items.some((item) => item.id === "paste:data-w" && item.level === "info"));

  const spaced = comparePastedHtml(original, original.replace("正文", "\n  正文  "));
  assert.equal(spaced.textMatch, true);
});

test("counts include the structural markers used by WeChat", () => {
  const counts = countsOf(original);
  assert.equal(counts.section, 1);
  assert.equal(counts.paragraph, 1);
  assert.equal(counts.leaf, 2);
  assert.equal(counts.styled, 6);
  assert.equal(counts.dataImage, 1);
  assert.equal(counts.imageDataW, 1);
  assert.equal(counts.link, 1);
  assert.equal(counts.bold, 1);
  assert.equal(counts.classed, 0);
});

test("the real Chromium paste fixture compares as complete", () => {
  const read = (name) => readFileSync(new URL(`./fixtures/paste/${name}`, import.meta.url), "utf8");
  const report = comparePastedHtml(read("original.html"), read("pasted.html"));
  assert.equal(report.status, "pass");
  assert.equal(report.textMatch, true);
  assert.equal(report.pasted.section, report.original.section);
  assert.equal(report.pasted.image, 1);
  assert.equal(report.pasted.dataImage, 1);
  assert.equal(report.pasted.imageDataW, 1);
  assert.equal(report.pasted.table, 1);
  assert.equal(report.pasted.codeBlock, 0);
  assert.equal(report.pasted.codeSection, 1);
  assert.equal(report.pasted.codeBreaks, 12);
  assert.equal(report.pasted.classed, 0);
  assert.equal(report.pasted.styled, report.original.styled);
  assert.ok(report.items.some((item) => item.id === "paste:bold" && item.level === "info"));
});

test("line-based code blocks keep their line breaks", () => {
  const codeBlock = '<section data-moliu-code=""><span>a</span><br><span>    b</span></section>';
  const report = comparePastedHtml(codeBlock, codeBlock);
  assert.equal(report.original.codeSection, 1);
  assert.equal(report.original.codeBreaks, 1);
  const lost = comparePastedHtml(codeBlock, codeBlock.replace("<br>", ""));
  assert.ok(lost.items.some((item) => item.id === "paste:code-breaks"));
  assert.equal(lost.status, "error");
});

test("block code lines detect lost breaks and indentation", () => {
  const codeBlock = '<section data-moliu-code=""><p data-moliu-code-line="">&nbsp;&nbsp;a</p><p data-moliu-code-line="">b</p></section>';
  const report = comparePastedHtml(codeBlock, codeBlock);
  assert.equal(report.status, "pass");
  assert.equal(report.original.codeBreaks, 1);
  assert.equal(report.original.codeIndent, 2);

  const lostBreak = comparePastedHtml(codeBlock, codeBlock.replace('</p><p data-moliu-code-line="">', ""));
  assert.ok(lostBreak.items.some((item) => item.id === "paste:code-breaks"));

  const lostIndent = comparePastedHtml(codeBlock, codeBlock.replace("&nbsp;&nbsp;", ""));
  assert.equal(lostIndent.textMatch, true);
  assert.ok(lostIndent.items.some((item) => item.id === "paste:code-indent"));
  assert.equal(lostIndent.status, "error");
});

test("flattened code paragraphs keep br line breaks and blank-line placeholders are not double counted", () => {
  const originalCode = '<section data-moliu-code=""><p data-moliu-code-line="">a</p><p data-moliu-code-line=""><br></p><p data-moliu-code-line="">    b</p></section>';
  const flattened = '<section data-moliu-code=""><p>a<br><br>&nbsp;&nbsp;&nbsp;&nbsp;b</p></section>';
  assert.equal(countsOf(originalCode).codeBreaks, 2);
  assert.equal(countsOf(flattened).codeBreaks, 2);
  const report = comparePastedHtml(originalCode, flattened);
  assert.equal(report.textMatch, true);
  assert.equal(report.status, "pass");
  assert.equal(report.originalTextLength, report.pastedTextLength);
  assert.ok(!report.items.some((item) => item.id === "paste:code-breaks"));
});

test("renderDocument blank code line wrapped in leaf is counted once and uppercase DATA:image/ is detected", () => {
  const html = renderDocument("```js\nconst a = 1;\n\nconst b = 2;\n```\n\n![图](DATA:image/png;base64,AA==)", "T", "", "", "", "");
  assert.equal(countsOf(html).codeBreaks, 2);
  assert.equal(countsOf(html).dataImage, 1);

  const unwrapped = html.replace(/<span leaf=""[^>]*><br><\/span>/g, "<br>");
  const report = comparePastedHtml(html, unwrapped);
  assert.ok(!report.items.some((item) => item.id === "paste:code-breaks"));
  assert.equal(report.status, "pass");

  const flattened = html
    .replace(/<p data-moliu-code-line=""[^>]*><span leaf=""[^>]*>(?:<br>|(.*?))<\/span><\/p>/g, (_, text = "") => `${text}<br>`)
    .replace(/<br>(<\/section>)/, "$1");
  assert.equal(countsOf(flattened).codeBreaks, 2);
});

test("comparePastedHtml ignores inter-tag newlines between block elements while catching real text edits", () => {
  const withNewlines = '<section><p><span leaf="">第一段</span></p>\n<p><span leaf="">第二段</span></p></section>';
  const minified = '<section><p><span leaf="">第一段</span></p><p><span leaf="">第二段</span></p></section>';
  const report = comparePastedHtml(withNewlines, minified);
  assert.equal(report.textMatch, true);
  assert.equal(report.status, "pass");

  const mutated = minified.replace("第二段", "改动段");
  const bad = comparePastedHtml(withNewlines, mutated);
  assert.equal(bad.textMatch, false);
  assert.ok(bad.items.some((item) => item.id === "paste:text"));
});
