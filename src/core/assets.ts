import { loadMermaid as loadObsidianMermaid, TFile, type App } from "obsidian";
import { contentHash, svgToPng } from "./cover";
import { imageKind, imageMime } from "./media";
import { findMermaidBlocks, imageReferences, type MermaidBlock } from "./markdown";
import { decodeImageData, imageLocation } from "./image-handoff";
import { optimizeImage, readImageDimensions } from "./image-optimize";
import type { ArticleImage, ImageOptimizationPreset } from "../types";

export { findMermaidBlocks, type MermaidBlock } from "./markdown";

interface ObsidianMermaid {
  render: (id: string, code: string, container?: HTMLElement) => Promise<{ svg: string }>;
  mermaidAPI?: { reset?: () => void };
}

let mermaidLoader: Promise<ObsidianMermaid> | null = null;
let mermaidRenderSeq = 0;
let mermaidRenderQueue: Promise<void> = Promise.resolve();
const MERMAID_CACHE_VERSION = "mermaid-obsidian-neutral-white-v2";
const MERMAID_CACHE_LIMIT = 24 * 1024 * 1024;
const MERMAID_DIRECTIVE = `%%{init: {"theme":"neutral","themeVariables":{"fontFamily":"'PingFang SC','Hiragino Sans GB','Microsoft YaHei',system-ui,sans-serif"},"flowchart":{"htmlLabels":true,"useMaxWidth":false}}}%%\n`;

function loadMermaidInstance(): Promise<ObsidianMermaid> {
  mermaidLoader ??= Promise.resolve().then(() => loadObsidianMermaid()).then((raw: unknown) => {
    const mermaid = raw as ObsidianMermaid | null;
    if (!mermaid || typeof mermaid.render !== "function") {
      throw new Error("当前 Obsidian 未提供可用的 Mermaid 渲染器");
    }
    return mermaid;
  }).catch((error: unknown) => {
    mermaidLoader = null;
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Mermaid 初始化失败：${reason}`);
  });
  return mermaidLoader;
}

function prepareMermaidSource(code: string): string {
  return /^\s*(?:---|%%\{)/.test(code) ? code : `${MERMAID_DIRECTIVE}${code}`;
}

function renderMermaidSvg(code: string): Promise<string> {
  if (!code.trim()) {
    return Promise.reject(new Error("Mermaid 图表内容为空，请填写图表定义或删除空代码块。"));
  }
  const task = mermaidRenderQueue.then(async () => {
    const mermaid = await loadMermaidInstance();
    const id = `moliu-${contentHash(code)}-${++mermaidRenderSeq}`;
    const sandbox = typeof createDiv === "function" ? createDiv() : undefined;
    try {
      const rendered = await mermaid.render(id, prepareMermaidSource(code), sandbox);
      return rendered.svg;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Mermaid 图表渲染失败：${reason}`);
    } finally {
      // Restore Obsidian's own Mermaid siteConfig (e.g. dark mode) immediately
      // without calling initialize(), which would overwrite the host theme.
      try { mermaid.mermaidAPI?.reset?.(); } catch { /* cleanup must not mask a render error */ }
      if (typeof document !== "undefined") {
        document.getElementById(id)?.remove();
        document.getElementById(`d${id}`)?.remove();
      }
      sandbox?.remove?.();
    }
  });
  mermaidRenderQueue = task.then(() => undefined, () => undefined);
  return task;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

interface EncodedAsset {
  dataUrl: string;
  size: number;
  originalBytes?: number;
  optimizedBytes?: number;
  width?: number;
  height?: number;
  originalWidth?: number;
  originalHeight?: number;
  optimized?: boolean;
}

async function fileToEncodedAsset(app: App, file: TFile, preset: ImageOptimizationPreset): Promise<EncodedAsset> {
  const mime = imageMime(file.path);
  if (!mime) throw new Error(`不支持的图片格式：${file.path}`);
  const rawBytes = new Uint8Array(await app.vault.readBinary(file));
  const result = await optimizeImage(rawBytes, mime, { preset, allowAnimatedGif: true });
  return {
    dataUrl: `data:${result.mime};base64,${bytesToBase64(result.bytes)}`,
    size: 0,
    originalBytes: result.originalBytes,
    optimizedBytes: result.optimizedBytes,
    width: result.width,
    height: result.height,
    originalWidth: result.originalWidth,
    originalHeight: result.originalHeight,
    optimized: result.transformed,
  };
}

const IMAGE_CACHE_LIMIT = 48 * 1024 * 1024;
const imageCaches = new WeakMap<App, Map<string, EncodedAsset>>();
const mermaidCaches = new WeakMap<App, Map<string, EncodedAsset>>();
const mermaidInflight = new WeakMap<App, Map<string, Promise<EncodedAsset>>>();

function setLruEntry(cache: Map<string, EncodedAsset>, key: string, entry: EncodedAsset, limit: number): void {
  cache.delete(key);
  cache.set(key, entry);
  let total = 0;
  for (const item of cache.values()) total += item.size;
  for (const [oldest, item] of cache) {
    if (total <= limit) break;
    cache.delete(oldest);
    total -= item.size;
  }
}

/**
 * Preparing an article runs again on every edit, so an unchanged image (same
 * path, modification time, size, and optimization preset) is read and encoded
 * only once per vault. Failures are never cached.
 */
async function cachedEncodedAsset(app: App, file: TFile, preset: ImageOptimizationPreset, build: () => Promise<EncodedAsset>): Promise<EncodedAsset> {
  const stat = file.stat as Partial<TFile["stat"]> | undefined;
  const key = Number.isFinite(stat?.mtime) ? `${file.path}:${stat?.mtime}:${stat?.size}:${preset}` : "";
  let cache = imageCaches.get(app);
  if (!cache) { cache = new Map(); imageCaches.set(app, cache); }
  const hit = key ? cache.get(key) : undefined;
  if (hit) {
    // Re-insert so Map order tracks how recently an entry was used.
    cache.delete(key); cache.set(key, hit);
    return hit;
  }
  const built = await build();
  const entry: EncodedAsset = { ...built, size: built.dataUrl.length };
  if (key) setLruEntry(cache, key, entry, IMAGE_CACHE_LIMIT);
  return entry;
}

/** WeChat removes SVG support, so rasterize local SVGs before inlining. */
async function svgToEncodedAsset(app: App, file: TFile, preset: ImageOptimizationPreset): Promise<EncodedAsset> {
  try {
    const svg = await app.vault.cachedRead(file);
    const { width, height } = diagramDimensions(svg);
    const png = new Uint8Array(await svgToPng(svg, width, height));
    const rasterDims = readImageDimensions(png, "image/png");
    const rasterWidth = rasterDims?.width ?? width;
    const rasterHeight = rasterDims?.height ?? height;
    if (preset === "off") {
      return {
        dataUrl: `data:image/png;base64,${bytesToBase64(png)}`,
        size: 0,
        originalBytes: png.byteLength,
        optimizedBytes: png.byteLength,
        width: rasterWidth,
        height: rasterHeight,
        originalWidth: rasterWidth,
        originalHeight: rasterHeight,
        optimized: false,
      };
    }
    const result = await optimizeImage(png, "image/png", { preset, allowAnimatedGif: true });
    return {
      dataUrl: `data:${result.mime};base64,${bytesToBase64(result.bytes)}`,
      size: 0,
      originalBytes: result.originalBytes,
      optimizedBytes: result.optimizedBytes,
      width: result.width ?? rasterWidth,
      height: result.height ?? rasterHeight,
      originalWidth: result.originalWidth ?? rasterWidth,
      originalHeight: result.originalHeight ?? rasterHeight,
      optimized: result.transformed,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`无法转换 SVG 图片 ${file.path}：${reason}`);
  }
}

async function localImageAsset(app: App, file: TFile, preset: ImageOptimizationPreset): Promise<EncodedAsset | null> {
  const kind = imageKind(file.path);
  if (!kind) return null;
  return cachedEncodedAsset(app, file, preset, () => kind === "svg" ? svgToEncodedAsset(app, file, preset) : fileToEncodedAsset(app, file, preset));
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

async function mermaidEncodedAsset(app: App, block: MermaidBlock, preset: ImageOptimizationPreset): Promise<EncodedAsset> {
  const key = `${MERMAID_CACHE_VERSION}:${block.code}:${preset}`;
  let cache = mermaidCaches.get(app);
  if (!cache) { cache = new Map(); mermaidCaches.set(app, cache); }
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  let inflight = mermaidInflight.get(app);
  if (!inflight) { inflight = new Map(); mermaidInflight.set(app, inflight); }
  const pending = inflight.get(key);
  if (pending) return pending;
  const request = (async (): Promise<EncodedAsset> => {
    const svg = await renderMermaidSvg(block.code);
    const { width, height } = diagramDimensions(svg);
    const png = new Uint8Array(await svgToPng(svg, width, height));
    const rasterDims = readImageDimensions(png, "image/png");
    const rasterWidth = rasterDims?.width ?? width;
    const rasterHeight = rasterDims?.height ?? height;
    const built: EncodedAsset = preset === "off"
      ? {
          dataUrl: `data:image/png;base64,${bytesToBase64(png)}`,
          size: 0,
          originalBytes: png.byteLength,
          optimizedBytes: png.byteLength,
          width: rasterWidth,
          height: rasterHeight,
          originalWidth: rasterWidth,
          originalHeight: rasterHeight,
          optimized: false,
        }
      : await (async () => {
          const result = await optimizeImage(png, "image/png", { preset, allowAnimatedGif: true });
          return {
            dataUrl: `data:${result.mime};base64,${bytesToBase64(result.bytes)}`,
            size: 0,
            originalBytes: result.originalBytes,
            optimizedBytes: result.optimizedBytes,
            width: result.width ?? rasterWidth,
            height: result.height ?? rasterHeight,
            originalWidth: result.originalWidth ?? rasterWidth,
            originalHeight: result.originalHeight ?? rasterHeight,
            optimized: result.transformed,
          };
        })();
    const entry: EncodedAsset = { ...built, size: built.dataUrl.length };
    setLruEntry(cache, key, entry, MERMAID_CACHE_LIMIT);
    return entry;
  })();
  inflight.set(key, request);
  try {
    return await request;
  } finally {
    inflight.delete(key);
  }
}

async function renderMermaids(app: App, content: string, preset: ImageOptimizationPreset): Promise<{ content: string; assets: string[]; mermaidData: Map<string, EncodedAsset> }> {
  const blocks = findMermaidBlocks(content);
  const mermaidData = new Map<string, EncodedAsset>();
  if (!blocks.length) return { content, assets: [], mermaidData };
  let markdown = "", cursor = 0;
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    const asset = await mermaidEncodedAsset(app, block, preset);
    const placeholder = `moliu-mermaid:${index}`;
    mermaidData.set(placeholder, asset);
    markdown += content.slice(cursor, block.start) + `${block.prefix}![Mermaid 图表](${placeholder})${block.full.endsWith("\n") ? "\n" : ""}`;
    cursor = block.end;
  }
  return { content: markdown + content.slice(cursor), assets: [], mermaidData };
}

function decodeLinkPath(source: string): string {
  const raw = source.split(/[?#]/)[0];
  try { return decodeURIComponent(raw); } catch { return raw; }
}

export async function prepareAssets(
  app: App,
  file: TFile,
  content: string,
  options: { imageOptimization?: ImageOptimizationPreset } = {},
): Promise<{ content: string; assets: string[]; images: ArticleImage[]; imageSources: Record<string, string> }> {
  // Default to "off" when omitted so callers/tests that don't specify a preset stay byte-exact.
  const preset: ImageOptimizationPreset = options.imageOptimization ?? "off";
  const rendered = await renderMermaids(app, content, preset);
  const images: ArticleImage[] = [];
  const imageSources: Record<string, string> = Object.create(null) as Record<string, string>;
  const loaded = new Map<string, Partial<ArticleImage>>();
  for (const ref of imageReferences(rendered.content)) {
    const mermaidAsset = rendered.mermaidData.get(ref.source);
    if (mermaidAsset) {
      const image: ArticleImage = {
        number: images.length + 1,
        label: ref.label || `图片 ${images.length + 1}`,
        source: mermaidAsset.dataUrl,
        kind: "embedded",
        dataUrl: mermaidAsset.dataUrl,
        originalBytes: mermaidAsset.originalBytes,
        optimizedBytes: mermaidAsset.optimizedBytes,
        width: mermaidAsset.width,
        height: mermaidAsset.height,
        originalWidth: mermaidAsset.originalWidth,
        originalHeight: mermaidAsset.originalHeight,
        optimized: mermaidAsset.optimized,
      };
      imageSources[ref.source] = mermaidAsset.dataUrl;
      images.push(image);
      continue;
    }
    const kind = imageLocation(ref.source);
    if (ref.wiki && kind === "local" && !/\.(?:png|jpe?g|gif|webp|svg|avif|bmp|tiff?)(?:#.*)?$/i.test(ref.source)) {
      const link = decodeLinkPath(ref.source);
      const target = app.metadataCache.getFirstLinkpathDest(link, file.path);
      if (!target || !imageKind(target.path)) continue;
    }
    const image: ArticleImage = {
      number: images.length + 1,
      label: ref.label || `图片 ${images.length + 1}`,
      source: ref.source,
      kind,
      wiki: ref.wiki,
      ...(ref.wiki ? { wikiTarget: decodeLinkPath(ref.source) } : {}),
    };
    const cached = loaded.get(ref.source);
    if (cached) Object.assign(image, cached);
    else {
      try {
        if (kind === "local") {
          const link = decodeLinkPath(ref.source);
          const target = app.metadataCache.getFirstLinkpathDest(link, file.path);
          if (!target) throw new Error("找不到本地图片，请检查路径或补传原图。");
          image.source = target.path;
          const asset = await localImageAsset(app, target, preset);
          if (!asset) throw new Error("暂不支持此图片格式，请转换为 PNG 或 JPEG。");
          image.dataUrl = asset.dataUrl;
          image.originalBytes = asset.originalBytes;
          image.optimizedBytes = asset.optimizedBytes;
          image.width = asset.width;
          image.height = asset.height;
          image.originalWidth = asset.originalWidth;
          image.originalHeight = asset.originalHeight;
          image.optimized = asset.optimized;
        } else if (kind === "embedded") {
          const decoded = decodeImageData(ref.source);
          const mime = imageMime(`image.${decoded.extension}`) || "image/png";
          const dims = readImageDimensions(decoded.bytes, mime);
          image.dataUrl = ref.source;
          image.originalBytes = decoded.bytes.byteLength;
          image.optimizedBytes = decoded.bytes.byteLength;
          image.width = dims?.width;
          image.height = dims?.height;
          image.originalWidth = dims?.width;
          image.originalHeight = dims?.height;
          image.optimized = false;
        } else if (kind === "temporary") throw new Error("临时图片地址无法导出或上传，请保存原图后补传。");
      } catch (error) { image.issue = error instanceof Error ? error.message : "图片读取失败，请重新选择。"; }
      loaded.set(ref.source, {
        source: image.source,
        dataUrl: image.dataUrl,
        issue: image.issue,
        originalBytes: image.originalBytes,
        optimizedBytes: image.optimizedBytes,
        width: image.width,
        height: image.height,
        originalWidth: image.originalWidth,
        originalHeight: image.originalHeight,
        optimized: image.optimized,
      });
    }
    if (image.dataUrl || image.issue || ref.wiki) imageSources[ref.source] = image.issue ? "" : image.dataUrl || ref.source;
    images.push(image);
  }
  return { content: rendered.content, assets: rendered.assets, images, imageSources };
}
