import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { measurePreflight, renderWechatDarkPreview } from "../src/core/preflight-measure.ts";

test("measurement is inert without a DOM", async () => {
  assert.deepEqual(await measurePreflight("<section><p>正文</p></section>", ""), []);
});

test("measurePreflight parses the HTML document only once across widths and dark mode", async () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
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
  let parseCalls = 0;
  const originalParse = dom.window.DOMParser.prototype.parseFromString;
  dom.window.DOMParser.prototype.parseFromString = function (...args) {
    parseCalls += 1;
    return originalParse.apply(this, args);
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
    await measurePreflight('<section style="background-color:#fff"><p>正文</p></section>', "");
    assert.equal(parseCalls, 1);
  } finally {
    dom.window.DOMParser.prototype.parseFromString = originalParse;
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
    dom.window.close();
  }
});

test("dark-mode contrast measurement isolates background from host document.body", async () => {
  const dom = new JSDOM("<!doctype html><html><body style='background-color:#ffffff'></body></html>");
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
    // Near-white text on a transparent container would fail contrast against a white Obsidian body,
    // but passes cleanly against WeChat's dark #191919 canvas when host isolation works.
    const issues = await measurePreflight('<section style="color:#e5e5e5;background-color:transparent"><p>正文</p></section>', "");
    assert.ok(!issues.some((issue) => issue.group === "dark" && issue.severity !== "info"));
  } finally {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
    dom.window.close();
  }
});

test("measurePreflight awaits data: image decode() before checking image width overflow", async () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    DOMParser: globalThis.DOMParser,
    getComputedStyle: globalThis.getComputedStyle,
    NodeFilter: globalThis.NodeFilter,
    HTMLElement: globalThis.HTMLElement,
  };
  let decoded = false;
  Object.defineProperty(dom.window.HTMLImageElement.prototype, "decode", {
    configurable: true,
    value: async function () {
      await new Promise((resolve) => dom.window.setTimeout(resolve, 10));
      decoded = true;
    },
  });
  Object.defineProperty(dom.window.HTMLImageElement.prototype, "complete", {
    configurable: true,
    get() { return false; },
  });
  Object.defineProperty(dom.window.HTMLImageElement.prototype, "naturalWidth", {
    configurable: true,
    get() { return decoded ? 1200 : 0; },
  });
  const origRect = dom.window.HTMLElement.prototype.getBoundingClientRect;
  dom.window.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.tagName === "IMG") return { left: 0, top: 0, right: 600, bottom: 300, width: 600, height: 300 };
    return origRect.call(this);
  };
  Object.assign(globalThis, {
    document: dom.window.document,
    window: dom.window,
    DOMParser: dom.window.DOMParser,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    NodeFilter: dom.window.NodeFilter,
    HTMLElement: dom.window.HTMLElement,
  });
  try {
    const issues = await measurePreflight('<section><img src="data:image/png;base64,AA=="></section>', "");
    assert.equal(decoded, true);
    assert.ok(issues.some((issue) => issue.id === "layout:overflow:320"));
  } finally {
    dom.window.HTMLElement.prototype.getBoundingClientRect = origRect;
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
    dom.window.close();
  }
});

test("renderWechatDarkPreview converts HTML with mp-darkmode CSS without leaking host styles", async () => {
  const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>");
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
    const converted = await renderWechatDarkPreview('<section style="background-color:#fff;color:#333"><p style="color:#333">正文</p></section>', "");
    assert.ok(converted, "expected converted dark preview result");
    assert.match(converted.html, /js_darkmode__/);
    assert.match(converted.css, /js_darkmode__/);
    assert.equal(dom.window.document.querySelectorAll('style[id^="js_darkmode_style__"]').length, 0);
  } finally {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
    dom.window.close();
  }
});
