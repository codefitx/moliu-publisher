import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { measurePreflight } from "../src/core/preflight-measure.ts";

test("measurement is inert without a DOM", async () => {
  assert.deepEqual(await measurePreflight("<section><p>正文</p></section>", ""), []);
});

test("measurePreflight parses the HTML document only once across widths and dark mode", async () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const prev = {
    document: globalThis.document,
    window: globalThis.window,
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
