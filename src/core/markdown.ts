import MarkdownIt from "markdown-it";
import { finalizeWechatHtml } from "./wechat-html";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import lua from "highlight.js/lib/languages/lua";
import hljsMarkdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import plaintext from "highlight.js/lib/languages/plaintext";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import shell from "highlight.js/lib/languages/shell";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import type { LanguageFn } from "highlight.js";
import type { ArticleDraft } from "../types";
import { editorialStyles } from "../themes/editorial";
import { highlightColor } from "./syntax";
import { matchFrontmatter } from "./source";

const languages: Record<string, LanguageFn> = {
  bash,
  c,
  cpp,
  csharp,
  css,
  diff,
  dockerfile,
  go,
  java,
  javascript,
  json,
  kotlin,
  lua,
  markdown: hljsMarkdown,
  php,
  plaintext,
  python,
  ruby,
  rust,
  shell,
  sql,
  swift,
  typescript,
  xml,
  yaml,
};
for (const [name, language] of Object.entries(languages)) {
  hljs.registerLanguage(name, language);
}

const markdown = new MarkdownIt({
  html: true,
  linkify: true,
  highlight(code, language) {
    if (language && hljs.getLanguage(language)) {
      return hljs.highlight(code, { language }).value;
    }
    return "";
  },
});

// CommonMark treats CJK punctuation (《》“”（）「」) as punctuation, breaking
// `**《...》**` and `**“...”**` flanking rules that Obsidian renders as bold.
// Relax only `*` delimiters at CJK ideograph / punctuation boundaries on this instance.
const isCjkIdeograph = (code: number): boolean =>
  (code >= 0x4e00 && code <= 0x9fff)
  || (code >= 0x3400 && code <= 0x4dbf)
  || (code >= 0xf900 && code <= 0xfaff)
  || (code >= 0x20000 && code <= 0x2fa1f)
  || (code >= 0x2e80 && code <= 0x2fdf)
  || (code >= 0x3040 && code <= 0x30ff)
  || (code >= 0x31f0 && code <= 0x31ff)
  || (code >= 0xac00 && code <= 0xd7af);

const isCjkPunctuation = (code: number): boolean =>
  (code >= 0x3001 && code <= 0x303f)
  || (code >= 0xff01 && code <= 0xffef)
  || (code >= 0x2018 && code <= 0x201f)
  || code === 0x2014
  || code === 0x2026;

const codePointBefore = (src: string, index: number): number => {
  if (index <= 0) return 0x20;
  const low = src.charCodeAt(index - 1);
  if (index >= 2 && (low & 0xfc00) === 0xdc00) {
    const high = src.charCodeAt(index - 2);
    if ((high & 0xfc00) === 0xd800) {
      return 0x10000 + ((high - 0xd800) << 10) + (low - 0xdc00);
    }
  }
  return low;
};

const BaseInlineState = markdown.inline.State;
class CjkStateInline extends BaseInlineState {
  override scanDelims(start: number, canSplitWord: boolean) {
    const res = super.scanDelims(start, canSplitWord);
    if (this.src.charCodeAt(start) !== 0x2a || !canSplitWord) return res;
    const lastChar = codePointBefore(this.src, start);
    const nextPos = start + res.length;
    const nextChar = nextPos < this.posMax ? (this.src.codePointAt(nextPos) ?? 0x20) : 0x20;
    const isWs = (code: number) => markdown.utils.isWhiteSpace(code);
    if (!res.can_open && !isWs(nextChar) && (isCjkIdeograph(lastChar) || isCjkPunctuation(nextChar))) {
      res.can_open = true;
    }
    if (!res.can_close && !isWs(lastChar) && (isCjkIdeograph(nextChar) || isCjkPunctuation(lastChar))) {
      res.can_close = true;
    }
    return res;
  }
}
markdown.inline.State = CjkStateInline;

// Keep non-comment raw HTML escaped like html:false, but drop HTML comments
// using CommonMark's own block/inline rules so indented code stays intact.
const escapeRawHtml = (raw: string): string => {
  const withoutComments = raw.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  return withoutComments.trim() ? markdown.utils.escapeHtml(withoutComments) : "";
};
markdown.renderer.rules.html_block = (tokens, index) => escapeRawHtml(tokens[index].content);
markdown.renderer.rules.html_inline = (tokens, index) => escapeRawHtml(tokens[index].content);

// Use the same parser for discovery and rendering so examples in code, escaped
// syntax, references, encoded paths and balanced parentheses agree.
markdown.inline.ruler.before("image", "vault_image", (state, silent) => {
  const match = /^!\[\[([^\]\n]+)\]\]/.exec(state.src.slice(state.pos));
  if (!match) return false;
  const [rawPath, rawCaption = ""] = match[1].split("|");
  const path = rawPath.trim();
  const caption = rawCaption.trim();
  if (!path) return false;
  if (!silent) {
    const token = state.push("image", "img", 0);
    token.attrs = [["src", markdown.normalizeLink(path)], ["alt", ""], ["data-moliu-embed", match[0]]];
    token.content = /^\d+(?:x\d+)?$/.test(caption) ? "" : caption;
    token.children = [];
    const text = new state.Token("text", "", 0); text.content = token.content; token.children.push(text);
  }
  state.pos += match[0].length;
  return true;
});

const renderImage = markdown.renderer.rules.image!;
markdown.renderer.rules.image = (tokens, index, options, env: { imageSources?: Record<string, string> }, self) => {
  const token = tokens[index], wiki = token.attrGet("data-moliu-embed");
  if (wiki) {
    if (!Object.prototype.hasOwnProperty.call(env?.imageSources || {}, token.attrGet("src") || "")) return markdown.utils.escapeHtml(wiki);
    token.attrs = token.attrs?.filter(([name]) => name !== "data-moliu-embed") || null;
  }
  return renderImage(tokens, index, options, env, self);
};

export function imageReferences(content: string): { source: string; label: string; wiki: boolean }[] {
  const result: { source: string; label: string; wiki: boolean }[] = [];
  const visit = (tokens: MarkdownToken[]) => {
    for (const token of tokens) {
      if (token.type === "image") result.push({ source: token.attrGet("src") || "", label: token.content, wiki: !!token.attrGet("data-moliu-embed") });
      else if (token.children) visit(token.children);
    }
  };
  visit(markdown.parse(stripFrontmatter(content), {}));
  return result;
}

type MarkdownToken = ReturnType<typeof markdown.parse>[number];

export interface MermaidBlock { full: string; code: string; start: number; end: number; prefix: string }

export function findMermaidBlocks(content: string): MermaidBlock[] {
  const lines = content.match(/[^\n]*\n|[^\n]+$/g) || [];
  const offsets = [0];
  for (const line of lines) offsets.push(offsets[offsets.length - 1] + line.length);
  return markdown.parse(content, {}).filter(token => token.type === "fence" && token.info.trim().split(/\s+/)[0]?.toLowerCase() === "mermaid" && token.map).map(token => {
    const [first, last] = token.map!;
    const start = offsets[first], end = offsets[last];
    return { full: content.slice(start, end), code: token.content.trim(), start, end, prefix: /^(.*?)(?:`{3,}|~{3,})/.exec(lines[first])?.[1] || "" };
  });
}

function stripFrontmatter(content: string): string {
  const match = matchFrontmatter(content);
  return match ? content.slice(match[0].length) : content;
}

/**
 * The title is the first top-level H1. Parsing tokens instead of matching
 * `#` lines keeps comments inside fenced code blocks out of the title.
 */
function findTitle(content: string): { text: string; map: [number, number] } | null {
  const tokens = markdown.parse(stripFrontmatter(content), {});
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.type !== "heading_open" || token.tag !== "h1" || token.level !== 0 || !token.map) continue;
    const inline = tokens[index + 1];
    return {
      text: inline?.type === "inline" ? inlineText(inline) : "",
      map: [token.map[0], token.map[1]],
    };
  }
  return null;
}

function inlineText(token: MarkdownToken): string {
  let text = "";
  for (const child of token.children ?? []) {
    if (child.type === "text" || child.type === "text_special" || child.type === "code_inline" || child.type === "image") {
      text += child.content;
    } else if (child.type === "softbreak" || child.type === "hardbreak") {
      text += " ";
    }
  }
  return text.replace(/\s+/g, " ").trim();
}

export function extractTitle(content: string, fallback: string): string {
  return findTitle(content)?.text || fallback;
}

export function hasTitleHeading(content: string): boolean {
  return Boolean(findTitle(content)?.text);
}

export function stripTitleWithMap(content: string): { body: string; lineMap: number[] } {
  const frontmatter = matchFrontmatter(content);
  const stripped = frontmatter ? content.slice(frontmatter[0].length) : content;
  const fmLines = frontmatter ? frontmatter[0].split("\n").length - (frontmatter[0].endsWith("\n") ? 1 : 0) : 0;
  const title = findTitle(content);
  const entries = stripped.split("\n").map((text, index) => ({ text, line: fmLines + index + 1 }));
  if (title) entries.splice(title.map[0], title.map[1] - title.map[0]);
  while (entries.length && !entries[0].text.trim()) entries.shift();
  const body = entries.map((entry) => entry.text).join("\n");
  return { body, lineMap: entries.map((entry) => entry.line) };
}

export function stripTitle(content: string): string {
  return stripTitleWithMap(content).body;
}

export function plainTextFromHtml(html: string): string {
  const document = new DOMParser().parseFromString(html, "text/html");
  let codeMarker = "\uE000MOLIU-CODE";
  while (html.includes(codeMarker)) codeMarker += "_";
  const codeBlocks: string[] = [];
  const visit = (node: Node, preserveLines = false): string => {
    if (node.nodeType === 3) {
      const text = node.textContent || "";
      if (preserveLines) return text;
      if (!text.trim() && /^(BODY|SECTION|ARTICLE|HEADER|FOOTER|BLOCKQUOTE|TABLE|THEAD|TBODY|TR|UL|OL)$/.test(node.parentElement?.tagName || "")) return "";
      const collapsed = text.replace(/[\t\r\n ]+/g, " ");
      return node.previousSibling?.nodeName === "BR" ? collapsed.trimStart() : collapsed;
    }
    if (node.nodeType !== 1) return "";
    const element = node as HTMLElement, tag = element.tagName;
    if (element.hasAttribute("data-moliu-code")) {
      codeBlocks.push(codeText(element));
      return `\n${codeMarker}${codeBlocks.length - 1}\uE001\n`;
    }
    if (tag === "PRE") {
      codeBlocks.push(element.textContent || "");
      return `\n${codeMarker}${codeBlocks.length - 1}\uE001\n`;
    }
    if (tag === "BR") return "\n";
    if (tag === "IMG") return element.getAttribute("alt") || "";
    const children = Array.from(element.childNodes).map(child => visit(child, preserveLines || element.style.whiteSpace === "pre-line")).join("");
    if (tag === "TD" || tag === "TH") return `${children}\t`;
    if (tag === "LI") {
      const list = element.parentElement;
      const marker = list?.tagName === "OL" ? `${Number(list.getAttribute("start") || 1) + Array.from(list.children).indexOf(element)}.` : "-";
      return `\n${marker} ${children.trim()}\n`;
    }
    if (/^(P|H[1-6]|SECTION|ARTICLE|HEADER|FOOTER|BLOCKQUOTE|UL|OL|LI|TR|TABLE)$/.test(tag) || element.style.display === "block") return `\n${children}\n`;
    return children;
  };
  let text = visit(document.body).replace(/\t\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  codeBlocks.forEach((code, index) => { text = text.replace(`${codeMarker}${index}\uE001`, () => code); });
  return text.replace(/\u00a0/g, " ");
}

function codeText(root: HTMLElement): string {
  const lines = Array.from(root.querySelectorAll("[data-moliu-code-line]"));
  if (!lines.length) return textWithBreaks(root);
  return lines.map(line => textWithBreaks(line).replace(/\n/g, "")).join("\n");
}

function textWithBreaks(node: Node): string {
  if (node.nodeType === 3) return (node.textContent || "").replace(/\u00a0/g, " ");
  if (node.nodeType !== 1) return "";
  const element = node as HTMLElement;
  if (element.hasAttribute("data-moliu-code-tab")) return "\t";
  if (element.tagName === "BR") return "\n";
  return Array.from(element.childNodes).map(textWithBreaks).join("");
}

function appendStyle(element: Element, declaration: string): void {
  const existing = element.getAttribute("style")?.trim();
  element.setAttribute("style", existing ? `${existing}${existing.endsWith(";") ? "" : ";"}${declaration}` : declaration);
}

/**
 * Zeroes one vertical margin of an inline declaration while keeping a single
 * shorthand: `margin:24px 0` becomes `margin:0 0 24px`. A margin that is already
 * zero leaves the declaration untouched.
 */
function withoutMargin(style: string, side: "top" | "bottom"): string {
  const zero = (value: string) => /^0(?:\.0+)?(?:px|em|rem|pt|ch|ex|vw|vh|%)?$/i.test(value.trim());
  // A rewritten declaration keeps `!important` at its end.
  const priority = (raw: string) => /!important\s*$/i.test(raw) ? " !important" : "";
  const body = (raw: string) => raw.replace(/!important\s*$/i, "").trim();
  return style
    // Global: a rule may declare the shorthand twice and the later one wins.
    .replace(/(^|;)\s*margin\s*:\s*([^;]*)/gi, (match, lead: string, raw: string) => {
      const [top, right = top, bottom = top, left = right] = body(raw).split(/\s+/);
      if (!top || zero(side === "top" ? top : bottom)) return match;
      const values = side === "top" ? ["0", right, bottom, left] : [top, right, "0", left];
      const short = left === right ? values.slice(0, 3) : values;
      return `${lead}margin:${short.every((item) => item === "0") ? "0" : short.join(" ")}${priority(raw)}`;
    })
    .replace(/(^|;)\s*(margin-(?:top|bottom))\s*:\s*([^;]*)/gi, (match, lead: string, name: string, raw: string) =>
      name.toLowerCase() === `margin-${side}` && !zero(body(raw)) ? `${lead}${name}:0${priority(raw)}` : match);
}

function renderArticleElement(markdownSource: string, styles: Record<string, string>, imageSources: Record<string, string> = {}): HTMLElement {
  const rendered = markdown.render(markdownSource, { imageSources });
  const document = new DOMParser().parseFromString(rendered, "text/html");
  const article = document.createElement("article");
  // Clipboard HTML has no iframe body or stylesheet. Keep inherited typography
  // and responsive layout on the article itself; article spacing wins over body.
  article.setAttribute("style", `${styles.body || ""}${styles.article}`);
  article.append(...Array.from(document.body.childNodes));
  for (const img of Array.from(article.querySelectorAll("img"))) {
    const src = img.getAttribute("src") || "";
    if (!Object.prototype.hasOwnProperty.call(imageSources, src)) continue;
    if (imageSources[src]) img.setAttribute("src", imageSources[src]);
    else {
      const placeholder = document.createElement("span");
      placeholder.setAttribute("style", "display:inline-block;padding:8px 12px;margin:4px 0;border:1px dashed #d9a441;border-radius:6px;background-color:#fbf3e0;color:#6b4300;font-size:13px;line-height:1.7;");
      placeholder.textContent = `图片待补：${img.getAttribute("alt") || "请查看图片清单"}`;
      img.replaceWith(placeholder);
    }
  }

  hardenCodeBlocks(article, styles);

  const blockChildren = new Set(["p", "ul", "ol", "blockquote", "pre", "section", "table", "h1", "h2", "h3", "h4", "h5", "h6", "hr"]);
  const walk = (element: Element, parentTag = "") => {
    const tag = element.tagName.toLowerCase();
    const inQuote = parentTag === "blockquote" || Boolean(element.parentElement?.closest("blockquote"));
    const scope = inQuote ? "blockquote" : parentTag === "li" ? "li" : "";
    const scopedKey = scope ? `${scope}${tag[0].toUpperCase()}${tag.slice(1)}` : "";
    const styleKey = parentTag === "pre" && tag === "code" ? "preCode" : scopedKey && styles[scopedKey] ? scopedKey : tag;
    const style = element.hasAttribute("data-moliu-code-line") ? "" : styles[styleKey];
    const alignment = (element as HTMLElement).style.textAlign;
    if (style) appendStyle(element, style);
    if ((parentTag === "blockquote" || parentTag === "li") && blockChildren.has(tag) && !element.nextElementSibling) {
      (element as HTMLElement).style.marginBottom = "0";
    }
    // Keep these on each cell: an editor may rebuild the surrounding table.
    if (tag === "th" || tag === "td") {
      appendStyle(element, "box-sizing:border-box;word-break:break-word;overflow-wrap:anywhere;");
      if (alignment) (element as HTMLElement).style.textAlign = alignment;
    }
    if (tag === "span") {
      const color = highlightColor(element.classList);
      if (color) appendStyle(element, `color:${color}`);
    }
    if (tag === "a") {
      const href = element.getAttribute("href") || "";
      if (/^\s*(javascript|vbscript):/i.test(href)) {
        element.removeAttribute("href");
      } else {
        element.setAttribute("target", "_blank");
        element.setAttribute("rel", "noopener noreferrer");
      }
    }
    for (const child of Array.from(element.children)) {
      walk(child, tag);
    }
  };
  for (const child of Array.from(article.children)) {
    walk(child, "article");
  }
  // The article's own padding opens and closes the body, so the first and the last
  // block must not stack a margin on top of it. A leading or trailing image sits in
  // a bare paragraph that its margin collapses through.
  const clip = (block: Element | null, side: "top" | "bottom") => {
    if (!block) return;
    block.setAttribute("style", withoutMargin(block.getAttribute("style") || "", side));
    const image = side === "top" ? block.firstElementChild : block.lastElementChild;
    if (image?.tagName === "IMG") {
      const sibling = side === "top" ? image.previousSibling : image.nextSibling;
      if (!sibling || (sibling.nodeType === 3 && !sibling.textContent?.trim())) {
        image.setAttribute("style", withoutMargin(image.getAttribute("style") || "", side));
      }
    }
  };
  clip(article.firstElementChild, "top");
  clip(article.lastElementChild, "bottom");
  return article;
}

/** Semantic block lines survive editors that flatten inline <br> runs. */
function hardenCodeBlocks(article: HTMLElement, styles: Record<string, string>): void {
  const document = article.ownerDocument;
  const fontFamily = /font-family:([^;]+);/.exec(styles.preCode || "")?.[1] || "monospace";
  for (const pre of Array.from(article.querySelectorAll("pre"))) {
    const code = pre.querySelector("code");
    if (!code) continue;
    const container = document.createElement("section");
    container.setAttribute("data-moliu-code", "");
    container.setAttribute("style", `${styles.pre || ""}font-family:${fontFamily};`);
    for (const nodes of splitHighlightedLines(code)) {
      const line = document.createElement("p");
      line.setAttribute("data-moliu-code-line", "");
      line.setAttribute("style", "margin:0;padding:0;min-height:1.7em;font-size:inherit;line-height:inherit;");
      line.append(...nodes);
      preserveCodeWhitespace(line);
      // Where a long line wraps, its continuation starts under the line's own
      // indentation instead of at the margin, where it would read as new code.
      const text = line.textContent || "";
      const indent = leadingIndent(text);
      const hang = indent > 0 && indent < text.length ? codeHang(indent) : "";
      if (hang) {
        line.style.paddingLeft = hang;
        line.style.textIndent = `-${hang}`;
      }
      if (!nodes.length) line.append(document.createElement("br"));
      container.append(line);
    }
    pre.replaceWith(container);
  }
}

function splitHighlightedLines(code: HTMLElement): Node[][] {
  const document = code.ownerDocument;
  const lines: Node[][] = [[]];
  const clones = new Map<Element, Element>();
  const ensurePath = (ancestors: Element[]): Element | null => {
    let parent: Element | null = null;
    for (const ancestor of ancestors) {
      let clone = clones.get(ancestor);
      if (!clone) {
        clone = ancestor.cloneNode(false) as Element;
        if (parent) parent.append(clone);
        else lines[lines.length - 1].push(clone);
        clones.set(ancestor, clone);
      }
      parent = clone;
    }
    return parent;
  };
  const visit = (node: Node, ancestors: Element[]): void => {
    if (node.nodeType === 3) {
      const parts = (node.textContent || "").split("\n");
      for (let index = 0; index < parts.length; index += 1) {
        if (index) {
          lines.push([]);
          clones.clear();
        }
        if (!parts[index]) continue;
        const text = document.createTextNode(parts[index]);
        const parent = ensurePath(ancestors);
        if (parent) parent.append(text);
        else lines[lines.length - 1].push(text);
      }
      return;
    }
    if (node.nodeType !== 1) return;
    const path = [...ancestors, node as Element];
    for (const child of Array.from(node.childNodes)) visit(child, path);
  };
  for (const child of Array.from(code.childNodes)) visit(child, []);
  if (lines.length > 1 && lines[lines.length - 1].length === 0) lines.pop();
  return lines;
}

/** Number of leading non-breaking spaces; Tab counts as the four it was expanded to. */
function leadingIndent(text: string): number {
  let count = 0;
  while (text[count] === "\u00a0") count += 1;
  return count;
}

// Monospace faces advance by about 0.6em per character. em is used rather than
// ch because every WeChat editor build is known to keep it. The hang is capped so
// the invisible indent run never reaches far outside the code panel.
const CODE_CHAR_WIDTH = 0.6, CODE_HANG_CHARS = 8;

function codeHang(indent: number): string {
  const chars = Math.min(indent, CODE_HANG_CHARS);
  return chars ? `${Number((chars * CODE_CHAR_WIDTH).toFixed(2))}em` : "";
}

function preserveCodeWhitespace(root: HTMLElement): void {
  const document = root.ownerDocument;
  const showText = root.ownerDocument.defaultView?.NodeFilter?.SHOW_TEXT ?? 4;
  const walker = document.createTreeWalker(root, showText);
  const textNodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) textNodes.push(node as Text);
  let leading = true;
  for (const textNode of textNodes) {
    const text = textNode.textContent || "";
    const fragment = document.createDocumentFragment();
    let buffer = "";
    const flush = () => {
      if (buffer) fragment.append(document.createTextNode(buffer));
      buffer = "";
    };
    for (let index = 0; index < text.length;) {
      if (text[index] === "\t") {
        flush();
        const tab = document.createElement("span");
        tab.setAttribute("data-moliu-code-tab", "");
        tab.setAttribute("style", "color:inherit;");
        tab.append(document.createTextNode("\u00a0".repeat(4)));
        fragment.append(tab);
        index += 1;
        continue;
      }
      if (text[index] === " ") {
        let end = index + 1;
        while (text[end] === " ") end += 1;
        const count = end - index;
        buffer += leading || count > 1 ? "\u00a0".repeat(count) : " ";
        index = end;
        continue;
      }
      buffer += text[index];
      leading = false;
      index += 1;
    }
    flush();
    textNode.replaceWith(fragment);
  }
}

export function renderInlineHtml(markdownSource: string, styles: Record<string, string> = editorialStyles): string {
  return finalizeWechatHtml(renderArticleElement(markdownSource, styles).outerHTML, styles.imageMatte);
}

export interface RenderedDocument {
  html: string;
  plainText: string;
  bodyPlainText: string;
}

/** Renders an article body along with full and body-only plain text; the title heading must already be removed. */
export function renderDocumentOutput(markdownSource: string, title: string, accountName: string, authorName: string, label: string, number: string, styles: Record<string, string> = editorialStyles, options: Pick<ArticleDraft, "showTitle" | "footerEnabled" | "footerText" | "legacyDecorations"> & Partial<Pick<ArticleDraft, "showAccount" | "bodySignature"> & { sourceHasTitle: boolean }> = { showTitle: false, footerEnabled: false, footerText: "", legacyDecorations: false }, imageSources: Record<string, string> = {}, imageWidths?: Record<string, number>): RenderedDocument {
  const body = renderArticleElement(markdownSource, styles, imageSources).innerHTML;
  const labelText = label.trim() || (options.legacyDecorations ? "FIELD NOTES" : "");
  const meta = [labelText, number.trim()].filter(Boolean).join(" / ");
  const account = options.showAccount || options.legacyDecorations ? accountName.trim() : "";
  const signature = options.bodySignature ?? (options.legacyDecorations ? authorName : "");
  const author = options.legacyDecorations ? [signature.trim(), "独立创作"].filter(Boolean).join(" · ") : signature.trim();
  // Repeat only a real stripped H1; never turn a filename fallback into a body heading.
  const lines: [tag: string, style: string, text: string][] = [];
  if (meta) lines.push(["p", `margin:0;${styles.brand}`, meta]);
  if (account) lines.push(["p", `margin:0;${styles.account}`, account]);
  if (options.showTitle && options.sourceHasTitle !== false && title.trim()) lines.push(["h1", styles.title, title]);
  if (author) lines.push(["p", styles.author, author]);
  // The header's rule closes the block, so its last line adds only the header padding.
  const header = lines.map(([tag, style, text], index) => `<${tag} style="${index === lines.length - 1 ? withoutMargin(style, "bottom") : style}">${escapeHtml(text)}</${tag}>`).join("");
  const footer = options.legacyDecorations ? `${account} · 记录问题，也记录方法与验证` : options.footerEnabled ? options.footerText.trim() : "";
  const html = finalizeWechatHtml(`<article style="${styles.body || ""}${styles.article}">${header ? `<header style="${styles.header}">${header}</header>` : ""}${body}${footer ? `<footer style="${styles.footer};white-space:pre-line">${escapeHtml(footer)}</footer>` : ""}</article>`, styles.imageMatte, imageWidths);
  return {
    html,
    plainText: plainTextFromHtml(html),
    bodyPlainText: plainTextFromHtml(body),
  };
}

/** Renders an article body; the title heading must already be removed. */
export function renderDocument(markdownSource: string, title: string, accountName: string, authorName: string, label: string, number: string, styles: Record<string, string> = editorialStyles, options: Pick<ArticleDraft, "showTitle" | "footerEnabled" | "footerText" | "legacyDecorations"> & Partial<Pick<ArticleDraft, "showAccount" | "bodySignature"> & { sourceHasTitle: boolean }> = { showTitle: false, footerEnabled: false, footerText: "", legacyDecorations: false }, imageSources: Record<string, string> = {}, imageWidths?: Record<string, number>): string {
  return renderDocumentOutput(markdownSource, title, accountName, authorName, label, number, styles, options, imageSources, imageWidths).html;
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
