import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { extractTitle, imageReferences } from "../src/core/markdown.ts";
import { preflightHash } from "../src/core/preflight.ts";
globalThis.__moliuImageReferences = imageReferences;
globalThis.__moliuExtractTitle = extractTitle;

// Execute the real view against a small host adapter; no Obsidian runtime is
// available in Node. Deferred asset preparation reproduces out-of-order work.
const result = await build({
  entryPoints: ["src/ui/workspace-view.ts"], bundle: true, write: false,
  loader: { ".png": "dataurl", ".svg": "dataurl", ".webp": "dataurl", ".woff2": "dataurl" },
  format: "esm", platform: "node", external: ["electron"],
  plugins: [{ name: "host-adapter", setup(build) {
    build.onResolve({ filter: /^obsidian$|\/core\/(article|markdown)$/ }, args => ({ path: args.path, namespace: "test" }));
    build.onLoad({ filter: /.*/, namespace: "test" }, args => ({ contents: args.path === "obsidian" ? `
      export class ItemView {
        constructor(leaf) { this.app = leaf.app; this.contentEl = { empty() {}, querySelectorAll() { return []; } }; }
        async setState() {}
        registerEvent() {}
      }
      export class Notice {
        constructor(message) {
          this.message = message;
          this.hidden = false;
          (globalThis.__moliuWorkspaceNotices ||= []).push(message);
          (globalThis.__moliuWorkspaceNoticeObjects ||= []).push(this);
        }
        hide() { this.hidden = true; }
        setMessage(message) { this.message = message; }
      }
      export class Modal {
        constructor() { if (globalThis.__moliuInitModal) globalThis.__moliuInitModal(this); }
        open() { globalThis.__moliuModalOpens = (globalThis.__moliuModalOpens || 0) + 1; globalThis.__moliuLastModal = this; }
        close() {}
      }
      export class Setting {
        setName() { return this; } setDesc() { return this; } addText() { return this; }
        addButton() { return this; } addToggle() { return this; }
      }
      export class FuzzySuggestModal {}
      export class MarkdownView {}
      globalThis.__moliuMarkdownViewClass = MarkdownView;
      export class TFile {}
      export function setIcon() {}
      export async function requestUrl() { throw new Error("requestUrl is not available in tests"); }
    ` : args.path.endsWith("article") ? `
      export const prepareArticle = (...args) => globalThis.__moliuPrepare(...args);
    ` : `
      export const escapeHtml = value => value;
      export const imageReferences = content => globalThis.__moliuImageReferences(content);
      export const extractTitle = (...args) => globalThis.__moliuExtractTitle(...args);
      export const stripTitle = content => content;
      export const stripTitleWithMap = content => ({ body: content, lineMap: [] });
      export const renderDocument = (md, title) => title + ':' + md;
      export const renderDocumentOutput = (md, title) => ({ html: title + ':' + md, plainText: title + ':' + md, bodyPlainText: md });
      export const plainTextFromHtml = html => html;
    ` }));
  }}],
});
const { EditorialWorkspaceView } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
const A = { path: "a.md", basename: "a", extension: "md" };
const B = { path: "b.md", basename: "b", extension: "md" };
const cover = { path: "cover.png" };
function plugin() {
  return { settings: { accountName: "Test", authorName: "Default", defaultLabel: "Label", theme: "editorial", showTitle: true, footerEnabled: false, footerText: "" }, drafts: {},
    getDraft(path) { return this.drafts[path] || { title: "", titleEdited: false, author: "Default", account: "Test", label: "Label", number: "", theme: "editorial", showTitle: true, showAccount: false, bodySignature: "", footerEnabled: false, footerText: "", coverTitle: "", coverEdited: false, coverPath: null, legacyDecorations: false }; },
    getWechatProxyToken() { return ""; },
    async saveArticleDraft(path, draft) { this.drafts[path] = { ...draft }; }
  };
}
function view(p = plugin()) {
  const events = () => {
    const callbacks = new Map();
    return { on(name, fn) { if (!callbacks.has(name)) callbacks.set(name, []); callbacks.get(name).push(fn); return {}; },
      trigger(name, ...args) { for (const fn of callbacks.get(name) || []) fn(...args); } };
  };
  const app = {
    vault: { ...events(), cachedRead: async file => file.path, getFileByPath: path => [A, B, cover].find(file => file.path === path) ?? null, getResourcePath: file => file.path },
    workspace: { ...events(), requestSaveLayout() {}, getActiveFile: () => A, getLeavesOfType: () => [] },
    metadataCache: { ...events(), getFirstLinkpathDest: () => null },
  };
  const instance = new EditorialWorkspaceView({ app }, p);
  instance.timers = new Map(); instance.copied = []; instance.copiedText = []; let timerId = 0;
  instance.contentEl.win = {
    setTimeout(fn) { instance.timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { instance.timers.delete(id); },
    Blob, ClipboardItem: class { constructor(data) { this.data = data; } },
    navigator: { clipboard: { async write(items) { instance.copied.push(await items[0].data['text/html'].text()); }, async writeText(text) { instance.copiedText.push(text); } } },
  };
  for (const name of ["titleInput", "authorInput", "labelInput", "numberInput", "themeSelect"]) instance[name] = { value: "" };
  instance.surface = { frame: { srcdoc: "" }, render(html, _style, metadata) { this.frame.srcdoc = html; this.metadata = { ...metadata }; }, setMode() {}, setLayout() {}, destroy() {} };
  instance.watchSource();
  return instance;
}
const pendingTimers = (v) => v.timers.size - (v.preflightTimer !== null ? 1 : 0);
function prepared(file) { return { title: file.basename, hasSourceTitle: false, markdown: file.path, html: "", plainText: "", assets: [], images: [], imageSources: {} }; }
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
async function flush(v) {
  const timers = [...v.timers.values()]; v.timers.clear(); for (const fn of timers) fn();
  await new Promise(resolve => setImmediate(resolve));
}
function feedback(v) {
  const { document, HTMLElement } = new JSDOM('').window;
  // Obsidian's element helpers over real DOM nodes so retry is exercised by click.
  Object.assign(HTMLElement.prototype, {
    setText(text) { this.textContent = text; },
    empty() { this.replaceChildren(); },
    hide() { this.hidden = true; }, show() { this.hidden = false; },
    toggle(show) { this.hidden = !show; }, toggleClass(name, on) { this.classList.toggle(name, on); },
    setCssProps(props) { for (const [k, val] of Object.entries(props)) this.style.setProperty(k, val); },
    addClass(name) { this.classList.add(name); }, removeClass(name) { this.classList.remove(name); },
    createSpan(options) { return this.createEl('span', options); },
    createDiv(options) { return this.createEl('div', options); },
    createEl(tag, { text = '', attr = {}, cls = '', type, placeholder, value } = {}) {
      const el = document.createElement(tag); el.textContent = text; el.className = cls;
      if (type) el.type = type; if (placeholder) el.placeholder = placeholder; if (value !== undefined) el.value = value;
      for (const [name, value] of Object.entries(attr)) el.setAttribute(name, value);
      this.append(el); return el;
    },
  });
  v.previewStatusEl = document.createElement('span');
  v.previewErrorEl = document.createElement('div');
  v.messageEl = document.createElement('div');
  v.copyButton = document.createElement('button');
  v.feedbackDocument = document;
  v.updateActions(); v.clearPreviewError();
}

test('copy title reads unsaved Markdown without preparing images, and writes only plain text', async () => {
  const v = view(); v.setArticleFile(A);
  globalThis.__moliuPrepare = () => { throw Error('must not render assets for metadata'); };
  const editor = { getValue: () => '# **刚改的标题**\n\n```mermaid\ninvalid\n```' };
  v.app.workspace.trigger('editor-change', editor, { file: A });
  await v.copyMetadata('title');
  assert.deepEqual(v.copiedText, ['刚改的标题']); assert.deepEqual(v.copied, []);
  v.draft.title = '手工标题'; v.draft.titleEdited = true;
  await v.copyMetadata('title');
  v.draft.author = '作者'; await v.copyMetadata('author');
  v.draft.author = ' '; await v.copyMetadata('author');
  assert.deepEqual(v.copiedText, ['刚改的标题', '手工标题', '作者']);
});

test('a delayed title read cannot copy metadata from a previous note or a closed view', async () => {
  for (const action of ['switch', 'close', 'edit']) {
    const v = view(); v.setArticleFile(A); const pending = deferred();
    v.app.vault.cachedRead = () => pending.promise;
    const task = v.copyMetadata('title');
    if (action === 'switch') v.setArticleFile(B);
    else if (action === 'close') await v.onClose();
    else v.app.workspace.trigger('editor-change', { getValue: () => '# 更新标题' }, { file: A });
    pending.resolve('# 旧标题'); await task;
    assert.deepEqual(v.copiedText, []);
  }
});

test('article-info controls keep native author separate and let old body decoration be cleared and undone', async () => {
  const v = view(); v.setArticleFile(A); feedback(v);
  const parent = v.messageEl.ownerDocument.createElement('div');
  v.draft = { ...v.draft, title: '手工标题', titleEdited: true, showTitle: true, showAccount: true, bodySignature: '文 / 署名' };
  v.buildInfo(parent); v.syncFields(); v.updateActions();
  assert.equal(parent.querySelector('details').open, false);
  assert.equal(parent.querySelector('summary').textContent, '正文装饰 · 已启用');
  v.authorInput.value = '新作者'; v.authorInput.dispatchEvent(new v.authorInput.ownerDocument.defaultView.Event('input'));
  assert.equal(v.draft.bodySignature, '文 / 署名');
  const button = label => [...parent.querySelectorAll('button')].find(el => el.textContent === label);
  button('复制作者').click(); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(v.copiedText, ['新作者']);
  button('移除重复信息').click();
  assert.equal(v.draft.showTitle, false); assert.equal(v.draft.showAccount, false); assert.equal(v.draft.bodySignature, '');
  assert.equal(v.draft.title, '手工标题'); assert.equal(v.draft.author, '新作者');
  button('撤销上次排版调整').click();
  assert.equal(v.draft.showTitle, true); assert.equal(v.draft.bodySignature, '文 / 署名');
});

test("switching articles discards an older render that finishes last", async () => {
  const pending = { "a.md": deferred(), "b.md": deferred() };
  globalThis.__moliuPrepare = (_app, _settings, { file }) => pending[file.path].promise;
  const v = view();
  v.setArticleFile(A); const first = v.refresh(); await Promise.resolve();
  v.setArticleFile(B); const second = v.refresh(); await Promise.resolve();
  pending[B.path].resolve(prepared(B)); await second;
  pending[A.path].resolve(prepared(A)); await first;
  assert.equal(v.getState().file, "b.md");
  assert.equal(v.titleInput.value, "b");
  assert.equal(v.surface.frame.srcdoc.includes("b:b.md"), true);
});

test("closing the view prevents an outstanding render from committing", async () => {
  const pending = deferred();
  globalThis.__moliuPrepare = () => pending.promise;
  const v = view(); v.setArticleFile(A);
  const task = v.refresh(); await Promise.resolve();
  await v.onClose(); pending.resolve(prepared(A)); await task;
  assert.equal(v.article, null);
  assert.equal(v.titleInput.value, "");
});

test("draft survives refresh and a workspace state round trip", async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file }) => prepared(file);
  const p = plugin(); const v = view(p); v.setArticleFile(A); await v.refresh();
  Object.assign(v.draft, { title: "Edited", titleEdited: true, author: "", number: "42", coverPath: "cover.png" }); v.saveDraft(); v.setPreviewMode("iphone");
  await v.refresh(); assert.equal(v.titleInput.value, "Edited");
  v.previewLayout = "device";
  const restored = view(p); await restored.setState(JSON.parse(JSON.stringify(v.getState())), {});
  assert.equal(restored.titleInput.value, "Edited");
  assert.equal(restored.authorInput.value, "");
  assert.equal(restored.numberInput.value, "42");
  assert.equal(restored.draft.coverPath, "cover.png");
  assert.equal(restored.getState().previewMode, "iphone");
  assert.equal(restored.getState().previewLayout, "device");
  restored.setArticleFile(B); await restored.refresh();
  assert.equal(restored.titleInput.value, "b");
  assert.equal(restored.draft.coverPath, null);
  restored.setArticleFile(A); await restored.refresh();
  assert.equal(restored.titleInput.value, "Edited");
  assert.equal(restored.draft.coverPath, "cover.png");
});

test("deleted saved file does not fall back to a different active note", async () => {
  const v = view(); await v.setState({ file: "deleted.md", draft: { title: 12 }, coverPath: "missing.png" }, {});
  assert.equal(v.getState().file, undefined);
  assert.equal(v.draft.coverPath, null);
  assert.equal(v.article, null);
});

test("restoring an empty workspace follows the active markdown note", async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file }) => prepared(file);
  const v = view();
  await v.setState({ draft: {}, coverPath: null, previewMode: "web" }, {});
  assert.equal(v.getState().file, "a.md");
  assert.equal(v.titleInput.value, "a");
});

test("restoring a saved article wins over the active note", async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file }) => prepared(file);
  const v = view();
  await v.setState({ file: "b.md" }, {});
  assert.equal(v.getState().file, "b.md");
  assert.equal(v.titleInput.value, "b");
});

// Renaming a saved cover must update the live draft as well as persisted data.
test("renaming a cover cannot be undone by the next article edit", async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file }) => prepared(file);
  const p = plugin(); const v = view(p); v.setArticleFile(A); await v.refresh();
  v.draft.coverPath = "cover.png"; v.saveDraft();
  v.handleRename("cover.png", "renamed-cover.png");
  v.draft.author = "New author"; v.saveDraft();
  assert.equal(p.drafts[A.path].coverPath, "renamed-cover.png");
});

test('editing and pasting coalesce into one refresh with the unsaved editor content', async () => {
  const inputs = [];
  globalThis.__moliuPrepare = async (_app, _settings, { file, content }) => { inputs.push(content); return { ...prepared(file), markdown: content }; };
  const v = view(); v.setArticleFile(A); await v.refresh();
  let text = 'first paste'; const editor = { getValue: () => text };
  v.app.workspace.activeEditor = { file: A, editor };
  v.app.workspace.trigger('editor-change', editor, { file: A });
  text = '![[Pasted image 20261029151539.png]]';
  v.app.workspace.trigger('editor-change', editor, { file: A });
  v.app.vault.trigger('modify', A); v.app.metadataCache.trigger('changed', A);
  assert.equal(pendingTimers(v), 1); assert.equal(inputs.length, 1);
  assert.equal(v.loading, true);
  await flush(v);
  assert.deepEqual(inputs, ['a.md', text]); assert.equal(v.surface.frame.srcdoc, 'a:' + text);
  assert.equal(v.loading, false);
});

test('a pinned article updates from its own editor while another note is active', async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file, content }) => ({ ...prepared(file), markdown: content });
  const v = view(); v.setArticleFile(A); v.following = false; await v.refresh();
  const editor = { getValue: () => 'new pinned content' };
  v.app.workspace.activeEditor = { file: B, editor: { getValue: () => 'wrong note' } };
  v.app.workspace.getLeavesOfType = () => [{ view: { file: A, editor } }];
  v.app.workspace.trigger('editor-change', editor, { file: A }); await flush(v);
  assert.equal(v.surface.frame.srcdoc, 'a:new pinned content');
  v.app.workspace.trigger('editor-change', {}, { file: B }); v.app.vault.trigger('modify', B);
  assert.equal(pendingTimers(v), 0);
});

test('attachment creation, replacement and removal update only the referring article', async () => {
  let revision = 0;
  globalThis.__moliuPrepare = async (_app, _settings, { file }) => ({ ...prepared(file), markdown: 'image revision ' + ++revision,
    images: [{ kind: 'local', source: 'assets/Pasted image.png' }] });
  const v = view(); v.app.vault.cachedRead = async () => '![[Pasted image.png]]'; v.setArticleFile(A); await v.refresh();
  for (const event of ['create', 'modify']) {
    v.app.vault.trigger(event, { path: 'assets/Pasted image.png' }); await flush(v);
  }
  v.handleDelete('assets/Pasted image.png'); await flush(v);
  assert.equal(revision, 4); assert.equal(v.surface.frame.srcdoc, 'a:image revision 4');
  v.app.vault.trigger('create', { path: 'assets/generated-mermaid.png' });
  v.app.vault.trigger('modify', { path: 'assets/unrelated.png' });
  assert.equal(pendingTimers(v), 0);
});

test('an edit invalidates a pending render before the debounce fires', async () => {
  const old = deferred();
  globalThis.__moliuPrepare = () => old.promise;
  const v = view(); v.setArticleFile(A); const task = v.refresh();
  await new Promise(resolve => setImmediate(resolve));
  v.app.workspace.trigger('editor-change', { getValue: () => 'latest' }, { file: A });
  old.resolve(prepared(A)); await task;
  assert.equal(v.article, null); assert.equal(v.surface.frame.srcdoc, '');
  globalThis.__moliuPrepare = async () => ({ ...prepared(A), markdown: 'latest' });
  await flush(v); assert.equal(v.surface.frame.srcdoc, 'a:latest');
});

test('switching or closing cancels a scheduled source refresh', async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file }) => prepared(file);
  const v = view(); v.setArticleFile(A); await v.refresh();
  v.app.vault.trigger('modify', A); v.setArticleFile(B); await v.refresh();
  assert.equal(pendingTimers(v), 0); assert.equal(v.surface.frame.srcdoc, 'b:b.md');
  v.app.vault.trigger('modify', B); await v.onClose();
  assert.equal(pendingTimers(v), 0);
  v.app.vault.trigger('modify', B); assert.equal(pendingTimers(v), 0);
});

test('copy immediately after a paste uses fresh editor content and cancels the delayed refresh', async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file, content }) => ({ ...prepared(file), markdown: content });
  const v = view(); v.setArticleFile(A); await v.refresh();
  const editor = { getValue: () => '![[just pasted.png]]' };
  v.app.workspace.activeEditor = { file: A, editor };
  v.app.workspace.trigger('editor-change', editor, { file: A });
  await v.copyArticle();
  assert.deepEqual(v.copied, ['a:![[just pasted.png]]']); assert.equal(pendingTimers(v), 0);
});

test('copy does not fall back to stale content if refreshing fails', async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file }) => prepared(file);
  const v = view(); v.setArticleFile(A); await v.refresh();
  globalThis.__moliuPrepare = async () => { throw Error('read failure'); };
  await v.copyArticle(); assert.deepEqual(v.copied, []); assert.equal(v.copying, false);
});

test('opening a new note ignores the previous buffer while Obsidian switches editors', async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file, content }) => ({ ...prepared(file), markdown: content });
  const v = view(); v.setArticleFile(A); await v.refresh();
  const staleEditor = { getValue: () => 'content from a.md' };
  v.app.workspace.activeEditor = { file: B, editor: staleEditor };
  v.app.workspace.getLeavesOfType = () => [{ view: { file: B, editor: staleEditor } }];
  v.setArticleFile(B); await v.refresh();
  assert.equal(v.surface.frame.srcdoc, 'b:b.md');
});

test('a failed preview can recover through retry, with progress and stale-copy protection', async () => {
  const v = view(); feedback(v); v.setArticleFile(A);
  globalThis.__moliuPrepare = async () => { throw Error('附件暂时无法读取'); };
  await v.refresh();
  assert.equal(v.previewStatusEl.hidden, true);
  assert.match(v.previewErrorEl.textContent, /附件暂时无法读取/);
  assert.equal(v.previewErrorEl.querySelectorAll('button').length, 1);
  assert.equal(v.copyButton.disabled, true);
  v.message('已固定这篇。');
  assert.equal(v.previewErrorEl.hidden, false); // Unrelated notices cannot erase retry.
  const pending = deferred(); let attempts = 0;
  globalThis.__moliuPrepare = () => { attempts++; return pending.promise; };
  const retry = v.previewErrorEl.querySelector('button'); retry.click(); retry.click();
  assert.equal(v.previewErrorEl.hidden, true);
  assert.equal(v.previewStatusEl.hidden, false);
  assert.match(v.previewStatusEl.textContent, /正在更新预览/);
  await flush(v); assert.equal(attempts, 1);
  pending.resolve(prepared(A)); await flush(v);
  assert.equal(v.previewStatusEl.hidden, true);
  assert.equal(v.previewErrorEl.querySelector('button'), null);
  assert.equal(v.copyButton.disabled, false);
  assert.equal(v.surface.frame.srcdoc, 'a:a.md');
});

test('an older failure cannot replace progress or introduce retry for a newer article', async () => {
  const pending = { a: deferred(), b: deferred() };
  globalThis.__moliuPrepare = async (_app, _settings, { file }) => {
    await pending[file.basename].promise;
    if (file === A) throw Error('obsolete failure');
    return prepared(file);
  };
  const v = view(); feedback(v); v.setArticleFile(A); const old = v.refresh();
  await flush(v); v.setArticleFile(B); const current = v.refresh();
  pending.a.resolve(); await old;
  assert.equal(v.previewStatusEl.hidden, false); assert.equal(v.previewErrorEl.hidden, true);
  pending.b.resolve(); await current;
  assert.equal(v.previewStatusEl.hidden, true); assert.equal(v.previewErrorEl.hidden, true);
});

test('retry failures show one recovery action and source edits clear it immediately', async () => {
  globalThis.__moliuPrepare = async () => { throw Error('still unavailable'); };
  const v = view(); feedback(v); v.setArticleFile(A); await v.refresh();
  v.previewErrorEl.querySelector('button').click(); await flush(v);
  assert.equal(v.previewErrorEl.querySelectorAll('button').length, 1);
  v.app.workspace.trigger('editor-change', { getValue: () => 'fixed' }, { file: A });
  assert.equal(v.previewErrorEl.hidden, true); assert.equal(v.previewStatusEl.hidden, false);
  await v.onClose(); await flush(v);
  assert.equal(v.previewErrorEl.hidden, true);
});

test('preflight status and panel expose actionable issues', () => {
  const v = view(); feedback(v);
  v.article = { ...prepared(A), markdown: '正文', html: '<section><p>正文</p></section>', images: [] };
  v.draft = { ...v.draft, title: '标题', author: '', coverPath: null };
  const input = { markdown: '正文', html: '<section><p>正文</p></section>', images: [], title: '标题', author: '', hasCover: false, coverReady: false };
  v.preflightReport = {
    issues: [{ id: 'syntax:callout', group: 'structure', severity: 'warn', title: 'Callout 会以普通引用块导出', detail: '改成普通引用。', line: 3, action: 'source' }],
    checkedAt: Date.now(), hash: preflightHash(input), measured: true,
  };
  v.sourceLineOffset = 4;
  v.preflightPanel = v.feedbackDocument.createElement('div');
  v.preflightStatusEl = v.feedbackDocument.createElement('button');
  v.updatePreflightStatus();
  v.renderPreflight();
  assert.match(v.preflightStatusEl.textContent, /1 项待确认/);
  assert.equal(v.preflightStatusEl.dataset.severity, 'warn');
  assert.match(v.preflightPanel.textContent, /Callout 会以普通引用块导出/);
  assert.match(v.preflightPanel.textContent, /第 7 行/);
  assert.ok([...v.preflightPanel.querySelectorAll('button')].some(button => button.textContent === '定位原文'));
});

test('measured dark issues map back to their source line', () => {
  const v = view();
  v.sourceBody = '第一行\n\n灰底灰字';
  const located = v.locateMeasuredIssue({ id: 'dark:contrast:0', group: 'dark', severity: 'warn', title: '深色模式对比度 2.68:1', text: '灰底灰字' });
  assert.equal(located.line, 3);
  assert.equal(located.action, 'source');
});

test('decoration summary only reports a body title when the note actually has an H1', () => {
  const v = view();
  feedback(v);
  const doc = v.feedbackDocument;
  v.decorationSummary = doc.createElement('summary');
  v.repeatedInfoEl = doc.createElement('div');
  v.draft = { ...v.draft, label: '', number: '', showTitle: true, showAccount: false, bodySignature: '', legacyDecorations: false };
  v.article = { ...prepared(A), hasSourceTitle: false };
  v.updateDecorationState();
  assert.equal(v.decorationSummary.textContent, '正文装饰 · 未启用');
  assert.equal(v.repeatedInfoEl.hidden, true);
  v.article = { ...prepared(A), hasSourceTitle: true };
  v.updateDecorationState();
  assert.equal(v.decorationSummary.textContent, '正文装饰 · 已启用');
  assert.equal(v.repeatedInfoEl.hidden, false);
});

test('commitCover keeps live draft edits instead of overwriting them with an older saved snapshot', async () => {
  const v = view();
  v.articleFile = A;
  v.draft = { ...v.draft, title: '刚改的新标题', titleEdited: true };
  v.plugin.drafts[A.path] = { ...v.draft, title: '磁盘上的旧标题', titleEdited: false };
  v.showCover = () => {};
  v.schedulePreflight = () => {};
  await v.commitCover(A.path, 'covers/new.png');
  assert.equal(v.draft.coverPath, 'covers/new.png');
  assert.equal(v.plugin.drafts[A.path].coverPath, 'covers/new.png');
  assert.equal(v.plugin.drafts[A.path].title, '刚改的新标题');
});

test('openSourceAt positions and scrolls the markdown editor to the issue line', async () => {
  const v = view();
  const calls = [];
  const editor = {
    lineCount: () => 5,
    setCursor: (pos) => calls.push(["cursor", pos]),
    scrollIntoView: (range, center) => calls.push(["scroll", range, center]),
    focus: () => calls.push(["focus"]),
  };
  const hostView = new globalThis.__moliuMarkdownViewClass();
  hostView.file = A;
  hostView.editor = editor;
  const leaf = { isDeferred: false, view: hostView, openFile: async () => { throw new Error("should reuse open file"); } };
  v.app.workspace.getLeavesOfType = (type) => type === "markdown" ? [leaf] : [];
  v.app.workspace.setActiveLeaf = (target, opts) => calls.push(["active", target === leaf, opts]);
  v.articleFile = A;
  await v.openSourceAt(99);
  assert.deepEqual(calls, [
    ["active", true, { focus: true }],
    ["cursor", { line: 4, ch: 0 }],
    ["scroll", { from: { line: 4, ch: 0 }, to: { line: 4, ch: 0 } }, true],
    ["focus"],
  ]);
});

test('the workspace shell opens with the preflight panel and footer status', async () => {
  const v = view();
  feedback(v);
  const win = v.contentEl.win;
  const doc = v.feedbackDocument;
  const contentEl = doc.createElement('div');
  contentEl.win = win;
  contentEl.doc = doc;
  contentEl.addClass = function (name) { this.classList.add(name); };
  v.contentEl = contentEl;
  const previousResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  try {
    await v.onOpen();
  } finally {
    globalThis.ResizeObserver = previousResizeObserver;
  }
  assert.ok(v.shell);
  assert.equal(v.themeSwatch.style.getPropertyValue('--ml-swatch-accent'), '#653428');
  v.themeSelect.value = 'tutorial-blue';
  v.themeSelect.dispatchEvent(new doc.defaultView.Event('change'));
  assert.equal(v.themeSwatch.style.getPropertyValue('--ml-swatch-accent'), '#2563a8');
  assert.equal(v.draft.theme, 'tutorial-blue');
  assert.equal(v.preflightButton.dataset.panel, 'preflight');
  assert.match(v.preflightStatusEl.textContent, /检查待运行/);
  assert.match(v.preflightPanel.textContent, /尚未检查/);
  assert.ok(v.surface.frame);
  await v.onClose();
});

test('passively refreshing an untouched note does not persist a draft entry', async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file }) => prepared(file);
  const p = plugin(); const v = view(p);
  v.setArticleFile(A);
  await v.refresh();
  assert.equal(p.drafts[A.path], undefined);
  v.draft.author = 'Edited';
  v.saveDraft();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.drafts[A.path].author, 'Edited');
});

test('copyArticle renders once during a copy instead of rendering twice', async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file }) => prepared(file);
  const v = view();
  let renders = 0;
  const originalRender = v.surface.render.bind(v.surface);
  v.surface.render = (...args) => { renders += 1; return originalRender(...args); };
  v.setArticleFile(A);
  await v.copyArticle();
  assert.equal(renders, 1);
  assert.deepEqual(v.copied, ['a:a.md']);
});

test('toSourceLine prefers sourceLineMap and falls back to sourceLineOffset', () => {
  const v = view();
  v.sourceLineMap = [4, 7, 8];
  v.sourceLineOffset = 2;
  assert.equal(v.toSourceLine(1), 4);
  assert.equal(v.toSourceLine(2), 7);
  assert.equal(v.toSourceLine(3), 8);
  v.sourceLineMap = [];
  assert.equal(v.toSourceLine(3), 5);
});

test('setPreviewMode skips saving layout when persist is false and skips re-rendering HTML', async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file }) => prepared(file);
  const v = view();
  let saveCalls = 0;
  v.app.workspace.requestSaveLayout = () => { saveCalls += 1; };
  v.setArticleFile(A);
  await v.refresh();
  const beforeHtml = v.article.html;
  v.article.html = 'sentinel-html';
  v.setPreviewMode('iphone', false);
  assert.equal(saveCalls, 0);
  assert.equal(v.surface.frame.srcdoc, 'sentinel-html');
  assert.equal(v.article.html, 'sentinel-html');
  v.setPreviewMode('android');
  assert.equal(saveCalls, 1);
  assert.equal(v.surface.frame.srcdoc, 'sentinel-html');
  assert.notEqual(beforeHtml, '');
});

test('deleting the active note clears preview without error, and deleting cover clears coverPath', async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file }) => prepared(file);
  const v = view();
  feedback(v);
  v.generateButton = v.contentEl.ownerDocument?.createElement?.('button') ?? { textContent: '', disabled: false, setText(text) { this.textContent = text; } };
  v.setArticleFile(A);
  await v.refresh();
  v.draft.coverPath = cover.path;
  v.updateActions();
  assert.equal(v.generateButton.textContent, '重新生成封面');
  v.app.vault.getFileByPath = () => null;
  v.handleDelete(cover.path);
  assert.equal(v.draft.coverPath, null);
  assert.equal(v.generateButton.textContent, '生成封面');
  assert.equal(v.articleFile, A);

  // Delayed macOS delete while the note still exists must keep preview & draft intact and refresh source.
  let sourceChanges = 0;
  const origSourceChanged = v.sourceChanged.bind(v);
  v.sourceChanged = (path) => { sourceChanges += 1; origSourceChanged(path); };
  v.app.vault.getFileByPath = (path) => (path === A.path ? A : null);
  v.handleDelete(A.path);
  assert.equal(v.articleFile, A);
  assert.equal(sourceChanges, 1);

  v.app.vault.getFileByPath = () => null;
  v.loading = true;
  v.updateActions();
  assert.equal(v.previewStatusEl.hidden, false);
  v.handleDelete(A.path);
  assert.equal(v.loading, false);
  assert.equal(v.previewStatusEl.hidden, true);
  assert.equal(v.articleFile, null);
  assert.equal(v.article, null);
  assert.equal(v.surface.frame.srcdoc, '');
  assert.equal(v.previewErrorEl.hidden, true);
  assert.match(v.messageEl.textContent, /已删除/);
});

test('readSource falls back to cachedRead when sourceEditor tab is closed', async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file, content }) => ({ ...prepared(file), markdown: content });
  const v = view();
  v.app.vault.cachedRead = async () => 'disk content';
  v.setArticleFile(A);
  await v.refresh();
  const editor = { getValue: () => 'closed tab buffer' };
  const info = { file: A, editor };
  v.app.workspace.getLeavesOfType = () => [{ view: info }];
  v.app.workspace.trigger('editor-change', editor, info);
  await flush(v);
  assert.equal(v.surface.frame.srcdoc, 'a:closed tab buffer');

  // Simulate closing the tab: only another note's markdown leaf remains.
  v.app.workspace.getLeavesOfType = () => [{ view: { file: B, editor: { getValue: () => 'b' } } }];
  v.app.vault.trigger('modify', A);
  await flush(v);
  assert.equal(v.surface.frame.srcdoc, 'a:disk content');
});

test('sendDraft refreshes when article is null and rejects oversized HTML before opening confirmation modal', async () => {
  globalThis.__moliuWorkspaceNotices = [];
  globalThis.__moliuModalOpens = 0;
  globalThis.__moliuPrepare = async (_app, _settings, { file }) => ({
    ...prepared(file),
    markdown: `<section><p>${'字'.repeat(20000)}</p></section>`,
  });
  const p = plugin();
  p.settings.wechatAppId = 'wx-test';
  p.getWechatSecret = () => 'secret-value';
  const v = view(p);
  const files = new Map([[A.path, A], [cover.path, cover]]);
  v.app.vault.getFileByPath = (path) => files.get(path) ?? null;
  v.setArticleFile(A);
  v.draft.coverPath = cover.path;
  assert.equal(v.article, null);
  await v.sendDraft();
  assert.ok(v.article, 'sendDraft should refresh the article when starting from null');
  assert.equal(globalThis.__moliuModalOpens, 0);
  assert.ok(globalThis.__moliuWorkspaceNotices.some((msg) => /2 万字/.test(msg)), `expected size notice, got: ${globalThis.__moliuWorkspaceNotices.join('; ')}`);
});

test('sendDraft allows heavy inline-styled HTML with short visible text under 1 MB', async () => {
  globalThis.__moliuWorkspaceNotices = [];
  globalThis.__moliuModalOpens = 0;
  const styled = `<section>${`<p style="font-size:16px;color:#35465b;line-height:1.85">字</p>`.repeat(500)}</section>`;
  globalThis.__moliuPrepare = async (_app, _settings, { file }) => ({
    ...prepared(file),
    markdown: styled,
  });
  const p = plugin();
  p.settings.wechatAppId = 'wx-test';
  p.getWechatSecret = () => 'secret-value';
  const v = view(p);
  const files = new Map([[A.path, A], [cover.path, cover]]);
  v.app.vault.getFileByPath = (path) => files.get(path) ?? null;
  v.setArticleFile(A);
  v.draft.coverPath = cover.path;
  await v.sendDraft();
  assert.equal(globalThis.__moliuModalOpens, 1);
});

test('sendDraft proceeds during debounce loading and blocks re-entry while preparing', async () => {
  globalThis.__moliuWorkspaceNotices = [];
  globalThis.__moliuModalOpens = 0;
  let calls = 0;
  const gate = deferred();
  globalThis.__moliuPrepare = async (_app, _settings, { file }) => {
    calls += 1;
    await gate.promise;
    return prepared(file);
  };
  const p = plugin();
  p.settings.wechatAppId = 'wx-test';
  p.getWechatSecret = () => 'secret-value';
  const v = view(p);
  const files = new Map([[A.path, A], [cover.path, cover]]);
  v.app.vault.getFileByPath = (path) => files.get(path) ?? null;
  v.setArticleFile(A);
  v.draft.coverPath = cover.path;
  // Trigger editor-change so v.loading is true with a pending 300ms debounce timer.
  v.app.workspace.trigger('editor-change', { getValue: () => 'fresh draft' }, { file: A });
  assert.equal(v.loading, true);
  assert.equal(pendingTimers(v), 1);

  const first = v.sendDraft();
  const second = v.sendDraft();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1, 're-entrant sendDraft should be ignored while preparing');
  assert.equal(pendingTimers(v), 0, 'sendDraft should cancel pending debounce refresh');
  gate.resolve();
  await Promise.all([first, second]);
  assert.equal(globalThis.__moliuModalOpens, 1);
  assert.equal(v.preparingDraft, false);
});

test('narrow sidebar panel marks only the preview surface inert, keeping header and toolbar clickable', () => {
  const v = view();
  const header = { inert: false };
  const toolbar = { inert: false };
  const preview = { inert: false };
  v.shell = {
    clientWidth: 420,
    querySelectorAll(selector) {
      const result = [];
      if (selector.includes('.ml-header')) result.push(header);
      if (selector.includes('.ml-toolbar')) result.push(toolbar);
      if (selector.includes('.ml-preview-surface')) result.push(preview);
      return result;
    },
  };
  v.panelMode = 'info';
  v.updatePanelInert();
  assert.equal(preview.inert, true);
  assert.equal(header.inert, false);
  assert.equal(toolbar.inert, false);

  v.panelMode = null;
  v.updatePanelInert();
  assert.equal(preview.inert, false);
});

test('showCover clears src when empty and restores cached image dimensions on switch back', () => {
  const v = view();
  let src = '';
  let info = '';
  v.coverImage = {
    complete: true,
    naturalWidth: 1800,
    naturalHeight: 766,
    parentElement: { toggle() {} },
    get src() { return src; },
    set src(value) { src = value; },
    removeAttribute(name) { if (name === 'src') src = ''; },
  };
  v.coverEmpty = { toggle() {} };
  v.coverActions = { toggle() {} };
  v.coverInfo = { setText(text) { info = text; } };

  v.draft.coverPath = cover.path;
  v.showCover();
  assert.equal(src, cover.path);
  assert.equal(info, '1800 × 766 px · 已保存到附件');

  v.draft.coverPath = null;
  v.showCover();
  assert.equal(src, '');
  assert.equal(info, '');

  v.draft.coverPath = cover.path;
  v.showCover();
  assert.equal(src, cover.path);
  assert.equal(info, '1800 × 766 px · 已保存到附件');
});

test('hidden sidebar tab defers rendering until visible, while explicit copy still refreshes', async () => {
  const calls = [];
  globalThis.__moliuPrepare = async (_app, _settings, { file, content }) => {
    calls.push({ path: file.path, content });
    return { ...prepared(file), markdown: content };
  };
  let visible = false;
  const v = view();
  v.containerEl = { isShown: () => visible };

  await v.setState({ file: A.path }, {});
  v.followFile(B);
  const editor = { getValue: () => 'unsaved B content' };
  v.app.workspace.getLeavesOfType = () => [{ view: { file: B, editor } }];
  v.app.workspace.trigger('editor-change', editor, { file: B });
  assert.equal(v.articleFile, B);
  assert.equal(pendingTimers(v), 0);
  assert.equal(calls.length, 0);

  // Switching to the tab flushes once; subsequent layout events do not re-render.
  visible = true;
  v.app.workspace.trigger('active-leaf-change');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [{ path: B.path, content: 'unsaved B content' }]);
  assert.equal(v.surface.frame.srcdoc, 'b:unsaved B content');

  v.app.workspace.trigger('layout-change');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);

  // Explicit copy still refreshes even while hidden.
  visible = false;
  const updatedEditor = { getValue: () => 'fresh while hidden' };
  v.app.workspace.getLeavesOfType = () => [{ view: { file: B, editor: updatedEditor } }];
  v.app.workspace.trigger('editor-change', updatedEditor, { file: B });
  assert.equal(calls.length, 1);
  await v.copyArticle();
  assert.equal(calls.length, 2);
  assert.deepEqual(v.copied, ['b:fresh while hidden']);
});

test('sendDraft stops before refreshing when wechatApiBaseUrl is invalid and opens WechatAccountModal', async () => {
  globalThis.__moliuWorkspaceNotices = [];
  globalThis.__moliuModalOpens = 0;
  let prepareCalls = 0;
  globalThis.__moliuPrepare = async () => { prepareCalls += 1; return prepared(A); };
  const p = plugin();
  p.settings.wechatAppId = 'wx-demo';
  p.settings.wechatApiBaseUrl = 'http://insecure.example.com/wx';
  p.getWechatSecret = () => 'secret';
  const v = view(p);
  v.setArticleFile(A);
  await v.sendDraft();
  assert.equal(prepareCalls, 0);
  assert.equal(globalThis.__moliuModalOpens, 1);
  assert.ok(globalThis.__moliuWorkspaceNotices.some((msg) => /https:\/\//.test(msg)));
});

test('handleExternalSettingsChange syncs draft, re-renders or refreshes based on imageOptimizationChanged, and defers when busy', async () => {
  let prepareCalls = 0;
  globalThis.__moliuPrepare = async (_app, _settings, { file, content }) => {
    prepareCalls += 1;
    return { ...prepared(file), markdown: content };
  };
  const p = plugin();
  const v = view(p);
  let visible = true;
  v.containerEl = { isShown: () => visible };
  v.setArticleFile(A);
  await v.refresh();
  assert.equal(prepareCalls, 1);

  // External change without imageOptimization change: re-renders HTML without re-preparing assets
  p.drafts[A.path] = { ...p.getDraft(A.path), title: '同步标题', titleEdited: true, theme: 'tutorial-blue', draftMediaId: 'M99', draftAppId: 'wx-1' };
  v.handleExternalSettingsChange(false);
  assert.equal(v.draft.title, '同步标题');
  assert.equal(v.draft.theme, 'tutorial-blue');
  assert.equal(v.draft.draftMediaId, 'M99');
  assert.equal(v.titleInput.value, '同步标题');
  assert.equal(v.surface.frame.srcdoc, '同步标题:a.md');
  assert.equal(prepareCalls, 1);

  // External change with imageOptimization change while visible: triggers refresh
  v.handleExternalSettingsChange(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(prepareCalls, 2);

  // External change with imageOptimization change while hidden: sets needsRefresh instead
  visible = false;
  v.handleExternalSettingsChange(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(prepareCalls, 2);
  assert.equal(v.needsRefresh, true);

  // Does not clobber active draft while drafting or busy, and flushes once unlocked via updateActions()
  let renderCount = 0;
  const origRender = v.surface.render.bind(v.surface);
  v.surface.render = (...args) => { renderCount += 1; origRender(...args); };

  // Unchanged draft skips redundant surface.render while still updating button text
  v.draftButton = { disabled: false, setText(text) { this.text = text; } };
  p.settings.wechatAppId = 'wx-1';
  v.handleExternalSettingsChange(false);
  assert.equal(renderCount, 0);
  assert.equal(v.draftButton.text, '更新微信草稿');

  // Changed draft clears stale undo snapshot and re-renders
  v.undo = { ...v.draft, title: '旧撤销快照' };
  v.draft.title = '本地进行中';
  p.drafts[A.path] = { ...p.getDraft(A.path), title: '外部新值', titleEdited: true };
  v.drafting = true;
  v.handleExternalSettingsChange(false);
  assert.equal(v.draft.title, '本地进行中');
  assert.ok(v.undo);
  v.drafting = false;
  v.busy = true;
  v.handleExternalSettingsChange(false);
  assert.equal(v.draft.title, '本地进行中');
  // Releasing busy and running updateActions() flushes deferred sync automatically
  visible = true;
  v.busy = false;
  v.updateActions();
  assert.equal(v.draft.title, '外部新值');
  assert.equal(v.undo, null);
  assert.equal(renderCount, 1);
});

test('optimizeLocalImages hides its notice on early exit and skips opening modal if article changes mid-analysis', async () => {
  globalThis.__moliuWorkspaceNotices = [];
  globalThis.__moliuWorkspaceNoticeObjects = [];
  globalThis.__moliuModalOpens = 0;
  const v = view();
  v.setArticleFile(A);
  let releaseRead;
  v.readSource = () => new Promise((resolve) => { releaseRead = resolve; });
  const task = v.optimizeLocalImages();
  v.setArticleFile(B);
  releaseRead('![img](a.png)');
  await task;
  assert.equal(globalThis.__moliuModalOpens, 0);
  assert.equal(globalThis.__moliuWorkspaceNoticeObjects.length, 1);
  assert.equal(globalThis.__moliuWorkspaceNoticeObjects[0].hidden, true);
  assert.equal(v.optimizeModalOpen, false);
});

test('handleDelete preserves coverPath when vault still reports a file at the same path', () => {
  const v = view();
  v.setArticleFile(A);
  v.draft.coverPath = cover.path;
  v.app.vault.getFileByPath = (path) => (path === cover.path ? cover : null);
  v.handleDelete(cover.path);
  assert.equal(v.draft.coverPath, cover.path);

  v.app.vault.getFileByPath = () => null;
  v.handleDelete(cover.path);
  assert.equal(v.draft.coverPath, null);
});

test('handleExternalSettingsChange defers while draft editor has focus or saveDraft failed, then flushes cleanly', async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file, content }) => ({ ...prepared(file), markdown: content });
  const p = plugin();
  const v = view(p);
  v.setArticleFile(A);
  await v.refresh();

  // 1. Defer while focused inside infoPanel
  const focusedInput = {};
  v.panelMode = 'info';
  v.panel = { ownerDocument: { activeElement: focusedInput }, hide() {} };
  v.infoPanel = { contains: (el) => el === focusedInput };
  v.coverPanel = { contains: () => false };
  v.draft.title = '正在输入';
  p.drafts[A.path] = { ...p.getDraft(A.path), title: '外部同步标题', titleEdited: true };
  v.handleExternalSettingsChange(false);
  assert.equal(v.draft.title, '正在输入');

  // Closing the panel leaves editor focus and flushes pending sync
  v.closePanel(false);
  assert.equal(v.draft.title, '外部同步标题');

  // 2. Defer while draftSaveFailed is true and flush after a successful saveDraft()
  v.draft.title = '本地未保存';
  p.saveArticleDraft = async () => { throw new Error('disk full'); };
  v.saveDraft();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(v.draftSaveFailed, true);

  p.drafts[A.path] = { ...p.getDraft(A.path), title: '外部覆盖', titleEdited: true };
  v.handleExternalSettingsChange(false);
  assert.equal(v.draft.title, '本地未保存');

  p.saveArticleDraft = async (path, draft) => { p.drafts[path] = { ...draft }; };
  v.saveDraft();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(v.draftSaveFailed, false);
  assert.equal(v.pendingExternalSync, null);
});

test('handleExternalSettingsChange defers re-render when hidden tab receives draft change', async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file, content }) => ({ ...prepared(file), markdown: content });
  const p = plugin();
  const v = view(p);
  let visible = true;
  v.containerEl = { isShown: () => visible };
  v.setArticleFile(A);
  await v.refresh();

  let renderCount = 0;
  const origRender = v.surface.render.bind(v.surface);
  v.surface.render = (...args) => { renderCount += 1; origRender(...args); };

  visible = false;
  v.needsRefresh = false;
  p.drafts[A.path] = { ...p.getDraft(A.path), title: '后台新标题', titleEdited: true };
  v.handleExternalSettingsChange(false);
  assert.equal(renderCount, 0);
  assert.equal(v.needsRefresh, true);
});

test('applyLocalOptimization aborts cross-extension optimization when editor has unsaved changes', async () => {
  globalThis.__moliuWorkspaceNotices = [];
  const p = plugin();
  const v = view(p);
  v.setArticleFile(A);
  v.sourceEditor = { info: { file: A }, editor: { getValue: () => '![img](a.png) unsaved' } };
  v.app.vault.read = async () => '![img](a.png) saved';
  v.app.workspace.getLeavesOfType = () => [{ view: { file: A, editor: v.sourceEditor.editor } }];
  let created = 0;
  v.app.vault.createBinary = async () => { created += 1; };

  await v.applyLocalOptimization(A, [{
    file: { path: 'a.png', name: 'a.png' },
    oldPath: 'a.png',
    targetPath: 'a.jpg',
    isCover: false,
    inBody: true,
    originalMime: 'image/png',
    targetMime: 'image/jpeg',
    originalBytes: 200,
    optimizedBytes: 80,
    originalData: new Uint8Array([1]),
    optimizedData: new Uint8Array([2]),
    savedBytes: 120,
    savedPercent: 60,
  }], true);

  assert.equal(created, 0);
  assert.ok(globalThis.__moliuWorkspaceNotices.some((msg) => /未保存的编辑/.test(msg)));
});

test('applyLocalOptimization detects unsaved edits via open markdown leaves including shared notes, clears sourceEditor on cross-ext rewrite, and keeps rolling back other covers', async () => {
  globalThis.__moliuWorkspaceNotices = [];
  globalThis.__moliuPrepare = async (_app, _settings, { file, content }) => ({ ...prepared(file), markdown: content });
  const p = plugin();
  const v = view(p);
  v.setArticleFile(A);
  // 1) Active note edited in leaf without v.sourceEditor set
  v.sourceEditor = null;
  v.app.vault.read = async (target) => (target.path === A.path ? 'saved A' : 'saved B');
  v.app.workspace.getLeavesOfType = () => [{ view: { file: A, editor: { getValue: () => 'unsaved A' } } }];
  let created = 0;
  v.app.vault.createBinary = async () => { created += 1; };
  const crossExtItem = {
    file: { path: 'a.png', name: 'a.png' },
    oldPath: 'a.png',
    targetPath: 'a.jpg',
    isCover: false,
    inBody: true,
    sharedNotePaths: [B.path],
    originalMime: 'image/png',
    targetMime: 'image/jpeg',
    originalBytes: 200,
    optimizedBytes: 80,
    originalData: new Uint8Array([1]),
    optimizedData: new Uint8Array([2]),
    savedBytes: 120,
    savedPercent: 60,
  };
  await v.applyLocalOptimization(A, [crossExtItem], true);
  assert.equal(created, 0);
  assert.ok(globalThis.__moliuWorkspaceNotices.some((msg) => /当前笔记有未保存/.test(msg)));

  // 2) Active note saved, shared note B has unsaved edits in another tab
  globalThis.__moliuWorkspaceNotices = [];
  v.app.vault.getFileByPath = (path) => (path === B.path ? B : path === A.path ? A : null);
  v.app.workspace.getLeavesOfType = () => [
    { view: { file: A, editor: { getValue: () => 'saved A' } } },
    { view: { file: B, editor: { getValue: () => 'unsaved B' } } },
  ];
  await v.applyLocalOptimization(A, [crossExtItem], true);
  assert.equal(created, 0);
  assert.ok(globalThis.__moliuWorkspaceNotices.some((msg) => msg.includes(B.name)));

  // 3) Cross-extension rewrite succeeds -> sourceEditor is cleared before refresh() reads disk
  v.app.workspace.getLeavesOfType = () => [{ view: { file: A, editor: { getValue: () => '![img](a.png)' } } }];
  v.app.vault.read = async () => '![img](a.png)';
  v.app.vault.cachedRead = async () => '![img](a.jpg)';
  v.app.vault.process = async (_file, fn) => fn('![img](a.png)');
  v.app.fileManager = { trashFile: async () => {} };
  v.sourceEditor = { info: { file: A }, editor: { getValue: () => '![img](a.png)' } };
  await v.applyLocalOptimization(A, [{ ...crossExtItem, sharedNotePaths: [] }], true);
  assert.equal(v.sourceEditor, null);
  assert.match(v.surface.frame.srcdoc, /a\.jpg/);
});

test('applyLocalOptimization rollback continues reverting remaining shared covers when one commitCover fails', async () => {
  const p = plugin();
  const v = view(p);
  v.setArticleFile(A);
  const C = { path: 'c.png', name: 'c.png' };
  p.drafts[A.path] = { ...p.getDraft(A.path), coverPath: 'c.png' };
  p.drafts[B.path] = { ...p.getDraft(B.path), coverPath: 'c.png' };
  v.draft.coverPath = 'c.png';
  v.app.vault.createBinary = async () => {};
  v.app.vault.getFileByPath = (path) => (path === 'c.jpg' ? C : null);
  v.app.workspace.getLeavesOfType = () => [];
  const committed = [];
  const origCommit = v.commitCover.bind(v);
  v.commitCover = async (notePath, coverPath) => {
    committed.push(`${notePath}->${coverPath}`);
    if (coverPath === 'c.png' && notePath === A.path) throw new Error('disk busy on A');
    await origCommit(notePath, coverPath);
  };
  let firstCall = true;
  v.app.fileManager = {
    trashFile: async () => {
      if (firstCall) { firstCall = false; throw new Error('trash failed after cover update'); }
    },
  };
  await v.applyLocalOptimization(A, [{
    file: C,
    oldPath: 'c.png',
    targetPath: 'c.jpg',
    isCover: true,
    inBody: false,
    otherCoverNotePaths: [B.path],
    originalMime: 'image/png',
    targetMime: 'image/jpeg',
    originalBytes: 200,
    optimizedBytes: 80,
    originalData: new Uint8Array([1]),
    optimizedData: new Uint8Array([2]),
    savedBytes: 120,
    savedPercent: 60,
  }], true);
  assert.deepEqual(committed, [
    `${A.path}->c.jpg`,
    `${B.path}->c.jpg`,
    `${A.path}->c.png`,
    `${B.path}->c.png`,
  ]);
  assert.equal(p.drafts[B.path].coverPath, 'c.png');
});

test('hidden external sync marks preflightStale and onClose clears pendingExternalSync and optimizeModalOpen', async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file, content }) => ({ ...prepared(file), markdown: content });
  const p = plugin();
  const v = view(p);
  let visible = true;
  v.containerEl = { isShown: () => visible };
  v.setArticleFile(A);
  await v.refresh();
  v.preflightStale = false;
  visible = false;
  p.drafts[A.path] = { ...p.getDraft(A.path), title: '后台改标题', titleEdited: true };
  v.handleExternalSettingsChange(false);
  assert.equal(v.preflightStale, true);

  v.pendingExternalSync = { imageOptimizationChanged: true };
  v.optimizeModalOpen = true;
  await v.onClose();
  assert.equal(v.pendingExternalSync, null);
  assert.equal(v.optimizeModalOpen, false);
});

test('copyArticle retries when vault modify supersedes refresh, but aborts on genuine error', async () => {
  const p = plugin();
  const v = view(p);
  v.setArticleFile(A);
  let calls = 0;
  globalThis.__moliuPrepare = async (_app, _settings, { file }) => {
    calls += 1;
    if (calls === 1) {
      v.app.vault.trigger('modify', A);
    }
    return prepared(file);
  };
  await v.copyArticle();
  assert.equal(calls, 2);
  assert.deepEqual(v.copied, ['a:a.md']);

  // Genuine refresh error aborts after a single attempt without retrying
  v.copied = [];
  calls = 0;
  globalThis.__moliuPrepare = async () => {
    calls += 1;
    throw new Error('disk failure');
  };
  await v.copyArticle();
  assert.equal(calls, 1);
  assert.deepEqual(v.copied, []);
});

test('applyLocalOptimization allows cross-extension optimization on saved CRLF notes', async () => {
  globalThis.__moliuWorkspaceNotices = [];
  globalThis.__moliuPrepare = async (_app, _settings, { file, content }) => ({ ...prepared(file), markdown: content });
  const p = plugin();
  const v = view(p);
  v.setArticleFile(A);
  v.app.workspace.getLeavesOfType = () => [{ view: { file: A, editor: { getValue: () => 'line 1\n![img](a.png)\nline 2' } } }];
  v.app.vault.read = async () => 'line 1\r\n![img](a.png)\r\nline 2';
  v.app.vault.cachedRead = async () => 'line 1\r\n![img](a.jpg)\r\nline 2';
  v.app.vault.process = async (_file, fn) => fn('line 1\r\n![img](a.png)\r\nline 2');
  let created = 0;
  v.app.vault.createBinary = async () => { created += 1; };
  v.app.fileManager = { trashFile: async () => {} };

  await v.applyLocalOptimization(A, [{
    file: { path: 'a.png', name: 'a.png' },
    oldPath: 'a.png',
    targetPath: 'a.jpg',
    isCover: false,
    inBody: true,
    originalMime: 'image/png',
    targetMime: 'image/jpeg',
    originalBytes: 200,
    optimizedBytes: 80,
    originalData: new Uint8Array([1]),
    optimizedData: new Uint8Array([2]),
    savedBytes: 120,
    savedPercent: 60,
  }], true);

  assert.equal(created, 1);
  assert.ok(!globalThis.__moliuWorkspaceNotices.some((msg) => /未保存/.test(msg)));
});

test('sendDraft snapshots apiBaseUrl and proxyToken and performDraft clears draftSaveFailed on save', async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file }) => ({ ...prepared(file), html: '<section><p>正文</p></section>' });
  const p = plugin();
  p.settings.wechatAppId = 'wx-demo';
  p.settings.wechatAccountId = 'gh_demo';
  p.settings.wechatApiBaseUrl = 'https://proxy-a.example.com/wx';
  p.getWechatSecret = () => 'sec-demo';
  let currentProxyToken = 'token-a';
  p.getWechatProxyToken = () => currentProxyToken;
  const clientCalls = [];
  p.getWechatClient = (appId, secret, apiBaseUrl, proxyToken) => {
    clientCalls.push({ appId, secret, apiBaseUrl, proxyToken });
    return {
      async uploadCover() { return 'COVER_1'; },
      async createDraft() { return 'DRAFT_1'; },
      async getDraft() { return { title: 'a', thumbMediaId: 'COVER_1', updateTime: 1 }; },
    };
  };
  p.getWechatCoverMediaId = () => '';
  p.cacheWechatCoverMedia = () => {};
  p.persist = async () => {};

  const v = view(p);
  v.app.vault.readBinary = async () => new Uint8Array([1, 2, 3]).buffer;
  v.statusEl = { setText(t) { this.text = t; }, setAttribute(k, val) { this[k] = val; } };
  v.setArticleFile(A);
  v.draft.coverPath = cover.path;
  v.draftSaveFailed = true;

  let capturedJob = null;
  v.performDraft = async (job) => { capturedJob = job; };
  globalThis.__moliuLastModal = null;
  await v.sendDraft();
  assert.ok(globalThis.__moliuLastModal, 'expected DraftConfirmModal to open');
  globalThis.__moliuLastModal.onConfirm(true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(capturedJob);
  assert.equal(capturedJob.apiBaseUrl, 'https://proxy-a.example.com/wx');
  assert.equal(capturedJob.proxyToken, 'token-a');

  // Mutate live settings after sendDraft() opened the confirm modal
  p.settings.wechatApiBaseUrl = 'https://proxy-b.example.com/wx';
  currentProxyToken = 'token-b';

  // Execute the real performDraft() path with the snapshotted job
  delete v.performDraft;
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const prevDOMParser = globalThis.DOMParser;
  const prevWindow = globalThis.window;
  globalThis.DOMParser = dom.window.DOMParser;
  globalThis.window = dom.window;
  try {
    await v.performDraft(capturedJob, true);
  } finally {
    if (prevDOMParser === undefined) delete globalThis.DOMParser;
    else globalThis.DOMParser = prevDOMParser;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    dom.window.close();
  }
  assert.deepEqual(clientCalls, [{
    appId: 'wx-demo',
    secret: 'sec-demo',
    apiBaseUrl: 'https://proxy-a.example.com/wx',
    proxyToken: 'token-a',
  }]);
  assert.equal(v.draftSaveFailed, false);
  assert.equal(v.statusEl.text, '排版已保存');
});

test('sendDraft WechatAccountModal callback ignores clear action so clearing secrets does not stack a second modal', async () => {
  globalThis.__moliuModalOpens = 0;
  globalThis.__moliuLastModal = null;
  const p = plugin();
  p.settings.wechatAppId = '';
  p.getWechatSecret = () => '';
  const v = view(p);
  v.setArticleFile(A);

  await v.sendDraft();
  assert.equal(globalThis.__moliuModalOpens, 1);
  assert.ok(globalThis.__moliuLastModal?.onSaved);

  globalThis.__moliuLastModal.onSaved('clear');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(globalThis.__moliuModalOpens, 1);

  globalThis.__moliuLastModal.onSaved('save');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(globalThis.__moliuModalOpens, 2);
});

test('saveDraft hides error banner on retry success, setArticleFile clears stale errors, and createCover error does not leak across notes', async () => {
  const p = plugin();
  const v = view(p);
  let hiddenCalls = 0;
  v.messageEl = {
    hidden: false,
    setText(t) { this.text = t; },
    toggleClass() {},
    show() { this.hidden = false; },
    hide() { this.hidden = true; hiddenCalls += 1; },
    createEl() { return { addEventListener() {} }; },
  };
  v.coverError = {
    hidden: false,
    setText(t) { this.text = t; },
    show() { this.hidden = false; },
    hide() { this.hidden = true; },
  };
  v.statusEl = { setText(t) { this.text = t; }, setAttribute() {} };
  v.setArticleFile(A);
  assert.equal(v.coverError.hidden, true);
  assert.equal(v.messageEl.hidden, true);

  // First save fails -> shows banner
  p.saveArticleDraft = async () => { throw new Error('disk busy'); };
  v.saveDraft();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(v.draftSaveFailed, true);
  assert.equal(v.messageEl.hidden, false);

  // Retry succeeds -> clears banner
  p.saveArticleDraft = async (path, draft) => { p.drafts[path] = { ...draft }; };
  v.saveDraft();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(v.draftSaveFailed, false);
  assert.equal(v.messageEl.hidden, true);
  assert.ok(hiddenCalls >= 2);

  // createCover failure after switching note B must not leak coverError onto B
  v.coverError.hidden = true;
  v.coverError.text = '';
  const origCreateBinary = v.app.vault.createBinary;
  v.app.vault.createBinary = undefined;
  v.app.fileManager = {
    getAvailablePathForAttachment: async () => {
      v.setArticleFile(B);
      throw new Error('cover write failed on A');
    },
  };
  await v.createCover();
  v.app.vault.createBinary = origCreateBinary;
  assert.equal(v.coverError.hidden, true);
  assert.equal(v.coverError.text, '');
});

test('preflightInput clears bodyTitleRepeated when title is blank', () => {
  const v = view(plugin());
  v.setArticleFile(A);
  v.draft.showTitle = true;
  v.draft.title = '   ';
  const input = v.preflightInput({ ...prepared(A), hasSourceTitle: true });
  assert.equal(input.bodyTitleRepeated, false);
  v.draft.title = '有效标题';
  const inputWithTitle = v.preflightInput({ ...prepared(A), hasSourceTitle: true });
  assert.equal(inputWithTitle.bodyTitleRepeated, true);
});

test('copyArticle and sendDraft refuse to run while busy', async () => {
  globalThis.__moliuWorkspaceNotices = [];
  globalThis.__moliuModalOpens = 0;
  let refreshes = 0;
  globalThis.__moliuPrepare = async (_app, _settings, { file }) => {
    refreshes += 1;
    return prepared(file);
  };
  const p = plugin();
  p.settings.wechatAppId = 'wx-demo';
  p.getWechatSecret = () => 'sec-demo';
  const v = view(p);
  v.setArticleFile(A);
  v.busy = true;

  await v.copyArticle();
  await v.sendDraft();
  assert.equal(refreshes, 0);
  assert.deepEqual(v.copied, []);
  assert.equal(globalThis.__moliuModalOpens, 0);
  assert.equal(globalThis.__moliuWorkspaceNotices.filter((msg) => /正在处理图片或封面/.test(msg)).length, 2);
});

test('refresh preserves unsaved draft banner while draftSaveFailed is true, and commitCover clears it and flushes external sync', async () => {
  globalThis.__moliuPrepare = async (_app, _settings, { file, content }) => ({ ...prepared(file), markdown: content });
  const p = plugin();
  const v = view(p);
  v.messageEl = {
    hidden: false,
    text: '',
    setText(t) { this.text = t; },
    toggleClass() {},
    show() { this.hidden = false; },
    hide() { this.hidden = true; },
  };
  v.statusEl = { setText(t) { this.text = t; }, setAttribute(k, val) { this[k] = val; } };
  v.setArticleFile(A);
  await v.refresh();

  // Simulate save failure and queued external sync
  v.draftSaveFailed = true;
  v.messageEl.hidden = false;
  v.pendingExternalSync = { imageOptimizationChanged: false };
  p.drafts[A.path] = { ...p.getDraft(A.path), label: '同步栏目' };

  // Background refresh must NOT hide the unsaved-draft warning banner
  await v.refresh();
  assert.equal(v.draftSaveFailed, true);
  assert.equal(v.messageEl.hidden, false);

  // Successful commitCover clears draftSaveFailed, hides banner, updates status, and flushes pending sync
  p.saveArticleDraft = async (path, draft) => { p.drafts[path] = { ...draft }; };
  await v.commitCover(A.path, cover.path);
  assert.equal(v.draftSaveFailed, false);
  assert.equal(v.messageEl.hidden, true);
  assert.equal(v.statusEl.text, '排版已保存');
  assert.equal(v.pendingExternalSync, null);
  assert.equal(v.draft.coverPath, cover.path);
});

test('interaction mutual-exclusion guards block overlapping optimize, cover, copy, and draft actions', async () => {
  globalThis.__moliuWorkspaceNotices = [];
  globalThis.__moliuModalOpens = 0;
  const p = plugin();
  const v = view(p);
  v.setArticleFile(A);
  let reads = 0;
  let coverAllocations = 0;
  v.app.vault.cachedRead = async () => { reads += 1; return ''; };
  v.app.fileManager = {
    getAvailablePathForAttachment: async () => { coverAllocations += 1; return 'cover.png'; },
  };

  // While drafting, optimize / cover / copy bail out cleanly.
  v.drafting = true;
  await v.optimizeLocalImages();
  await v.applyLocalOptimization(A, [{
    file: { path: 'a.png', name: 'a.png' },
    oldPath: 'a.png',
    targetPath: 'a.jpg',
    isCover: false,
    inBody: true,
    originalMime: 'image/png',
    targetMime: 'image/jpeg',
    originalBytes: 100,
    optimizedBytes: 50,
    originalData: new Uint8Array([1]),
    optimizedData: new Uint8Array([2]),
    savedBytes: 50,
    savedPercent: 50,
  }], true);
  await v.createCover();
  await v.copyArticle();
  assert.equal(reads, 0);
  assert.equal(coverAllocations, 0);
  assert.equal(globalThis.__moliuWorkspaceNotices.length, 4);
  assert.ok(globalThis.__moliuWorkspaceNotices.every((msg) => /请稍候/.test(msg)));

  // While preparingDraft, optimize / copy also bail out cleanly.
  globalThis.__moliuWorkspaceNotices = [];
  v.drafting = false;
  v.preparingDraft = true;
  await v.optimizeLocalImages();
  await v.copyArticle();
  assert.equal(reads, 0);
  assert.equal(globalThis.__moliuWorkspaceNotices.length, 2);

  // While copying, sendDraft bails out cleanly without opening modals or refreshing.
  globalThis.__moliuWorkspaceNotices = [];
  v.preparingDraft = false;
  v.copying = true;
  await v.sendDraft();
  assert.equal(globalThis.__moliuModalOpens, 0);
  assert.equal(reads, 0);
  assert.equal(globalThis.__moliuWorkspaceNotices.length, 1);
  assert.match(globalThis.__moliuWorkspaceNotices[0], /正在复制/);
});

test('readSource reads unsaved open MarkdownView buffer when view.data matches disk baseline and ignores stale switches', async () => {
  const p = plugin();
  const v = view(p);
  v.setArticleFile(A);
  v.app.vault.cachedRead = async () => 'saved baseline';

  // Matches disk baseline -> trusts unsaved editor buffer
  v.app.workspace.getLeavesOfType = () => [{
    view: { file: A, data: 'saved baseline', editor: { getValue: () => 'unsaved fresh edit' } },
  }];
  assert.equal(await v.readSource(A), 'unsaved fresh edit');

  // preferDisk skips open editor buffer
  assert.equal(await v.readSource(A, { preferDisk: true }), 'saved baseline');

  // Mismatched view.data (stale mid-switch view) falls back to disk
  v.app.workspace.getLeavesOfType = () => [{
    view: { file: A, data: 'previous note body', editor: { getValue: () => 'previous note body' } },
  }];
  assert.equal(await v.readSource(A), 'saved baseline');
});

test('commitCover advances savedVersion so an earlier rejected saveDraft cannot clobber saved status', async () => {
  const p = plugin();
  const v = view(p);
  v.statusEl = { setText(t) { this.text = t; }, setAttribute(k, val) { this[k] = val; } };
  v.messageEl = {
    hidden: true,
    setText(t) { this.text = t; },
    toggleClass() {},
    show() { this.hidden = false; },
    hide() { this.hidden = true; },
    createEl() { return { addEventListener() {} }; },
  };
  v.setArticleFile(A);

  let rejectOldSave;
  let calls = 0;
  p.saveArticleDraft = () => {
    calls += 1;
    if (calls === 1) return new Promise((_resolve, reject) => { rejectOldSave = reject; });
    return Promise.resolve();
  };

  v.saveDraft();
  await v.commitCover(A.path, cover.path);
  assert.equal(v.statusEl.text, '排版已保存');
  assert.equal(v.draftSaveFailed, false);

  rejectOldSave(new Error('old save failed'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(v.statusEl.text, '排版已保存');
  assert.equal(v.draftSaveFailed, false);
});

test('commitCover marks draftSaveFailed and updates status when persistence throws', async () => {
  const p = plugin();
  const v = view(p);
  v.statusEl = { setText(t) { this.text = t; }, setAttribute(k, val) { this[k] = val; } };
  v.messageEl = {
    hidden: true,
    setText(t) { this.text = t; },
    toggleClass() {},
    show() { this.hidden = false; },
    hide() { this.hidden = true; },
    createEl() { return { addEventListener() {} }; },
  };
  v.setArticleFile(A);

  let rejectOldSave;
  let calls = 0;
  p.saveArticleDraft = () => {
    calls += 1;
    if (calls === 1) return new Promise((_resolve, reject) => { rejectOldSave = reject; });
    return Promise.reject(new Error('disk full'));
  };

  v.saveDraft();
  assert.equal(v.statusEl.text, '排版保存中…');
  await assert.rejects(() => v.commitCover(A.path, cover.path), /disk full/);
  assert.equal(v.statusEl.text, '排版未保存');
  assert.equal(v.draftSaveFailed, true);

  rejectOldSave(new Error('old save failed'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(v.statusEl.text, '排版未保存');
  assert.equal(v.draftSaveFailed, true);
});

test('performDraft passes sourceView to saveArticleDraft so it does not self-sync', async () => {
  const p = plugin();
  p.getWechatClient = () => ({
    async uploadCover() { return 'COVER_1'; },
    async createDraft() { return 'DRAFT_1'; },
    async getDraft() { return { title: '标题', thumbMediaId: 'COVER_1', updateTime: 1 }; },
  });
  p.getWechatCoverMediaId = () => '';
  p.cacheWechatCoverMedia = () => {};
  p.persist = async () => {};

  const v = view(p);
  v.app.vault.readBinary = async () => new Uint8Array([1, 2, 3]).buffer;
  v.statusEl = { setText(t) { this.text = t; }, setAttribute(k, val) { this[k] = val; } };
  v.setArticleFile(A);
  v.draft.coverPath = cover.path;

  const savedCalls = [];
  p.saveArticleDraft = async (path, draft, sourceView) => {
    savedCalls.push({ path, draft, sourceView });
    // Mirror main.ts: only notify sibling views, never sourceView.
    if (sourceView !== v) v.handleExternalSettingsChange(false);
  };
  let externalSyncCalls = 0;
  const origSync = v.handleExternalSettingsChange.bind(v);
  v.handleExternalSettingsChange = (flag) => {
    externalSyncCalls += 1;
    return origSync(flag);
  };

  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const prevDOMParser = globalThis.DOMParser;
  const prevWindow = globalThis.window;
  globalThis.DOMParser = dom.window.DOMParser;
  globalThis.window = dom.window;
  try {
    await v.performDraft({
      article: { ...prepared(A), title: '标题', html: '<section><p>正文</p></section>' },
      file: A,
      draft: { ...v.draft, title: '标题' },
      coverFile: cover,
      appId: 'wx-demo',
      secret: 'sec-demo',
    }, true);
  } finally {
    if (prevDOMParser === undefined) delete globalThis.DOMParser;
    else globalThis.DOMParser = prevDOMParser;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    dom.window.close();
  }

  assert.equal(savedCalls.length, 1);
  assert.equal(savedCalls[0].sourceView, v);
  assert.equal(externalSyncCalls, 0);
  assert.equal(v.pendingExternalSync, null);
});

test('previewColorScheme toggles, renders dark scheme, and persists through getState/setState', async () => {
  const p = plugin();
  const v = view(p);
  const schemes = [];
  v.surface = {
    frame: { srcdoc: '' },
    render(html) { this.frame.srcdoc = html; },
    setMode() {},
    setLayout() {},
    setColorScheme(s) { schemes.push(s); },
    destroy() {},
  };
  v.setArticleFile(A);
  v.article = prepared(A);
  assert.equal(v.getState().previewColorScheme, 'light');
  v.setPreviewColorScheme('dark');
  assert.equal(v.getState().previewColorScheme, 'dark');
  assert.deepEqual(schemes, ['dark']);

  const restored = view(p);
  const restoredSchemes = [];
  restored.surface = {
    frame: { srcdoc: '' },
    render() {},
    setMode() {},
    setLayout() {},
    setColorScheme(s) { restoredSchemes.push(s); },
    destroy() {},
  };
  await restored.setState(JSON.parse(JSON.stringify(v.getState())), {});
  assert.equal(restored.getState().previewColorScheme, 'dark');
  assert.deepEqual(restoredSchemes, ['dark']);
});

test('preview defaults to iPhone device mode and persists fontScale, syncScroll, and cards mode', async () => {
  const p = plugin();
  const v = view(p);
  assert.equal(v.getState().previewMode, 'iphone');
  assert.equal(v.getState().previewLayout, 'device');
  assert.equal(v.getState().previewFontScale, 1);
  assert.equal(v.getState().syncScroll, true);

  const cards = [];
  const scales = [];
  const syncs = [];
  v.surface = {
    frame: { srcdoc: '' },
    render() {},
    setMode() {},
    setLayout() {},
    setFontScale(s) { scales.push(s); },
    setSyncScroll(on) { syncs.push(on); },
    renderCards(data) { cards.push(data); },
    destroy() {},
  };
  v.setArticleFile(A);
  v.article = { ...prepared(A), title: '文章标题', bodyPlainText: '这是正文摘要内容。' };
  v.draft.account = '老卫工坊';
  v.setPreviewFontScale(1.3);
  v.setSyncScroll(false);
  v.setPreviewMode('cards');
  assert.equal(v.getState().previewFontScale, 1.3);
  assert.equal(v.getState().syncScroll, false);
  assert.equal(v.getState().previewMode, 'cards');
  assert.deepEqual(scales, [1.3]);
  assert.deepEqual(syncs, [false]);
  assert.equal(cards.at(-1).title, '文章标题');
  assert.equal(cards.at(-1).digest, '这是正文摘要内容。');

  const restored = view(p);
  await restored.setState(JSON.parse(JSON.stringify(v.getState())), {});
  assert.equal(restored.getState().previewMode, 'cards');
  assert.equal(restored.getState().previewFontScale, 1.3);
  assert.equal(restored.getState().syncScroll, false);
});

test('cards mode skips hidden iframe renders and disables fontScaleButton', async () => {
  const p = plugin();
  const v = view(p);
  let renders = 0;
  v.fontScaleButton = { disabled: false, setAttribute() {}, title: '' };
  v.surface = {
    frame: { srcdoc: '' },
    render() { renders += 1; },
    setMode() {},
    setLayout() {},
    setFontScale() {},
    setColorScheme() {},
    renderCards() {},
    destroy() {},
  };
  v.setArticleFile(A);
  v.article = { ...prepared(A), title: '标题', bodyPlainText: '摘要' };
  v.setPreviewMode('cards');
  assert.equal(v.fontScaleButton.disabled, true);
  assert.equal(renders, 0);

  v.setPreviewFontScale(1.3);
  v.setPreviewColorScheme('dark');
  v.renderCurrentArticle();
  assert.equal(renders, 0);

  v.setPreviewMode('iphone');
  assert.equal(v.fontScaleButton.disabled, false);
  assert.equal(renders, 1);
});

test('bindEditorScroll prefers active split leaf and binds .markdown-preview-view in reading mode', () => {
  const v = view();
  const makeScroller = () => {
    const handlers = new Map();
    return {
      handlers,
      addEventListener(name, fn) { handlers.set(name, fn); },
      removeEventListener(name) { handlers.delete(name); },
    };
  };
  const firstScroller = makeScroller();
  const activeReadingScroller = makeScroller();
  const leafFirst = {
    view: {
      file: A,
      getMode: () => 'source',
      containerEl: { querySelector: (sel) => (sel.includes('.cm-scroller') ? firstScroller : null) },
    },
  };
  const activeView = {
    file: A,
    getMode: () => 'preview',
    containerEl: { querySelector: (sel) => (sel.includes('.markdown-preview-view') ? activeReadingScroller : null) },
  };
  v.app.workspace.getLeavesOfType = () => [leafFirst];
  v.app.workspace.getActiveViewOfType = () => activeView;
  v.setArticleFile(A);
  v.bindEditorScroll();
  assert.equal(v.editorScroller, activeReadingScroller);
  assert.equal(activeReadingScroller.handlers.has('scroll'), true);
  assert.equal(firstScroller.handlers.has('scroll'), false);

  v.detachEditorScroll();
  assert.equal(activeReadingScroller.handlers.has('scroll'), false);
});

test('commitCover refreshes card preview when cover is updated', async () => {
  const p = plugin();
  const v = view(p);
  const cards = [];
  v.surface = {
    frame: { srcdoc: '' },
    render() {},
    setMode() {},
    setLayout() {},
    setFontScale() {},
    setColorScheme() {},
    renderCards(data) { cards.push(data); },
    destroy() {},
  };
  const coverFile = { path: 'assets/new-cover.png', basename: 'new-cover' };
  v.app.vault.getFileByPath = (path) => (path === coverFile.path ? coverFile : null);
  v.app.vault.getResourcePath = (file) => `app://vault/${file.path}`;
  v.setArticleFile(A);
  v.article = { ...prepared(A), title: '卡片标题', bodyPlainText: '正文摘要' };
  cards.length = 0;

  await v.commitCover(A.path, coverFile.path);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].coverUrl, 'app://vault/assets/new-cover.png');
});

test('setSyncScroll(true) rebinds editor scroller and setPreviewMode resyncs on ready when editor is scrolled', () => {
  const p = plugin();
  const v = view(p);
  const handlers = new Map();
  const scroller = {
    scrollTop: 400,
    scrollHeight: 1200,
    clientHeight: 400,
    addEventListener(name, fn) { handlers.set(name, fn); },
    removeEventListener(name) { handlers.delete(name); },
  };
  v.app.workspace.getActiveViewOfType = () => ({
    file: A,
    getMode: () => 'source',
    containerEl: { querySelector: (sel) => (sel.includes('.cm-scroller') ? scroller : null) },
  });
  let readyCallback = null;
  const scrolled = [];
  v.surface = {
    frame: { srcdoc: '' },
    render(_html, _body, _meta, _preserve, onReady) { readyCallback = onReady ?? null; },
    setMode() {},
    setLayout() {},
    setFontScale() {},
    setColorScheme() {},
    setSyncScroll() {},
    getBodyHeadingOffsets: () => ({ offsets: [], maxScrollTop: 1000 }),
    scrollTo(y) { scrolled.push(y); },
    renderCards() {},
    destroy() {},
  };
  v.setArticleFile(A);
  v.article = { ...prepared(A), title: '标题', bodyPlainText: '正文' };
  v.sourceBody = 'a\nb\nc\nd\ne';
  v.setSyncScroll(false, false);
  assert.equal(v.editorScroller, null);

  v.setSyncScroll(true, false);
  assert.equal(v.editorScroller, scroller);
  assert.ok(handlers.has('scroll'));
  assert.ok(scrolled.length > 0 && scrolled[0] > 0);

  scrolled.length = 0;
  v.setPreviewMode('iphone', false);
  assert.equal(typeof readyCallback, 'function');
  readyCallback();
  assert.ok(scrolled.length > 0 && scrolled[0] > 0);
});

test('syncWorkbenchTheme applies studio theme, smart primary switches by WeChat config, and icon button labels stay intact', () => {
  const p = plugin();
  p.settings.workbenchTheme = 'graphite';
  p.getWechatSecret = () => '';
  const v = view(p);
  const makeLabeledButton = () => {
    const label = { text: '', setText(text) { this.text = text; } };
    const classes = new Set();
    return {
      label,
      classes,
      disabled: false,
      title: '',
      dataset: {},
      querySelector: (sel) => (sel === '.ml-btn-label' ? label : null),
      toggleClass(name, on) { if (on) classes.add(name); else classes.delete(name); },
      setText() { throw new Error('must update .ml-btn-label instead of wiping icon'); },
    };
  };
  v.shell = { dataset: {}, querySelectorAll: () => [] };
  v.copyButton = makeLabeledButton();
  v.draftButton = makeLabeledButton();
  v.imagesButton = makeLabeledButton();
  v.setArticleFile(A);
  v.article = { ...prepared(A), title: '标题', images: [] };

  v.syncWorkbenchTheme();
  assert.equal(v.shell.dataset.uiTheme, 'graphite');

  // Unconfigured WeChat -> copyButton is primary, draftButton is secondary
  v.updateActions();
  assert.equal(v.copyButton.classes.has('ml-primary'), true);
  assert.equal(v.draftButton.classes.has('ml-secondary'), true);
  assert.equal(v.draftButton.label.text, '存微信草稿');

  // Configured WeChat with synced draft -> draftButton becomes primary with 更新微信草稿
  p.settings.wechatAppId = 'wx-demo';
  p.getWechatSecret = () => 'secret-demo';
  v.draft.draftAppId = 'wx-demo';
  v.draft.draftMediaId = 'M1';
  v.updateActions();
  assert.equal(v.draftButton.classes.has('ml-primary'), true);
  assert.equal(v.copyButton.classes.has('ml-secondary'), true);
  assert.equal(v.draftButton.label.text, '更新微信草稿');

  v.drafting = true;
  v.updateActions();
  assert.equal(v.draftButton.label.text, '推送草稿中…');
  v.drafting = false;

  // External settings change updates workbench theme immediately even on empty view
  p.settings.workbenchTheme = 'ink';
  v.articleFile = null;
  v.handleExternalSettingsChange(false);
  assert.equal(v.shell.dataset.uiTheme, 'ink');
});

test('pasteCheckButton tracks disabled state across article, loading, and busy states', () => {
  const p = plugin();
  const v = view(p);
  v.pasteCheckButton = { disabled: false };
  v.setArticleFile(A);

  // No article yet
  v.article = null;
  v.updateActions();
  assert.equal(v.pasteCheckButton.disabled, true);

  // Ready article
  v.article = { ...prepared(A), title: '标题', images: [] };
  v.updateActions();
  assert.equal(v.pasteCheckButton.disabled, false);

  // Loading / busy / copying / drafting
  for (const flag of ['loading', 'busy', 'copying', 'drafting']) {
    v[flag] = true;
    v.updateActions();
    assert.equal(v.pasteCheckButton.disabled, true, `expected disabled when ${flag}=true`);
    v[flag] = false;
  }
  v.updateActions();
  assert.equal(v.pasteCheckButton.disabled, false);
});

test('expandPreview initializes fit/100% aria-pressed states and propagates workbench theme', () => {
  const p = plugin();
  p.settings.workbenchTheme = 'graphite';
  const v = view(p);
  feedback(v);
  const doc = v.messageEl.ownerDocument;
  v.setArticleFile(A);
  v.article = { ...prepared(A), title: '标题', html: '<p>正文</p>', images: [] };
  let capturedModal = null;
  const prevResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.__moliuInitModal = (modal) => {
    modal.modalEl = doc.createElement('div');
    modal.contentEl = doc.createElement('div');
    modal.setTitle = (title) => { modal.title = title; };
    capturedModal = modal;
  };
  try {
    v.expandPreview();
  } finally {
    delete globalThis.__moliuInitModal;
    globalThis.ResizeObserver = prevResizeObserver;
  }
  assert.ok(capturedModal, 'expected modal to be created');
  assert.equal(capturedModal.modalEl.dataset.uiTheme, 'graphite');
  const btn = (label) => [...capturedModal.contentEl.querySelectorAll('button')].find((el) => el.textContent === label);
  assert.equal(btn('适应窗口')?.getAttribute('aria-pressed'), 'true');
  assert.equal(btn('100%')?.getAttribute('aria-pressed'), 'false');
});

test('preflight panel draft action label stays synced with linked WeChat draft state', () => {
  const p = plugin();
  p.settings.wechatAppId = 'wx-demo';
  const v = view(p);
  feedback(v);
  const panel = v.messageEl.ownerDocument.createElement('div');
  v.preflightPanel = panel;
  v.setArticleFile(A);
  v.article = { ...prepared(A), title: '标题', html: '<p>正文</p>', images: [] };
  v.preflight.report = {
    checkedAt: Date.now(),
    measured: true,
    hash: 'h1',
    issues: [],
  };

  v.preflight.render();
  const labels = () => [...panel.querySelectorAll('button')].map((el) => el.textContent);
  assert.equal(labels().includes('存微信草稿'), true);
  assert.equal(labels().includes('更新微信草稿'), false);

  v.draft.draftAppId = 'wx-demo';
  v.draft.draftMediaId = 'M-123';
  v.preflight.render();
  assert.equal(labels().includes('更新微信草稿'), true);
  assert.equal(labels().includes('存微信草稿'), false);
});
