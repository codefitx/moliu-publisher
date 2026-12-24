import test, { after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const dom = new JSDOM();
const previousWindow = globalThis.window;
const previousDocument = globalThis.document;
globalThis.window = dom.window;
globalThis.document = dom.window.document;
const { default: mermaid } = await import("mermaid");
after(() => {
  if (previousWindow === undefined) delete globalThis.window;
  else globalThis.window = previousWindow;
  if (previousDocument === undefined) delete globalThis.document;
  else globalThis.document = previousDocument;
  dom.window.close();
});

mermaid.initialize({
  startOnLoad: false,
  securityLevel: "strict",
  theme: "neutral",
  layout: "elk",
  deterministicIds: true,
  deterministicIDSeed: "moliu",
  flowchart: { htmlLabels: true, useMaxWidth: false },
});

const diagrams = {
  flowchart: "flowchart LR\n  Start[开始] --> End[完成]",
  sequence: "sequenceDiagram\n  participant U as 用户\n  participant M as 墨流\n  U->>M: 导出",
  class: "classDiagram\n  class Article {\n    +String title\n    +export()\n  }",
  state: "stateDiagram-v2\n  [*] --> Draft\n  Draft --> Exported",
  usecase: "usecase-beta\ndirection LR\nactor Customer(\"用户\")\nsystemBoundary Publisher[\"墨流\"]\n  Checkout(\"导出文章\")\nend\nCustomer --> Checkout",
};

for (const [name, code] of Object.entries(diagrams)) {
  test(`Mermaid 12 parses ${name}`, async () => {
    const parsed = await mermaid.parse(code);
    assert.ok(parsed.diagramType);
  });
}
