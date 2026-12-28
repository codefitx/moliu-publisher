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

test("modern studio footer keeps dual primary actions on one row with quick strip and dual workbench themes", () => {
  assert.match(css, /\.ml-copy-actions\s*\{[^}]*flex-wrap:\s*nowrap/);
  assert.match(css, /\.ml-footer-quick\s*\{/);
  assert.match(css, /\.ml-shell\[data-ui-theme="graphite"\]/);
  assert.match(css, /\.theme-dark\s+\.ml-shell\[data-ui-theme="graphite"\]/);
  assert.match(css, /color-mix\(in oklab,/);
  assert.doesNotMatch(css, /var\(--text-accent\)/);
  assert.doesNotMatch(css, /var\(--interactive-accent\)/);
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

test("preview status floats without layout shift, hover preserves active/semantic states, and forced-colors stays usable", () => {
  const statusRule = css.match(/\.ml-preview-status\s*\{([^}]*)\}/);
  assert.ok(statusRule, "expected .ml-preview-status rule");
  assert.match(statusRule[1], /position:\s*absolute/);
  assert.doesNotMatch(css, /\.ml-preview-status\s*\{[^}]*width:\s*100%/);

  assert.match(css, /\.ml-shell\s+\.ml-icon-button:hover:not\(:disabled\):not\(\[aria-pressed=true\]\)/);
  assert.match(css, /\.ml-shell\s+\.ml-tool:hover:not\(:disabled\):not\(\[aria-expanded=true\]\)/);
  assert.match(css, /\.ml-shell\s+\.ml-status-chip:hover:not\(:disabled\):not\(\[data-has-issue="true"\]\):not\(\[data-severity=pass\]\):not\(\[data-severity=warn\]\):not\(\[data-severity=error\]\)/);
  assert.match(css, /\.ml-phone-modal\s+\.ml-modal-controls\s+button\[aria-pressed=true\]\s*\{[^}]*box-shadow:\s*none/);
  assert.match(css, /\.ml-shell\s+\.ml-panel\s+button:not\(\.ml-icon-button\):not\(\.ml-text-button\):not\(\.ml-cover-preview\)/);
  assert.match(css, /@media\s*\(forced-colors:\s*active\)\s*\{[\s\S]*appearance:\s*auto/);
  assert.match(css, /@media\s*\(forced-colors:\s*active\)\s*\{[\s\S]*\.ml-toggle\s+input\s*\{\s*border:\s*1px solid ButtonText;/);
});
