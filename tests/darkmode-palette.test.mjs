import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";
import { TOKEN_COLORS } from "../src/core/syntax.ts";
import { publisherThemes } from "../src/themes/index.ts";
import { renderDocument } from "../src/core/markdown.ts";
import { composite, contrastRatio, parseCssColor } from "../src/core/contrast.ts";
const dom = new JSDOM(
  "<!doctype html><html><head></head><body></body></html>",
  { runScripts: "outside-only" },
);
const previousParser = globalThis.DOMParser;
globalThis.DOMParser = dom.window.DOMParser;
const require = createRequire(import.meta.url);
// The official algorithm runs here as a pure color model; browser tests also
// measure the computed DOM result, since the conversion model alone is not proof.
dom.window.eval(readFileSync(require.resolve("mp-darkmode"), "utf8"));
const dm = dom.window.Darkmode;
dm.run([], {
  mode: "dark",
  defaultDarkTextColor: "#989898",
  needJudgeFirstPage: false,
});
after(() => { globalThis.DOMParser = previousParser; dom.window.close(); });
for (const theme of publisherThemes)
  test(`${theme.id}: every code token has readable light and converted-dark contrast`, () => {
    const pre = dom.window.document.createElement("pre");
    pre.style.cssText = theme.styles.pre;
    const light = pre.style.backgroundColor,
      dark = dm.getDmBgColor(light);
    for (const [token, color] of Object.entries(TOKEN_COLORS)) {
      assert.ok(dm.getContrast(color, light) >= 4.5, `${token} light`);
      assert.ok(
        dm.getContrast(dm.getDmFontColor(color, dark), dark) >= 4.5,
        `${token} dark: ${color}`,
      );
    }
  });

const richMarkdown = [
  "## 二级标题",
  "### 三级标题",
  "#### 四级标题",
  "##### 五级标题",
  "###### 六级标题",
  "正文 **加粗** *斜体* ~~删除线~~ [链接](https://example.com) `行内代码`",
  "> 引用裸文字 **引用加粗**\n>\n> 引用段落 `引用代码`\n>\n> - 引用列表\n>   - 嵌套项",
  // Tinted boxes turn gray in dark mode, so every inline mark inside one is checked.
  "> 引用里的 *斜体* 和 [引用链接](https://example.com)\n>\n> > 嵌套引用 *斜体* **加粗** [嵌套链接](https://example.com)\n>\n> - 引用列表项里的 *斜体* 和 [列表链接](https://example.com)",
  "- 松散第一项\n\n- 松散第二项",
  "1. 有序第一项\n2. 有序第二项",
  "| 表头 *斜体* [表头链接](https://example.com) | 内容 |\n| --- | --- |\n| 单元格 | **表格加粗** *斜体* [链接](https://example.com) |",
  "---",
  "```python\n# 注释\nvalue = '代码'\n```",
].join("\n\n");

for (const theme of publisherThemes)
  test(`${theme.id}: every text node keeps >= 4.5:1 contrast in light and converted-dark mode`, () => {
    const html = renderDocument(`${richMarkdown}\n\n![缺失示意图](missing.png)`, "文章标题", "公众号", "作者", "栏目", "01", theme.styles, {
      showTitle: true, showAccount: true, bodySignature: "作者", footerEnabled: true, footerText: "页尾文字", legacyDecorations: false,
    }, { "missing.png": "" });
    const doc = new dom.window.DOMParser().parseFromString(html, "text/html");
    const root = doc.body.firstElementChild;
    const chainOf = (element) => {
      const chain = [];
      for (let node = element; node; node = node.parentElement) chain.unshift(node);
      return chain;
    };
    const walker = doc.createTreeWalker(root, dom.window.NodeFilter.SHOW_TEXT);
    let checked = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent.trim();
      if (!text) continue;
      const chain = chainOf(node.parentElement);
      let foreground = [0, 0, 0, 1];
      for (const element of [...chain].reverse()) {
        const parsed = parseCssColor(element.style?.color || "");
        if (parsed && parsed[3] > 0) { foreground = parsed; break; }
      }
      let background = [255, 255, 255];
      for (const element of chain) {
        const parsed = parseCssColor(element.style?.backgroundColor || "");
        if (parsed && parsed[3] > 0) background = composite(parsed, background);
      }
      const light = contrastRatio(composite(foreground, background), background);
      const darkBg = dm.getDmBgColor(`rgb(${background.map(Math.round).join(",")})`);
      const darkFg = dm.getDmFontColor(`rgb(${foreground.slice(0, 3).map(Math.round).join(",")})`, darkBg);
      const dark = dm.getContrast(darkFg, darkBg);
      const label = `${theme.id} "${text.slice(0, 16)}"`;
      assert.ok(light >= 4.5, `${label} light ${light.toFixed(2)}`);
      assert.ok(dark >= 4.5, `${label} dark ${dark.toFixed(2)}`);
      checked += 1;
    }
    assert.ok(checked >= 30, `expected full coverage, got ${checked} text nodes`);
  });
