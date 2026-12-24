import test from "node:test";
import assert from "node:assert/strict";
import { getPublisherTheme, publisherThemes } from "../src/themes/index.ts";

test("publisher includes three original themes", () => {
  assert.deepEqual(publisherThemes.map((theme) => theme.id), ["editorial", "classic-green", "tutorial-blue"]);
  assert.notEqual(getPublisherTheme("classic-green").styles.h2, getPublisherTheme("tutorial-blue").styles.h2);
});

test("unknown themes fall back to editorial", () => {
  assert.equal(getPublisherTheme("missing").id, "editorial");
});

test("themes pair exported text with a background while allowing WeChat conversion", () => {
  for (const theme of publisherThemes) {
    assert.doesNotMatch(theme.styles.body, /background(?:-color)?:/);
    assert.match(theme.styles.article, /background-color:#ffffff;/);
    for (const key of ["body", "title", "h1"]) assert.doesNotMatch(theme.styles[key], /font-family/, "ordinary text follows the platform font");
  }
});

test("themes carry picker metadata and keep their own neutral palette", () => {
  const editorial = getPublisherTheme("editorial").styles;
  for (const theme of publisherThemes) {
    assert.ok(theme.description.length > 0);
    assert.match(theme.imageMatte, /^#[0-9a-f]{6}$/);
    for (const key of ["accent", "surface", "ink"]) assert.match(theme.swatch[key], /^#[0-9a-f]{6}$/);
  }
  for (const id of ["classic-green", "tutorial-blue"]) {
    const styles = getPublisherTheme(id).styles;
    for (const key of ["ul", "ol", "em", "hr", "td", "account", "author"]) {
      assert.notEqual(styles[key], editorial[key], `${id}.${key} must not reuse editorial colors`);
    }
  }
});

test("themes paint no fill behind text, so WeChat dark mode shows no gray blocks", () => {
  for (const theme of publisherThemes) {
    for (const key of ["header", "h2", "h3", "h4", "blockquote", "blockquoteBlockquote", "th", "td", "code", "footer"]) {
      assert.doesNotMatch(theme.styles[key], /background/, `${theme.id}.${key}`);
    }
    // The code panel is the one fill; it is dark to begin with and stays dark.
    assert.match(theme.styles.pre, /^background:#/);
  }
});

test("every theme separates h2, h3 and h4, and the motifs differ between themes", () => {
  const size = (rule) => Number.parseFloat(rule.match(/font-size:([\d.]+)px/)[1]);
  for (const theme of publisherThemes) {
    const { h2, h3, h4 } = theme.styles;
    // Section and subsection carry a line; the third level is color alone.
    assert.match(h2, /border-(bottom|left):\dpx solid/, `${theme.id} h2`);
    assert.match(h3, /border-left:\dpx solid/, `${theme.id} h3`);
    assert.doesNotMatch(h4, /border/, `${theme.id} h4`);
    assert.ok(size(h2) > size(h3), `${theme.id} h2 is larger than h3`);
  }
  const [editorial, green, blue] = publisherThemes.map((theme) => theme.styles);
  assert.match(editorial.h2, /border-bottom:1px/, "墨白 rules sections with hairlines");
  assert.match(green.h2, /border-left:4px/, "经典绿 leads sections with a bar");
  assert.match(blue.h2, /border-bottom:2px/, "教程蓝 underlines sections");
  assert.match(green.hr, /dashed/);
  assert.match(blue.td, /border:1px solid/, "教程蓝 draws tables as a grid");
  assert.doesNotMatch(editorial.td, /border:1px/);
});
