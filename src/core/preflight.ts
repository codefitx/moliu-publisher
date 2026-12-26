import type { ArticleImage } from "../types";
import { contentHash } from "./cover";
import { findProtectedRanges, isWithinRanges, matchFrontmatter, type SourceRange } from "./source";
import { estimateDraftHtmlSize } from "./wechat-api";

export type PreflightSeverity = "error" | "warn" | "info";
export type PreflightGroup = "structure" | "width" | "dark" | "images" | "delivery";
export type PreflightAction = "images" | "cover" | "source";

export interface PreflightIssue {
  id: string;
  group: PreflightGroup;
  severity: PreflightSeverity;
  title: string;
  detail?: string;
  text?: string;
  line?: number;
  action?: PreflightAction;
}

export interface PreflightReport {
  issues: PreflightIssue[];
  checkedAt: number;
  hash: string;
  measured: boolean;
}

export interface PreflightInput {
  markdown: string;
  html: string;
  images: ArticleImage[];
  title: string;
  author: string;
  hasCover: boolean;
  coverReady: boolean;
  bodyTitleRepeated?: boolean;
}

export interface PreflightSummary {
  status: "pass" | "warn" | "error";
  errors: number;
  warnings: number;
  infos: number;
  total: number;
  label: string;
  detail: string;
}

const GROUP_ORDER: PreflightGroup[] = ["structure", "width", "dark", "images", "delivery"];
const SEVERITY_ORDER: Record<PreflightSeverity, number> = { error: 0, warn: 1, info: 2 };
const IMAGE_EXTENSION = /\.(?:png|jpe?g|gif|webp|svg|bmp|avif|tiff?)$/i;

/**
 * Local, deterministic checks before handing an article to the WeChat editor.
 * Layout and dark-mode measurements are merged in by the runtime layer.
 */
export function runPreflight(input: PreflightInput): PreflightReport {
  const issues: PreflightIssue[] = [];
  checkDelivery(input, issues);
  checkSyntax(input.markdown, input.images, issues);
  checkCodeAndTables(input.markdown, issues);
  checkLinks(input.markdown, issues);
  checkImages(input.images, issues);
  checkStructure(input.html, issues);
  return {
    issues: sortIssues(issues),
    checkedAt: Date.now(),
    hash: preflightHash(input),
    measured: false,
  };
}

export function preflightHash(input: PreflightInput): string {
  return contentHash([
    input.title,
    input.author,
    input.hasCover ? "cover" : "",
    input.coverReady ? "ready" : "",
    input.markdown,
    input.html,
    input.images.map((image) => `${image.number}:${image.kind}:${image.issue ?? ""}:${image.optimizedBytes ?? image.originalBytes ?? ""}:${image.width ?? ""}`).join("|"),
  ].join("\u0000"));
}

export function mergeIssues(report: PreflightReport, extra: PreflightIssue[], measured = true): PreflightReport {
  const seen = new Set(report.issues.map((issue) => issue.id));
  const issues = [...report.issues];
  for (const issue of extra) {
    if (seen.has(issue.id)) continue;
    seen.add(issue.id);
    issues.push(issue);
  }
  return { ...report, issues: sortIssues(issues), checkedAt: Date.now(), measured };
}

export function summarize(report: PreflightReport): PreflightSummary {
  const errors = report.issues.filter((issue) => issue.severity === "error").length;
  const warnings = report.issues.filter((issue) => issue.severity === "warn").length;
  const infos = report.issues.filter((issue) => issue.severity === "info").length;
  const status = errors ? "error" : warnings ? "warn" : "pass";
  const label = errors
    ? `${errors} 项需处理`
    : warnings
      ? `${warnings} 项待确认`
      : infos
        ? `可复制 · ${infos} 项提示`
        : "可复制";
  const detail = errors || warnings
    ? "复制不受影响，建议先确认下面几项。"
    : "没有发现明显问题。仍需粘贴到公众号后台确认图片和样式。";
  return { status, errors, warnings, infos, total: report.issues.length, label, detail };
}

export function sortIssues(issues: PreflightIssue[]): PreflightIssue[] {
  return [...issues].sort((first, second) =>
    SEVERITY_ORDER[first.severity] - SEVERITY_ORDER[second.severity] ||
    GROUP_ORDER.indexOf(first.group) - GROUP_ORDER.indexOf(second.group) ||
    (first.line ?? 0) - (second.line ?? 0) ||
    first.id.localeCompare(second.id),
  );
}

function checkDelivery(input: PreflightInput, issues: PreflightIssue[]): void {
  const title = input.title.trim();
  const titleLength = [...title].length;
  if (!title) {
    push(issues, { id: "delivery:title-empty", group: "delivery", severity: "error", title: "文章标题为空", detail: "公众号需要标题。请在「文章信息」中填写，或恢复笔记标题。" });
  } else if (titleLength > 32) {
    push(issues, { id: "delivery:title-long", group: "delivery", severity: "warn", title: `标题 ${titleLength} 字，超过草稿接口上限`, detail: "直连草稿箱的标题上限是 32 字，超过会被拒绝；手动复制到公众号后台仍可能可用。建议压到 32 字以内。" });
  }
  if (/[\r\n]/.test(input.title)) {
    push(issues, { id: "delivery:title-newline", group: "delivery", severity: "error", title: "标题包含换行", detail: "公众号标题不支持换行，请在「文章信息」中改成一行。" });
  }
  if (input.bodyTitleRepeated) {
    push(issues, { id: "delivery:body-title", group: "delivery", severity: "warn", title: "正文开头重复显示文章标题", detail: "「正文开头另加标题」已开启，粘贴后正文顶部会再次出现标题。公众号已有独立标题栏，通常可在「文章信息 → 正文装饰」中关闭。" });
  }
  if ([...input.author.trim()].length > 16) {
    push(issues, { id: "delivery:author-long", group: "delivery", severity: "warn", title: `作者 ${[...input.author.trim()].length} 字，超过草稿接口上限`, detail: "直连草稿箱的作者上限是 16 字，超过会被拒绝；手动复制到公众号后台仍可能可用。" });
  }
  const estimated = estimateDraftHtmlSize(input.html, 80);
  if (estimated.characters >= 20000 || estimated.bytes >= 1024 * 1024) {
    push(issues, {
      id: "delivery:content-long",
      group: "delivery",
      severity: "warn",
      title: estimated.characters >= 20000
        ? `正文约 ${estimated.characters} 字符，超过草稿接口上限`
        : `正文约 ${Math.round(estimated.bytes / 1024)} KB，超过草稿接口上限`,
      detail: "直连草稿箱上限为 2 万字符且小于 1 MB，超出时会被微信拒绝；手动复制到公众号后台通常仍可使用。",
    });
  }
  if (!input.hasCover) {
    push(issues, { id: "delivery:cover-missing", group: "delivery", severity: "info", title: "还没有封面", detail: "公众号可以无封面，但分享卡会缺少图片。可在「封面」面板生成一张。", action: "cover" });
  } else if (!input.coverReady) {
    push(issues, { id: "delivery:cover-unreadable", group: "delivery", severity: "warn", title: "封面文件不可用", detail: "原封面可能已被移动或删除，请重新生成或导入。", action: "cover" });
  }
}

function normalizeEmbedTarget(raw: string): string {
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch { /* keep raw */ }
  return decoded.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").replace(/^\/+/, "").toLowerCase();
}

function checkSyntax(markdown: string, images: ArticleImage[], issues: PreflightIssue[]): void {
  const ranges = findProtectedRanges(markdown);
  const firstLine = (pattern: RegExp, keep: (match: RegExpExecArray) => boolean = () => true): { count: number; line?: number } => {
    let count = 0;
    let line: number | undefined;
    for (const match of markdown.matchAll(pattern)) {
      if (match.index === undefined || isWithinRanges(match.index, ranges) || !keep(match)) continue;
      count += 1;
      line ??= lineNumber(markdown, match.index);
    }
    return { count, line };
  };

  const extraH1 = firstLine(/^#[ \t]+/gm);
  if (extraH1.count) {
    push(issues, { id: "structure:h1", group: "structure", severity: "warn", title: `正文还有 ${extraH1.count} 个一级标题`, detail: "第一个一级标题已被识别为文章标题；正文里的其余 H1 可能造成层级重复，建议改成 H2。", line: extraH1.line, action: "source" });
  }

  const callout = firstLine(/^[ \t]*>[ \t]*\[![^\]]+\][^\n]*/gm);
  if (callout.count) {
    push(issues, { id: "syntax:callout", group: "structure", severity: "warn", title: "Obsidian callout 会以普通引用块导出", detail: `共 ${callout.count} 处；\`[!tip]\` 等标记会出现在正文里。建议改成普通引用。`, line: callout.line, action: "source" });
  }

  const footnote = firstLine(/\[\^[^\]\n]+\]/g);
  if (footnote.count) {
    push(issues, { id: "syntax:footnote", group: "structure", severity: "warn", title: "脚注会变成异常链接", detail: `共 ${footnote.count} 处；当前 \`[^1]\` 会被解析成指向脚注文本的链接。建议改成正文括注或文末列表。`, line: footnote.line, action: "source" });
  }

  const highlight = firstLine(/==[^=\n]+==/g);
  if (highlight.count) {
    push(issues, { id: "syntax:highlight", group: "structure", severity: "warn", title: "高亮语法会原样导出", detail: `共 ${highlight.count} 处；\`==文字==\` 不会变成高亮，建议改成加粗或纯文本。`, line: highlight.line, action: "source" });
  }

  const task = firstLine(/^[ \t]*[-*+][ \t]+\[[ xX]\][ \t]+/gm);
  if (task.count) {
    push(issues, { id: "syntax:task", group: "structure", severity: "info", title: "任务列表会原样导出", detail: `共 ${task.count} 处；\`- [ ]\` 会显示为普通文本。可以改成 \`- 未完成\` / \`- 已完成\`。`, line: task.line, action: "source" });
  }

  const math = firstLine(/\$\$[\s\S]+?\$\$|\$[^$\n]*[\\^_{}][^$\n]*\$/g);
  if (math.count) {
    push(issues, { id: "syntax:math", group: "structure", severity: "warn", title: "公式不会渲染", detail: `共 ${math.count} 处；\`$...$\` 会作为普通文本出现。建议转成图片或代码块。`, line: math.line, action: "source" });
  }

  const comments = firstLine(/%%[\s\S]+?%%/g);
  if (comments.count) {
    push(issues, { id: "syntax:comments", group: "structure", severity: "warn", title: "Obsidian 注释会进入正文", detail: `共 ${comments.count} 处；\`%%...%%\` 不会被移除，导出前请删除。`, line: comments.line, action: "source" });
  }

  // Only closed comments are reported as removed; an unclosed one gets its own error.
  const htmlComments = firstLine(/<!--[\s\S]*?(?:-->|$)/g, match => match[0].endsWith("-->"));
  if (htmlComments.count) {
    push(issues, { id: "syntax:html-comment", group: "structure", severity: "info", title: "HTML 注释已自动移除", detail: `共 ${htmlComments.count} 处；\`<!-- ... -->\` 不会进入导出正文，代码块内的注释示例保留。`, line: htmlComments.line });
  }
  const unclosedComment = unclosedCommentLine(markdown, ranges);
  if (unclosedComment !== undefined) {
    push(issues, { id: "syntax:html-comment-unclosed", group: "structure", severity: "error", title: "HTML 注释没有闭合，其后的正文不会导出", detail: `第 ${unclosedComment} 行的 \`<!--\` 没有对应的 \`-->\`，后面的内容都会被当成注释，预览、复制和存草稿都会缺少这部分。补上 \`-->\` 即可恢复。`, line: unclosedComment, action: "source" });
  }

  const resolvedWikiTargets = new Set<string>();
  const fallbackImageStems: string[] = [];
  for (const image of images) {
    if (image.kind !== "local" || image.issue) continue;
    if (image.wiki === true && image.wikiTarget) {
      const normalized = normalizeEmbedTarget(image.wikiTarget);
      if (normalized) resolvedWikiTargets.add(normalized);
      continue;
    }
    if (image.wiki === undefined) {
      const normalized = normalizeEmbedTarget(image.source);
      const stem = normalized.replace(/\.[^/.]+$/, "");
      if (stem) fallbackImageStems.push(stem);
    }
  }

  let embedded = 0;
  let embeddedLine: number | undefined;
  let links = 0;
  let linksLine: number | undefined;
  for (const match of markdown.matchAll(/(!?)\[\[([^\]\n]+)\]\]/g)) {
    if (match.index === undefined || isWithinRanges(match.index, ranges)) continue;
    const target = match[2].split("|")[0].split("#")[0].trim();
    if (match[1] === "!") {
      const normalizedTarget = normalizeEmbedTarget(target);
      const isFallbackImage = fallbackImageStems.some((stem) => stem === normalizedTarget || stem.endsWith(`/${normalizedTarget}`));
      if (IMAGE_EXTENSION.test(target) || resolvedWikiTargets.has(normalizedTarget) || isFallbackImage) continue;
      embedded += 1;
      embeddedLine ??= lineNumber(markdown, match.index);
    } else {
      links += 1;
      linksLine ??= lineNumber(markdown, match.index);
    }
  }
  if (embedded) {
    push(issues, { id: "syntax:embed", group: "structure", severity: "warn", title: "笔记嵌入会原样输出", detail: `共 ${embedded} 处；只有图片嵌入会被内联，笔记、PDF、Canvas 嵌入不会展开。`, line: embeddedLine, action: "source" });
  }
  if (links) {
    push(issues, { id: "syntax:wikilink", group: "structure", severity: "warn", title: "双链会原样输出", detail: `共 ${links} 处；微信不支持 Obsidian 双链。建议改成普通文字或链接。`, line: linksLine, action: "source" });
  }

  const blockRef = firstLine(/[ \t]\^[A-Za-z0-9-]+[ \t\r]*$/gm);
  if (blockRef.count) {
    push(issues, { id: "syntax:blockref", group: "structure", severity: "info", title: "块引用标记会进入正文", detail: `共 ${blockRef.count} 处；\`^block-id\` 不会被移除，请删除或改成普通文字。`, line: blockRef.line, action: "source" });
  }

  const templater = firstLine(/<%[\s\S]*?%>/g);
  if (templater.count) {
    push(issues, { id: "syntax:templater", group: "structure", severity: "warn", title: "模板语法会原样导出", detail: `共 ${templater.count} 处；\`<% ... %>\` 不会被替换，请先渲染模板。`, line: templater.line, action: "source" });
  }

  const dataview = firstLine(/^[ \t]*[A-Za-z][\w-]*::[ \t]+/gm);
  if (dataview.count) {
    push(issues, { id: "syntax:dataview", group: "structure", severity: "info", title: "Dataview 字段会进入正文", detail: `共 ${dataview.count} 处；\`field:: value\` 会作为普通文本出现。`, line: dataview.line, action: "source" });
  }

  const rawHtml = firstLine(/<\/?(?:div|span|table|section|iframe|script|style|form|video|audio)\b[^>]*>/gi);
  if (rawHtml.count) {
    push(issues, { id: "syntax:html", group: "structure", severity: "info", title: "原始 HTML 会被转义", detail: `共 ${rawHtml.count} 处；当前不解析 HTML 标签，\`<div>\` 会原样显示。`, line: rawHtml.line, action: "source" });
  }
}

function checkCodeAndTables(markdown: string, issues: PreflightIssue[]): void {
  const lines = markdown.split("\n");
  const frontmatterMatch = matchFrontmatter(markdown);
  const frontmatterLines = frontmatterMatch ? frontmatterMatch[0].split("\n").length - (frontmatterMatch[0].endsWith("\n") ? 1 : 0) : 0;
  let fence: { char: string; length: number; start: number; mermaid: boolean } | null = null;
  let longLines: number[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (index < frontmatterLines) continue;
    if (fence) {
      const closing = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (closing && closing[1][0] === fence.char && closing[1].length >= fence.length) {
        if (longLines.length && !fence.mermaid) {
          push(issues, { id: `code:long:${fence.start}`, group: "structure", severity: "info", title: `代码块有 ${longLines.length} 行超过 100 字符`, detail: `从第 ${longLines[0]} 行开始。手机端会折行，建议拆成短行。`, line: longLines[0], action: "source" });
        }
        fence = null;
        longLines = [];
      } else if (!fence.mermaid && [...line].length > 100) {
        longLines.push(index + 1);
      }
      continue;
    }
    const opening = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (opening && (opening[1][0] !== "`" || !opening[2].includes("`"))) {
      fence = {
        char: opening[1][0],
        length: opening[1].length,
        start: index + 1,
        mermaid: /^\s*mermaid\b/i.test(opening[2]),
      };
      continue;
    }
    if (!line.includes("|")) continue;
    const separator = lines[index + 1];
    if (!separator || !/^\s*\|?\s*:?-{3,}/.test(separator)) continue;
    const columns = tableColumns(line);
    if (columns > 4) {
      push(issues, { id: `table:wide:${index + 1}`, group: "structure", severity: "warn", title: `表格有 ${columns} 列，手机端可能拥挤`, detail: `第 ${index + 1} 行。可以考虑拆表、减少列，或把表格转成图片。`, line: index + 1, action: "source" });
    }
    let longTokenLine: number | undefined;
    const hasLongToken = (row: string) => row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|")
      .some((cell) => /[A-Za-z0-9_./:?&#=%+-]{36,}/.test(cell.trim()));
    if (hasLongToken(line)) longTokenLine = index + 1;
    for (let rowIndex = index + 2; longTokenLine === undefined && rowIndex < lines.length; rowIndex += 1) {
      const row = lines[rowIndex];
      if (!row.trim() || !row.includes("|") || /^ {0,3}(?:`{3,}|~{3,})/.test(row)) break;
      if (hasLongToken(row)) longTokenLine = rowIndex + 1;
    }
    if (longTokenLine !== undefined) {
      push(issues, { id: `table:long:${longTokenLine}`, group: "structure", severity: "info", title: "表格里有很长的连续英文", detail: `第 ${longTokenLine} 行。长单词可能把相邻列挤窄，建议加空格或拆行。`, line: longTokenLine, action: "source" });
    }
  }
  if (fence && longLines.length && !fence.mermaid) {
    push(issues, { id: `code:long:${fence.start}`, group: "structure", severity: "info", title: `代码块有 ${longLines.length} 行超过 100 字符`, detail: `从第 ${longLines[0]} 行开始。手机端会折行，建议拆成短行。`, line: longLines[0], action: "source" });
  }
}

function checkLinks(markdown: string, issues: PreflightIssue[]): void {
  const protectedRanges = findProtectedRanges(markdown);
  const commentRanges: SourceRange[] = [];
  for (const match of markdown.matchAll(/<!--[\s\S]*?-->/g)) {
    if (match.index === undefined || isWithinRanges(match.index, protectedRanges)) continue;
    commentRanges.push({ start: match.index, end: match.index + match[0].length });
  }
  const inIgnored = (index: number) =>
    isWithinRanges(index, protectedRanges) || isWithinRanges(index, commentRanges);

  const normalizeLabel = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();
  const refDefs: { label: string; url: string; line: number }[] = [];
  const refDefRanges: SourceRange[] = [];
  for (const match of markdown.matchAll(/^ {0,3}\[([^\]]+)\]:[ \t]*(?:<(https?:\/\/[^>\s]+)>|(https?:\/\/\S+))/gim)) {
    if (match.index === undefined || inIgnored(match.index)) continue;
    refDefRanges.push({ start: match.index, end: match.index + match[0].length });
    refDefs.push({
      label: normalizeLabel(match[1]),
      url: match[2] ?? match[3],
      line: lineNumber(markdown, match.index),
    });
  }

  const urls = new Map<string, number>();
  const add = (url: string, line: number) => {
    const clean = url.trim().replace(/[.,;:!?]+$/, "");
    if (!urls.has(clean)) urls.set(clean, line);
  };

  if (refDefs.length) {
    const usedLinkLabels = new Set<string>();
    for (const match of markdown.matchAll(/(?<!!)\[([^\]]*)\]\[([^\]]*)\]/g)) {
      if (match.index === undefined || inIgnored(match.index) || isWithinRanges(match.index, refDefRanges)) continue;
      usedLinkLabels.add(normalizeLabel(match[2] || match[1]));
    }
    for (const match of markdown.matchAll(/(?<![!\]])\[([^\]]+)\](?![([])/g)) {
      if (match.index === undefined || inIgnored(match.index) || isWithinRanges(match.index, refDefRanges)) continue;
      usedLinkLabels.add(normalizeLabel(match[1]));
    }
    for (const def of refDefs) {
      if (usedLinkLabels.has(def.label)) add(def.url, def.line);
    }
  }

  for (const match of markdown.matchAll(/(?<!!)\[[^\]]*\]\((?:<(https?:\/\/[^>\s]+)>|(https?:\/\/[^)\s]+))\)/gi)) {
    if (match.index !== undefined && !inIgnored(match.index)) add(match[1] ?? match[2], lineNumber(markdown, match.index));
  }
  for (const match of markdown.matchAll(/(?<!\]\()<(https?:\/\/[^>\s]+)>/gi)) {
    if (match.index !== undefined && !inIgnored(match.index)) add(match[1], lineNumber(markdown, match.index));
  }
  for (const match of markdown.matchAll(/(?<![\](<])https?:\/\/[^\s)>\]]+/gi)) {
    if (match.index !== undefined && !inIgnored(match.index) && !isWithinRanges(match.index, refDefRanges)) add(match[0], lineNumber(markdown, match.index));
  }
  const external = [...urls].filter(([url]) => {
    try {
      const host = new URL(url).hostname.toLowerCase();
      return host !== "mp.weixin.qq.com" && host !== "weixin.qq.com";
    } catch {
      return false;
    }
  });
  if (external.length) {
    const [, line] = external[0];
    const hosts = [...new Set(external.slice(0, 3).map(([url]) => new URL(url).hostname))].join("、");
    push(issues, { id: "links:external", group: "structure", severity: "warn", title: `正文有 ${external.length} 个外部链接`, detail: `公众号正文对外链有白名单限制，粘贴后可能不可点；可放到「阅读原文」或改成纯文本。${hosts ? `例如 ${hosts}。` : ""}`, line, action: "source" });
    const httpEntry = external.find(([url]) => /^http:\/\//i.test(url));
    if (httpEntry) {
      push(issues, { id: "links:http", group: "structure", severity: "info", title: "有 HTTP 链接", detail: "建议改用 HTTPS 地址。", line: httpEntry[1], action: "source" });
    }
  }
  for (const match of markdown.matchAll(/(?<!!)\[[^\]]*\]\(\s*javascript:/gi)) {
    if (match.index !== undefined && !inIgnored(match.index)) {
      push(issues, { id: "links:javascript", group: "structure", severity: "error", title: "正文包含 javascript: 链接", detail: "导出会移除这类链接，请改成普通 URL。", line: lineNumber(markdown, match.index), action: "source" });
      break;
    }
  }
}

function checkImages(images: ArticleImage[], issues: PreflightIssue[]): void {
  const missing = images.filter((image) => image.issue && image.kind !== "temporary");
  if (missing.length) {
    push(issues, { id: "images:missing", group: "images", severity: "error", title: `${missing.length} 张图片未就绪`, detail: `${missing.slice(0, 3).map((image) => `图片 ${image.number}`).join("、")}${missing.length > 3 ? " 等" : ""} 需要处理；复制后请用补图材料上传。`, action: "images" });
  }
  const temporary = images.filter((image) => image.kind === "temporary");
  if (temporary.length) {
    push(issues, { id: "images:temporary", group: "images", severity: "error", title: `${temporary.length} 张临时地址图片无法补传`, detail: "blob: 或临时地址不能作为补图文件，请从原文重新保存图片。", action: "images" });
  }
  const remote = images.filter((image) => image.kind === "remote");
  if (remote.length) {
    push(issues, { id: "images:remote", group: "images", severity: "warn", title: `${remote.length} 张外链图片需要后台转存`, detail: "复制粘贴不会下载外链，请在公众号后台确认图片是否保留；直连存草稿会先从原网站下载 HTTPS 外链，再上传到微信。", action: "images" });
    const insecure = remote.filter((image) => /^http:\/\//i.test(image.source));
    if (insecure.length) {
      push(issues, { id: "images:http-remote", group: "images", severity: "warn", title: `${insecure.length} 张外链图片使用 HTTP 地址`, detail: "直连存草稿仅支持转存 HTTPS 外链；请先把这些图片保存到本地，或换成 HTTPS 地址。", action: "images" });
    }
  }
  const wechat = images.filter((image) => image.kind === "wechat");
  if (wechat.length) {
    push(issues, { id: "images:wechat", group: "images", severity: "info", title: `${wechat.length} 张图片已是微信地址`, detail: "仍需粘贴、保存重开后确认可用。", action: "images" });
  }
  const localImages = images.filter((image) => (image.kind === "local" || image.kind === "embedded") && !image.issue);
  const local = localImages.length;
  const uniqueLocalMap = new Map<string, ArticleImage>();
  for (const image of localImages) {
    const key = image.source || image.dataUrl || String(image.number);
    if (!uniqueLocalMap.has(key)) uniqueLocalMap.set(key, image);
  }
  const uniqueLocalImages = [...uniqueLocalMap.values()];
  if (local) {
    const optimized = uniqueLocalImages.filter((image) => image.optimized && image.originalBytes && image.optimizedBytes !== undefined && image.optimizedBytes < image.originalBytes);
    const savedBefore = optimized.reduce((sum, image) => sum + (image.originalBytes ?? 0), 0);
    const savedAfter = optimized.reduce((sum, image) => sum + (image.optimizedBytes ?? 0), 0);
    const savedPct = savedBefore > 0 ? Math.round(((savedBefore - savedAfter) / savedBefore) * 100) : 0;
    const optNote = optimized.length ? `其中 ${optimized.length} 张导出已自动优化（节省 ${savedPct}%）。` : "";
    push(issues, { id: "images:local", group: "images", severity: "info", title: `${local} 张本地图片已内嵌`, detail: `${optNote}复制成功不等于微信已保存图片；粘贴后请在后台确认，缺图时用补图材料。`, action: "images" });
  }
  const oversize = uniqueLocalImages.filter((image) => (image.optimizedBytes ?? image.originalBytes ?? 0) >= 1024 * 1024);
  if (oversize.length) {
    push(issues, {
      id: "images:oversize",
      group: "images",
      severity: "warn",
      title: `${oversize.length} 张图片仍超过 1 MB`,
      detail: `${oversize.slice(0, 3).map((image) => `图片 ${image.number}`).join("、")}${oversize.length > 3 ? " 等" : ""} 体积较大，可能拖慢粘贴并触发微信强压。可在设置中开启「导出图片压缩」或使用「优化本地原图」。`,
      action: "images",
    });
  }
  const ultrawide = uniqueLocalImages.filter((image) => (image.width ?? image.originalWidth ?? 0) > 2000);
  if (ultrawide.length) {
    push(issues, {
      id: "images:ultrawide",
      group: "images",
      severity: "info",
      title: `${ultrawide.length} 张图片宽度超过 2000 px`,
      detail: "超宽原图上传后可能触发微信服务端二次重采样而变糊，建议限宽到 1080–1440 px。",
      action: "images",
    });
  }
  const totalBytes = localImages.reduce((sum, image) => sum + (image.optimizedBytes ?? image.originalBytes ?? 0), 0);
  if (totalBytes > 10 * 1024 * 1024) {
    push(issues, {
      id: "images:clipboard-heavy",
      group: "images",
      severity: "warn",
      title: `正文图片总计约 ${(totalBytes / (1024 * 1024)).toFixed(1)} MB`,
      detail: "剪贴板 Base64 HTML 体积会进一步膨胀，粘贴进公众号后台可能变慢或丢图。建议开启导出压缩或先优化本地原图。",
      action: "images",
    });
  }
  if (images.length > 20) {
    push(issues, { id: "images:many", group: "images", severity: "info", title: `正文有 ${images.length} 张图片`, detail: "图片较多时，后台确认和补传成本会明显上升。", action: "images" });
  }
}

function checkStructure(html: string, issues: PreflightIssue[]): void {
  if (typeof DOMParser === "undefined") return;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) {
    push(issues, { id: "structure:empty", group: "structure", severity: "error", title: "导出正文为空", detail: "没有可复制的正文内容，请检查源笔记。" });
    return;
  }
  if (root.tagName !== "SECTION") {
    push(issues, { id: "structure:root", group: "structure", severity: "warn", title: `导出根节点是 <${root.tagName.toLowerCase()}>`, detail: "微信编辑器更适应 section 容器，正文外层建议使用 section。" });
  }
  const legacy = doc.querySelectorAll("article,header,footer");
  if (legacy.length) {
    push(issues, { id: "structure:legacy", group: "structure", severity: "error", title: "导出仍包含 article/header/footer", detail: "这些标签在粘贴时可能被微信改写。" });
  }
  const classes = doc.querySelectorAll("[class]");
  if (classes.length) {
    push(issues, { id: "structure:class", group: "structure", severity: "warn", title: `导出仍有 ${classes.length} 个 class`, detail: "微信会剥掉 class；样式应已内联，请检查是否有未内联的样式。" });
  }
  const leafBlocks = [...doc.querySelectorAll("span[leaf]")].filter((leaf) =>
    leaf.querySelector("p,section,table,tr,td,ul,ol,li,pre,blockquote,h1,h2,h3,h4,h5,h6,div"),
  );
  if (leafBlocks.length) {
    push(issues, { id: "structure:leaf", group: "structure", severity: "error", title: `${leafBlocks.length} 个 leaf 内出现块级元素`, detail: "微信要求 leaf 只包行内内容；请检查段落、列表和表格的包装。" });
  }
  const unsupported = doc.querySelectorAll("script,style,iframe,object,embed,form,input,button,video,audio");
  if (unsupported.length) {
    push(issues, { id: "structure:tag", group: "structure", severity: "warn", title: `导出包含 ${unsupported.length} 个可能不被支持的标签`, detail: [...new Set([...unsupported].map((element) => `<${element.tagName.toLowerCase()}>`))].join("、"), action: "source" });
  }
  const badImages = [...doc.querySelectorAll("img")].filter((image) => {
    const source = image.getAttribute("src") ?? "";
    return !source || /^(?:blob:|file:|app:|javascript:)/i.test(source);
  });
  if (badImages.length) {
    push(issues, { id: "structure:image", group: "images", severity: "error", title: `${badImages.length} 张图片地址不可用`, detail: "blob:、file: 或空地址不会被微信接受，请重新读取图片。", action: "images" });
  }
  const positioned = [...doc.querySelectorAll<HTMLElement>("[style]")].filter((element) => element.style.position === "fixed" || element.style.position === "absolute");
  if (positioned.length) {
    push(issues, { id: "structure:position", group: "structure", severity: "warn", title: "导出包含定位元素", detail: "微信不支持可靠的重排定位，建议改成普通文档流。" });
  }
  const important = [...doc.querySelectorAll<HTMLElement>("[style]")].filter((element) => (element.getAttribute("style") ?? "").includes("!important"));
  if (important.length) {
    push(issues, { id: "structure:important", group: "structure", severity: "warn", title: "导出样式包含 !important", detail: "微信可能忽略或改写这些声明，建议去掉。" });
  }
  const handlers = [...doc.querySelectorAll("*")].flatMap((element) =>
    [...element.attributes].filter((attribute) => /^on/i.test(attribute.name)).map((attribute) => `${element.tagName.toLowerCase()}[${attribute.name}]`),
  );
  if (handlers.length) {
    push(issues, { id: "structure:handler", group: "structure", severity: "error", title: "导出包含事件处理属性", detail: handlers.slice(0, 3).join("、") });
  }
  const insecure = [...doc.querySelectorAll("a[href]")].filter((anchor) => /^\s*javascript:/i.test(anchor.getAttribute("href") ?? ""));
  if (insecure.length) {
    push(issues, { id: "structure:javascript", group: "structure", severity: "error", title: "导出包含 javascript: 链接", detail: "请改成普通 URL。" });
  }
  const tables = [...doc.querySelectorAll<HTMLElement>("table")];
  const unfixed = tables.filter((table) => table.style.tableLayout !== "fixed");
  if (unfixed.length) {
    push(issues, { id: "structure:table", group: "structure", severity: "warn", title: `${unfixed.length} 个表格没有固定列布局`, detail: "长英文可能把相邻列挤窄；建议使用固定表格布局。" });
  }
  const pres = [...doc.querySelectorAll<HTMLElement>("pre")];
  const unwrapped = pres.filter((pre) => pre.style.whiteSpace !== "pre-wrap");
  if (unwrapped.length) {
    push(issues, { id: "structure:pre", group: "structure", severity: "warn", title: `${unwrapped.length} 个代码块没有启用折行`, detail: "长代码行可能横向溢出；建议设置 white-space: pre-wrap。" });
  }
}

function tableColumns(line: string): number {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed ? trimmed.split("|").length : 0;
}

/**
 * Mirrors CommonMark's block comment rule: a line beginning with `<!--` opens
 * an HTML block that only ends on a later line containing `-->`. Without one
 * the comment quietly swallows everything down to the end of the note.
 */
function unclosedCommentLine(markdown: string, ranges: SourceRange[]): number | undefined {
  let offset = 0;
  let open: number | undefined;
  const lines = markdown.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const start = /^ {0,3}/.exec(line)![0].length;
    if (open === undefined) {
      if (line.startsWith("<!--", start) && !isWithinRanges(offset + start, ranges)) {
        open = index + 1;
        if (line.includes("-->", start + 2)) open = undefined;
      }
    } else if (line.includes("-->")) {
      open = undefined;
    }
    offset += line.length + 1;
  }
  return open;
}

function lineNumber(content: string, index: number): number {
  let line = 1;
  for (let cursor = 0; cursor < index; cursor += 1) {
    if (content.charCodeAt(cursor) === 10) line += 1;
  }
  return line;
}

function push(issues: PreflightIssue[], issue: PreflightIssue): void {
  if (!issues.some((entry) => entry.id === issue.id)) issues.push(issue);
}

