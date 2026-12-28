import test, { after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { mergeIssues, preflightHash, runPreflight, summarize } from "../src/core/preflight.ts";

const dom = new JSDOM();
const previousParser = globalThis.DOMParser;
globalThis.DOMParser = dom.window.DOMParser;
after(() => { globalThis.DOMParser = previousParser; dom.window.close(); });

const base = {
  markdown: "正文第一段。",
  html: '<section style="background-color:#fff"><p><span leaf="">正文第一段。</span></p></section>',
  images: [],
  title: "一篇文章",
  author: "",
  hasCover: false,
  coverReady: false,
};
const ids = (report) => report.issues.map((issue) => issue.id);

test("a plain article passes with only optional coverage hints", () => {
  const report = runPreflight(base);
  const summary = summarize(report);
  assert.equal(summary.status, "pass");
  assert.equal(summary.errors, 0);
  assert.equal(summary.warnings, 0);
  assert.ok(ids(report).includes("delivery:cover-missing"));
  assert.equal(report.measured, false);
});

test("title length, empty title and line breaks are delivery issues", () => {
  assert.ok(ids(runPreflight({ ...base, title: "" })).includes("delivery:title-empty"));
  assert.ok(ids(runPreflight({ ...base, title: "长".repeat(65) })).includes("delivery:title-long"));
  assert.ok(ids(runPreflight({ ...base, title: "长".repeat(33) })).includes("delivery:title-long"));
  assert.ok(ids(runPreflight({ ...base, author: "长".repeat(17) })).includes("delivery:author-long"));
  assert.ok(ids(runPreflight({ ...base, title: "第一行\n第二行" })).includes("delivery:title-newline"));
  assert.equal(summarize(runPreflight({ ...base, title: "" })).status, "error");
});

test("HTTP remote images warn about HTTPS-only draft transfer, and indented code comments are not counted as removed", () => {
  const images = [
    { number: 1, label: "甲", source: "http://example.com/a.png", kind: "remote" },
    { number: 2, label: "乙", source: "https://example.com/b.png", kind: "remote" },
  ];
  const report = runPreflight({ ...base, images, markdown: "正文\n\n    <!-- 缩进代码示例 -->" });
  const httpIssue = report.issues.find((item) => item.id === "images:http-remote");
  assert.ok(httpIssue);
  assert.match(httpIssue.title, /1 张/);
  assert.equal(httpIssue.severity, "warn");
  assert.ok(!ids(report).includes("syntax:html-comment"));
});

test("oversized, ultrawide, and heavy clipboard images raise actionable preflight notices", () => {
  const images = [
    {
      number: 1,
      label: "超大图",
      source: "assets/big.png",
      kind: "local",
      originalBytes: 6 * 1024 * 1024,
      optimizedBytes: 6 * 1024 * 1024,
      width: 3200,
      height: 1800,
    },
    {
      number: 2,
      label: "第二张",
      source: "assets/big2.png",
      kind: "local",
      originalBytes: 5 * 1024 * 1024,
      optimizedBytes: 5 * 1024 * 1024,
      width: 1400,
      height: 900,
    },
  ];
  const report = runPreflight({ ...base, images });
  assert.ok(ids(report).includes("images:oversize"));
  assert.ok(ids(report).includes("images:ultrawide"));
  assert.ok(ids(report).includes("images:clipboard-heavy"));
});

test("duplicate images deduplicate optimization, oversize, and ultrawide counts while summing clipboard payload", () => {
  const shared = {
    label: "重复大图",
    source: "assets/dup.png",
    kind: "local",
    originalBytes: 10 * 1024 * 1024,
    optimizedBytes: 6 * 1024 * 1024,
    width: 2400,
    height: 1200,
    optimized: true,
  };
  const images = [
    { number: 1, ...shared },
    { number: 2, ...shared },
  ];
  const report = runPreflight({ ...base, images });
  const localIssue = report.issues.find((i) => i.id === "images:local");
  const oversizeIssue = report.issues.find((i) => i.id === "images:oversize");
  const wideIssue = report.issues.find((i) => i.id === "images:ultrawide");
  const heavyIssue = report.issues.find((i) => i.id === "images:clipboard-heavy");
  assert.match(localIssue.detail, /其中 1 张导出已自动优化/);
  assert.match(oversizeIssue.title, /^1 张图片仍超过 1 MB$/);
  assert.match(wideIssue.title, /^1 张图片宽度超过 2000 px$/);
  assert.match(heavyIssue.title, /12\.0 MB/);
});

test("repeating the article title at the top of the body raises a delivery warning", () => {
  const report = runPreflight({ ...base, bodyTitleRepeated: true });
  const issue = report.issues.find((item) => item.id === "delivery:body-title");
  assert.ok(issue);
  assert.equal(issue.severity, "warn");
  assert.equal(summarize(report).status, "warn");
  assert.ok(!ids(runPreflight({ ...base, bodyTitleRepeated: false })).includes("delivery:body-title"));
});

test("HTML comments outside code are reported as removed info, not inside code fences", () => {
  const markdown = "<!-- 内部备注 -->\n\n正文。\n\n```html\n<!-- 示例 -->\n```";
  const report = runPreflight({ ...base, markdown });
  const issue = report.issues.find((item) => item.id === "syntax:html-comment");
  assert.ok(issue);
  assert.equal(issue.severity, "info");
  assert.match(issue.detail, /共 1 处/);
  assert.equal(issue.line, 1);
  assert.equal(summarize(report).status, "pass");
});

test("a single-line closed HTML comment without any later --> is not flagged as unclosed", () => {
  const report = runPreflight({ ...base, markdown: "<!-- 单行注释 -->\n\n正文段落。" });
  assert.ok(!ids(report).includes("syntax:html-comment-unclosed"));
  assert.ok(ids(report).includes("syntax:html-comment"));
  assert.equal(summarize(report).status, "pass");
});

test("an unclosed HTML comment is an error that points at the line where it starts", () => {
  // CommonMark extends such a comment to the end of the note, so every later
  // paragraph would silently disappear from the preview, clipboard and draft.
  const markdown = ["第一段。", "", "<!-- TODO 待删", "", "## 第二节", "", "结尾 **正文**"].join("\n");
  const report = runPreflight({ ...base, markdown });
  const issue = report.issues.find((item) => item.id === "syntax:html-comment-unclosed");
  assert.ok(issue);
  assert.equal(issue.severity, "error");
  assert.equal(issue.line, 3);
  assert.equal(issue.action, "source");
  // The swallowed comment is not also reported as harmlessly removed.
  assert.ok(!ids(report).includes("syntax:html-comment"));
  assert.equal(summarize(report).status, "error");
});

test("a comment marker that hides nothing is not reported as unclosed", () => {
  const cases = [
    // Inline mentions stay literal text.
    "HTML 注释以 <!-- 开头。\n\n正文。",
    // Indented by four spaces after a blank line this is a code block.
    "正文。\n\n    <!-- 代码示例\n\n结尾。",
    // Fenced examples are kept verbatim.
    "正文。\n\n```html\n<!-- 示例\n```\n\n结尾。",
    // A closing marker on any later line ends the block.
    "<!-- 第一行\n第二行 -->\n\n结尾。",
    // Inline code and escapes never open an HTML block.
    "正文。\n\n`<!-- 行内示例`\n\n\\<!-- 转义示例\n\n结尾。",
  ];
  for (const markdown of cases) {
    assert.ok(!ids(runPreflight({ ...base, markdown })).includes("syntax:html-comment-unclosed"), markdown);
  }
});

test("Obsidian-only syntax is reported with source lines", () => {
  const markdown = [
    "正文。",
    "",
    "> [!tip] 提示",
    "> 内容",
    "",
    "脚注[^1]",
    "",
    "==高亮==",
    "",
    "- [ ] 任务",
    "",
    "$E=mc^2$",
    "",
    "%%注释%%",
    "",
    "[[另一篇]]",
    "",
    "![[笔记]]",
  ].join("\n");
  const report = runPreflight({ ...base, markdown });
  const found = ids(report);
  for (const id of ["syntax:callout", "syntax:footnote", "syntax:highlight", "syntax:task", "syntax:math", "syntax:comments", "syntax:wikilink", "syntax:embed"]) {
    assert.ok(found.includes(id), id);
  }
  assert.equal(report.issues.find((issue) => issue.id === "syntax:callout").line, 3);
  assert.equal(report.issues.find((issue) => issue.id === "syntax:footnote").line, 6);
  assert.equal(report.issues.find((issue) => issue.id === "syntax:wikilink").line, 16);
  assert.equal(report.issues.find((issue) => issue.id === "syntax:embed").line, 18);
});

test("syntax inside fenced code and inline code is ignored", () => {
  const markdown = [
    "示例：`[[链接]]` 和 `==高亮==`。",
    "",
    "```md",
    "> [!tip] 提示",
    "[[另一篇]]",
    "==高亮==",
    "```",
  ].join("\n");
  const found = ids(runPreflight({ ...base, markdown }));
  assert.ok(!found.some((id) => id.startsWith("syntax:")), found.join(","));
});

test("long code lines and wide tables are reported", () => {
  const code = ["```js", `const url = "${"a".repeat(120)}";`, "```"].join("\n");
  const table = ["| a | b | c | d | e |", "| --- | --- | --- | --- | --- |", "| 1 | 2 | 3 | 4 | 5 |"].join("\n");
  const report = runPreflight({ ...base, markdown: `${code}\n\n${table}` });
  const found = ids(report);
  assert.ok(found.some((id) => id.startsWith("code:long")));
  assert.ok(found.includes("table:wide:5"));
});

test("nested code fences keep the outer fence open so inner tables are not flagged", () => {
  const markdown = [
    "````md",
    "```js",
    "const x = 1;",
    "```",
    "| a | b | c | d | e |",
    "| --- | --- | --- | --- | --- |",
    "| 1 | 2 | 3 | 4 | 5 |",
    "````",
  ].join("\n");
  const found = ids(runPreflight({ ...base, markdown }));
  assert.ok(!found.some((id) => id.startsWith("table:wide")), found.join(","));
});

test("Mermaid diagrams are not reported as long code lines", () => {
  const markdown = ["```mermaid", `graph LR; A --> ${"B".repeat(120)}`, "```"].join("\n");
  const found = ids(runPreflight({ ...base, markdown }));
  assert.ok(!found.some((id) => id.startsWith("code:long")), found.join(","));
});

test("external links are flagged while WeChat article links are not", () => {
  const external = runPreflight({ ...base, markdown: "[官网](https://example.com/a)" });
  assert.ok(ids(external).includes("links:external"));
  const internal = runPreflight({ ...base, markdown: "[往期](https://mp.weixin.qq.com/s/abc)" });
  assert.ok(!ids(internal).includes("links:external"));
  const image = runPreflight({ ...base, markdown: "![图](https://example.com/a.png)" });
  assert.ok(!ids(image).includes("links:external"));
});

test("image states map to errors, warnings and confirmations", () => {
  const images = [
    { number: 1, label: "a.png", source: "a.png", kind: "local", dataUrl: "data:image/png;base64,AA==" },
    { number: 2, label: "b.png", source: "https://example.com/b.png", kind: "remote" },
    { number: 3, label: "c.png", source: "blob:https://example.com/c", kind: "temporary" },
    { number: 4, label: "d.png", source: "d.png", kind: "local", issue: "找不到文件" },
  ];
  const found = ids(runPreflight({ ...base, images }));
  assert.ok(found.includes("images:missing"));
  assert.ok(found.includes("images:temporary"));
  assert.ok(found.includes("images:remote"));
  assert.ok(found.includes("images:local"));
  assert.ok(!found.includes("images:wechat"));
});

test("export structure is checked for legacy containers, classes and leaf blocks", () => {
  const html = '<article class="x"><p>a</p></article><span leaf=""><p>b</p></span>';
  const report = runPreflight({ ...base, html });
  const found = ids(report);
  for (const id of ["structure:root", "structure:legacy", "structure:class", "structure:leaf"]) assert.ok(found.includes(id), id);
});

test("measurements merge without duplicating issues", () => {
  const report = runPreflight(base);
  const measured = mergeIssues(report, [{ id: "layout:320", group: "width", severity: "error", title: "320px 溢出" }]);
  assert.equal(measured.issues.filter((issue) => issue.id === "layout:320").length, 1);
  assert.equal(measured.measured, true);
  const again = mergeIssues(measured, [{ id: "layout:320", group: "width", severity: "error", title: "320px 溢出" }]);
  assert.equal(again.issues.filter((issue) => issue.id === "layout:320").length, 1);
  assert.equal(again.issues[0].severity, "error");
});

test("the signature changes with content and cover state", () => {
  const first = preflightHash(base);
  assert.notEqual(first, preflightHash({ ...base, title: "另一篇" }));
  assert.notEqual(first, preflightHash({ ...base, hasCover: true, coverReady: true }));
  assert.equal(first, preflightHash({ ...base }));
});

test("preflight warns on draft HTML over 20k visible chars or 1 MB without false-positives on inline styles or base64 images", () => {
  const tooLong = runPreflight({ ...base, html: `<section><p>${"字".repeat(20000)}</p></section>` });
  assert.ok(ids(tooLong).includes("delivery:content-long"));

  const bigBase64 = `<section><p>短文</p><img src="data:image/png;base64,${"A".repeat(25000)}"></section>`;
  const imageHeavy = runPreflight({ ...base, html: bigBase64 });
  assert.ok(!ids(imageHeavy).includes("delivery:content-long"));

  const styleHeavy = `<section>${`<p style="font-size:16px;color:#35465b;line-height:1.85">字</p>`.repeat(500)}</section>`;
  assert.ok(styleHeavy.length > 25000);
  const styled = runPreflight({ ...base, html: styleHeavy });
  assert.ok(!ids(styled).includes("delivery:content-long"));

  const overOneMb = `<section data-pad="${"a".repeat(1024 * 1024)}"><p>短文</p></section>`;
  assert.ok(ids(runPreflight({ ...base, html: overOneMb })).includes("delivery:content-long"));
});

test("HTTP link after HTTPS link is still reported on the HTTP line", () => {
  const markdown = "先看 [安全](https://example.com/a)\n再看 [明文](http://insecure.example.com/b)";
  const report = runPreflight({ ...base, markdown });
  const httpIssue = report.issues.find((item) => item.id === "links:http");
  assert.ok(httpIssue);
  assert.equal(httpIssue.line, 2);
});

test("image embeds with Obsidian display fragments are not flagged as note embeds", () => {
  const report = runPreflight({ ...base, markdown: "![[photo.png#center]]\n![[photo.webp#invert|300]]\n![[other-note#heading]]" });
  const embedIssue = report.issues.find((item) => item.id === "syntax:embed");
  assert.ok(embedIssue);
  assert.equal(embedIssue.line, 3);
  assert.match(embedIssue.detail, /共 1 处/);
});

test("table long-token check ignores Chinese headers and detects long ASCII tokens in body rows", () => {
  const chineseHeader = [
    `| ${"这是一个很长但没有空格的纯中文表格表头说明文字用来验证不会误报长英文单词".repeat(1)} | 简短 |`,
    "| --- | --- |",
    "| 内容 | 正常 |",
  ].join("\n");
  assert.ok(!ids(runPreflight({ ...base, markdown: chineseHeader })).some((id) => id.startsWith("table:long:")));

  const bodyUrl = [
    "| 名称 | 链接 |",
    "| --- | --- |",
    "| 示例 | https://example.com/very/long/unbroken/path/segment |",
  ].join("\n");
  const report = runPreflight({ ...base, markdown: bodyUrl });
  const longIssue = report.issues.find((item) => item.id.startsWith("table:long:"));
  assert.ok(longIssue);
  assert.equal(longIssue.line, 3);
});

test("preflightHash changes when source markdown changes with identical rendered HTML", () => {
  const unclosed = { ...base, markdown: "正文。\n\n<!-- TODO" };
  const closed = { ...base, markdown: "正文。\n\n<!-- TODO -->" };
  assert.notEqual(preflightHash(unclosed), preflightHash(closed));
});

test("checkLinks skips angle-bracket images, image-only reference defs and HTML comments, while flagging used ref links", () => {
  const ignoredOnly = [
    "![图](<https://cdn.example.com/a.png>)",
    "",
    "<!-- 内部参考 https://internal.example.com/note -->",
    "",
    "![架构][arch]",
    "",
    "[arch]: https://cdn.example.com/arch.png",
  ].join("\n");
  assert.ok(!ids(runPreflight({ ...base, markdown: ignoredOnly })).includes("links:external"));

  const withRefLink = [
    "详见 [文档][ref]。",
    "",
    "[ref]: https://example.com/doc",
  ].join("\n");
  const report = runPreflight({ ...base, markdown: withRefLink });
  const external = report.issues.find((item) => item.id === "links:external");
  assert.ok(external);
  assert.match(external.title, /1 个/);
  assert.equal(external.line, 3);
});

test("empty frontmatter does not hide tables before the first horizontal rule", () => {
  const markdown = [
    "---",
    "---",
    "",
    "| a | b | c | d | e |",
    "| --- | --- | --- | --- | --- |",
    "| 1 | 2 | 3 | 4 | 5 |",
    "",
    "---",
    "",
    "尾段。",
  ].join("\n");
  assert.ok(ids(runPreflight({ ...base, markdown })).includes("table:wide:4"));
});

test("resolved extensionless image embeds and TIFF embeds are not flagged as note embeds", () => {
  const report = runPreflight({
    ...base,
    markdown: "![[architecture]]\n![[scan.tiff]]\n![[other-note]]",
    images: [
      { number: 1, label: "architecture", source: "assets/architecture.png", kind: "local" },
    ],
  });
  const embedIssue = report.issues.find((item) => item.id === "syntax:embed");
  assert.ok(embedIssue);
  assert.equal(embedIssue.line, 3);
  assert.match(embedIssue.detail, /共 1 处/);
});

test("wikiTarget distinguishes subpath image embeds from same-basename note embeds", () => {
  // 1) Subpath extensionless wiki image resolves cleanly; standard markdown image does NOT swallow ![[diagram]].
  const report = runPreflight({
    ...base,
    markdown: "![[assets/arch]]\n![](assets/diagram.png)\n![[diagram]]",
    images: [
      { number: 1, label: "assets/arch", source: "posts/2026/assets/arch.png", kind: "local", wiki: true, wikiTarget: "assets/arch" },
      { number: 2, label: "", source: "assets/diagram.png", kind: "local", wiki: false },
    ],
  });
  const embedIssue = report.issues.find((item) => item.id === "syntax:embed");
  assert.ok(embedIssue);
  assert.equal(embedIssue.line, 3);
  assert.match(embedIssue.detail, /共 1 处/);

  // 2) Legacy fallback (wiki undefined) also matches partial subpath suffixes.
  const fallbackReport = runPreflight({
    ...base,
    markdown: "![[assets/arch]]\n![[other-note]]",
    images: [
      { number: 1, label: "assets/arch", source: "posts/2026/assets/arch.png", kind: "local" },
    ],
  });
  const fallbackIssue = fallbackReport.issues.find((item) => item.id === "syntax:embed");
  assert.ok(fallbackIssue);
  assert.equal(fallbackIssue.line, 2);
  assert.match(fallbackIssue.detail, /共 1 处/);
});

test("block reference markers on CRLF lines are detected", () => {
  const report = runPreflight({ ...base, markdown: "一段文字 ^my-block-1\r\n第二段。\r\n" });
  const issue = report.issues.find((item) => item.id === "syntax:blockref");
  assert.ok(issue);
  assert.equal(issue.line, 1);
});

test("preflight detail strings omit unmapped body line numbers", () => {
  const markdown = [
    "<!-- unclosed",
    "",
    "```js",
    `const s = "${"a".repeat(120)}";`,
    "```",
    "",
    "| a | b | c | d | e |",
    "| --- | --- | --- | --- | --- |",
    `| ${"x".repeat(40)} | 2 | 3 | 4 | 5 |`,
  ].join("\n");
  const report = runPreflight({ ...base, markdown });
  for (const id of ["syntax:html-comment-unclosed", "code:long:3", "table:wide:7", "table:long:9"]) {
    const issue = report.issues.find((item) => item.id === id);
    assert.ok(issue, `expected issue ${id}`);
    assert.ok(issue.line > 0);
    assert.doesNotMatch(issue.detail ?? "", /第\s*\d+\s*行/);
  }
});

test("fenced code inside blockquotes does not trigger syntax false positives", () => {
  const markdown = "> ```md\n> ==not highlight==\n> [[not wikilink]]\n> ```\n";
  const report = runPreflight({ ...base, markdown });
  assert.equal(report.issues.some((item) => item.id === "syntax:highlight"), false);
  assert.equal(report.issues.some((item) => item.id === "syntax:wikilink"), false);
});

test("preflightHash includes bodyTitleRepeated", () => {
  assert.notEqual(
    preflightHash({ ...base, bodyTitleRepeated: false }),
    preflightHash({ ...base, bodyTitleRepeated: true }),
  );
});
