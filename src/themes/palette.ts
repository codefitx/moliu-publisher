export interface ThemePalette {
  ink: string;
  text: string;
  secondary: string;
  muted: string;
  em: string;
  accent: string;
  strong: string;
  border: string;
  // Lines carry the hierarchy. WeChat's dark-mode algorithm keeps borders visible
  // but turns any light fill into a gray block, so themes do not paint fills.
  rule: string;
  bar: string;
  quoteBorder: string;
  quoteText: string;
  quoteStrong: string;
  codeText: string;
  codeBorder: string;
  thText: string;
  thBorder: string;
  preBg: string;
  preText: string;
  imageMatte: string;
}

type Rule = string | ((palette: ThemePalette) => string);

const MONO = "'SFMono-Regular',Consolas,'Liberation Mono',monospace";
const LINK = "text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px;word-break:break-all;";

/**
 * Typographic skeleton shared by every theme. Colors come from the palette;
 * a theme passes overrides for the elements that carry its own motif.
 */
export function buildThemeStyles(palette: ThemePalette, overrides: Record<string, Rule> = {}): Record<string, string> {
  const p = palette;
  const styles: Record<string, string> = {
    body: `color:${p.text};font-size:16px;line-height:1.85;letter-spacing:0.01em;padding:0;margin:0;`,
    article: "background-color:#ffffff;width:100%;max-width:100%;box-sizing:border-box;overflow-wrap:anywhere;word-wrap:break-word;margin:0;padding:0;",
    header: `padding:0 0 20px;margin-bottom:26px;border-bottom:1px solid ${p.rule};`,
    brand: `display:block;color:${p.accent};font-size:12px;font-weight:700;letter-spacing:0.14em;margin:0 0 12px;`,
    account: `display:block;color:${p.muted};font-size:14px;line-height:1.7;margin:0 0 10px;`,
    title: `font-size:30px;line-height:1.4;font-weight:700;letter-spacing:0.01em;color:${p.ink};margin:0 0 14px;`,
    author: `color:${p.muted};font-size:13px;line-height:1.7;margin:0;`,
    h1: `font-size:25px;line-height:1.45;font-weight:700;color:${p.ink};margin:38px 0 16px;`,
    h2: `font-size:21px;line-height:1.5;font-weight:700;color:${p.ink};margin:36px 0 16px;`,
    h3: `font-size:18px;line-height:1.5;font-weight:700;color:${p.ink};margin:30px 0 12px;`,
    h4: `font-size:16px;line-height:1.6;font-weight:700;color:${p.strong};margin:24px 0 10px;`,
    h5: `font-size:15px;line-height:1.6;font-weight:700;color:${p.secondary};margin:22px 0 8px;`,
    h6: `font-size:14px;line-height:1.6;font-weight:700;letter-spacing:0.04em;color:${p.muted};margin:20px 0 8px;`,
    p: `font-size:16px;line-height:1.85;margin:0 0 18px;color:${p.text};`,
    strong: `color:${p.strong};font-weight:700;`,
    em: `color:${p.em};`,
    s: "color:inherit;text-decoration-thickness:1px;",
    blockquote: `margin:24px 0;padding:2px 0 2px 16px;border-left:2px solid ${p.quoteBorder};color:${p.quoteText};`,
    blockquoteP: `font-size:15px;line-height:1.8;margin:0 0 12px;color:${p.quoteText};`,
    blockquoteStrong: `color:${p.quoteStrong};font-weight:700;`,
    blockquoteUl: `list-style-type:disc;padding-left:22px;margin:8px 0 12px;font-size:15px;color:${p.quoteText};`,
    blockquoteOl: `list-style-type:decimal;padding-left:22px;margin:8px 0 12px;font-size:15px;color:${p.quoteText};`,
    blockquoteLi: `margin:0 0 6px;font-size:15px;line-height:1.8;color:${p.quoteText};`,
    // A quote inside a quote gets a thinner rule of the same ink.
    blockquoteBlockquote: `margin:12px 0;padding:2px 0 2px 12px;border-left:1px solid ${p.quoteBorder};`,
    ul: `list-style-type:disc;padding-left:22px;margin:0 0 20px;font-size:16px;color:${p.text};`,
    ol: `list-style-type:decimal;padding-left:22px;margin:0 0 20px;font-size:16px;color:${p.text};`,
    li: `margin:0 0 6px;font-size:16px;line-height:1.8;color:${p.text};`,
    liP: `margin:0 0 8px;font-size:16px;line-height:1.8;color:${p.text};`,
    liUl: "list-style-type:circle;padding-left:20px;margin:6px 0 0;font-size:16px;color:inherit;",
    liOl: "list-style-type:decimal;padding-left:20px;margin:6px 0 0;font-size:16px;color:inherit;",
    a: `color:${p.accent};${LINK}`,
    code: `font-family:${MONO};font-size:0.88em;color:${p.codeText};padding:1px 5px;border:1px solid ${p.codeBorder};border-radius:4px;`,
    pre: `background:${p.preBg};color:${p.preText};padding:18px 16px;border-radius:8px;box-sizing:border-box;max-width:100%;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;margin:24px 0;font-size:13px;line-height:1.7;`,
    preCode: `font-family:${MONO};background:transparent;color:inherit;padding:0;font-size:13px;line-height:1.7;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;`,
    table: "width:100%;table-layout:fixed;border-collapse:collapse;margin:24px 0;font-size:14px;line-height:1.65;",
    th: `font-size:14px;line-height:1.65;text-align:left;font-weight:700;padding:10px 8px;border-bottom:2px solid ${p.thBorder};color:${p.thText};`,
    td: `font-size:14px;line-height:1.65;text-align:left;padding:10px 8px;border-bottom:1px solid ${p.border};color:${p.secondary};vertical-align:top;`,
    // Explicit percentage width also scales narrow diagrams on wider screens.
    // max-width alone leaves them at their intrinsic width (WeChat spec 1.4.3).
    img: "display:block;width:100%;max-width:100%;height:auto;margin:24px auto;border-radius:4px;",
    hr: `border:0;border-top:1px solid ${p.border};margin:34px 0;`,
    footer: `margin-top:42px;padding-top:16px;border-top:1px solid ${p.border};color:${p.muted};font-size:12px;line-height:1.8;letter-spacing:0.03em;`,
    imageMatte: p.imageMatte,
  };
  for (const [key, rule] of Object.entries(overrides)) {
    styles[key] = typeof rule === "function" ? rule(p) : rule;
  }
  return styles;
}
