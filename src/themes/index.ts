import { buildThemeStyles, type ThemePalette } from "./palette";
import { editorialTheme } from "./editorial";

export interface PublisherTheme {
  id: string;
  name: string;
  description: string;
  swatch: { accent: string; surface: string; ink: string };
  imageMatte: string;
  styles: Record<string, string>;
}

// 经典绿 · 图文文章: green bars of two weights lead the eye from section to
// subsection; a dashed rule marks a pause in the story.
const greenPalette: ThemePalette = {
  ink: "#17251f",
  text: "#33433c",
  secondary: "#42564c",
  muted: "#4e5a53",
  em: "#4e5b54",
  accent: "#14734f",
  strong: "#075537",
  border: "#dce8e1",
  rule: "#16865c",
  bar: "#16865c",
  quoteBorder: "#16865c",
  quoteText: "#33473e",
  quoteStrong: "#0d4f35",
  codeText: "#075537",
  codeBorder: "#cfe3d8",
  thText: "#173d2d",
  thBorder: "#16865c",
  preBg: "#172a23",
  preText: "#e8f2ed",
  imageMatte: "#e9f0ec",
};

const classicGreen: PublisherTheme = {
  id: "classic-green",
  name: "经典绿",
  description: "图文文章",
  swatch: { accent: greenPalette.bar, surface: greenPalette.imageMatte, ink: greenPalette.ink },
  imageMatte: greenPalette.imageMatte,
  styles: buildThemeStyles(greenPalette, {
    header: (p) => `padding:0 0 20px;margin-bottom:26px;border-bottom:2px solid ${p.rule};`,
    h2: (p) => `font-size:20px;line-height:1.5;font-weight:700;color:${p.strong};margin:36px 0 16px;padding:2px 0 2px 12px;border-left:4px solid ${p.bar};`,
    h3: (p) => `font-size:17px;line-height:1.5;font-weight:700;color:${p.accent};margin:28px 0 12px;padding:1px 0 1px 10px;border-left:2px solid ${p.bar};`,
    blockquote: (p) => `margin:24px 0;padding:2px 0 2px 16px;border-left:3px solid ${p.quoteBorder};color:${p.quoteText};`,
    hr: (p) => `border:0;border-top:1px dashed ${p.rule};margin:34px 0;`,
    footer: (p) => `margin-top:42px;padding-top:16px;border-top:1px solid ${p.border};color:${p.muted};font-size:12px;line-height:1.8;text-align:center;`,
  }),
};

// 教程蓝 · 技术教程: rules frame the parts a reader scans for: sections,
// notes, and tables drawn as a grid.
const bluePalette: ThemePalette = {
  ink: "#172b45",
  text: "#35465b",
  secondary: "#465a70",
  muted: "#4a5568",
  em: "#4a5568",
  accent: "#123e6c",
  strong: "#1f4f84",
  border: "#d9e3ed",
  rule: "#2563a8",
  bar: "#2563a8",
  quoteBorder: "#5b8fc5",
  quoteText: "#354a63",
  quoteStrong: "#1f4f84",
  codeText: "#123e6c",
  codeBorder: "#cfdce8",
  thText: "#1f4f84",
  thBorder: "#2563a8",
  preBg: "#142337",
  preText: "#e8f0fa",
  imageMatte: "#e7edf4",
};

const tutorialBlue: PublisherTheme = {
  id: "tutorial-blue",
  name: "教程蓝",
  description: "技术教程",
  swatch: { accent: bluePalette.rule, surface: bluePalette.imageMatte, ink: bluePalette.ink },
  imageMatte: bluePalette.imageMatte,
  styles: buildThemeStyles(bluePalette, {
    header: (p) => `padding:0 0 20px;margin-bottom:26px;border-bottom:2px solid ${p.rule};`,
    h2: (p) => `font-size:20px;line-height:1.5;font-weight:700;color:${p.ink};margin:36px 0 16px;padding-bottom:8px;border-bottom:2px solid ${p.bar};`,
    h3: (p) => `font-size:17px;line-height:1.5;font-weight:700;color:${p.strong};margin:28px 0 12px;padding:1px 0 1px 10px;border-left:3px solid ${p.bar};`,
    h4: (p) => `font-size:16px;line-height:1.6;font-weight:700;letter-spacing:0.02em;color:${p.accent};margin:24px 0 10px;`,
    blockquote: (p) => `margin:24px 0;padding:12px 0 12px 16px;border-left:3px solid ${p.quoteBorder};border-top:1px solid ${p.border};border-bottom:1px solid ${p.border};color:${p.quoteText};`,
    table: (p) => `width:100%;table-layout:fixed;border-collapse:collapse;margin:24px 0;font-size:14px;line-height:1.65;border:1px solid ${p.border};`,
    th: (p) => `font-size:14px;line-height:1.65;text-align:left;font-weight:700;padding:10px 8px;border:1px solid ${p.border};border-bottom:2px solid ${p.thBorder};color:${p.thText};`,
    td: (p) => `font-size:14px;line-height:1.65;text-align:left;padding:10px 8px;border:1px solid ${p.border};color:${p.secondary};vertical-align:top;`,
    footer: (p) => `margin-top:42px;padding-top:16px;border-top:1px solid ${p.border};color:${p.muted};font-size:12px;line-height:1.8;letter-spacing:0.08em;text-align:center;`,
  }),
};

export const publisherThemes: PublisherTheme[] = [editorialTheme, classicGreen, tutorialBlue];

export function getPublisherTheme(id: string): PublisherTheme {
  return publisherThemes.find((theme) => theme.id === id) || publisherThemes[0];
}
