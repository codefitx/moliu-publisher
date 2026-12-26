import { normalizePath, TFile, type App } from "obsidian";
import { contentHash, slugify, svgToPng } from "./cover";
import { imageKind, imageMime } from "./media";
import { findMermaidBlocks, imageReferences, type MermaidBlock } from "./markdown";
import { decodeImageData, imageLocation } from "./image-handoff";
import type { ArticleImage } from "../types";

export { findMermaidBlocks, type MermaidBlock } from "./markdown";

let mermaidLoader: Promise<typeof import("mermaid")["default"]> | null = null;
let mermaidRenderSeq = 0;
const mermaidWrites = new Map<string, Promise<string>>();
const MERMAID_CACHE_VERSION = "mermaid-12.4.1-elk-neutral-strict-white-v1";

function loadMermaid(): Promise<typeof import("mermaid")["default"]> {
  mermaidLoader ??= import("mermaid").then((module) => {
    module.default.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      theme: "neutral",
      layout: "elk",
      deterministicIds: true,
      deterministicIDSeed: "moliu",
      flowchart: { htmlLabels: true, useMaxWidth: false },
    });
    return module.default;
  }).catch((error: unknown) => {
    mermaidLoader = null;
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Mermaid 初始化失败：${reason}`);
  });
  return mermaidLoader;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

async function fileToDataUrl(app: App, file: TFile): Promise<string> {
  const mime = imageMime(file.path);
  if (!mime) throw new Error(`不支持的图片格式：${file.path}`);
  const bytes = new Uint8Array(await app.vault.readBinary(file));
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

const IMAGE_CACHE_LIMIT = 48 * 1024 * 1024;
const imageCaches = new WeakMap<App, Map<string, { dataUrl: string; size: number }>>();

/**
 * Preparing an article runs again on every edit, so an unchanged image (same
 * path, modification time and size) is read and encoded only once per vault.
 * Failures are never cached and entries without modification details are not kept.
 */
async function cachedDataUrl(app: App, file: TFile, build: () => Promise<string>): Promise<string> {
  const stat = file.stat as Partial<TFile["stat"]> | undefined;
  const key = Number.isFinite(stat?.mtime) ? `${file.path}:${stat?.mtime}:${stat?.size}` : "";
  let cache = imageCaches.get(app);
  if (!cache) { cache = new Map(); imageCaches.set(app, cache); }
  const hit = key ? cache.get(key) : undefined;
  if (hit) {
    // Re-insert so Map order tracks how recently an entry was used.
    cache.delete(key); cache.set(key, hit);
    return hit.dataUrl;
  }
  const dataUrl = await build();
  if (key) {
    cache.set(key, { dataUrl, size: dataUrl.length });
    let total = 0;
    for (const entry of cache.values()) total += entry.size;
    for (const [oldest, entry] of cache) {
      if (total <= IMAGE_CACHE_LIMIT) break;
      cache.delete(oldest); total -= entry.size;
    }
  }
  return dataUrl;
}

/** WeChat removes SVG support, so rasterize local SVGs before inlining. */
async function svgToDataUrl(app: App, file: TFile): Promise<string> {
  try {
    const svg = await app.vault.cachedRead(file);
    const { width, height } = diagramDimensions(svg);
    const png = await svgToPng(svg, width, height);
    return `data:image/png;base64,${bytesToBase64(new Uint8Array(png))}`;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`无法转换 SVG 图片 ${file.path}：${reason}`);
  }
}

async function localImageDataUrl(app: App, file: TFile): Promise<string | null> {
  const kind = imageKind(file.path);
  if (!kind) return null;
  return cachedDataUrl(app, file, () => kind === "svg" ? svgToDataUrl(app, file) : fileToDataUrl(app, file));
}

function svgLength(value: string | null, fallback: number): number {
  if (!value || value.includes("%")) return fallback;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function diagramDimensions(svg: string): { width: number; height: number } {
  const document = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = document.documentElement;
  const viewBox = root.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
  if (viewBox && viewBox.length >= 4 && Number.isFinite(viewBox[2]) && Number.isFinite(viewBox[3]) && viewBox[2] > 0 && viewBox[3] > 0) {
    return { width: Math.ceil(viewBox[2]), height: Math.ceil(viewBox[3]) };
  }
  const width = svgLength(root.getAttribute("width"), 800);
  const height = svgLength(root.getAttribute("height"), 600);
  return { width: Math.ceil(width), height: Math.ceil(height) };
}

async function attachmentFolder(app: App, sourcePath?: string): Promise<string> {
  const probe = await app.fileManager.getAvailablePathForAttachment(`moliu-${Date.now()}.png`, sourcePath);
  return probe.slice(0, Math.max(probe.lastIndexOf("/"), 0));
}

async function saveMermaidDiagram(app: App, folder: string, file: TFile, block: MermaidBlock): Promise<string> {
  const fileName = `${slugify(`${file.basename}-mermaid`)}-${contentHash(`${MERMAID_CACHE_VERSION}:${block.code}`)}.png`;
  const candidate = normalizePath(`${folder}/${fileName}`);
  if (app.vault.getFileByPath(candidate)) return candidate;
  // Rapid refreshes must share one render/write instead of racing to create
  // two files with the same content.
  const pending = mermaidWrites.get(candidate);
  if (pending) return pending;
  const request = writeMermaidDiagram(app, file, block, fileName, candidate);
  mermaidWrites.set(candidate, request);
  try {
    return await request;
  } finally {
    mermaidWrites.delete(candidate);
  }
}

async function writeMermaidDiagram(app: App, file: TFile, block: MermaidBlock, fileName: string, candidate: string): Promise<string> {
  const mermaid = await loadMermaid();
  let svg: string;
  try {
    const rendered = await mermaid.render(`moliu-${contentHash(block.code)}-${++mermaidRenderSeq}`, block.code);
    svg = rendered.svg;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Mermaid 图表渲染失败：${reason}`);
  }
  const { width, height } = diagramDimensions(svg);
  const png = await svgToPng(svg, width, height);
  if (app.vault.getFileByPath(candidate)) return candidate;
  const path = normalizePath(await app.fileManager.getAvailablePathForAttachment(fileName, file.path));
  try {
    await app.vault.createBinary(path, png);
  } catch (error) {
    if (!app.vault.getFileByPath(path)) throw error;
  }
  return path;
}

async function renderMermaids(app: App, file: TFile, content: string): Promise<{ content: string; assets: string[]; mermaidData: Map<string, string> }> {
  const blocks = findMermaidBlocks(content);
  const mermaidData = new Map<string, string>();
  if (!blocks.length) return { content, assets: [], mermaidData };
  const folder = await attachmentFolder(app, file.path);
  const assets: string[] = [];
  let markdown = "", cursor = 0;
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    const path = await saveMermaidDiagram(app, folder, file, block);
    const diagramFile = app.vault.getFileByPath(path);
    if (!(diagramFile instanceof TFile)) {
      throw new Error(`无法读取生成的 Mermaid 图片：${path}`);
    }
    if (!assets.includes(path)) assets.push(path);
    const dataUrl = (await localImageDataUrl(app, diagramFile)) ?? await fileToDataUrl(app, diagramFile);
    const placeholder = `moliu-mermaid:${index}`;
    mermaidData.set(placeholder, dataUrl);
    markdown += content.slice(cursor, block.start) + `${block.prefix}![Mermaid 图表](${placeholder})${block.full.endsWith("\n") ? "\n" : ""}`;
    cursor = block.end;
  }
  return { content: markdown + content.slice(cursor), assets, mermaidData };
}

function decodeLinkPath(source: string): string {
  const raw = source.split(/[?#]/)[0];
  try { return decodeURIComponent(raw); } catch { return raw; }
}

export async function prepareAssets(app: App, file: TFile, content: string): Promise<{ content: string; assets: string[]; images: ArticleImage[]; imageSources: Record<string, string> }> {
  const rendered = await renderMermaids(app, file, content);
  const images: ArticleImage[] = [];
  const imageSources: Record<string, string> = Object.create(null) as Record<string, string>;
  const loaded = new Map<string, Pick<ArticleImage, "dataUrl" | "issue" | "source">>();
  for (const ref of imageReferences(rendered.content)) {
    const mermaidUrl = rendered.mermaidData.get(ref.source);
    if (mermaidUrl) {
      const image: ArticleImage = { number: images.length + 1, label: ref.label || `图片 ${images.length + 1}`, source: mermaidUrl, kind: "embedded", dataUrl: mermaidUrl };
      imageSources[ref.source] = mermaidUrl;
      images.push(image);
      continue;
    }
    const kind = imageLocation(ref.source);
    if (ref.wiki && kind === "local" && !/\.(?:png|jpe?g|gif|webp|svg|avif|bmp|tiff?)(?:#.*)?$/i.test(ref.source)) {
      const link = decodeLinkPath(ref.source);
      const target = app.metadataCache.getFirstLinkpathDest(link, file.path);
      if (!target || !imageKind(target.path)) continue;
    }
    const image: ArticleImage = { number: images.length + 1, label: ref.label || `图片 ${images.length + 1}`, source: ref.source, kind };
    const cached = loaded.get(ref.source);
    if (cached) Object.assign(image, cached);
    else {
      try {
        if (kind === "local") {
          const link = decodeLinkPath(ref.source);
          const target = app.metadataCache.getFirstLinkpathDest(link, file.path);
          if (!target) throw new Error("找不到本地图片，请检查路径或补传原图。");
          image.source = target.path;
          const dataUrl = await localImageDataUrl(app, target);
          if (!dataUrl) throw new Error("暂不支持此图片格式，请转换为 PNG 或 JPEG。");
          image.dataUrl = dataUrl;
        } else if (kind === "embedded") {
          decodeImageData(ref.source);
          image.dataUrl = ref.source;
        } else if (kind === "temporary") throw new Error("临时图片地址无法导出或上传，请保存原图后补传。");
      } catch (error) { image.issue = error instanceof Error ? error.message : "图片读取失败，请重新选择。"; }
      loaded.set(ref.source, { source: image.source, dataUrl: image.dataUrl, issue: image.issue });
    }
    if (image.dataUrl || image.issue || ref.wiki) imageSources[ref.source] = image.issue ? "" : image.dataUrl || ref.source;
    images.push(image);
  }
  return { content: rendered.content, assets: rendered.assets, images, imageSources };
}
