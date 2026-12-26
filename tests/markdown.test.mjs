import test from "node:test";
import assert from "node:assert/strict";
import { extractTitle, imageReferences, stripTitle, stripTitleWithMap } from "../src/core/markdown.ts";

test("extractTitle reads the first level-one heading after frontmatter", () => {
  const content = "---\ntype: article\n---\n# 真正的标题\n\n正文";
  assert.equal(extractTitle(content, "文件名"), "真正的标题");
});

test("extractTitle falls back to the file basename", () => {
  assert.equal(extractTitle("没有一级标题", "文章名"), "文章名");
});

test("stripTitle removes only the first level-one heading", () => {
  assert.equal(stripTitle("# 标题\n\n正文\n## 小节"), "正文\n## 小节");
});

test("stripTitle removes frontmatter without treating it as content", () => {
  assert.equal(stripTitle("---\ntype: article\nstatus: example\n---\n# 标题\n\n正文"), "正文");
});

test("a hash comment inside a fence is not a title", () => {
  const content = "前言\n\n```bash\n# 安装依赖\nnpm install\n```\n";
  assert.equal(extractTitle(content, "文件名"), "文件名");
  assert.equal(stripTitle(content), content);
});

test("a heading after a fenced code block is still the title", () => {
  const content = "```bash\n# 安装依赖\n```\n\n# 真正的标题\n\n正文";
  assert.equal(extractTitle(content, "文件名"), "真正的标题");
  const body = stripTitle(content);
  assert.equal(body.includes("# 真正的标题"), false);
  assert.equal(body.startsWith("```bash\n# 安装依赖\n```"), true);
  assert.equal(body.includes("正文"), true);
});

test("title text drops inline markdown and closing hashes", () => {
  const content = "# 用 **Python** 写 `Agent` #\n\n正文";
  assert.equal(extractTitle(content, "文件名"), "用 Python 写 Agent");
  assert.equal(stripTitle(content), "正文");
});

test("setext headings are recognized as the title", () => {
  const content = "真正的标题\n==========\n\n正文";
  assert.equal(extractTitle(content, "文件名"), "真正的标题");
  assert.equal(stripTitle(content), "正文");
});

test("a quoted heading is not treated as the document title", () => {
  const content = "> # 引用标题\n\n正文";
  assert.equal(extractTitle(content, "文件名"), "文件名");
  assert.equal(stripTitle(content), content);
});

test("stripTitleWithMap preserves leading indentation on the first body line", () => {
  const content = "# 标题\n\n    const x = 1;\n";
  const stripped = stripTitleWithMap(content);
  assert.equal(stripped.body, "    const x = 1;\n");
  assert.deepEqual(stripped.lineMap, [3, 4]);
});

test("imageReferences trims spaces around wiki image path and caption", () => {
  assert.deepEqual(imageReferences("![[photo.png | 400]]\n![[ photo.png | 架构图 ]]"), [
    { source: "photo.png", label: "", wiki: true },
    { source: "photo.png", label: "架构图", wiki: true },
  ]);
});

test("empty YAML frontmatter closes at line 2 instead of swallowing body up to next hr", () => {
  const lf = "---\n---\n\n# 真正标题\n\n第一段正文。\n\n---\n\n第二段正文。\n";
  assert.equal(extractTitle(lf, "文件名"), "真正标题");
  const body = stripTitle(lf);
  assert.match(body, /第一段正文。/);
  assert.match(body, /第二段正文。/);
  const mapped = stripTitleWithMap(lf);
  assert.equal(mapped.body.split("\n")[0], "第一段正文。");
  assert.equal(mapped.lineMap[0], 6);

  const crlf = "---\r\n---\r\n\r\n# CRLF标题\r\n\r\n第一段。\r\n\r\n---\r\n\r\n第二段。\r\n";
  assert.equal(extractTitle(crlf, "文件名"), "CRLF标题");
  assert.match(stripTitle(crlf), /第一段。/);
});
