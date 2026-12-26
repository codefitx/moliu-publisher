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
