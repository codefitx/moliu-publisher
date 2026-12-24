import { buildThemeStyles, type ThemePalette } from "./palette";
import type { PublisherTheme } from "./index";

// 墨白 · 简洁阅读: an editorial page. Hairlines and an ink bar carry the
// hierarchy; the brick accent is kept for links, code and quotes.
const palette: ThemePalette = {
  ink: "#20252a",
  text: "#353b41",
  secondary: "#454a4f",
  muted: "#505550",
  em: "#555b60",
  accent: "#653428",
  strong: "#20252a",
  border: "#e2ded5",
  rule: "#ece8df",
  bar: "#20252a",
  quoteBorder: "#a34d3c",
  quoteText: "#47433d",
  quoteStrong: "#332f2a",
  codeText: "#653428",
  codeBorder: "#e2ded5",
  thText: "#20252a",
  thBorder: "#353b41",
  preBg: "#20252a",
  preText: "#e8e6df",
  imageMatte: "#efede7",
};

export const editorialStyles: Record<string, string> = buildThemeStyles(palette, {
  h2: (p) => `font-size:21px;line-height:1.5;font-weight:700;color:${p.ink};margin:36px 0 16px;padding-bottom:8px;border-bottom:1px solid ${p.rule};`,
  h3: (p) => `font-size:18px;line-height:1.5;font-weight:700;color:${p.ink};margin:30px 0 12px;padding:1px 0 1px 12px;border-left:3px solid ${p.bar};`,
  h4: (p) => `font-size:16px;line-height:1.6;font-weight:700;color:${p.accent};margin:24px 0 10px;`,
});

export const editorialTheme: PublisherTheme = {
  id: "editorial",
  name: "墨白",
  description: "简洁阅读",
  swatch: { accent: palette.accent, surface: palette.imageMatte, ink: palette.ink },
  imageMatte: palette.imageMatte,
  styles: editorialStyles,
};
