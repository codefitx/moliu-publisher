import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("toolbar dropdowns size to their content at every breakpoint", () => {
  const rules = [...css.matchAll(/\.ml-(?:theme-control select|device-select)\s*\{([^}]*)\}/g)].map((match) => match[1]);
  assert.ok(rules.length >= 6, "both dropdowns are styled in the base sheet and in the container queries");
  for (const rule of rules) {
    const width = rule.match(/(?:^|;)\s*width\s*:\s*([^;]*)/);
    // Theme and device labels are two to three characters; a fixed width leaves a blank area beside them.
    if (width) assert.equal(width[1], "auto", `fixed width: ${rule}`);
  }
});

test("narrow sidebar lets the draft button span its own full row", () => {
  assert.match(css, /\.ml-copy-actions\s*>\s*button:not\(\.ml-primary\):not\(\.ml-draft-button\)/);
  assert.match(css, /\.ml-copy-actions\s*>\s*\.ml-draft-button\s*\{[^}]*width:\s*100%/);
});

test("icon button base rules avoid !important so active toggles and sync button win cleanly", () => {
  const baseRule = css.match(/\.ml-shell\s+\.ml-icon-button,\s*\.ml-preview-surface\s+\.ml-icon-button\s*\{([^}]*)\}/);
  assert.ok(baseRule, "expected two-class icon button base rule");
  assert.doesNotMatch(baseRule[1], /!important/);
  assert.match(css, /\.ml-shell\s+\.ml-dark-toggle\[aria-pressed=true\]/);
  assert.match(css, /\.ml-shell\s+\.ml-font-scale-toggle\[aria-pressed=true\]/);
  assert.match(css, /\.ml-preview-surface\s+\.ml-icon-button\.ml-sync-toggle\s*\{[^}]*min-height:\s*26px/);
  assert.match(css, /\.ml-modal-controls\s*\{[^}]*flex-wrap:\s*wrap/);
});
