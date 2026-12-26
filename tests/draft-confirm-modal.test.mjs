import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>");
globalThis.document = dom.window.document;
const { HTMLElement } = dom.window;
Object.assign(HTMLElement.prototype, {
  setText(text) { this.textContent = text; },
  empty() { this.replaceChildren(); },
  addClass(name) { this.classList.add(name); },
  createDiv(options) { return this.createEl("div", options); },
  createSpan(options) { return this.createEl("span", options); },
  createEl(tag, { text = "", attr = {}, cls = "" } = {}) {
    const element = document.createElement(tag);
    element.textContent = text;
    element.className = cls;
    for (const [name, value] of Object.entries(attr)) element.setAttribute(name, value);
    this.append(element);
    return element;
  },
});

const result = await build({
  entryPoints: ["src/ui/draft-confirm-modal.ts"],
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
            }
            open() {}
            close() {}
          }
          export class Setting {
            constructor(parent) { this.el = document.createElement("div"); parent.append(this.el); }
            setName(name) { this.el.textContent += name; return this; }
            setDesc(description) { this.el.textContent += description; return this; }
            addToggle(setup) { setup({ setValue() { return this; }, onChange() { return this; } }); return this; }
          }
        `,
      }));
    },
  }],
});
const { DraftConfirmModal } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);

const base = { title: "文章标题", appId: "wx-demo", accountId: "gh_demo", imageCount: 5, coverName: "cover.png", update: false };
const render = (summary) => { const modal = new DraftConfirmModal({}, summary, () => {}); modal.onOpen(); return modal; };

test("saving a new draft names every site that remote images will be downloaded from", () => {
  const modal = render({ ...base, remote: { count: 3, hosts: ["cdn.example.com", "img.example.org"] } });
  assert.match(modal.titleEl.textContent, /保存到公众号草稿箱/);
  assert.match(modal.contentEl.textContent, /外链图片3 张，下载后转存：cdn\.example\.com、img\.example\.org/);
  assert.match(modal.contentEl.textContent, /不会群发/);
  assert.equal(modal.contentEl.textContent.includes("新建一份草稿"), false);
});

test("updating a draft without remote images keeps the summary unchanged", () => {
  const modal = render({ ...base, update: true });
  assert.match(modal.titleEl.textContent, /更新公众号草稿/);
  // The static help text mentions external images, but no summary row is added.
  assert.doesNotMatch(modal.contentEl.textContent, /外链图片\d+ 张/);
  assert.match(modal.contentEl.textContent, /新建一份草稿/);
  assert.match(modal.contentEl.textContent, /更新草稿/);
});

test("a long list of sites is shortened to the first four with the total", () => {
  const hosts = ["a.example", "b.example", "c.example", "d.example", "e.example", "f.example"];
  const modal = render({ ...base, remote: { count: 9, hosts } });
  assert.match(modal.contentEl.textContent, /9 张，下载后转存：a\.example、b\.example、c\.example、d\.example 等 6 个站点/);
});

test("a custom proxy host is shown in the summary and help text", () => {
  const modal = render({ ...base, apiHost: "proxy.example.com" });
  assert.match(modal.contentEl.textContent, /API 中转proxy\.example\.com/);
  assert.match(modal.contentEl.textContent, /通过自建中转 proxy\.example\.com 转发到微信/);
});

test("DraftConfirmModal registers and unregisters via trackModal on open and close", () => {
  const events = [];
  let tracked = null;
  const modal = new DraftConfirmModal({}, base, () => {}, (instance) => {
    tracked = instance;
    events.push("track");
    return () => { events.push("untrack"); };
  });
  modal.onOpen();
  assert.equal(tracked, modal);
  assert.deepEqual(events, ["track"]);
  modal.onClose();
  assert.deepEqual(events, ["track", "untrack"]);
});
