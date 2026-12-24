// All bundled themes use a dark code block, so one accessible-on-dark palette
// serves all of them. Keep the colors here instead of a stylesheet: WeChat
// strips <style> and class names, so the color must live in a style attribute.
export const TOKEN_COLORS: Record<string, string> = {
  "hljs-keyword": "#d0a5ef",
  "hljs-built_in": "#97b9ff",
  "hljs-type": "#ffcb6b",
  "hljs-literal": "#ffa584",
  "hljs-number": "#ffa584",
  "hljs-string": "#a5d6a7",
  "hljs-regexp": "#a5d6a7",
  "hljs-symbol": "#a5d6a7",
  "hljs-template-variable": "#ff9b9f",
  "hljs-variable": "#ff9b9f",
  "hljs-comment": "#a9b4c1",
  "hljs-quote": "#a9b4c1",
  "hljs-meta": "#89ddff",
  "hljs-doctag": "#d0a5ef",
  "hljs-title": "#97b9ff",
  "hljs-section": "#97b9ff",
  "hljs-name": "#a5d6a7",
  "hljs-selector-tag": "#ff9b9f",
  "hljs-selector-class": "#ffcb6b",
  "hljs-selector-id": "#ffcb6b",
  "hljs-selector-attr": "#a5d6a7",
  "hljs-selector-pseudo": "#d0a5ef",
  "hljs-attr": "#ffcb6b",
  "hljs-attribute": "#a5d6a7",
  "hljs-property": "#ff9b9f",
  "hljs-params": "#d8dee9",
  "hljs-tag": "#ff9b9f",
  "hljs-link": "#89ddff",
  "hljs-bullet": "#89ddff",
  "hljs-addition": "#a5d6a7",
  "hljs-deletion": "#ff9b9f",
  "hljs-operator": "#89ddff",
  "hljs-punctuation": "#d8dee9",
  "hljs-subst": "#d8dee9",
  "hljs-formula": "#89ddff",
  "hljs-strong": "#f6f9fc",
  "hljs-emphasis": "#d8dee9",
};

export function highlightColor(classes: Iterable<string>): string | null {
  let color: string | null = null;
  for (const name of classes) {
    color = TOKEN_COLORS[name] ?? color;
  }
  return color;
}
