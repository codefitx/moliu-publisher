import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const result = await build({
  entryPoints: ["src/ui/preview.ts"],
  bundle: true,
  write: false,
  loader: { ".png": "dataurl", ".svg": "dataurl", ".webp": "dataurl", ".woff2": "dataurl" },
  format: "esm",
  platform: "node",
  plugins: [{
    name: "obsidian-stub",
    setup(build) {
      build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
      build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
        contents: `export function setIcon() {}`,
      }));
    },
  }],
});
const { PreviewSurface } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);

function makeSurface() {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { document, HTMLElement, Event } = dom.window;
  Object.assign(HTMLElement.prototype, {
    addClass(name) { this.classList.add(name); },
    empty() { this.innerHTML = ""; },
    setText(text) { this.textContent = text; },
    setCssProps(props) { for (const [k, v] of Object.entries(props)) this.style.setProperty(k, v); },
    toggleClass(name, on) { this.classList.toggle(name, on); },
    createDiv(options) { return this.createEl("div", options); },
    createSpan(options) { return this.createEl("span", options); },
    createEl(tag, { text = "", cls = "", attr = {} } = {}) {
      const el = document.createElement(tag);
      el.textContent = text;
      if (cls) el.className = cls;
      for (const [k, v] of Object.entries(attr)) el.setAttribute(k, v);
      this.append(el);
      return el;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "win", {
    get() { return dom.window; },
    configurable: true,
  });
  dom.window.ResizeObserver = class { observe() {} disconnect() {} };
  const surface = new PreviewSurface(document.body);
  let scrollY = 320;
  const scrolledTo = [];
  Object.defineProperty(surface.frame, "contentWindow", {
    value: {
      get scrollY() { return scrollY; },
      scrollTo(_x, y) { scrollY = y; scrolledTo.push(y); },
    },
  });
  const fireLoad = () => surface.frame.dispatchEvent(new Event("load"));
  const setScroll = (y) => { scrollY = y; };
  return { surface, dom, scrolledTo, fireLoad, setScroll };
}

test("PreviewSurface preserves scroll position across rapid renders before load completes", () => {
  const { surface, dom, scrolledTo, fireLoad, setScroll } = makeSurface();
  try {
    const meta = { title: "T", author: "", account: "Acc" };
    surface.render("<section><p>first</p></section>", "", meta, true);
    // Simulate browser resetting scrollY to 0 while the first srcdoc is still loading.
    setScroll(0);
    surface.render("<section><p>second</p></section>", "", meta, true);
    // Only the latest render's load handler runs; the stale one is a no-op.
    fireLoad();
    assert.deepEqual(scrolledTo, [320]);
    fireLoad();
    assert.deepEqual(scrolledTo, [320]);

    // Switching notes via clear() drops any pending scroll offset.
    setScroll(450);
    surface.render("<section><p>old</p></section>", "", meta, true);
    setScroll(0);
    surface.clear();
    surface.render("<section><p>new note</p></section>", "", meta, true);
    fireLoad();
    assert.deepEqual(scrolledTo, [320, 0]);
  } finally {
    surface.destroy();
    dom.window.close();
  }
});

test("PreviewSurface dark color scheme injects dark preview class and ignores stale async renders", async () => {
  const { surface, dom, fireLoad } = makeSurface();
  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    self: globalThis.self,
    SVGElement: globalThis.SVGElement,
    DOMParser: globalThis.DOMParser,
    getComputedStyle: globalThis.getComputedStyle,
    NodeFilter: globalThis.NodeFilter,
    HTMLElement: globalThis.HTMLElement,
  };
  Object.assign(globalThis, {
    document: dom.window.document,
    window: dom.window,
    self: dom.window,
    SVGElement: dom.window.SVGElement,
    DOMParser: dom.window.DOMParser,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    NodeFilter: dom.window.NodeFilter,
    HTMLElement: dom.window.HTMLElement,
  });
  try {
    const meta = { title: "暗色", author: "", account: "Acc" };
    surface.setColorScheme("dark");
    assert.equal(surface.el.dataset.colorScheme, "dark");
    surface.render('<section style="background-color:#fff;color:#333"><p>dark</p></section>', "", meta, false);
    await new Promise((resolve) => dom.window.setTimeout(resolve, 20));
    fireLoad();
    assert.match(surface.frame.srcdoc, /data_color_scheme_dark/);
    assert.match(surface.frame.srcdoc, /js_darkmode__/);

    // Switching back to light immediately must cancel any in-flight dark render.
    surface.render('<section style="background-color:#fff;color:#333"><p>stale dark</p></section>', "", meta, false);
    surface.setColorScheme("light");
    surface.render("<section><p>fresh light</p></section>", "", meta, false);
    await new Promise((resolve) => dom.window.setTimeout(resolve, 20));
    assert.doesNotMatch(surface.frame.srcdoc, /data_color_scheme_dark/);
    assert.match(surface.frame.srcdoc, /fresh light/);
  } finally {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
    surface.destroy();
    dom.window.close();
  }
});

test("PreviewSurface defaults to iPhone device mode, supports large font scale, reading fold line, and cards mode", () => {
  const { surface, dom } = makeSurface();
  const prevParser = globalThis.DOMParser;
  globalThis.DOMParser = dom.window.DOMParser;
  try {
    assert.equal(surface.el.dataset.mode, "iphone");
    assert.equal(surface.el.dataset.layout, "device");

    const meta = { title: "标题", author: "", account: "Acc" };
    surface.setFontScale(1.3);
    surface.setLayout("reading");
    surface.render('<section><p style="font-size:16px">大字正文</p></section>', "", meta, false);
    assert.match(surface.frame.srcdoc, /font-size:\s*20\.8px/);
    assert.match(surface.frame.srcdoc, /首屏参考线/);

    surface.setMode("cards");
    assert.equal(surface.el.dataset.mode, "cards");
    surface.renderCards({ title: "卡片标题", account: "Acc", digest: "摘要", coverUrl: null });
    assert.equal(surface.el.querySelector(".ml-feed-title").textContent, "卡片标题");

    // Constructor initializes bezel src and device CSS vars without an external setMode call.
    const fresh = makeSurface();
    try {
      assert.ok(fresh.surface.el.querySelector(".ml-bezel").src);
      assert.equal(fresh.surface.el.style.getPropertyValue("--device-width"), "511px");
      fresh.surface.renderCards({ title: "旧卡片", account: "Acc", digest: "摘要", coverUrl: null });
      assert.ok(fresh.surface.el.querySelector(".ml-cards-wrap"));
      fresh.surface.clear();
      assert.equal(fresh.surface.el.querySelector(".ml-cards-wrap"), null);
    } finally {
      fresh.surface.destroy();
      fresh.dom.window.close();
    }
  } finally {
    if (prevParser === undefined) delete globalThis.DOMParser;
    else globalThis.DOMParser = prevParser;
    surface.destroy();
    dom.window.close();
  }
});

test("PreviewSurface scrollTo during load wins over stale pre-render scrollTop", () => {
  const { surface, dom, scrolledTo, fireLoad } = makeSurface();
  try {
    const meta = { title: "T", author: "", account: "Acc" };
    surface.render("<section><p>body</p></section>", "", meta, true);
    surface.scrollTo(640);
    fireLoad();
    assert.deepEqual(scrolledTo, [640]);
  } finally {
    surface.destroy();
    dom.window.close();
  }
});

test("PreviewSurface switching to cards cancels in-flight dark render, invokes onReady after load, and clips fold line wrapper", async () => {
  const { surface, dom, fireLoad } = makeSurface();
  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    self: globalThis.self,
    SVGElement: globalThis.SVGElement,
    DOMParser: globalThis.DOMParser,
    getComputedStyle: globalThis.getComputedStyle,
    NodeFilter: globalThis.NodeFilter,
    HTMLElement: globalThis.HTMLElement,
  };
  Object.assign(globalThis, {
    document: dom.window.document,
    window: dom.window,
    self: dom.window,
    SVGElement: dom.window.SVGElement,
    DOMParser: dom.window.DOMParser,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    NodeFilter: dom.window.NodeFilter,
    HTMLElement: dom.window.HTMLElement,
  });
  try {
    const meta = { title: "暗色", author: "", account: "Acc" };
    surface.setColorScheme("dark");
    surface.frame.srcdoc = "";
    surface.render('<section style="background-color:#fff;color:#333"><p>stale dark</p></section>', "", meta, false);
    surface.setMode("cards");
    await new Promise((resolve) => dom.window.setTimeout(resolve, 20));
    assert.equal(surface.frame.srcdoc, "");

    surface.setColorScheme("light");
    surface.setMode("iphone");
    surface.setLayout("reading");
    let readyCount = 0;
    surface.render("<section><p>short</p></section>", "", meta, false, () => { readyCount += 1; });
    assert.match(surface.frame.srcdoc, /class="wechat-page"/);
    assert.match(surface.frame.srcdoc, /\.wechat-page\{position:relative;overflow-y:clip\}/);
    fireLoad();
    assert.equal(readyCount, 1);
  } finally {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
    surface.destroy();
    dom.window.close();
  }
});
