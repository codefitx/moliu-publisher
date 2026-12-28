import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>");
globalThis.document = dom.window.document;
globalThis.DOMParser = dom.window.DOMParser;
const { HTMLElement } = dom.window;
Object.assign(HTMLElement.prototype, {
  setText(text) { this.textContent = text; },
  empty() { this.replaceChildren(); },
  hide() { this.hidden = true; },
  show() { this.hidden = false; },
  toggle(show) { this.hidden = !show; },
  toggleClass(name, on) { this.classList.toggle(name, on); },
  addClass(name) { this.classList.add(name); },
  removeClass(name) { this.classList.remove(name); },
  createSpan(options) { return this.createEl("span", options); },
  createDiv(options) { return this.createEl("div", options); },
  createEl(tag, { text = "", attr = {}, cls = "", type, placeholder } = {}) {
    const element = document.createElement(tag);
    element.textContent = text;
    element.className = cls;
    if (type) element.type = type;
    if (placeholder) element.placeholder = placeholder;
    for (const [name, value] of Object.entries(attr)) element.setAttribute(name, value);
    this.append(element);
    return element;
  },
});

const setHtml = (element, html) => {
  const parsed = new dom.window.DOMParser().parseFromString(html, "text/html");
  element.replaceChildren(...Array.from(parsed.body.childNodes));
};

const result = await build({
  entryPoints: ["src/ui/paste-check-modal.ts"],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  plugins: [{
    name: "obsidian-stub",
    setup(build) {
      build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
      build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
        contents: `
          export class Modal {
            constructor(app) {
              this.app = app;
              this.contentEl = document.createElement("div");
              this.titleEl = document.createElement("div");
              this.modalEl = document.createElement("div");
              this.contentEl.win = document.defaultView;
            }
            open() {}
            close() {}
          }
        `,
      }));
    },
  }],
});
const { PasteCheckModal } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);

const original = '<section style="color:#222"><p><span leaf="">正文</span></p><table><tbody><tr><td>甲</td></tr></tbody></table><img src="data:image/png;base64,AA==" data-w="2"><a href="https://example.com">链接</a></section>';

test("paste self-check modal renders a matching report", () => {
  const modal = new PasteCheckModal({}, original, "标题");
  modal.onOpen();
  assert.match(modal.titleEl.textContent, /粘贴测试/);
  assert.match(modal.contentEl.textContent, /还没有粘贴内容/);
  if (!modal.target) {
    const fallback = document.createElement("div");
    modal.contentEl.append(fallback);
    modal.target = fallback;
  }
  setHtml(modal.target, original);
  modal.inspect();
  assert.match(modal.reportEl.textContent, /粘贴内容与排版一致/);
  assert.match(modal.reportEl.textContent, /section/);
  assert.match(modal.reportEl.textContent, /内联样式/);
});

test("paste self-check modal reports a text change", () => {
  const modal = new PasteCheckModal({}, original, "标题");
  modal.onOpen();
  if (!modal.target) {
    const fallback = document.createElement("div");
    modal.contentEl.append(fallback);
    modal.target = fallback;
  }
  setHtml(modal.target, original.replace("正文", "改过"));
  modal.inspect();
  assert.match(modal.reportEl.textContent, /文字内容与原文不一致/);
  assert.equal(modal.reportEl.querySelector("[data-status]").dataset.status, "error");
});

test("paste self-check modal highlights the text length row when text differs", () => {
  const modal = new PasteCheckModal({}, original, "标题");
  modal.onOpen();
  if (!modal.target) {
    const fallback = document.createElement("div");
    modal.contentEl.append(fallback);
    modal.target = fallback;
  }
  setHtml(modal.target, original.replace("正文", "更长的正文"));
  modal.inspect();
  const firstRow = modal.reportEl.querySelector("tbody tr");
  assert.match(firstRow.textContent, /文字（字数）/);
  assert.equal(firstRow.children[1].textContent, "7");
  assert.equal(firstRow.children[2].textContent, "10");
  assert.equal(firstRow.children[2].dataset.diff, "true");
});

test("paste self-check modal clears a cross-realm target without Obsidian's .empty() helper", () => {
  const modal = new PasteCheckModal({}, original, "标题");
  modal.onOpen();
  const iframeDom = new JSDOM("<!doctype html><html><body><div id='paste-target'><p>old</p></div></body></html>");
  const foreignTarget = iframeDom.window.document.getElementById("paste-target");
  foreignTarget.empty = undefined;
  modal.target = foreignTarget;
  modal.clear();
  assert.equal(foreignTarget.childNodes.length, 0);
  assert.match(modal.reportEl.textContent, /还没有粘贴内容/);
  iframeDom.window.close();
});

test("paste self-check modal clear() cancels a pending inspectTimer", () => {
  const modal = new PasteCheckModal({}, original, "标题");
  modal.onOpen();
  let clearedId = null;
  const origClear = modal.contentEl.win.clearTimeout;
  modal.contentEl.win.clearTimeout = (id) => { clearedId = id; };
  try {
    modal.inspectTimer = 42;
    modal.clear();
    assert.equal(clearedId, 42);
    assert.equal(modal.inspectTimer, null);
  } finally {
    modal.contentEl.win.clearTimeout = origClear;
  }
});
