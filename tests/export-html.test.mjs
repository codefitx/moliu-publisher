import test, { after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { finalizeWechatHtml } from "../src/core/wechat-html.ts";
import { findMermaidBlocks, imageReferences, plainTextFromHtml, renderDocument, renderInlineHtml, stripTitleWithMap } from "../src/core/markdown.ts";
import { publisherThemes } from "../src/themes/index.ts";

const dom = new JSDOM();
const previousParser = globalThis.DOMParser;
globalThis.DOMParser = dom.window.DOMParser;
after(() => { globalThis.DOMParser = previousParser; dom.window.close(); });
const parse = (html) => new dom.window.DOMParser().parseFromString(html, "text/html");
const options = { showTitle: true, showAccount: true, bodySignature: '作者', footerEnabled: true, footerText: "第一行\n第二行", legacyDecorations: false };
const code = 'def agent():\n    value = "<tag> & 中文"\n\n    return value\n';
const markdown = `![流程图](diagram.png)\n\n\`\`\`python\n${code}\`\`\`\n\n| 项目 | 内容 |\n| --- | --- |\n| 长英文 | tool_calling_verification_20261029 |`;

for (const theme of publisherThemes) {
  test(`${theme.id}: exported content carries its layout without preview CSS`, () => {
    const html = renderDocument(markdown, "标题", "账号", "作者", "", "", theme.styles, options);
    const doc = parse(html), plain = plainTextFromHtml(html);
    const article = doc.body.firstElementChild, img = doc.querySelector("img"), codeBlock = doc.querySelector("[data-moliu-code]");
    // A natural 376px diagram must keep the same proportion at phone/desktop widths.
    assert.equal(img.style.width, "100%");
    assert.equal(img.style.height, "auto");
    assert.equal(article.style.width, "100%");
    assert.equal(article.style.maxWidth, "100%");
    assert.equal(article.style.boxSizing, "border-box");
    assert.equal(article.style.overflowWrap, "anywhere");
    assert.equal(doc.querySelector("table").style.tableLayout, "fixed");
    assert.equal(codeBlock.style.whiteSpace, "pre-wrap");
    assert.equal(codeBlock.style.overflowWrap, "anywhere");
    assert.equal(codeBlock.style.boxSizing, "border-box");
    assert.equal(codeBlock.style.maxWidth, "100%");
    assert.equal(codeBlock.querySelectorAll("[data-moliu-code-line]").length, code.replace(/\n$/, "").split("\n").length);
    assert.ok(plain.includes(code.trimEnd()), "plain text preserves exact code whitespace");
    for (const cell of doc.querySelectorAll("th,td")) assert.equal(cell.style.overflowWrap, "anywhere");
    assert.ok(codeBlock.querySelector('span[style*="color:#"]'), "code highlighting survives export");
    assert.equal(article.lastElementChild.textContent, options.footerText);
    assert.equal(doc.querySelector("[data-ignore-width], [data-ignore-dm], [data-no-dark]"), null, "do not silence WeChat checks or conversion");
    assert.equal(img.style.backgroundColor, docStyle(`background-color:${theme.imageMatte}`).backgroundColor);
    assert.equal(finalizeWechatHtml(html), html, "re-normalizing keeps the theme image matte");
  });

  test(`${theme.id}: standalone and full exports preserve inherited typography`, () => {
    const bodyStyle = docStyle(theme.styles.body);
    for (const html of [renderInlineHtml("1. 列表", theme.styles), renderDocument("1. 列表", "标题", "", "", "", "", theme.styles)]) {
      const article = parse(html).body.firstElementChild;
      for (const key of ["fontFamily", "fontSize", "lineHeight", "letterSpacing", "color"]) {
        assert.equal(article.style[key], bodyStyle[key]);
      }
      assert.equal(article.style.padding, docStyle(theme.styles.article).padding, "article padding wins over body reset");
    }
  });
}

test("code blocks use semantic line paragraphs instead of pre or inline br runs", () => {
  const source = "```python\n    a = 1\n\n    b = 2\n```";
  const html = renderDocument(source, "标题", "", "", "", "", publisherThemes[0].styles, options);
  const doc = parse(html);
  assert.equal(doc.querySelector("pre, code"), null);
  const block = doc.querySelector("[data-moliu-code]");
  assert.ok(block, "line-based code container");
  const lines = [...block.querySelectorAll("[data-moliu-code-line]")];
  assert.equal(lines.length, 3);
  for (const line of lines) {
    assert.equal(line.tagName, "P");
    assert.equal(line.style.fontSize, "inherit");
    assert.equal(line.style.lineHeight, "inherit");
  }
  const breakLines = lines.filter(line => line.querySelector("br"));
  assert.equal(breakLines.length, 1, "blank lines use br inside their own paragraphs");
  assert.ok(breakLines.every(line => !line.textContent));
  // Indented lines hand their continuation the same offset instead of the margin.
  assert.deepEqual(lines.map(line => [line.style.paddingLeft, line.style.textIndent]), [
    ["2.4em", "-2.4em"], ["0px", ""], ["2.4em", "-2.4em"],
  ]);
  assert.ok(block.textContent.includes("\u00a0"), "indentation uses non-breaking spaces");
  assert.ok(block.querySelector('span[style*="color:#"]'), "syntax highlighting survives");
  const leaf = block.querySelector("span[leaf]");
  assert.ok(leaf?.getAttribute("style")?.includes("color"), "code leaf keeps a style attribute");
  assert.ok(!html.includes("<pre"), "no pre element for WeChat code blocks");
});

test("whole-block highlighting and Tab whitespace survive line splitting", () => {
  const source = '```python\n\tmessage = """first\n\tsecond  value\nthird"""\n```';
  const html = renderDocument(source, "", "", "", "", "", publisherThemes[0].styles);
  const doc = parse(html);
  const lines = [...doc.querySelectorAll("[data-moliu-code-line]")];
  assert.equal(lines.length, 3);
  assert.equal(lines[0].querySelectorAll("[data-moliu-code-tab]").length, 1);
  const stringColor = lines[0].querySelector('span[style*="color:#"]').style.color;
  const continuedString = lines[1].querySelector('span[style*="color:#"]');
  assert.ok(continuedString.textContent.includes("second"));
  assert.equal(continuedString.style.color, stringColor);
  assert.equal(plainTextFromHtml(html), '\tmessage = """first\n\tsecond  value\nthird"""');
  // A Tab counts as the four spaces it was expanded to.
  assert.deepEqual(lines.map(line => line.style.paddingLeft), ['2.4em', '2.4em', '0px']);
});

test("the hanging indent follows each line and stops at eight characters", () => {
  const source = "```text\n    four\n        eight\n" + " ".repeat(16) + "sixteen\n```";
  const html = renderDocument(source, "", "", "", "", "", publisherThemes[0].styles);
  const lines = [...parse(html).querySelectorAll("[data-moliu-code-line]")];
  // em is used in place of ch, which no WeChat editor build is known to keep.
  assert.deepEqual(lines.map(line => line.style.paddingLeft), ["2.4em", "4.8em", "4.8em"]);
  // Every indented line pulls its first line back to the margin; blank lines stay plain.
  assert.deepEqual(lines.map(line => line.style.textIndent), ["-2.4em", "-4.8em", "-4.8em"]);
  // Only the style changed; the code itself keeps its exact whitespace.
  assert.ok(plainTextFromHtml(html).includes(" ".repeat(16) + "sixteen"));
});

function docStyle(css) {
  const element = dom.window.document.createElement("div");
  element.setAttribute("style", css);
  return element.style;
}

test("export preserves local image mapping, missing-image markers and escaped text", () => {
  const data = "data:image/png;base64,iVBORw0KGgo=";
  const doc = parse(renderDocument('![[diagram.png]]\n\n![缺失](missing.png)', '<script>alert(1)</script>', '', '', '', '', undefined, options, { 'diagram.png': data, 'missing.png': '' }));
  assert.equal(doc.querySelector("img").getAttribute("src"), data);
  assert.equal(doc.querySelectorAll("img").length, 1);
  assert.match(doc.body.textContent, /图片待补：缺失/);
  const placeholder = [...doc.querySelectorAll("span:not([leaf])")].find((span) => span.textContent.startsWith("图片待补："));
  assert.ok(placeholder, "missing-image placeholder keeps its own styled span");
  assert.equal(placeholder.style.borderTopStyle, "dashed", "missing-image placeholder is visibly styled");
  assert.ok(placeholder.style.backgroundColor, "missing-image placeholder has a tinted background");
  assert.ok(placeholder.style.color, "missing-image placeholder has an explicit text color");
  assert.equal(doc.querySelector("h1").textContent, "<script>alert(1)</script>");
  assert.equal(doc.querySelector("script"), null);
});

for (const theme of publisherThemes) {
  test(`${theme.id}: exported structure and color pairs survive editor import`, () => {
    const html = renderDocument('> 引用 **强调**\n>\n> - 子列表\n\n##### 五级\n\n###### 六级\n\n| 左 | 中 | 右 |\n| :-- | :-: | --: |\n| 一 | 二 | 三 |', '标题', '账号', '作者', '栏目', '01', theme.styles, options);
    const doc = parse(html), root = doc.body.firstElementChild;
    assert.equal(root.tagName, 'SECTION');
    assert.equal(root.style.backgroundColor, 'rgb(255, 255, 255)');
    assert.equal(doc.querySelector('article, header, footer, script, style, [class]'), null);
    for (const leaf of doc.querySelectorAll('span[leaf]')) assert.equal(leaf.querySelector('p,section,table,tr,td,ul,ol,li,pre,blockquote,h1,h2,h3,h4,h5,h6'), null);
    // h5 and h6 step down in size instead of matching the body.
    assert.deepEqual([...doc.querySelectorAll('h5')].map(h => h.style.fontSize), ['15px']);
    assert.deepEqual([...doc.querySelectorAll('h6')].map(h => h.style.fontSize), ['14px']);
    assert.deepEqual([...doc.querySelectorAll('th')].map(c => c.style.textAlign), ['left','center','right']);
    assert.deepEqual([...doc.querySelectorAll('td')].map(c => c.style.textAlign), ['left','center','right']);
    assert.doesNotMatch(html, /!important|-webkit-text-fill-color|position:\s*(absolute|fixed)|display:\s*(grid|flex)/);
  });
}

for (const theme of publisherThemes) {
  test(`${theme.id}: blockquotes and loose lists trim trailing margins and use scoped colors`, () => {
    const source = '> 第一段引用\n>\n> 第二段 **强调**\n\n- 松散第一项\n\n- 松散第二项\n  - 子项\n\n> 结尾是代码：\n>\n> ```text\n> ok\n> ```';
    const doc = parse(renderDocument(source, '', '', '', '', '', theme.styles));
    const [firstQuote, lastQuote] = doc.querySelectorAll('blockquote');
    const quoteParagraphs = firstQuote.querySelectorAll(':scope > p');
    assert.equal(quoteParagraphs.length, 2);
    assert.equal(quoteParagraphs[0].style.marginBottom, '12px');
    assert.equal(quoteParagraphs[1].style.marginBottom, '0px');
    assert.equal(quoteParagraphs[0].style.color, docStyle(theme.styles.blockquoteP).color);
    assert.equal(quoteParagraphs[1].querySelector('strong').style.color, docStyle(theme.styles.blockquoteStrong).color);
    const looseItems = doc.querySelectorAll('ul')[0].querySelectorAll(':scope > li');
    assert.equal(looseItems[0].querySelector('p').style.marginBottom, '0px');
    assert.equal(looseItems[1].querySelector('p').style.marginBottom, '8px');
    assert.equal(looseItems[1].querySelector('ul').style.marginBottom, '0px');
    assert.equal(lastQuote.querySelector('[data-moliu-code]').style.marginBottom, '0px');
  });
}

test('plain fallback retains metadata, hard breaks, cell separators and exact code whitespace', () => {
  const source = '甲  \n乙\n\n| 左 | 右 |\n| --- | --- |\n| 丙 | 丁 |\n\n```text\n    a\n\n\n\n    b\n```';
  const text = plainTextFromHtml(renderDocument(source, '标题', '账号', '作者', '', '', undefined, options));
  assert.match(text, /账号\n+标题\n+作者\n+甲\n乙/);
  assert.match(text, /左\t右\n/);
  assert.match(text, /丙\t丁\n/);
  assert.ok(text.includes('    a\n\n\n\n    b\n'));
  assert.ok(text.endsWith('第一行\n第二行'));
});

for (const theme of publisherThemes) {
  test(`${theme.id}: top-level blockquotes keep their accent border while nested quotes use a thinner rule`, () => {
    const doc = parse(renderDocument('> 顶层引用\n>\n> > 嵌套引用', '', '', '', '', '', theme.styles));
    const [outer, inner] = doc.querySelectorAll('blockquote');
    assert.equal(outer.style.borderLeftStyle, 'solid');
    assert.equal(outer.style.borderLeftWidth, theme.id === 'editorial' ? '2px' : '3px');
    // No fill behind quote text: a light box turns gray in WeChat dark mode.
    assert.equal(outer.style.backgroundColor, '');
    assert.notEqual(outer.style.marginTop, '12px');
    assert.equal(inner.style.marginTop, '12px');
    assert.equal(inner.style.borderLeftStyle, 'solid');
    assert.equal(inner.style.borderLeftWidth, '1px');
  });
}

test('HTML comments are stripped from body, plain text and asset scans while code examples stay intact', () => {
  const source = [
    '<!--',
    '公众号：内部备注',
    '封面图：secret-cover.jpg',
    '-->',
    '',
    '正文 <!-- 行内备注 --> 继续。',
    '',
    '![[commented.png]]',
    '<!-- ![hidden](hidden.png) -->',
    '',
    '```html',
    '<!-- 代码示例保留 -->',
    '```',
    '',
    '行内代码 `<!-- 行内示例保留 -->`',
    '',
    '<!-- 未闭合注释到文末',
  ].join('\n');
  const html = renderDocument(source, '标题', '', '', '', '', undefined, undefined, { 'commented.png': 'data:image/png;base64,AA==' });
  const plain = plainTextFromHtml(html);
  assert.ok(!plain.includes('内部备注'));
  assert.ok(!plain.includes('secret-cover.jpg'));
  assert.ok(!plain.includes('行内备注'));
  assert.ok(!plain.includes('hidden.png'));
  assert.ok(!plain.includes('未闭合注释'));
  assert.ok(plain.includes('正文 继续。'));
  assert.ok(plain.includes('<!-- 代码示例保留 -->'));
  assert.ok(plain.includes('<!-- 行内示例保留 -->'));
  assert.deepEqual(imageReferences(source).map((ref) => ref.source), ['commented.png']);

  const withMermaid = '<!--\n```mermaid\nflowchart TD\nA---B\n```\n-->\n\n```mermaid\nflowchart TD\nC-->D\n```\n';
  const blocks = findMermaidBlocks(withMermaid);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].code, 'flowchart TD\nC-->D');
  assert.equal(withMermaid.slice(blocks[0].start, blocks[0].end), blocks[0].full);
});

test('comment stripping preserves indented code, handles trailing text, and still escapes raw HTML', () => {
  const source = [
    '示例：',
    '',
    '    <!-- 缩进代码里的注释保留 -->',
    '',
    '段落',
    '    <!-- 懒延续行里的注释移除 -->',
    '',
    '<!-- 行首注释 --> 后接文字保留',
    '',
    '<div>原始 HTML</div>',
  ].join('\n');
  const html = renderInlineHtml(source);
  const plain = plainTextFromHtml(html);
  assert.ok(plain.includes('<!-- 缩进代码里的注释保留 -->'));
  assert.ok(!plain.includes('懒延续行里的注释移除'));
  assert.ok(plain.includes('后接文字保留'));
  assert.ok(!plain.includes('行首注释'));
  assert.ok(!plain.includes('原始 HTML') === false, 'escaped tag text remains readable');
  assert.equal(parse(html).querySelector('div,script'), null);
  assert.ok(html.includes('&lt;div&gt;'));
});

test('Mermaid discovery uses real fences and preserves exact source ranges', () => {
  const source = '````markdown\n```mermaid\nflowchart TD\nA-->B\n```\n````\n\n> ~~~mermaid\n> flowchart TD\n> A-->B\n> ~~~\n\n```mermaid\nflowchart TD\nA-->B\n```\n';
  const blocks = findMermaidBlocks(source);
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks.map(b => b.prefix), ['> ', '']);
  for (const b of blocks) assert.equal(source.slice(b.start, b.end), b.full);
  assert.ok(blocks[1].start > source.indexOf('````\n'));
  assert.deepEqual(findMermaidBlocks('    ```mermaid\n    A-->B\n    ```'), []);
  assert.equal(findMermaidBlocks('```mermaid\r\nA-->B\r\n```')[0].code, 'A-->B');
  assert.equal(findMermaidBlocks('```Mermaid\nA-->B\n```').length, 1);
  assert.equal(findMermaidBlocks('```MERMAID\nA-->B\n```').length, 1);
});

test('ordinary links stay clickable; unsafe URLs and raw HTML cannot become executable', () => {
  const doc = parse(renderInlineHtml('[正常](https://example.com?q=1&b=2) [坏](javascript:alert(1)) <script>alert(1)</script>'));
  assert.equal(doc.querySelector('script'), null);
  assert.equal(doc.querySelectorAll('a').length, 1);
  assert.equal(doc.querySelector('a').getAttribute('href'), 'https://example.com?q=1&b=2');
});

test('PNG width hints are intrinsic pixels, and repeated normalization adds no nesting', () => {
  const image = 'data:image/png;base64,' + readFileSync(new URL('./fixtures/transparent-diagram.png', import.meta.url)).toString('base64');
  const html = renderDocument('![透明图](a.png)\n\n- 列表\n\n> 引用', '标题', '账号', '', '', '', undefined, options, {'a.png': image});
  assert.equal(parse(html).querySelector('img').getAttribute('data-w'), '240');
  assert.equal(parse(html).querySelector('img').getAttribute('width'), null);
  assert.equal(finalizeWechatHtml(html), html);
  assert.equal(parse(html).querySelector('span[leaf] span[leaf]'), null);

  const upperImage = 'DATA:image/png;base64,' + readFileSync(new URL('./fixtures/transparent-diagram.png', import.meta.url)).toString('base64');
  const upperHtml = renderDocument(`![透明图](${upperImage})`, '标题', '账号', '', '', '', undefined, bare);
  assert.equal(parse(upperHtml).querySelector('img').getAttribute('data-w'), '240');
});

test('trailing images in a last paragraph drop their bottom margin', () => {
  const first = parse(renderDocument(`文字\n![](${pixel})`, '标题', '账号', '', '', '', undefined, bare));
  const lastImg = [...first.querySelectorAll('img')].at(-1);
  assert.equal(lastImg.style.marginBottom, '0px');

  const second = parse(renderDocument(`![](${pixel})\n![](${pixel})`, '标题', '账号', '', '', '', undefined, bare));
  const imgs = second.querySelectorAll('img');
  assert.equal(imgs[1].style.marginBottom, '0px');
});

test('single-line code blocks omit the trailing blank line and redundant inherited styles', () => {
  const html = renderInlineHtml("```python\nprint(1)\n```\n");
  const lines = [...parse(html).querySelectorAll("[data-moliu-code-line]")];
  assert.equal(lines.length, 1);
  const style = lines[0].getAttribute("style") || "";
  assert.doesNotMatch(style, /white-space|word-break|overflow-wrap|font-family/);
});

const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const bare = { showTitle: false, footerEnabled: false, footerText: '', legacyDecorations: false };
const blocks = { blockquote: '> 难度：零基础友好', h2: '## 小节', hr: '---', section: '```python\nprint(1)\n```',
  table: '| 左 | 右 |\n| --- | --- |\n| 甲 | 乙 |', img: `![示意图](${pixel})` };
const ruleOf = (theme, tag) => theme.styles[tag === 'section' ? 'pre' : tag];
// An edge image sits in a bare paragraph; its margin is the one that shows.
const edgeBlock = (element) => element.tagName === 'P' && element.querySelector('img') && !element.textContent.trim() ? element.querySelector('img') : element;

for (const theme of publisherThemes) {
  test(`${theme.id}: a leading or trailing quote, heading, rule, code block, table or image adds no margin outside the body`, () => {
    const body = (source) => parse(renderDocument(source, '', '', '', '', '', theme.styles, bare)).body.firstElementChild;
    for (const [tag, source] of Object.entries(blocks)) {
      const lead = edgeBlock(body(`${source}\n\n正文`).firstElementChild);
      assert.equal(lead.tagName.toLowerCase(), tag, source);
      assert.equal(lead.style.marginTop, '0px', `${tag} opens the body flush with the article padding`);
      assert.equal(lead.style.marginBottom, docStyle(ruleOf(theme, tag)).marginBottom, `${tag} keeps its spacing below`);
      const trail = edgeBlock(body(`正文\n\n${source}`).lastElementChild);
      assert.equal(trail.tagName.toLowerCase(), tag, source);
      assert.equal(trail.style.marginBottom, '0px', `${tag} ends the body flush with the article padding`);
      assert.equal(trail.style.marginTop, docStyle(ruleOf(theme, tag)).marginTop, `${tag} keeps its spacing above`);
      const lone = edgeBlock(body(source).firstElementChild);
      assert.equal(lone.style.marginTop, '0px'); assert.equal(lone.style.marginBottom, '0px', `${tag} alone carries no outer margin`);
    }
    // Only the outer edges are flush; the same block further down keeps its spacing.
    const [, later] = parse(renderDocument('> 引用\n\n> 第二段引用', '', '', '', '', '', theme.styles, bare)).querySelectorAll('blockquote');
    assert.equal(later.style.marginTop, docStyle(theme.styles.blockquote).marginTop);
    assert.equal(body('开头段落。\n\n第二段。').firstElementChild.style.cssText, docStyle(theme.styles.p).cssText, 'a leading paragraph gains no redundant declaration');
    assert.equal(edgeBlock(parse(renderInlineHtml('> 引用', theme.styles)).body.firstElementChild.firstElementChild).style.marginTop, '0px', 'inline export too');
  });

  test(`${theme.id}: the last header line ends at the header rule instead of adding its own margin`, () => {
    const decorations = { showTitle: true, showAccount: true, footerEnabled: false, footerText: '', legacyDecorations: false };
    const header = (options, label = '', signature = '') => parse(renderDocument('正文。', '标题', '账号', '', label, '01', theme.styles,
      { ...decorations, ...options, bodySignature: signature })).body.firstElementChild.firstElementChild;
    // The title, the account and the brand line each close the header in turn.
    for (const [options, label, tag] of [[{}, '', 'H1'], [{ showTitle: false }, '', 'P'], [{ showTitle: false, showAccount: false }, '栏目', 'P']]) {
      const last = header(options, label).lastElementChild;
      assert.equal(last.tagName, tag);
      assert.equal(last.style.marginBottom, '0px', label || tag);
    }
    // An author line under the title is flush already; the title above it keeps its spacing.
    const withAuthor = header({}, '', '署名');
    assert.equal(withAuthor.lastElementChild.textContent, '署名');
    assert.equal(withAuthor.lastElementChild.style.marginBottom, '0px');
    assert.equal(withAuthor.lastElementChild.previousElementSibling.style.marginBottom, docStyle(theme.styles.title).marginBottom);
  });
}

test('a top or bottom margin declared with !important or as a longhand is cleared the same way', () => {
  const styles = { ...publisherThemes[0].styles, blockquote: 'margin:36px 0 !important;border-left:2px solid #a34d3c', hr: 'margin-top:30px !important;margin-bottom:12px;border:0' };
  const styleOf = (tag, source) => parse(renderDocument(source, '', '', '', '', '', styles, bare)).querySelector(tag).getAttribute('style');
  assert.match(styleOf('blockquote', '> 引用\n\n正文'), /margin:0 0 36px\s*!important/);
  assert.match(styleOf('blockquote', '正文\n\n> 引用'), /margin:36px 0 0\s*!important/);
  assert.match(styleOf('hr', '---\n\n正文'), /margin-top:0\s*!important;margin-bottom:12px/);
  assert.match(styleOf('hr', '正文\n\n---'), /margin-top:30px\s*!important;margin-bottom:0/);
});

test('stripTitleWithMap preserves exact 1-based source line numbers when H1 is not at the start', () => {
  const source = [
    '---',
    'title: meta',
    '---',
    '导语第一行',
    '',
    '# 正文标题',
    '',
    '正文第一行',
  ].join('\n');
  const { body, lineMap } = stripTitleWithMap(source);
  const lines = body.split('\n');
  assert.equal(lines[0], '导语第一行');
  assert.equal(lineMap[0], 4);
  assert.equal(lines[2], '');
  assert.equal(lineMap[2], 7);
  assert.equal(lines[3], '正文第一行');
  assert.equal(lineMap[3], 8);
});

test('finalizeWechatHtml attaches data-w width metadata for PNG, JPEG, GIF, and WebP data URLs', () => {
  // 1) PNG 320x180
  const png = new Uint8Array(24);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  png.set([0x49, 0x48, 0x44, 0x52], 12);
  new DataView(png.buffer).setUint32(16, 320, false);
  new DataView(png.buffer).setUint32(20, 180, false);
  // 2) JPEG SOF0 640x480
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x01, 0x01, 0x11, 0x00]);
  // 3) GIF 400x200
  const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x90, 0x01, 0xc8, 0x00]);
  // 4) WebP VP8L 500x300
  const webp = new Uint8Array(25);
  webp.set([0x52, 0x49, 0x46, 0x46], 0);
  webp.set([0x57, 0x45, 0x42, 0x50], 8);
  webp.set([0x56, 0x50, 0x38, 0x4c], 12);
  webp[20] = 0x2f;
  new DataView(webp.buffer).setUint32(21, 499 | (299 << 14), true);

  const toUrl = (mime, bytes) => `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
  const html = finalizeWechatHtml([
    `<img src="${toUrl('image/png', png)}">`,
    `<img src="${toUrl('image/jpeg', jpg)}">`,
    `<img src="${toUrl('image/gif', gif)}">`,
    `<img src="${toUrl('image/webp', webp)}">`,
  ].join(''));
  const widths = [...parse(html).querySelectorAll('img')].map((el) => el.getAttribute('data-w'));
  assert.deepEqual(widths, ['320', '640', '400', '500']);
});

test('finalizeWechatHtml handles >64KB JPEG APP1 EXIF metadata, whitespace-wrapped base64, and precomputed imageWidths', () => {
  // JPEG with 70KB APP1 padding across two segments before SOF0 (1280x720)
  const app1Len = 35_000;
  const jpg = new Uint8Array(2 + (2 + 2 + app1Len) * 2 + 2 + 11);
  const view = new DataView(jpg.buffer);
  let off = 0;
  jpg[off++] = 0xff; jpg[off++] = 0xd8;
  for (let s = 0; s < 2; s += 1) {
    jpg[off++] = 0xff; jpg[off++] = 0xe1;
    view.setUint16(off, app1Len + 2, false);
    off += 2 + app1Len;
  }
  jpg[off++] = 0xff; jpg[off++] = 0xc0;
  view.setUint16(off, 11, false);
  jpg[off + 2] = 8;
  view.setUint16(off + 3, 720, false);
  view.setUint16(off + 5, 1280, false);

  // Whitespace-wrapped PNG 240x120
  const png = new Uint8Array(24);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  png.set([0x49, 0x48, 0x44, 0x52], 12);
  new DataView(png.buffer).setUint32(16, 240, false);
  new DataView(png.buffer).setUint32(20, 120, false);
  const wrappedPng = Buffer.from(png).toString('base64').replace(/(.{8})/g, '$1\n');

  const fakeSrc = 'data:image/png;base64,INVALID';
  const html = finalizeWechatHtml([
    `<img src="data:image/jpeg;base64,${Buffer.from(jpg).toString('base64')}">`,
    `<img src="data:image/png;base64,${wrappedPng}">`,
    `<img src="${fakeSrc}">`,
  ].join(''), '#efede7', { [fakeSrc]: 999 });
  const widths = [...parse(html).querySelectorAll('img')].map((el) => el.getAttribute('data-w'));
  assert.deepEqual(widths, ['1280', '240', '999']);
});

test("code-block leading NBSP indentation stays inside span[leaf] and whitespace-only lines omit hanging indent", () => {
  const source = "```python\ndef f():\n    return 1\n    \n        x = 2\n```";
  const html = renderInlineHtml(source);
  const doc = parse(html);
  const lines = [...doc.querySelectorAll("[data-moliu-code-line]")];
  assert.equal(lines.length, 4);
  for (const line of lines) {
    const bareTextNodes = [...line.childNodes].filter((node) => node.nodeType === 3);
    assert.equal(bareTextNodes.length, 0, `unexpected bare text node in code line: ${line.innerHTML}`);
  }
  // Highlighted indented line keeps leading NBSP inside <span leaf="">.
  assert.ok(lines[1].querySelector("span[leaf]").textContent.startsWith("\u00a0\u00a0\u00a0\u00a0return"));
  // Whitespace-only line keeps NBSP inside <span leaf=""> without spurious hanging indent.
  assert.equal(lines[2].querySelector("span[leaf]").textContent, "\u00a0\u00a0\u00a0\u00a0");
  assert.equal(lines[2].style.textIndent, "");
  // Deeper line preserves hanging indent.
  assert.equal(lines[3].style.textIndent, "-4.8em");
});

test("lists carry explicit list-style-type, font-size, and color across themes", () => {
  const source = "- 条目一\n\n- 条目二\n  - 子项\n\n1. 有序一\n\n> - 引用条目";
  for (const theme of publisherThemes) {
    const doc = parse(renderDocument(source, "", "", "", "", "", theme.styles, bare));
    const root = doc.body.firstElementChild;
    assert.equal(root.style.padding, "0px");
    const [topUl, nestedUl, quoteUl] = [...doc.querySelectorAll("ul")];
    const ol = doc.querySelector("ol");
    assert.equal(topUl.style.listStyleType, "disc");
    assert.equal(topUl.style.fontSize, "16px");
    assert.equal(nestedUl.style.listStyleType, "circle");
    assert.equal(ol.style.listStyleType, "decimal");
    assert.equal(ol.style.fontSize, "16px");
    assert.equal(quoteUl.style.listStyleType, "disc");
    assert.equal(quoteUl.style.fontSize, "15px");
    const looseP = topUl.querySelector(":scope > li > p");
    assert.equal(looseP.style.fontSize, "16px");
    assert.ok(looseP.style.color);
    const quoteLi = quoteUl.querySelector("li");
    assert.equal(quoteLi.style.fontSize, "15px");
    assert.equal(quoteLi.style.color, docStyle(theme.styles.blockquoteLi).color);
  }
});

test("finalizeWechatHtml compacts CSSOM inline styles losslessly and stays idempotent", () => {
  const input = '<p style="font-family: SFMono-Regular, &quot;Liberation Mono&quot;, monospace; color: rgb(18, 62, 108); margin: 0px 0px 12px; border-width: 1px 0px 0px; border-image: none; background-color: rgba(0, 0, 0, 0.5);">hi</p>';
  const once = finalizeWechatHtml(input);
  assert.ok(!once.includes("rgb("), `expected hex colors, got: ${once}`);
  assert.ok(!once.includes("border-image"), `expected border-image stripped, got: ${once}`);
  assert.ok(once.includes("color:#123e6c"), `expected compact hex color, got: ${once}`);
  assert.ok(once.includes("Liberation Mono"), `expected font name spacing preserved, got: ${once}`);
  assert.ok(once.includes("rgba(0, 0, 0, 0.5)"), `expected rgba preserved, got: ${once}`);
  assert.ok(!once.includes("0px"), `expected 0px shortened to 0, got: ${once}`);
  assert.equal(finalizeWechatHtml(once), once, "compaction must be idempotent");
});

test("CJK punctuation flanking * emphasis matches Obsidian rendering without breaking code or ASCII", () => {
  const theme = publisherThemes[0].styles;
  const ep00 = "我是老卫。在这套**《2026–2027 现代 Python + AI 零基础入门》**全系列连载里，走到**“独立拆解（`Orchestral AI`）+ 个人 AI 智能体”**。";
  const rendered = renderDocument(ep00, "", "", "", "", "", theme);
  const doc = parse(rendered);
  const strongs = [...doc.querySelectorAll("strong")].map((el) => el.textContent);
  assert.deepEqual(strongs, [
    "《2026–2027 现代 Python + AI 零基础入门》",
    "“独立拆解（Orchestral AI）+ 个人 AI 智能体”",
  ]);
  assert.ok(!doc.body.textContent.includes("**"), "no literal ** markers should leak");

  const cases = renderDocument(
    "普通**加粗**、**（括号）**、*《斜体》*、Python**「特性」**介绍、这是**(重点)**内容、***粗斜体《测试》***。`**《代码》**` foo_bar_baz 2 * 3 * 4 foo*(bar)*baz",
    "", "", "", "", "", theme,
  );
  const caseDoc = parse(cases);
  assert.ok([...caseDoc.querySelectorAll("strong")].some((el) => el.textContent === "（括号）"));
  assert.ok([...caseDoc.querySelectorAll("em")].some((el) => el.textContent === "《斜体》"));
  assert.ok([...caseDoc.querySelectorAll("strong")].some((el) => el.textContent === "「特性」"));
  assert.ok([...caseDoc.querySelectorAll("strong")].some((el) => el.textContent === "(重点)"));
  assert.ok([...caseDoc.querySelectorAll("em strong")].some((el) => el.textContent === "粗斜体《测试》"));
  assert.equal(caseDoc.querySelector("code")?.textContent, "**《代码》**");
  assert.ok(caseDoc.body.textContent.includes("foo_bar_baz"));
  assert.ok(caseDoc.body.textContent.includes("2 * 3 * 4"));
  assert.ok(caseDoc.body.textContent.includes("foo*(bar)*baz"));
});
