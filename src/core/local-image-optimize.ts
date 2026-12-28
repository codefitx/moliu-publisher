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
  inBody?: boolean;
  sharedNotePaths?: string[];
  otherCoverNotePaths?: string[];
  originalMime: string;
  targetMime: string;
  originalBytes: number;
  optimizedBytes: number;
  originalWidth?: number;
  originalHeight?: number;
  targetWidth?: number;
  targetHeight?: number;
  originalData?: Uint8Array;
  optimizedData: Uint8Array;
  sourceMtime?: number;
  sourceSize?: number;
  savedBytes: number;
  savedPercent: number;
}

export interface LocalImageFailedFile {
  path: string;
  name: string;
  reason: string;
}

export interface LocalImagePlan {
  items: LocalImagePlanItem[];
  skippedOptimalCount: number;
  skippedUnsupportedCount: number;
  failedFiles: LocalImageFailedFile[];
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

function stemOf(path: string): string {
  const name = path.split("/").pop() ?? path;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function isEscaped(content: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && content[i] === "\\"; i -= 1) backslashes += 1;
  return backslashes % 2 === 1;
}

export interface RewriteImageReferenceOptions {
  resolveLink?: (link: string) => string | null;
}

/**
 * Parses the balanced `[...]` alt-text portion of a Markdown image starting at `[`.
 * Returns the index immediately after the closing `]`, or -1 if malformed.
 */
function scanBalancedBrackets(content: string, start: number): number {
  let depth = 0;
  for (let i = start; i < content.length; i += 1) {
    const ch = content[i];
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "\n" && i + 1 < content.length && content[i + 1] === "\n") return -1;
    if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/**
 * Scans the destination inside `![alt](...)` starting right after `(`.
 * Supports `<angle wrapped>` paths, balanced parentheses like `chart(1).png`,
 * and optional quoted/parenthesized titles. Returns exact destination offsets
 * so alt text is NEVER modified.
 */
function scanInlineDestination(content: string, openParen: number): { start: number; end: number; closeParen: number } | null {
  let cursor = openParen + 1;
  while (cursor < content.length && (content[cursor] === " " || content[cursor] === "\t")) cursor += 1;
  if (cursor >= content.length) return null;

  let destStart = cursor;
  let destEnd = cursor;
  if (content[cursor] === "<") {
    destStart = cursor + 1;
    let i = destStart;
    while (i < content.length && content[i] !== ">" && content[i] !== "\n") {
      if (content[i] === "\\") i += 1;
      i += 1;
    }
    if (i >= content.length || content[i] !== ">") return null;
    destEnd = i;
    cursor = i + 1;
  } else {
    let parenDepth = 0;
    let i = cursor;
    while (i < content.length) {
      const ch = content[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === "\n" || ch === "\r" || ch === " " || ch === "\t") break;
      if (ch === "(") {
        parenDepth += 1;
        i += 1;
        continue;
      }
      if (ch === ")") {
        if (parenDepth === 0) break;
        parenDepth -= 1;
        i += 1;
        continue;
      }
      i += 1;
    }
    if (parenDepth !== 0) return null;
    destEnd = i;
    cursor = i;
  }

  if (destEnd <= destStart) return null;
  while (cursor < content.length && (content[cursor] === " " || content[cursor] === "\t")) cursor += 1;
  if (cursor < content.length && (content[cursor] === '"' || content[cursor] === "'" || content[cursor] === "(")) {
    const closeChar = content[cursor] === "(" ? ")" : content[cursor];
    cursor += 1;
    while (cursor < content.length && content[cursor] !== closeChar) {
      if (content[cursor] === "\\") cursor += 1;
      cursor += 1;
    }
    if (cursor >= content.length) return null;
    cursor += 1;
    while (cursor < content.length && (content[cursor] === " " || content[cursor] === "\t")) cursor += 1;
  }
  if (cursor >= content.length || content[cursor] !== ")") return null;
  return { start: destStart, end: destEnd, closeParen: cursor };
}

/**
 * Rewrites Markdown inline images, reference definitions, and Obsidian wiki embeds
 * pointing to `oldPath` so they point to `newPath`, preserving alt text, relative
 * prefixes, URL encoding, balanced parentheses, captions, and untouched code/frontmatter.
 */
export function rewriteImageReference(
  content: string,
  oldPath: string,
  newPath: string,
  options: RewriteImageReferenceOptions = {},
): string {
  if (oldPath === newPath) return content;
  const oldNorm = normalizeVaultPath(oldPath);
  const newNorm = normalizeVaultPath(newPath);
  const oldName = oldNorm.split("/").pop() ?? oldNorm;
  const newName = newNorm.split("/").pop() ?? newNorm;
  const oldStem = stemOf(oldName);
  const newStem = stemOf(newName);
  const oldNormLower = oldNorm.toLowerCase();
  const oldNameLower = oldName.toLowerCase();
  const oldStemLower = oldStem.toLowerCase();
  const oldDir = oldNorm.includes("/") ? oldNorm.slice(0, oldNorm.lastIndexOf("/") + 1) : "";
  const oldLastDir = oldDir.split("/").filter(Boolean).pop() ?? "";
  const ranges = findProtectedRanges(content);

  const mapPath = (rawTarget: string, isWiki: boolean, allowUnresolvedStem = isWiki): string | null => {
    if (!rawTarget || /^(?:https?:|data:|blob:)/i.test(rawTarget)) return null;
    const hashIdx = rawTarget.search(/[?#]/);
    const basePart = hashIdx >= 0 ? rawTarget.slice(0, hashIdx) : rawTarget;
    const suffix = hashIdx >= 0 ? rawTarget.slice(hashIdx) : "";
    const decoded = decodeLink(basePart);
    const decodedLower = decoded.toLowerCase();
    const wasEncoded = decoded !== basePart;

    let replaced: string | null = null;
    if (options.resolveLink) {
      const resolved = options.resolveLink(decoded);
      if (resolved !== null) {
        if (normalizeVaultPath(resolved).toLowerCase() !== oldNormLower) return null;
        if (normalizeVaultPath(decoded).toLowerCase() === oldNormLower) {
          replaced = newNorm;
        } else if (decodedLower === oldNameLower) {
          replaced = newName;
        } else if (decodedLower.endsWith(`/${oldNameLower}`)) {
          const rawPrefix = decoded.slice(0, decoded.length - oldName.length);
          replaced = `${rawPrefix}${newName}`;
        } else if (isWiki && (decodedLower === oldStemLower || decodedLower.endsWith(`/${oldStemLower}`))) {
          if (newStem.toLowerCase() === oldStemLower) return null;
          const rawPrefix = decoded.slice(0, decoded.length - oldStem.length);
          replaced = `${rawPrefix}${newName}`;
        }
      }
    }

    if (!replaced && !options.resolveLink) {
      if (normalizeVaultPath(decoded) === oldNorm) {
        replaced = newNorm;
      } else if (decoded === oldName) {
        replaced = newName;
      } else if (decoded.endsWith(`/${oldName}`)) {
        const rawPrefix = decoded.slice(0, decoded.length - oldName.length);
        const cleanPrefix = rawPrefix.replace(/^(?:\.\/)+/, "");
        if (
          !oldDir ||
          cleanPrefix.endsWith(oldDir) ||
          (oldLastDir && cleanPrefix.endsWith(`${oldLastDir}/`)) ||
          rawPrefix === "./" ||
          /^(?:\.\.\/)+$/.test(rawPrefix)
        ) {
          replaced = `${rawPrefix}${newName}`;
        }
      } else if (isWiki && allowUnresolvedStem && decoded === oldStem && newStem !== oldStem) {
        replaced = newName;
      }
    }

    if (!replaced) return null;
    const finalBase = wasEncoded
      ? replaced.split("/").map((seg) => encodeURIComponent(seg)).join("/")
      : replaced;
    return `${finalBase}${suffix}`;
  };

  const edits: { start: number; end: number; replacement: string }[] = [];

  // 1. Wiki embeds and links: ![[target|caption]] or [[target|caption]]
  const wikiPattern = /(!?)\[\[([^\]\n]+)\]\]/g;
  for (const match of content.matchAll(wikiPattern)) {
    const start = match.index;
    if (start === undefined || isEscaped(content, start) || isWithinRanges(start, ranges)) continue;
    const isEmbed = match[1] === "!";
    const inner = match[2];
    const pipe = inner.indexOf("|");
    const targetRaw = pipe >= 0 ? inner.slice(0, pipe) : inner;
    const leadingWs = targetRaw.length - targetRaw.trimStart().length;
    const trimmed = targetRaw.trim();
    if (!trimmed) continue;
    const nextTarget = mapPath(trimmed, true, isEmbed);
    if (nextTarget) {
      const targetStart = start + (isEmbed ? 3 : 2) + leadingWs;
      edits.push({ start: targetStart, end: targetStart + trimmed.length, replacement: nextTarget });
    }
  }

  // 2. Standard inline Markdown images and links: ![alt](dest) or [label](dest)
  const parenRanges: { start: number; end: number }[] = [];
  for (let i = 0; i < content.length - 3; i += 1) {
    if (content[i] !== "[") continue;
    const hasBang = i > 0 && content[i - 1] === "!" && !isEscaped(content, i - 1);
    const startIdx = hasBang ? i - 1 : i;
    if (parenRanges.some((r) => startIdx >= r.start && startIdx < r.end)) continue;
    if (hasBang ? isWithinRanges(i - 1, ranges) : (isEscaped(content, i) || isWithinRanges(i, ranges))) continue;
    const labelEnd = scanBalancedBrackets(content, i);
    if (labelEnd === -1) continue;
    // Skip true wiki syntax `[[...]]`, while allowing bracketed labels like `![[图1] 架构](a.png)`.
    if (content[i + 1] === "[" && content[labelEnd - 2] === "]" && !content.slice(i + 1, labelEnd - 2).includes("]")) {
      continue;
    }
    if (content[labelEnd] !== "(") continue;
    const dest = scanInlineDestination(content, labelEnd);
    if (!dest) continue;
    parenRanges.push({ start: labelEnd, end: dest.closeParen + 1 });
    const rawTarget = content.slice(dest.start, dest.end);
    const nextTarget = mapPath(rawTarget, false, false);
    if (nextTarget) {
      edits.push({ start: dest.start, end: dest.end, replacement: nextTarget });
    }
  }

  // 3. Markdown reference link definitions: [id]: <dest> or [id]: dest "title"
  let lineStart = 0;
  while (lineStart < content.length) {
    const nl = content.indexOf("\n", lineStart);
    const lineEnd = nl >= 0 ? nl : content.length;
    if (!isWithinRanges(lineStart, ranges)) {
      const line = content.slice(lineStart, lineEnd);
      const refMatch = /^ {0,3}\[[^\]\n]+\]:[ \t]*(?:<([^>\n]+)>|([^\s]+))/.exec(line);
      if (refMatch) {
        const isAngled = refMatch[1] !== undefined;
        const rawTarget = refMatch[1] ?? refMatch[2];
        const nextTarget = mapPath(rawTarget, false);
        if (nextTarget) {
          const colonIdx = line.indexOf("]:");
          const afterColon = colonIdx + 2;
          const relOffset = isAngled
            ? line.indexOf("<", afterColon) + 1
            : afterColon + (line.slice(afterColon).length - line.slice(afterColon).trimStart().length);
          const editStart = lineStart + relOffset;
          edits.push({ start: editStart, end: editStart + rawTarget.length, replacement: nextTarget });
        }
      }
    }
    lineStart = nl >= 0 ? nl + 1 : content.length;
  }

  // Apply non-overlapping edits from end to start so earlier offsets remain valid.
  edits.sort((a, b) => b.start - a.start || b.end - a.end);
  let out = content;
  let lastAppliedStart = Infinity;
  for (const edit of edits) {
    if (edit.end > lastAppliedStart) continue;
    out = out.slice(0, edit.start) + edit.replacement + out.slice(edit.end);
    lastAppliedStart = edit.start;
  }
  return out;
}

function hasValidExtensionlessWikiEmbed(
  content: string,
  oldPath: string,
  newPath: string,
  resolveLink?: (link: string) => string | null,
): boolean {
  const oldStemLower = stemOf(oldPath).toLowerCase();
  const newStemLower = stemOf(newPath).toLowerCase();
  if (oldStemLower !== newStemLower) return false;
  const oldNormLower = normalizeVaultPath(oldPath).toLowerCase();
  const ranges = findProtectedRanges(content);
  for (const match of content.matchAll(/(!?)\[\[([^\]\n]+)\]\]/g)) {
    const start = match.index;
    if (start === undefined || isEscaped(content, start) || isWithinRanges(start, ranges)) continue;
    const isEmbed = match[1] === "!";
    const rawTarget = match[2].split("|")[0].trim().split(/[?#]/)[0];
    const decoded = decodeLink(rawTarget);
    if (resolveLink) {
      const resolved = resolveLink(decoded);
      if (!resolved || normalizeVaultPath(resolved).toLowerCase() !== oldNormLower) continue;
    } else if (!isEmbed) {
      continue;
    }
    const decodedLower = decoded.toLowerCase();
    if (decodedLower === oldStemLower || decodedLower.endsWith(`/${oldStemLower}`)) return true;
  }
  return false;
}

function uniqueTargetPath(
  app: App,
  oldPath: string,
  targetExt: string,
  reservedPathsLower?: Set<string>,
  existingPathsLower?: Set<string>,
): string {
  const desired = normalizeVaultPath(replaceExtension(oldPath, targetExt));
  const oldNormLower = normalizeVaultPath(oldPath).toLowerCase();
  const exists = (candidate: string): boolean => {
    const lower = candidate.toLowerCase();
    const inVault = typeof app.vault.getAbstractFileByPath === "function"
      ? Boolean(app.vault.getAbstractFileByPath(candidate))
      : Boolean(app.vault.getFileByPath?.(candidate));
    return inVault || Boolean(existingPathsLower?.has(lower)) || Boolean(reservedPathsLower?.has(lower));
  };
  if (desired.toLowerCase() === oldNormLower && !reservedPathsLower?.has(desired.toLowerCase())) return desired;
  if (!exists(desired)) return desired;
  const dot = desired.lastIndexOf(".");
  const stem = dot >= 0 ? desired.slice(0, dot) : desired;
  const ext = dot >= 0 ? desired.slice(dot) : "";
  for (let i = 1; i < 100; i += 1) {
    const suffix = i === 1 ? "-opt" : `-opt-${i}`;
    const candidate = `${stem}${suffix}${ext}`;
    if (!exists(candidate)) return candidate;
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
  allDrafts?: Record<string, Pick<ArticleDraft, "coverPath">>,
): Promise<LocalImagePlan> {
  const effectivePreset: Exclude<ImageOptimizationPreset, "off"> = preset === "off" ? "wechat-hd" : preset;
  const profile = IMAGE_OPTIMIZATION_PROFILES[effectivePreset];
  const targets = new Map<string, { file: TFile; isCover: boolean; inBody: boolean }>();

  for (const ref of imageReferences(noteContent)) {
    if (imageLocation(ref.source) !== "local") continue;
    const link = decodeLink(ref.source);
    const target = app.metadataCache.getFirstLinkpathDest(link, noteFile.path);
    if (target instanceof TFile) {
      const existing = targets.get(target.path);
      if (existing) existing.inBody = true;
      else targets.set(target.path, { file: target, isCover: false, inBody: true });
    }
  }

  if (draft.coverPath) {
    const cover = app.vault.getFileByPath(draft.coverPath);
    if (cover instanceof TFile) {
      const existing = targets.get(cover.path);
      if (existing) existing.isCover = true;
      else targets.set(cover.path, { file: cover, isCover: true, inBody: false });
    }
  }

  const items: LocalImagePlanItem[] = [];
  const failedFiles: LocalImageFailedFile[] = [];
  const reservedPathsLower = new Set<string>();
  const existingPathsLower = new Set<string>();
  if (typeof app.vault.getFiles === "function") {
    for (const vaultFile of app.vault.getFiles()) {
      existingPathsLower.add(normalizeVaultPath(vaultFile.path).toLowerCase());
    }
  }
  let skippedOptimalCount = 0;
  let skippedUnsupportedCount = 0;

  const resolvedLinks = app.metadataCache?.resolvedLinks;

  for (const { file, isCover, inBody } of targets.values()) {
    const kind = imageKind(file.path);
    const mime = imageMime(file.path);
    if (kind !== "raster" || !mime) {
      skippedUnsupportedCount += 1;
      continue;
    }
    try {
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
      const targetPath = targetExt === oldExt
        ? file.path
        : uniqueTargetPath(app, file.path, targetExt, reservedPathsLower, existingPathsLower);
      reservedPathsLower.add(normalizeVaultPath(targetPath).toLowerCase());

      const sharedNotePaths: string[] = [];
      if (resolvedLinks) {
        for (const [sourcePath, links] of Object.entries(resolvedLinks)) {
          if (sourcePath === noteFile.path) continue;
          if (!links || !(links[file.path] > 0)) continue;
          const note = app.vault.getFileByPath(sourcePath);
          if (note instanceof TFile) sharedNotePaths.push(sourcePath);
        }
      }

      const otherCoverNotePaths: string[] = [];
      if (allDrafts) {
        for (const [draftNotePath, entry] of Object.entries(allDrafts)) {
          if (draftNotePath === noteFile.path) continue;
          if (entry?.coverPath === file.path) otherCoverNotePaths.push(draftNotePath);
        }
      }

      const stat = file.stat as Partial<TFile["stat"]> | undefined;
      items.push({
        file,
        oldPath: file.path,
        targetPath,
        isCover,
        inBody,
        sharedNotePaths,
        otherCoverNotePaths,
        originalMime: mime,
        targetMime: result.mime,
        originalBytes: result.originalBytes,
        optimizedBytes: result.optimizedBytes,
        originalWidth: result.originalWidth,
        originalHeight: result.originalHeight,
        targetWidth: result.width,
        targetHeight: result.height,
        optimizedData: result.bytes,
        ...(Number.isFinite(stat?.mtime) ? { sourceMtime: stat!.mtime } : {}),
        ...(Number.isFinite(stat?.size) ? { sourceSize: stat!.size } : {}),
        savedBytes,
        savedPercent,
      });
    } catch (error) {
      failedFiles.push({
        path: file.path,
        name: file.name,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    if (targets.size > 1 && typeof window !== "undefined") {
      await new Promise<void>((resolve) => { window.setTimeout(resolve, 0); });
    }
  }

  return { items, skippedOptimalCount, skippedUnsupportedCount, failedFiles };
}

export interface LocalImageApplyOptions {
  moveOriginalToTrash: boolean;
  onCoverPathChange?: (oldPath: string, newPath: string, affectedNotePaths?: string[], rollback?: boolean) => Promise<void>;
  onProgress?: (current: number, total: number, fileName: string) => void;
}

/**
 * Applies selected optimizations safely:
 * - Same-extension replacements keep original bytes in memory, restore on write failure,
 *   and re-bind cover paths for the active article and any other article sharing the cover.
 * - Extension-changing replacements create the new file FIRST, update active and shared
 *   note references (aborting and rolling back if any reference update fails or misses),
 *   update cover paths, and only then move the original file to trash.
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
    const hasCoverRef = item.isCover || (item.otherCoverNotePaths?.length ?? 0) > 0;
    try {
      const currentFile = typeof app.vault.getFileByPath === "function"
        ? app.vault.getFileByPath(item.oldPath)
        : item.file;
      if (typeof app.vault.getFileByPath === "function" && !currentFile && item.sourceMtime !== undefined) {
        throw new Error("原图已不存在，已跳过，请重新分析");
      }
      const targetFile = currentFile instanceof TFile ? currentFile : item.file;
      const currentStat = targetFile.stat as Partial<TFile["stat"]> | undefined;
      if (
        item.sourceMtime !== undefined &&
        Number.isFinite(currentStat?.mtime) &&
        (currentStat!.mtime !== item.sourceMtime ||
          (item.sourceSize !== undefined && Number.isFinite(currentStat?.size) && currentStat!.size !== item.sourceSize))
      ) {
        throw new Error("原图在分析后已被修改，已跳过，请重新分析");
      }
      if (item.targetPath === item.oldPath) {
        if (options.moveOriginalToTrash) {
          const origBuf = item.originalData
            ? new Uint8Array(item.originalData).buffer
            : typeof app.vault.readBinary === "function"
              ? await app.vault.readBinary(targetFile)
              : null;
          await app.fileManager.trashFile(targetFile);
          try {
            await app.vault.createBinary(item.oldPath, newBuf);
          } catch (createError) {
            let restored = false;
            if (origBuf) {
              try {
                await app.vault.createBinary(item.oldPath, origBuf);
                restored = true;
              } catch {
                restored = false;
              }
            }
            if (restored && hasCoverRef && options.onCoverPathChange) {
              await options.onCoverPathChange(item.oldPath, item.oldPath, item.otherCoverNotePaths, true).catch(() => undefined);
            }
            throw createError;
          }
          // Trashing fires Obsidian's vault delete event, which clears draft.coverPath;
          // re-bind the recreated cover path for the active and any other article sharing it.
          if (hasCoverRef && options.onCoverPathChange) {
            await options.onCoverPathChange(item.oldPath, item.oldPath, item.otherCoverNotePaths);
          }
        } else {
          await app.vault.modifyBinary(targetFile, newBuf);
        }
      } else {
        await app.vault.createBinary(item.targetPath, newBuf);
        const rewrittenBackups: { file: TFile; original: string }[] = [];
        let coverChanged = false;
        try {
          const targetNotes: TFile[] = [];
          if (item.inBody !== false) targetNotes.push(noteFile);
          for (const sharedPath of item.sharedNotePaths ?? []) {
            if (sharedPath === noteFile.path) continue;
            const sharedFile = app.vault.getFileByPath(sharedPath);
            if (sharedFile instanceof TFile) targetNotes.push(sharedFile);
          }

          for (const targetNote of targetNotes) {
            const resolveLink = typeof app.metadataCache?.getFirstLinkpathDest === "function"
              ? (link: string) => app.metadataCache.getFirstLinkpathDest(link, targetNote.path)?.path ?? null
              : undefined;
            let originalText = "";
            let nextText = "";
            await app.vault.process(targetNote, (text) => {
              originalText = text;
              nextText = rewriteImageReference(text, item.oldPath, item.targetPath, { resolveLink });
              return nextText;
            });
            if (nextText === originalText) {
              if (!hasValidExtensionlessWikiEmbed(originalText, item.oldPath, item.targetPath, resolveLink)) {
                throw new Error(`未能安全更新 ${targetNote.name} 中的引用链接，已保留原图`);
              }
            } else {
              rewrittenBackups.push({ file: targetNote, original: originalText });
            }
          }

          if (hasCoverRef && options.onCoverPathChange) {
            coverChanged = true;
            await options.onCoverPathChange(item.oldPath, item.targetPath, item.otherCoverNotePaths);
          }
          await app.fileManager.trashFile(targetFile);
        } catch (linkError) {
          if (coverChanged && hasCoverRef && options.onCoverPathChange) {
            await options.onCoverPathChange(item.targetPath, item.oldPath, item.otherCoverNotePaths, true).catch(() => undefined);
          }
          for (const backup of rewrittenBackups) {
            if (typeof app.vault.modify === "function") {
              await app.vault.modify(backup.file, backup.original).catch(() => undefined);
            } else {
              await app.vault.process(backup.file, () => backup.original).catch(() => undefined);
            }
          }
          const created = app.vault.getFileByPath(item.targetPath);
          if (created instanceof TFile) await app.fileManager.trashFile(created).catch(() => undefined);
          throw linkError;
        }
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
