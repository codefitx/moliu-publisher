import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { renderWechatCards } from "../src/ui/card-preview.ts";

function installDomHelpers(dom) {
  const { document, HTMLElement } = dom.window;
  Object.assign(HTMLElement.prototype, {
    empty() { this.innerHTML = ""; },
    addClass(name) { this.classList.add(name); },
    createDiv(options) { return this.createEl("div", options); },
    createSpan(options) { return this.createEl("span", options); },
    createEl(tag, { text = "", cls = "", attr = {} } = {}) {
      const el = document.createElement(tag);
      if (text) el.textContent = text;
      if (cls) el.className = cls;
      for (const [k, v] of Object.entries(attr)) el.setAttribute(k, v);
      this.append(el);
      return el;
    },
  });
}

test("renderWechatCards renders feed card, share card, digest, crop preview, and title warning", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  installDomHelpers(dom);
  try {
    const container = dom.window.document.body;
    renderWechatCards(container, {
      title: "长".repeat(35),
      account: "老卫工坊",
      digest: "这是文章摘要第一句，用于在聊天卡片中展示。",
      coverUrl: "app://local/cover.png",
    });
    assert.equal(container.querySelector(".ml-feed-account span").textContent, "老卫工坊");
    assert.equal(container.querySelector(".ml-feed-cover img").getAttribute("src"), "app://local/cover.png");
    assert.equal(container.querySelector(".ml-share-digest").textContent, "这是文章摘要第一句，用于在聊天卡片中展示。");
    assert.equal(container.querySelector(".ml-share-thumb img").getAttribute("src"), "app://local/cover.png");
    assert.ok(container.querySelector(".ml-crop-check img"), "expected 1:1 crop inspection preview");
    const badge = container.querySelector(".ml-card-badge");
    assert.equal(badge.textContent, "35 / 32 字");
    assert.equal(badge.classList.contains("ml-card-badge-warn"), true);
  } finally {
    dom.window.close();
  }
});

test("renderWechatCards shows cover placeholder with action button when cover is missing", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  installDomHelpers(dom);
  try {
    const container = dom.window.document.body;
    let opened = 0;
    renderWechatCards(container, {
      title: "短标题",
      account: "",
      digest: "",
      coverUrl: null,
      onOpenCover: () => { opened += 1; },
    });
    assert.equal(container.querySelector(".ml-crop-check"), null);
    assert.equal(container.querySelector(".ml-share-thumb").textContent, "无图");
    assert.equal(container.querySelector(".ml-share-digest").textContent, "正文暂无可提取摘要");
    container.querySelector(".ml-card-cover-empty button").click();
    assert.equal(opened, 1);
  } finally {
    dom.window.close();
  }
});
