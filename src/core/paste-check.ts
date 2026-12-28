export type PasteCheckLevel = "error" | "warn" | "info";
export type PasteCheckStatus = "pass" | "warn" | "error";

export interface PasteCounts {
  section: number;
  paragraph: number;
  heading: number;
  span: number;
  leaf: number;
  styled: number;
  table: number;
  codeBlock: number;
  codeSection: number;
  codeBreaks: number;
  codeIndent: number;
  inlineCode: number;
  list: number;
  quote: number;
  image: number;
  dataImage: number;
  imageDataW: number;
  link: number;
  bold: number;
  boldStyled: number;
  classed: number;
}

export interface PasteCheckItem {
  id: string;
  level: PasteCheckLevel;
  title: string;
  detail: string;
}

export interface PasteCheckReport {
  status: PasteCheckStatus;
  textMatch: boolean;
  originalTextLength: number;
  pastedTextLength: number;
  original: PasteCounts;
  pasted: PasteCounts;
  items: PasteCheckItem[];
  label: string;
  detail: string;
}

/**
 * Compares the article HTML with what the browser kept after a real paste.
 * This verifies the clipboard/browser stage only; WeChat's editor can filter
 * further and image persistence still needs a backend save/reopen check.
 */
export function comparePastedHtml(originalHtml: string, pastedHtml: string): PasteCheckReport {
  const original = countsOf(originalHtml);
  const pasted = countsOf(pastedHtml);
  const originalText = normalizeText(textOf(originalHtml));
  const pastedText = normalizeText(textOf(pastedHtml));
  const textMatch = originalText === pastedText;
  const items: PasteCheckItem[] = [];

  if (!pastedText && !pasted.styled && !pasted.image) {
    items.push({ id: "paste:empty", level: "error", title: "没有读到粘贴内容", detail: "请先点「复制正文」，再把内容粘贴到上方区域；只复制标题或纯文本不会带上排版。" });
  } else {
    if (!textMatch) {
      const diff = firstDifference(originalText, pastedText);
      items.push({ id: "paste:text", level: "error", title: "文字内容与原文不一致", detail: `原文 ${originalText.length} 字，粘贴后 ${pastedText.length} 字。${diff}` });
    }
    if (pasted.image < original.image) {
      items.push({ id: "paste:images", level: "error", title: `图片从 ${original.image} 张变为 ${pasted.image} 张`, detail: "粘贴过程丢了图片；请确认是否只粘贴了纯文本，或图片地址被系统移除。" });
    } else if (pasted.dataImage < original.dataImage) {
      items.push({ id: "paste:data-images", level: "error", title: "内嵌图片地址被移除", detail: `原文有 ${original.dataImage} 张 data URL 图片，粘贴后剩 ${pasted.dataImage} 张。请改用补图材料，或考虑直连微信上传。` });
    }
    if (original.imageDataW > 0 && pasted.imageDataW < original.imageDataW) {
      items.push({ id: "paste:data-w", level: "info", title: "图片的 data-w 宽度标记减少", detail: "部分图片可能在不同屏幕下宽度比例不一致；微信会用这个标记辅助计算宽度。" });
    }
    if (pasted.table < original.table) {
      items.push({ id: "paste:table", level: "error", title: "表格丢失", detail: `原文 ${original.table} 个表格，粘贴后 ${pasted.table} 个。` });
    }
    if (pasted.codeBlock < original.codeBlock || pasted.codeSection < original.codeSection) {
      items.push({ id: "paste:code", level: "error", title: "代码块丢失", detail: `原文 ${original.codeBlock + original.codeSection} 个代码块，粘贴后 ${pasted.codeBlock + pasted.codeSection} 个。` });
    } else if (pasted.codeBreaks < original.codeBreaks) {
      items.push({ id: "paste:code-breaks", level: "error", title: "代码换行丢失", detail: `原文代码块有 ${original.codeBreaks} 个换行，粘贴后剩 ${pasted.codeBreaks} 个；请改用代码块转图片或检查编辑器。` });
    } else if (pasted.codeIndent < original.codeIndent) {
      items.push({ id: "paste:code-indent", level: "error", title: "代码缩进丢失", detail: `原文代码行首有 ${original.codeIndent} 个空白字符，粘贴后剩 ${pasted.codeIndent} 个；请检查编辑器或改用代码块转图片。` });
    }
    if (pasted.link < original.link) {
      items.push({ id: "paste:links", level: "warn", title: `链接从 ${original.link} 个变为 ${pasted.link} 个`, detail: "浏览器或编辑器可能移除了部分链接；公众号对外链本来也有白名单限制。" });
    }
    if (pasted.classed > 0) {
      items.push({ id: "paste:class", level: "warn", title: `粘贴后出现 ${pasted.classed} 个 class`, detail: "微信会剥掉 class 样式；正文应只依赖内联样式。" });
    }
    if (original.styled > 0 && pasted.styled < original.styled * 0.8) {
      items.push({ id: "paste:styles", level: "warn", title: `内联样式从 ${original.styled} 个降到 ${pasted.styled} 个`, detail: "部分样式可能被粘贴过程合并或丢弃；请在预览里重点检查标题、引用和表格。" });
    }
    if (original.leaf > 0 && pasted.leaf < original.leaf * 0.5) {
      items.push({ id: "paste:leaf", level: "info", title: "leaf 行内标记明显减少", detail: "编辑器重写了部分结构；如果文字和样式还在，通常不影响阅读。" });
    }
    if (original.bold > 0 && pasted.bold === 0) {
      if (pasted.boldStyled > 0) {
        items.push({ id: "paste:bold", level: "info", title: "加粗被重写成带 font-weight 的 span", detail: "视觉上加粗仍然保留，但语义标签从 strong/b 变成了 span；这是浏览器粘贴的常见行为。" });
      } else {
        items.push({ id: "paste:bold-lost", level: "warn", title: "加粗样式可能丢失", detail: "原文有加粗，粘贴后既没有 strong/b，也没有 font-weight 样式。" });
      }
    }
    if (original.section > 0 && pasted.section < original.section - 1) {
      items.push({ id: "paste:section", level: "info", title: "section 容器数量减少", detail: "浏览器可能合并了外层容器；只要段落顺序和样式正常，一般可以接受。" });
    }
  }

  const errors = items.filter((item) => item.level === "error").length;
  const warnings = items.filter((item) => item.level === "warn").length;
  const status: PasteCheckStatus = errors ? "error" : warnings ? "warn" : "pass";
  const label = errors ? `${errors} 项关键差异` : warnings ? `${warnings} 项需要确认` : "粘贴内容与排版一致";
  const detail = errors || warnings
    ? "这是本地系统剪贴板 + 浏览器粘贴的结果，不代表公众号后台的最终效果；请继续保存重开和手机预览。"
    : "系统剪贴板和浏览器粘贴保留了正文、结构与内联样式。仍需在公众号后台保存重开，确认图片是否转存。";
  return { status, textMatch, originalTextLength: originalText.length, pastedTextLength: pastedText.length, original, pasted, items, label, detail };
}

export function countsOf(html: string): PasteCounts {
  const document = parse(html);
  const count = (selector: string) => document.querySelectorAll(selector).length;
  const codeBlocks = Array.from(document.querySelectorAll<HTMLElement>("[data-moliu-code]"));
  const codeLines = codeBlocks.map(block => Array.from(block.querySelectorAll<HTMLElement>("[data-moliu-code-line], p")));
  const codeBreaks = codeBlocks.reduce((total, block, index) => {
    const structural = Math.max(0, codeLines[index].length - 1);
    // A lone <br> in a code-line paragraph is a blank line already counted in
    // structural; other <br>s survive when an editor flattens lines into one p.
    const inline = Array.from(block.querySelectorAll("br")).filter((br) => {
      const line = br.closest("[data-moliu-code-line], p");
      return !(line && block.contains(line) && !(line.textContent || "").trim() && line.querySelectorAll("br").length === 1);
    }).length;
    return total + structural + inline;
  }, 0);
  const codeIndent = codeBlocks.reduce((total, block, index) => {
    const lines = codeLines[index];
    const roots = lines.length ? lines : [block];
    return total + roots.reduce((sum, root) => sum + visualCodeLines(root).reduce((count, text) => count + (/^[ \u00a0]+/.exec(text)?.[0].length || 0), 0), 0);
  }, 0);
  return {
    section: count("section"),
    paragraph: count("p"),
    heading: count("h1,h2,h3,h4,h5,h6"),
    span: count("span"),
    leaf: count("[leaf]"),
    styled: count("[style]"),
    table: count("table"),
    codeBlock: count("pre"),
    codeSection: count("[data-moliu-code]"),
    codeBreaks,
    codeIndent,
    inlineCode: count("code"),
    list: count("ul,ol"),
    quote: count("blockquote"),
    image: count("img"),
    dataImage: count('img[src^="data:image/" i]'),
    imageDataW: count("img[data-w]"),
    link: count("a[href]"),
    bold: count("strong,b"),
    boldStyled: [...document.querySelectorAll<HTMLElement>("[style]")].filter((element) => (element.getAttribute("style") ?? "").toLowerCase().includes("font-weight")).length,
    classed: count("[class]"),
  };
}

export function normalizeText(value: string): string {
  return value.replace(/\u200b/g, "").replace(/\s+/g, " ").trim();
}

const BLOCK_TAGS = new Set([
  "SECTION", "ARTICLE", "HEADER", "FOOTER", "DIV", "P",
  "H1", "H2", "H3", "H4", "H5", "H6",
  "BLOCKQUOTE", "UL", "OL", "LI",
  "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TD", "TH",
  "PRE", "HR",
]);

function textOf(html: string): string {
  const parts: string[] = [];
  const visit = (node: Node): void => {
    if (node.nodeType === 3) {
      parts.push(node.textContent || "");
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = (node as Element).tagName;
    if (tag === "BR") {
      parts.push(" ");
      return;
    }
    const isBlock = BLOCK_TAGS.has(tag);
    if (isBlock) parts.push(" ");
    for (const child of Array.from(node.childNodes)) visit(child);
    if (isBlock) parts.push(" ");
  };
  visit(parse(html).body);
  return parts.join("");
}

function visualCodeLines(root: HTMLElement): string[] {
  const lines: string[] = [""];
  const visit = (node: Node): void => {
    if (node.nodeType === 3) { lines[lines.length - 1] += node.textContent || ""; return; }
    if (node.nodeType !== 1) return;
    if ((node as Element).tagName === "BR") { lines.push(""); return; }
    for (const child of Array.from(node.childNodes)) visit(child);
  };
  visit(root);
  return lines;
}

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

function firstDifference(first: string, second: string): string {
  let index = 0;
  while (index < first.length && index < second.length && first[index] === second[index]) index += 1;
  const context = first.slice(Math.max(0, index - 16), index + 28).replace(/\s+/g, " ");
  return context ? `首个差异附近：「${context}」` : "两段文字长度不同。";
}
