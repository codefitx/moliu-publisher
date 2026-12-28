import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { DEFAULT_SETTINGS } from '../src/types.ts';
import { newDraft, readDraft } from '../src/core/drafts.ts';
import { extractTitle, hasTitleHeading, stripTitle, renderDocument, plainTextFromHtml } from '../src/core/markdown.ts';
import { publisherThemes } from '../src/themes/index.ts';
import { readingDocument, scaleHtmlFontSizes } from '../src/ui/reading-document.ts';

const { window } = new JSDOM('');
globalThis.DOMParser = window.DOMParser;

const source = '# 文章标题\n\n正文第一段。\n\n## 章节标题\n\n```python\n# 代码注释\nprint("hello")\n```\n\n| A | B |\n| --- | --- |\n| 一 | 二 |\n\n![图片](https://example.com/image.png)';
const settings = { ...DEFAULT_SETTINGS, accountName: '账号标识', authorName: '作者姓名' };
const render = (draft, theme) => renderDocument(stripTitle(source), draft.title, draft.account, draft.author, draft.label, draft.number, theme.styles, draft);

test('all themes separate native metadata from body HTML and text while preserving article content', () => {
  const draft = newDraft(settings, extractTitle(source, '文件名'));
  for (const theme of publisherThemes) {
    const body = render(draft, theme);
    const plain = plainTextFromHtml(body);
    assert.doesNotMatch(plain, /文章标题|账号标识|作者姓名/);
    for (const text of ['正文第一段。', '章节标题', '# 代码注释', 'A\tB', '一\t二']) assert.ok(plain.includes(text), text);
    const preview = new JSDOM(readingDocument(body, theme.styles.body, draft)).window.document;
    assert.equal(preview.querySelector('.wechat-heading h1').textContent, '文章标题');
    assert.equal(preview.querySelector('.wechat-meta').textContent, '作者姓名账号标识');
    assert.equal(preview.querySelectorAll('h1').length, 1);
    assert.equal(preview.querySelector('img').getAttribute('src'), 'https://example.com/image.png');
    assert.equal(preview.querySelector('.wechat-content>section').outerHTML, new JSDOM(body).window.document.body.innerHTML);
    assert.equal(preview.querySelector('.wechat-content>section').style.padding, '0px');
    assert.doesNotMatch(body, /wechat-heading|wechat-content|微信文章信息/);
  }
});

test('a note without an H1 never injects its filename fallback as a body title', () => {
  const plainNote = 'test';
  assert.equal(hasTitleHeading(plainNote), false);
  assert.equal(hasTitleHeading('```\n# 代码注释\n```'), false);
  assert.equal(hasTitleHeading('# 真正标题\n\ntest'), true);
  const title = extractTitle(plainNote, '未命名 8');
  assert.equal(title, '未命名 8');
  const body = renderDocument(plainNote, title, '墨流验收', '', '', '', publisherThemes[0].styles, {
    showTitle: true, showAccount: false, footerEnabled: false, footerText: '', legacyDecorations: false, sourceHasTitle: false,
  });
  const doc = new JSDOM(body).window.document;
  assert.equal(doc.querySelector('h1,header,hr'), null);
  assert.equal(plainTextFromHtml(body), 'test');

  const withH1 = renderDocument(stripTitle('# 未命名 8\n\ntest'), '未命名 8', '', '', '', '', publisherThemes[0].styles, {
    showTitle: true, footerEnabled: false, footerText: '', legacyDecorations: false, sourceHasTitle: true,
  });
  assert.equal(new JSDOM(withH1).window.document.querySelector('h1').textContent, '未命名 8');
});

test('optional decorations enter the copied body without reusing native author metadata', () => {
  const draft = { ...newDraft(settings, '文章标题'), showTitle: true, showAccount: true, bodySignature: '文 / 独立署名', label: '栏目', number: '03' };
  const body = render(draft, publisherThemes[0]);
  assert.match(plainTextFromHtml(body), /栏目 \/ 03\n+账号标识\n+文章标题\n+文 \/ 独立署名/);
  assert.doesNotMatch(body, /作者姓名/);
});

test('old drafts retain body decoration, new drafts do not, and migration survives reload', () => {
  const old = { title: '旧标题', titleEdited: true, author: '旧署名', account: '旧账号', showTitle: true, label: '旧栏目', number: '42', coverPath: 'cover.png' };
  const migrated = readDraft(old, settings);
  assert.equal(migrated.bodySignature, '旧署名'); assert.equal(migrated.showAccount, true);
  assert.equal(migrated.showTitle, true); assert.equal(migrated.coverPath, 'cover.png');
  const edited = { ...migrated, author: '新作者', bodySignature: '', showAccount: false, showTitle: false };
  assert.deepEqual(readDraft(JSON.parse(JSON.stringify(edited)), settings), edited);
  assert.equal(newDraft(settings).bodySignature, ''); assert.equal(readDraft({}, settings).showAccount, false);
});

test('preview metadata is escaped, does not invent identity or date, and body-title decoration is independent', () => {
  const draft = { ...newDraft(settings, '<img src=x onerror=alert(1)>'), author: '<script>bad()</script>', account: 'A & B' };
  const preview = new JSDOM(readingDocument('<section>正文</section>', '', draft)).window.document;
  assert.equal(preview.querySelector('script,img'), null);
  assert.equal(preview.querySelector('h1').textContent, draft.title);
  assert.equal(preview.querySelector('.wechat-account').textContent, 'A & B');
  const empty = new JSDOM(readingDocument('', '', { title: '', author: '', account: '' })).window.document;
  assert.equal(empty.querySelector('h1').textContent, '未填写标题');
  assert.equal(empty.querySelector('.wechat-meta,time'), null);
});

test('the phone preview hides its scrollbar while the web preview keeps a thin one', () => {
  const meta = { title: '文章标题', author: '', account: '' };
  const scrollbar = (html) => /scrollbar-width:(\w+)/.exec(html)[1];
  assert.equal(scrollbar(readingDocument('<section>正文</section>', '', meta)), 'thin');
  assert.equal(scrollbar(readingDocument('<section>正文</section>', '', meta, '', 'none')), 'none');
});

test('readingDocument supports dark preview chrome and injected mp-darkmode CSS', () => {
  const meta = { title: '深色预览', author: '作者', account: '账号' };
  const html = readingDocument('<section class="js_darkmode__0">正文</section>', '', meta, '', 'none', {
    dark: true,
    darkCss: 'html.data_color_scheme_dark .js_darkmode__0{background-color:#191919!important}',
  });
  const doc = new JSDOM(html).window.document;
  assert.equal(doc.documentElement.classList.contains('data_color_scheme_dark'), true);
  assert.match(doc.querySelector('style').textContent, /js_darkmode__0/);
  assert.equal(doc.querySelector('.wechat-content > section').textContent, '正文');
});

test('scaleHtmlFontSizes and readingDocument support large-text simulation and first-screen fold line', () => {
  const scaled = scaleHtmlFontSizes('<p style="font-size:16px;line-height:1.8"><span style="font-size:0.88em">code</span></p>', 1.3);
  assert.match(scaled, /font-size:\s*20\.8px/);
  assert.match(scaled, /font-size:\s*0\.88em/);
  assert.equal(scaleHtmlFontSizes('<p style="font-size:16px">unchanged</p>', 1), '<p style="font-size:16px">unchanged</p>');

  const html = readingDocument('<section>正文</section>', '', { title: 'T', author: '', account: '' }, '', 'none', {
    fontScale: 1.3,
    foldHeight: 720,
  });
  assert.match(html, /font-size:28\.6px/);
  assert.match(html, /top:720px/);
  assert.match(html, /首屏参考线/);

  const noFold = readingDocument('<section>正文</section>', '', { title: 'T', author: '', account: '' });
  assert.doesNotMatch(noFold, /wechat-fold|首屏参考线/);
});
