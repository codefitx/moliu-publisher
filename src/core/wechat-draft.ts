import type { ArticleImage, ImageOptimizationPreset } from "../types";
import { decodeImageData } from "./image-handoff";
import { imageMime } from "./media";
import { normalizeWechatImage, WECHAT_COVER_LIMIT, WECHAT_IMAGE_LIMIT } from "./wechat-image";
import { remoteImageIssue, type RemoteImage } from "./wechat-remote-image";
import { estimateDraftHtmlSize, validateArticleForDraft, WechatApiError, type WechatArticlePayload, type WechatClient } from "./wechat-api";

export interface DraftCoverSource {
  coverBytes: ArrayBuffer;
  coverMime: string;
  client: WechatClient;
  imageOptimization?: ImageOptimizationPreset;
  onProgress?: (message: string) => void;
}

export interface DraftSource extends DraftCoverSource {
  title: string;
  author: string;
  html: string;
  plainText: string;
  bodyPlainText?: string;
  images: ArticleImage[];
  imageMatte?: string;
  cachedCoverMediaId?: (hash: string) => string;
  fetchRemoteImage?: (url: string) => Promise<RemoteImage>;
}

export interface DraftPrepared {
  article: WechatArticlePayload;
  uploadedImages: number;
  transformedImages: number;
  remoteImages: number;
  coverMediaId: string;
  coverHash: string;
  coverReused: boolean;
}

export interface DraftSaveSource {
  client: WechatClient;
  mediaId: string;
  createNew: boolean;
  prepared: DraftPrepared;
  refreshCover: () => Promise<{ mediaId: string; hash: string }>;
  onProgress?: (message: string) => void;
}

/** Derives a short digest from body-only plain text, falling back to the title when the body has no text. */
export function draftDigestFromBody(bodyPlainText: string, title: string): string {
  const body = bodyPlainText.replace(/\s+/g, " ").trim();
  return [...(body || title.trim())].slice(0, 120).join("");
}

/** Derives a short digest from the first body text, skipping the header block. */
export function draftDigest(plainText: string, title: string, author = ""): string {
  const lines = plainText.split("\n").map((line) => line.trim()).filter(Boolean);
  const headerLimit = Math.min(lines.length, 3);
  const titleIndex = lines.slice(0, headerLimit).findIndex((line) => line === title.trim());
  let bodyLines = titleIndex >= 0 ? lines.slice(titleIndex + 1) : lines;
  if (author.trim() && bodyLines[0] === author.trim()) bodyLines = bodyLines.slice(1);
  const body = bodyLines.join(" ").replace(/\s+/g, " ").trim();
  return [...(body || title.trim())].slice(0, 120).join("");
}

/**
 * Address problems are reported before anything is uploaded, so one bad link
 * cannot leave half of the article's images on WeChat's servers.
 */
export function remoteImageProblem(images: ArticleImage[]): string | null {
  const blocked = images
    .filter((image) => image.kind === "remote" && !image.issue)
    .map((image) => ({ image, reason: remoteImageIssue(image.source) }))
    .filter((entry): entry is { image: ArticleImage; reason: string } => Boolean(entry.reason));
  if (!blocked.length) return null;
  const first = blocked[0];
  return `有 ${blocked.length} 张外链图片无法转存。图片 ${first.image.number}（${first.image.label}）：${first.reason}`;
}

/** Distinct sites that remote images will be downloaded from, in article order. */
export function remoteImageHosts(images: ArticleImage[]): string[] {
  const hosts: string[] = [];
  for (const image of images) {
    // Addresses that cannot be transferred are never contacted, so they are not listed.
    if (image.kind !== "remote" || image.issue || remoteImageIssue(image.source)) continue;
    const host = hostname(image.source);
    if (host) hosts.push(host);
  }
  return [...new Set(hosts)];
}

/**
 * Uploads local and optionally remote body images, then prepares a draft payload.
 * WeChat filters external image URLs, so remote images must be transferred first.
 */
export async function prepareDraft(source: DraftSource): Promise<DraftPrepared> {
  const badImages = source.images.filter((image) => image.issue || image.kind === "temporary" || (image.kind === "remote" && !source.fetchRemoteImage));
  if (badImages.length) {
    throw new Error(`有 ${badImages.length} 张图片不能直接上传（缺图、未启用转存的外链或临时地址），请先在图片面板处理。`);
  }
  const remoteProblem = remoteImageProblem(source.images);
  if (remoteProblem) throw new Error(remoteProblem);
  if (!source.coverMime) throw new Error("封面格式不支持，请使用 PNG、JPEG 或 WebP。");
  const titleLength = [...source.title.trim()].length;
  if (!titleLength) throw new Error("标题不能为空。");
  if (titleLength > 32) throw new Error(`标题 ${titleLength} 字，公众号草稿接口上限 32 字，请缩短。`);
  const authorLength = [...source.author.trim()].length;
  if (authorLength > 16) throw new Error(`作者 ${authorLength} 字，公众号草稿接口上限 16 字。`);
  const estimated = estimateDraftHtmlSize(source.html, 40);
  if (estimated.textCharacters >= 20000) {
    throw new WechatApiError(`正文纯文本约 ${estimated.textCharacters} 字，超过公众号草稿接口的 2 万字上限；请拆分文章或精简内容。`);
  }
  if (estimated.bytes >= 1024 * 1024) {
    throw new WechatApiError(`正文约 ${Math.round(estimated.bytes / 1024)} KB，超过公众号草稿接口的 1 MB 上限；请拆分文章或压缩内容。`);
  }

  const document = new DOMParser().parseFromString(source.html, "text/html");
  const images = Array.from(document.querySelectorAll("img"));
  const sources = images.map((image) => image.getAttribute("src") || "");
  const dataSources = sources.filter((src) => /^data:image\//i.test(src));
  const remoteSources = sources.filter((src) => /^(?:https?:)?\/\//i.test(src) && hostname(src) !== "mmbiz.qpic.cn").map((src) => src.startsWith("//") ? `https:${src}` : src);
  const uploadTotal = new Set([...dataSources, ...remoteSources]).size;
  const uploaded = new Map<string, { url: string; width?: number }>();
  let uploadedCount = 0, transformedCount = 0, remoteCount = 0;
  for (const image of images) {
    const src = image.getAttribute("src") || "";
    if (!src) throw new Error("正文中有空图片地址，请先在图片面板处理。");
    if (/^data:image\//i.test(src)) {
      let entry = uploaded.get(src);
      if (!entry) {
        source.onProgress?.(`正在处理并上传正文图片 ${uploadedCount + 1}/${uploadTotal}`);
        try {
          const decoded = decodeImageData(src);
          const mime = imageMime(`image.${decoded.extension}`) || "image/png";
          const alreadyPrepared = source.images.some((item) => (item.kind === "local" || item.optimized === true) && item.dataUrl === src);
          const effectivePreset: ImageOptimizationPreset =
            alreadyPrepared && (mime === "image/png" || mime === "image/jpeg") && decoded.bytes.byteLength < WECHAT_IMAGE_LIMIT
              ? "off"
              : (source.imageOptimization ?? "off");
          const normalized = await normalizeWechatImage(decoded.bytes, mime, undefined, effectivePreset, source.imageMatte);
          if (normalized.transformed) transformedCount += 1;
          const url = await source.client.uploadContentImage(normalized.bytes, normalized.mime);
          entry = { url, width: normalized.width };
          uploaded.set(src, entry);
          uploadedCount += 1;
        } catch (error) {
          throw imageUploadError(source.images, src, uploadedCount, uploadTotal, error);
        }
      }
      image.setAttribute("src", entry.url);
      if (entry.width && Number.isFinite(entry.width) && entry.width > 0) {
        image.setAttribute("data-w", String(entry.width));
      }
      continue;
    }
    if (/^(?:https?:)?\/\//i.test(src)) {
      const host = hostname(src);
      if (host === "mmbiz.qpic.cn") {
        if (src.startsWith("//")) image.setAttribute("src", `https:${src}`);
        else if (src.startsWith("http://")) image.setAttribute("src", `https://${src.slice(7)}`);
        continue;
      }
      if (!source.fetchRemoteImage) throw new Error("正文包含尚未启用转存的外链图片。");
      const remoteUrl = src.startsWith("//") ? `https:${src}` : src;
      let entry = uploaded.get(remoteUrl);
      if (!entry) {
        source.onProgress?.(`正在转存并上传正文图片 ${uploadedCount + 1}/${uploadTotal}`);
        try {
          const remote = await source.fetchRemoteImage(remoteUrl);
          const normalized = await normalizeWechatImage(new Uint8Array(remote.bytes), remote.mime, undefined, source.imageOptimization ?? "off", source.imageMatte);
          if (normalized.transformed) transformedCount += 1;
          const url = await source.client.uploadContentImage(normalized.bytes, normalized.mime);
          entry = { url, width: normalized.width };
          uploaded.set(remoteUrl, entry);
          uploadedCount += 1;
          remoteCount += 1;
        } catch (error) {
          throw imageUploadError(source.images, remoteUrl, uploadedCount, uploadTotal, error);
        }
      }
      image.setAttribute("src", entry.url);
      if (entry.width && Number.isFinite(entry.width) && entry.width > 0) {
        image.setAttribute("data-w", String(entry.width));
      }
      continue;
    }
    throw new Error("正文包含无法上传的图片地址，请先保存到本地。");
  }

  const content = document.body.innerHTML;
  const digest = source.bodyPlainText !== undefined
    ? draftDigestFromBody(source.bodyPlainText, source.title)
    : draftDigest(source.plainText, source.title, source.author);
  validateArticleForDraft({
    article_type: "news",
    title: source.title.trim(),
    author: source.author.trim() || undefined,
    digest,
    content,
    thumb_media_id: "pending",
  });
  const cover = await normalizeDraftCover(source.coverBytes, source.coverMime, source.imageOptimization ?? "off");
  let thumbMediaId = source.cachedCoverMediaId?.(cover.hash) || "";
  const coverReused = Boolean(thumbMediaId);
  source.onProgress?.(coverReused ? "正在复用已上传封面" : "正在上传封面");
  if (!thumbMediaId) thumbMediaId = await source.client.uploadCover(cover.bytes, cover.mime);
  const article: WechatArticlePayload = {
    article_type: "news",
    title: source.title.trim(),
    author: source.author.trim() || undefined,
    digest,
    content,
    content_source_url: "",
    thumb_media_id: thumbMediaId,
    need_open_comment: 0,
    only_fans_can_comment: 0,
  };
  validateArticleForDraft(article);
  return { article, uploadedImages: uploadedCount, transformedImages: transformedCount, remoteImages: remoteCount, coverMediaId: thumbMediaId, coverHash: cover.hash, coverReused };
}

export async function uploadDraftCover(source: DraftCoverSource): Promise<{ mediaId: string; hash: string }> {
  const cover = await normalizeDraftCover(source.coverBytes, source.coverMime, source.imageOptimization ?? "off");
  source.onProgress?.("正在重新上传封面");
  const mediaId = await source.client.uploadCover(cover.bytes, cover.mime);
  return { mediaId, hash: cover.hash };
}

export async function savePreparedDraft(source: DraftSaveSource): Promise<{ mediaId: string; created: boolean; prepared: DraftPrepared }> {
  let prepared = source.prepared;
  let canRefreshCover = prepared.coverReused;
  const refreshCover = async (): Promise<void> => {
    if (!canRefreshCover) return;
    const cover = await source.refreshCover();
    prepared = {
      ...prepared,
      article: { ...prepared.article, thumb_media_id: cover.mediaId },
      coverMediaId: cover.mediaId,
      coverHash: cover.hash,
      coverReused: false,
    };
    canRefreshCover = false;
  };
  const create = async (): Promise<{ mediaId: string; created: boolean; prepared: DraftPrepared }> => {
    try {
      return { mediaId: await source.client.createDraft(prepared.article), created: true, prepared };
    } catch (error) {
      if (error instanceof WechatApiError && error.code === 40007 && canRefreshCover) {
        await refreshCover();
        return { mediaId: await source.client.createDraft(prepared.article), created: true, prepared };
      }
      throw error;
    }
  };
  if (!source.createNew && source.mediaId) {
    try {
      await source.client.updateDraft(source.mediaId, prepared.article);
      return { mediaId: source.mediaId, created: false, prepared };
    } catch (error) {
      if (!(error instanceof WechatApiError) || error.code !== 40007) throw error;
      if (canRefreshCover) {
        await refreshCover();
        try {
          await source.client.updateDraft(source.mediaId, prepared.article);
          return { mediaId: source.mediaId, created: false, prepared };
        } catch (retryError) {
          if (!(retryError instanceof WechatApiError) || retryError.code !== 40007) throw retryError;
        }
      }
      source.onProgress?.("原草稿不存在，正在新建…");
      return create();
    }
  }
  return create();
}

async function normalizeDraftCover(bytes: ArrayBuffer, mime: string, preset: ImageOptimizationPreset = "off"): Promise<{ bytes: Uint8Array; mime: string; hash: string }> {
  const cover = await normalizeWechatImage(new Uint8Array(bytes), mime, WECHAT_COVER_LIMIT, preset);
  const cryptoApi = window.crypto;
  if (!cryptoApi?.subtle) return { ...cover, hash: "" };
  const digest = await cryptoApi.subtle.digest("SHA-256", new Uint8Array(cover.bytes).buffer);
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return { ...cover, hash };
}

function imageUploadError(images: ArticleImage[], src: string, uploaded: number, total: number, error: unknown): Error {
  const image = images.find(item => {
    const source = item.source.startsWith("//") ? `https:${item.source}` : item.source;
    return item.dataUrl === src || source === src;
  });
  const label = image ? `图片 ${image.number}（${image.label}）` : "正文图片";
  const detail = error instanceof Error ? error.message : String(error);
  return new Error(`${label}处理失败，已上传 ${uploaded}/${total} 张正文图片：${detail}`);
}

function hostname(src: string): string {
  try {
    return new URL(src.startsWith("//") ? `https:${src}` : src).hostname.toLowerCase();
  } catch {
    return "";
  }
}

const COMPARABLE_BLOCK_TAGS = new Set([
  "SECTION", "ARTICLE", "HEADER", "FOOTER", "DIV", "P",
  "H1", "H2", "H3", "H4", "H5", "H6",
  "BLOCKQUOTE", "UL", "OL", "LI",
  "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TD", "TH",
  "PRE", "HR",
]);

function extractComparableText(root: Node): string {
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
    const isBlock = COMPARABLE_BLOCK_TAGS.has(tag);
    if (isBlock) parts.push(" ");
    for (const child of Array.from(node.childNodes)) visit(child);
    if (isBlock) parts.push(" ");
  };
  visit(root);
  return parts.join("").replace(/\u200b/g, "").replace(/\s+/g, " ").trim();
}

function findDraftCodeBlocks(doc: Document, isSent: boolean): HTMLElement[] {
  if (isSent) return Array.from(doc.querySelectorAll<HTMLElement>("[data-moliu-code]"));
  const blocks: HTMLElement[] = [];
  for (const el of Array.from(doc.querySelectorAll<HTMLElement>("[data-moliu-code], pre, section"))) {
    if (blocks.some((existing) => existing === el || existing.contains(el))) continue;
    const isCode = el.hasAttribute("data-moliu-code")
      || el.tagName === "PRE"
      || /mono|consolas/i.test(el.style?.fontFamily || "");
    if (!isCode) continue;
    blocks.push(el);
  }
  return blocks;
}

function visualCodeLines(root: HTMLElement): string[] {
  const lines: string[] = [""];
  const visit = (node: Node): void => {
    if (node.nodeType === 3) {
      lines[lines.length - 1] += node.textContent || "";
      return;
    }
    if (node.nodeType !== 1) return;
    if ((node as Element).tagName === "BR") {
      lines.push("");
      return;
    }
    for (const child of Array.from(node.childNodes)) visit(child);
  };
  visit(root);
  return lines;
}

function measureCodeMetrics(blocks: HTMLElement[]): { lines: number; indent: number; negIndent: number } {
  let lines = 0;
  let indent = 0;
  let negIndent = 0;
  for (const block of blocks) {
    const lineEls = Array.from(block.querySelectorAll<HTMLElement>("[data-moliu-code-line], p"));
    const roots = lineEls.length ? lineEls : [block];
    const structural = Math.max(0, lineEls.length - 1);
    const extraBreaks = Array.from(block.querySelectorAll("br")).filter((br) => {
      const line = br.closest("[data-moliu-code-line], p");
      return !(line && block.contains(line) && !(line.textContent || "").trim() && line.querySelectorAll("br").length === 1);
    }).length;
    lines += structural + extraBreaks;
    for (const root of roots) {
      for (const text of visualCodeLines(root)) {
        const leading = /^\u00a0+/.exec(text)?.[0].length ?? 0;
        indent += leading;
      }
      if ((root.style?.textIndent || "").trim().startsWith("-")) negIndent += 1;
    }
  }
  return { lines, indent, negIndent };
}

/**
 * Compares the HTML submitted to `draft/add` or `draft/update` with the HTML
 * echoed back by `draft/get` so WeChat sanitizer changes surface right away.
 */
export function compareDraftReadback(sentHtml: string, remoteHtml: string): { issues: string[] } {
  const parser = new DOMParser();
  const sentDoc = parser.parseFromString(sentHtml, "text/html");
  const remoteDoc = parser.parseFromString(remoteHtml, "text/html");
  const issues: string[] = [];

  if (extractComparableText(sentDoc.body) !== extractComparableText(remoteDoc.body)) {
    issues.push("正文文字与提交内容不一致");
  }

  const sentImgs = sentDoc.querySelectorAll("img");
  const remoteImgs = Array.from(remoteDoc.querySelectorAll("img"));
  if (remoteImgs.length < sentImgs.length || remoteImgs.some((img) => !(img.getAttribute("src") || img.getAttribute("data-src") || "").trim())) {
    issues.push("图片数量减少或地址丢失");
  }

  if (remoteDoc.querySelectorAll("table").length < sentDoc.querySelectorAll("table").length) {
    issues.push("表格缺失");
  }

  const sentCodeBlocks = findDraftCodeBlocks(sentDoc, true);
  if (sentCodeBlocks.length > 0) {
    const remoteCodeBlocks = findDraftCodeBlocks(remoteDoc, false);
    if (remoteCodeBlocks.length < sentCodeBlocks.length) {
      issues.push("代码块数量减少");
    } else {
      const sentMetrics = measureCodeMetrics(sentCodeBlocks);
      const remoteMetrics = measureCodeMetrics(remoteCodeBlocks);
      if (remoteMetrics.lines < sentMetrics.lines) {
        issues.push("代码换行减少");
      }
      if (sentMetrics.indent > 0 && remoteMetrics.indent < sentMetrics.indent) {
        issues.push("代码缩进减少");
      }
      if (sentMetrics.negIndent > 0 && remoteMetrics.negIndent === 0) {
        issues.push("微信移除了代码悬挂缩进（负 text-indent），请核对代码缩进");
      }
    }
  }

  const sentStyled = sentDoc.querySelectorAll("[style]").length;
  const remoteStyled = remoteDoc.querySelectorAll("[style]").length;
  if (sentStyled > 0 && remoteStyled < sentStyled * 0.7) {
    issues.push("部分内联样式被微信精简");
  }

  const sentLinks = sentDoc.querySelectorAll("a[href]").length;
  const remoteLinks = remoteDoc.querySelectorAll("a[href]").length;
  if (sentLinks > 0 && remoteLinks < sentLinks) {
    issues.push("部分外链被微信移除或降级");
  }

  return { issues };
}
