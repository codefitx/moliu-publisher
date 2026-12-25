import test from "node:test";
import assert from "node:assert/strict";
import { contentHash, renderCoverSvg, slugify, wrapTitle } from "../src/core/cover.ts";

test("cover labels are optional and arbitrary", () => {
  const svg = renderCoverSvg({ title: "一篇产品文章", label: "产品设计", number: "" });
  assert.match(svg, /产品设计/);
  assert.doesNotMatch(svg, /\/ 01/);
});

test("number appears only when explicitly supplied", () => {
  const svg = renderCoverSvg({ title: "Agent 教程", label: "agent", number: "03" });
  assert.match(svg, /AGENT/);
  assert.match(svg, /\/ 03/);
});

test("new cover hides empty optional metadata", () => {
  const svg = renderCoverSvg({ title: "任何主题", label: "", number: "" });
  assert.doesNotMatch(svg, /FIELD NOTES|独立创作|记录问题/);
});

test("cover uses the configured account name", () => {
  const svg = renderCoverSvg({ title: "封面", label: "", number: "", accountName: "小趣 & 伙伴" });
  assert.match(svg, /小趣 &amp; 伙伴/);
  assert.doesNotMatch(svg, /老卫工坊/);
});

test("title wrapping supports explicit line breaks", () => {
  assert.deepEqual(wrapTitle("第一行|第二行"), ["第一行", "第二行"]);
});

test("title wrapping preserves mixed Chinese and English", () => {
  const title = "用 Python 理解 Agent 的工具调用";
  assert.equal(wrapTitle(title).join("").replace(/\s/g, ""), title.replace(/\s/g, ""));
});

test("content hash is deterministic and input-sensitive", () => {
  assert.equal(contentHash("flowchart A"), contentHash("flowchart A"));
  assert.notEqual(contentHash("flowchart A"), contentHash("flowchart B"));
  assert.match(contentHash("任意输入"), /^[0-9a-f]{8}$/);
});

test("slugify supports Chinese and produces safe fallback", () => {
  assert.equal(slugify("中文 标题"), "中文-标题");
  assert.equal(slugify("***"), "article");
});


test("legacy cover preserves old decorations explicitly", () => {
  const svg = renderCoverSvg({ title: "旧文章", label: "", number: "", legacyDecorations: true });
  assert.match(svg, /FIELD NOTES/);
});
test("cover rejects extra lines instead of silently truncating", () => {
  assert.throws(() => renderCoverSvg({ title: "一|二|三|四", label: "", number: "" }), /最多排三行/);
  assert.throws(() => renderCoverSvg({ title: "", label: "", number: "" }), /先填写/);
});

test("cover pill expands for long labels, aligns standalone numbers, and omits hardcoded steps", () => {
  const longSvg = renderCoverSvg({ title: "标题", label: "TECHNICAL ARCHITECTURE", number: "03" });
  const rectWidth = Number(/<rect x="45" y="38" width="(\d+)"/.exec(longSvg)?.[1]);
  const numberX = Number(/<text x="(\d+)" y="53"[^>]*>\/ 03<\/text>/.exec(longSvg)?.[1]);
  assert.ok(rectWidth > 180, `pill width should grow for long label: ${rectWidth}`);
  assert.ok(numberX > 45 + rectWidth, `number should sit right of pill: ${numberX} vs ${45 + rectWidth}`);
  assert.doesNotMatch(longSvg, />问题</);
  assert.doesNotMatch(longSvg, />方法</);
  assert.doesNotMatch(longSvg, />实践</);

  const numberOnlySvg = renderCoverSvg({ title: "标题", label: "", number: "03" });
  assert.match(numberOnlySvg, /<text x="45" y="53"[^>]*>\/ 03<\/text>/);
});
