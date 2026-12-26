import { TFile, type App } from "obsidian";
import type { ArticleDraft, ImageOptimizationPreset } from "../types";

function normalizeVaultPath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").replace(/\/{2,}/g, "/");
}
import { imageKind, imageMime } from "./media";
import { imageLocation } from "./image-handoff";
import { imageReferences } from "./markdown";
import { IMAGE_OPTIMIZATION_PROFILES, isAnimatedGif, optimizeImage } from "./image-optimize";
import { findProtectedRanges, isWithinRanges } from "./source";

export interface LocalImagePlanItem {
  file: TFile;
  oldPath: string;
  targetPath: string;
  isCover: boolean;
  originalMime: string;
  targetMime: string;
  originalBytes: number;
  optimizedBytes: number;
  originalWidth?: number;
  originalHeight?: number;
  targetWidth?: number;
  targetHeight?: number;
  originalData: Uint8Array;
  optimizedData: Uint8Array;
  savedBytes: number;
  savedPercent: number;
}

export interface LocalImagePlan {
  items: LocalImagePlanItem[];
  skippedOptimalCount: number;
  skippedUnsupportedCount: number;
}

export interface LocalImageApplyResult {
  applied: number;
  failed: number;
  totalBefore: number;
  totalAfter: number;
  errors: string[];
}

export const MIN_LOCAL_SAVED_BYTES = 10 * 1024;
export const MIN_LOCAL_SAVED_PERCENT = 5;

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function extensionForMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower === "image/jpeg" || lower === "image/jpg") return "jpg";
  if (lower === "image/png") return "png";
  if (lower === "image/webp") return "webp";
  if (lower === "image/gif") return "gif";
  return "png";
}

function mimeShortLabel(mime: string): string {
  const ext = extensionForMime(mime);
  return ext.toUpperCase();
}

export function formatMimeTransition(fromMime: string, toMime: string): string {
  const from = mimeShortLabel(fromMime);
  const to = mimeShortLabel(toMime);
  return from === to ? from : `${from} → ${to}`;
}

function replaceExtension(path: string, newExt: string): string {
  const slash = path.lastIndexOf("/");
  const dot = path.lastIndexOf(".");
  if (dot <= slash) return `${path}.${newExt}`;
  return `${path.slice(0, dot)}.${newExt}`;
}

function decodeLink(raw: string): string {
  const clean = raw.split(/[?#]/)[0];
  try { return decodeURIComponent(clean); } catch { return clean; }
}

/**
 * Rewrites Markdown image links and Obsidian wiki embeds pointing to `oldPath`
 * so they point to `newPath`, preserving relative prefixes, URL encoding, angle
 * brackets, captions, and untouched code blocks/frontmatter.
 */
export function rewriteImageReference(content: string, oldPath: string, newPath: string): string {
  if (oldPath === newPath) return content;
  const oldNorm = normalizeVaultPath(oldPath);
  const newNorm = normalizeVaultPath(newPath);
  const oldName = oldNorm.split("/").pop() ?? oldNorm;
  const newName = newNorm.split("/").pop() ?? newNorm;
  const ranges = findProtectedRanges(content);

  const mapPath = (rawTarget: string): string | null => {
    const hashIdx = rawTarget.search(/[?#]/);
    const basePart = hashIdx >= 0 ? rawTarget.slice(0, hashIdx) : rawTarget;
    const suffix = hashIdx >= 0 ? rawTarget.slice(hashIdx) : "";
    const decoded = decodeLink(basePart);
    const wasEncoded = decoded !== basePart;

    let replaced: string | null = null;
    if (normalizeVaultPath(decoded) === oldNorm) {
      replaced = newNorm;
    } else if (decoded === oldName) {
      replaced = newName;
    } else if (decoded.endsWith(`/${oldName}`)) {
      // Preserve relative path prefix (e.g. ./assets/old.png -> ./assets/new.jpg)
      const oldDir = oldNorm.includes("/") ? oldNorm.slice(0, oldNorm.lastIndexOf("/") + 1) : "";
      const oldLastDir = oldDir.split("/").filter(Boolean).pop() ?? "";
      const rawPrefix = decoded.slice(0, decoded.length - oldName.length);
      const cleanPrefix = rawPrefix.replace(/^(?:\.\/)+/, "");
      if (
        !oldDir ||
        cleanPrefix.endsWith(oldDir) ||
        (oldLastDir && cleanPrefix.endsWith(`${oldLastDir}/`)) ||
        rawPrefix === "./" ||
        rawPrefix.startsWith("../")
      ) {
        replaced = `${rawPrefix}${newName}`;
      }
    }
    if (!replaced) return null;
    const finalBase = wasEncoded
      ? replaced.split("/").map((seg) => encodeURIComponent(seg)).join("/")
      : replaced;
    return `${finalBase}${suffix}`;
  };

  let out = content;
  // Process matches in reverse order so earlier offsets stay valid.
  const edits: { start: number; end: number; replacement: string }[] = [];

  // Wiki embeds: ![[target]] or ![[target|caption]]
  const wikiPattern = /!\[\[([^\]\n]+)\]\]/g;
  for (const match of content.matchAll(wikiPattern)) {
    const start = match.index;
    if (start === undefined || isWithinRanges(start, ranges)) continue;
    const inner = match[1];
    const pipe = inner.indexOf("|");
    const target = pipe >= 0 ? inner.slice(0, pipe) : inner;
    const rest = pipe >= 0 ? inner.slice(pipe) : "";
    const nextTarget = mapPath(target.trim());
    if (nextTarget) {
      edits.push({ start, end: start + match[0].length, replacement: `![[${nextTarget}${rest}]]` });
    }
  }

  // Standard Markdown images: ![alt](<dest>) or ![alt](dest "title")
  const mdPattern = /!\[[^\]]*\]\(\s*(?:<([^>\n]+)>|([^)\s]+))(\s+["'][^"']*["'])?\s*\)/g;
  for (const match of content.matchAll(mdPattern)) {
    const start = match.index;
    if (start === undefined || isWithinRanges(start, ranges)) continue;
    const angled = match[1];
    const bare = match[2];
    const rawTarget = angled ?? bare;
    if (!rawTarget || /^(?:https?:|data:|blob:)/i.test(rawTarget)) continue;
    const nextTarget = mapPath(rawTarget);
    if (!nextTarget) continue;
    const full = match[0];
    const targetStartInMatch = full.indexOf(rawTarget);
    if (targetStartInMatch === -1) continue;
    const replaced = full.slice(0, targetStartInMatch) + nextTarget + full.slice(targetStartInMatch + rawTarget.length);
    edits.push({ start, end: start + full.length, replacement: replaced });
  }

  edits.sort((a, b) => b.start - a.start);
  for (const edit of edits) {
    out = out.slice(0, edit.start) + edit.replacement + out.slice(edit.end);
  }
  return out;
}

function uniqueTargetPath(app: App, oldPath: string, targetExt: string): string {
  const desired = normalizeVaultPath(replaceExtension(oldPath, targetExt));
  if (desired === normalizeVaultPath(oldPath)) return desired;
  if (!app.vault.getAbstractFileByPath(desired)) return desired;
  const dot = desired.lastIndexOf(".");
  const stem = dot >= 0 ? desired.slice(0, dot) : desired;
  const ext = dot >= 0 ? desired.slice(dot) : "";
  for (let i = 1; i < 100; i += 1) {
    const suffix = i === 1 ? "-opt" : `-opt-${i}`;
    const candidate = `${stem}${suffix}${ext}`;
    if (!app.vault.getAbstractFileByPath(candidate)) return candidate;
  }
  return `${stem}-${Date.now()}${ext}`;
}

/**
 * Analyzes local raster images referenced by the active article (and its cover)
 * without mutating any files, returning only items with meaningful savings.
 */
export async function planLocalImageOptimization(
  app: App,
  noteFile: TFile,
  noteContent: string,
  draft: Pick<ArticleDraft, "coverPath">,
  preset: ImageOptimizationPreset,
): Promise<LocalImagePlan> {
  const effectivePreset: Exclude<ImageOptimizationPreset, "off"> = preset === "off" ? "wechat-hd" : preset;
  const profile = IMAGE_OPTIMIZATION_PROFILES[effectivePreset];
  const targets = new Map<string, { file: TFile; isCover: boolean }>();

  for (const ref of imageReferences(noteContent)) {
    if (imageLocation(ref.source) !== "local") continue;
    const link = decodeLink(ref.source);
    const target = app.metadataCache.getFirstLinkpathDest(link, noteFile.path);
    if (target instanceof TFile && !targets.has(target.path)) {
      targets.set(target.path, { file: target, isCover: false });
    }
  }

  if (draft.coverPath) {
    const cover = app.vault.getFileByPath(draft.coverPath);
    if (cover instanceof TFile) {
      const existing = targets.get(cover.path);
      if (existing) existing.isCover = true;
      else targets.set(cover.path, { file: cover, isCover: true });
    }
  }

  const items: LocalImagePlanItem[] = [];
  let skippedOptimalCount = 0;
  let skippedUnsupportedCount = 0;

  for (const { file, isCover } of targets.values()) {
    const kind = imageKind(file.path);
    const mime = imageMime(file.path);
    if (kind !== "raster" || !mime) {
      skippedUnsupportedCount += 1;
      continue;
    }
    const rawBuffer = await app.vault.readBinary(file);
    const rawBytes = new Uint8Array(rawBuffer);
    if (mime === "image/gif" && isAnimatedGif(rawBytes)) {
      skippedUnsupportedCount += 1;
      continue;
    }
    const result = await optimizeImage(rawBytes, mime, {
      preset: effectivePreset,
      maxWidth: isCover ? Math.max(profile.maxWidth, 1800) : profile.maxWidth,
      allowAnimatedGif: true,
    });
    const savedBytes = result.originalBytes - result.optimizedBytes;
    const savedPercent = result.originalBytes > 0 ? Math.round((savedBytes / result.originalBytes) * 100) : 0;
    if (!result.transformed || savedBytes < MIN_LOCAL_SAVED_BYTES || savedPercent < MIN_LOCAL_SAVED_PERCENT) {
      skippedOptimalCount += 1;
      continue;
    }
    const targetExt = extensionForMime(result.mime);
    const oldExt = extensionForMime(mime);
    const targetPath = targetExt === oldExt ? file.path : uniqueTargetPath(app, file.path, targetExt);
    items.push({
      file,
      oldPath: file.path,
      targetPath,
      isCover,
      originalMime: mime,
      targetMime: result.mime,
      originalBytes: result.originalBytes,
      optimizedBytes: result.optimizedBytes,
      originalWidth: result.originalWidth,
      originalHeight: result.originalHeight,
      targetWidth: result.width,
      targetHeight: result.height,
      originalData: rawBytes,
      optimizedData: result.bytes,
      savedBytes,
      savedPercent,
    });
  }

  return { items, skippedOptimalCount, skippedUnsupportedCount };
}

export interface LocalImageApplyOptions {
  moveOriginalToTrash: boolean;
  onCoverPathChange?: (oldPath: string, newPath: string) => Promise<void>;
  onProgress?: (current: number, total: number, fileName: string) => void;
}

/**
 * Applies selected optimizations safely:
 * - Same-extension replacements keep original bytes in memory and restore on write failure.
 * - Extension-changing replacements create the new file FIRST, update note & cover references,
 *   and only then move the original file to trash (or delete if requested).
 */
export async function applyLocalImageOptimization(
  app: App,
  noteFile: TFile,
  items: LocalImagePlanItem[],
  options: LocalImageApplyOptions,
): Promise<LocalImageApplyResult> {
  let applied = 0;
  let failed = 0;
  let totalBefore = 0;
  let totalAfter = 0;
  const errors: string[] = [];

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    options.onProgress?.(i + 1, items.length, item.file.name);
    const newBuf = new Uint8Array(item.optimizedData).buffer;
    const origBuf = new Uint8Array(item.originalData).buffer;
    try {
      if (item.targetPath === item.oldPath) {
        if (options.moveOriginalToTrash) {
          await app.fileManager.trashFile(item.file);
          try {
            await app.vault.createBinary(item.oldPath, newBuf);
          } catch (createError) {
            await app.vault.createBinary(item.oldPath, origBuf).catch(() => undefined);
            throw createError;
          }
          // Trashing fires Obsidian's vault delete event, which clears draft.coverPath;
          // re-bind the recreated cover path so the article keeps its cover.
          if (item.isCover && options.onCoverPathChange) {
            await options.onCoverPathChange(item.oldPath, item.oldPath);
          }
        } else {
          await app.vault.modifyBinary(item.file, newBuf);
        }
      } else {
        await app.vault.createBinary(item.targetPath, newBuf);
        try {
          await app.vault.process(noteFile, (text) => rewriteImageReference(text, item.oldPath, item.targetPath));
          if (item.isCover && options.onCoverPathChange) {
            await options.onCoverPathChange(item.oldPath, item.targetPath);
          }
        } catch (linkError) {
          const created = app.vault.getFileByPath(item.targetPath);
          if (created instanceof TFile) await app.fileManager.trashFile(created).catch(() => undefined);
          throw linkError;
        }
        await app.fileManager.trashFile(item.file);
      }
      applied += 1;
      totalBefore += item.originalBytes;
      totalAfter += item.optimizedBytes;
    } catch (error) {
      failed += 1;
      errors.push(`${item.file.name}：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return { applied, failed, totalBefore, totalAfter, errors };
}
