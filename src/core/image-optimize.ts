import type { ImageOptimizationPreset } from "../types";
import { analyzeImagePixels, encodeQuantizedPng } from "./png-quantize";

export interface OptimizationProfile {
  maxWidth: number;
  maxHeight: number;
  skipBelowBytes: number;
  pngSkipBelowBytes: number;
  jpegQuality: number;
}

export interface ImageOptimizeOptions {
  preset?: ImageOptimizationPreset;
  maxBytes?: number;
  maxWidth?: number;
  allowAnimatedGif?: boolean;
  forceWechatFormat?: boolean;
  matteColor?: string;
}

export interface ImageOptimizeResult {
  bytes: Uint8Array;
  mime: string;
  transformed: boolean;
  width?: number;
  height?: number;
  originalWidth?: number;
  originalHeight?: number;
  originalBytes: number;
  optimizedBytes: number;
  skippedReason?: "off" | "optimal" | "animated-gif" | "unsupported-env" | "not-smaller";
}

export const IMAGE_OPTIMIZATION_PROFILES: Record<Exclude<ImageOptimizationPreset, "off">, OptimizationProfile> = {
  "wechat-hd": {
    maxWidth: 1440,
    maxHeight: 4096,
    skipBelowBytes: 750 * 1024,
    pngSkipBelowBytes: 200 * 1024,
    jpegQuality: 0.84,
  },
  compact: {
    maxWidth: 1080,
    maxHeight: 4096,
    skipBelowBytes: 350 * 1024,
    pngSkipBelowBytes: 120 * 1024,
    jpegQuality: 0.80,
  },
};

/** Returns true when `bytes` is an indexed PNG-8 (IHDR color type 3). */
export function isIndexedPng(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 26 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52 &&
    bytes[25] === 3
  );
}

function skipThresholdFor(profile: OptimizationProfile, sourceMime: string, bytes: Uint8Array): number {
  return sourceMime === "image/png" && !isIndexedPng(bytes)
    ? profile.pngSkipBelowBytes
    : profile.skipBelowBytes;
}

export function normalizeImageMime(mime: string): string {
  const lower = mime.toLowerCase().trim();
  return lower === "image/jpg" ? "image/jpeg" : lower;
}

/** Reads width/height directly from PNG, JPEG, GIF, or WebP headers without decoding pixels. */
export function readImageDimensions(bytes: Uint8Array, mime: string): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = normalizeImageMime(mime);
  if (type === "image/png" || (bytes.byteLength >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)) {
    if (bytes.byteLength < 24) return null;
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (type === "image/gif" || (bytes.byteLength >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46)) {
    if (bytes.byteLength < 10) return null;
    const width = view.getUint16(6, true);
    const height = view.getUint16(8, true);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (type === "image/jpeg" || (bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8)) {
    let offset = 2;
    let exifOrientation = 1;
    while (offset + 3 < bytes.byteLength) {
      if (bytes[offset] !== 0xff) break;
      while (offset < bytes.byteLength && bytes[offset] === 0xff) offset += 1;
      if (offset >= bytes.byteLength) break;
      const marker = bytes[offset++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
      if (offset + 1 >= bytes.byteLength) break;
      const segmentLength = view.getUint16(offset, false);
      if (segmentLength < 2 || offset + segmentLength > bytes.byteLength) break;
      if (marker === 0xe1 && exifOrientation === 1) {
        exifOrientation = readJpegExifOrientation(bytes, view, offset + 2, offset + segmentLength);
      }
      if ((marker === 0xc0 || marker === 0xc1 || marker === 0xc2) && segmentLength >= 7) {
        const height = view.getUint16(offset + 3, false);
        const width = view.getUint16(offset + 5, false);
        if (width <= 0 || height <= 0) return null;
        return exifOrientation >= 5 && exifOrientation <= 8 ? { width: height, height: width } : { width, height };
      }
      offset += segmentLength;
    }
    return null;
  }
  if (type === "image/webp" && bytes.byteLength >= 25 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") {
    const chunk = ascii(bytes, 12, 4);
    if (chunk === "VP8X" && bytes.byteLength >= 30) {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (chunk === "VP8 " && bytes.byteLength >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      const width = view.getUint16(26, true) & 0x3fff;
      const height = view.getUint16(28, true) & 0x3fff;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (chunk === "VP8L" && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >>> 14) & 0x3fff) + 1;
      return width > 0 && height > 0 ? { width, height } : null;
    }
  }
  return null;
}

/** Detects multi-frame GIF animations without fully decoding frames. */
export function isAnimatedGif(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 14) return false;
  const header = ascii(bytes, 0, 6);
  if (header !== "GIF87a" && header !== "GIF89a") return false;
  let offset = 10;
  const packed = bytes[offset++];
  offset += 2; // background color index + pixel aspect ratio
  if (packed & 0x80) {
    offset += 3 * (1 << ((packed & 0x07) + 1));
  }
  let frames = 0;
  while (offset < bytes.byteLength) {
    const introducer = bytes[offset++];
    if (introducer === 0x3b) break; // trailer
    if (introducer === 0x2c) {
      frames += 1;
      if (frames >= 2) return true;
      if (offset + 9 > bytes.byteLength) break;
      const imgPacked = bytes[offset + 8];
      offset += 9;
      if (imgPacked & 0x80) {
        offset += 3 * (1 << ((imgPacked & 0x07) + 1));
      }
      if (offset >= bytes.byteLength) break;
      offset += 1; // LZW minimum code size
      offset = skipGifSubBlocks(bytes, offset);
      continue;
    }
    if (introducer === 0x21) {
      if (offset >= bytes.byteLength) break;
      offset += 1; // extension label
      offset = skipGifSubBlocks(bytes, offset);
      continue;
    }
    break;
  }
  return false;
}

function skipGifSubBlocks(bytes: Uint8Array, offset: number): number {
  let cursor = offset;
  while (cursor < bytes.byteLength) {
    const size = bytes[cursor++];
    if (size === 0) return cursor;
    cursor += size;
  }
  return bytes.byteLength;
}

function readJpegExifOrientation(bytes: Uint8Array, view: DataView, segStart: number, segEnd: number): number {
  if (segEnd - segStart < 14 || ascii(bytes, segStart, 6) !== "Exif\0\0") return 1;
  const tiff = segStart + 6;
  const byteOrder = ascii(bytes, tiff, 2);
  const little = byteOrder === "II" ? true : byteOrder === "MM" ? false : null;
  if (little === null || view.getUint16(tiff + 2, little) !== 42) return 1;
  const ifdOffset = view.getUint32(tiff + 4, little);
  const ifd = tiff + ifdOffset;
  if (ifd < tiff || ifd + 2 > segEnd) return 1;
  const entryCount = view.getUint16(ifd, little);
  for (let i = 0; i < entryCount; i += 1) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > segEnd) break;
    if (
      view.getUint16(entry, little) === 0x0112
      && view.getUint16(entry + 2, little) === 3
      && view.getUint32(entry + 4, little) === 1
    ) {
      const orientation = view.getUint16(entry + 8, little);
      return orientation >= 1 && orientation <= 8 ? orientation : 1;
    }
  }
  return 1;
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(bytes[start + i]);
  return out;
}

interface Candidate {
  bytes: Uint8Array;
  mime: string;
  width: number;
  height: number;
}

/**
 * Unified content-aware image optimizer:
 * - Passes through already-optimal PNG/JPEG files with zero generation loss.
 * - Preserves animated GIFs unless a WeChat-compatible static format is required.
 * - Routes UI screenshots, diagrams, and transparent PNGs to indexed PNG-8 quantization.
 * - Routes photos and oversized non-graphic images to high-quality resized JPEG.
 * - Guarantees strict monotonic size when the source format is already acceptable.
 */
export async function optimizeImage(bytes: Uint8Array, mime: string, options: ImageOptimizeOptions = {}): Promise<ImageOptimizeResult> {
  const sourceMime = normalizeImageMime(mime);
  const preset: ImageOptimizationPreset = options.preset ?? "wechat-hd";
  const maxBytes = options.maxBytes;
  const forceWechat = Boolean(options.forceWechatFormat);
  const allowAnimated = options.allowAnimatedGif !== false && !forceWechat;
  const isWechatFormat = sourceMime === "image/png" || sourceMime === "image/jpeg";
  const headerDims = readImageDimensions(bytes, sourceMime);

  const unchanged = (reason: ImageOptimizeResult["skippedReason"], width?: number, height?: number): ImageOptimizeResult => ({
    bytes,
    mime: sourceMime,
    transformed: false,
    width: width ?? headerDims?.width,
    height: height ?? headerDims?.height,
    originalWidth: width ?? headerDims?.width,
    originalHeight: height ?? headerDims?.height,
    originalBytes: bytes.byteLength,
    optimizedBytes: bytes.byteLength,
    skippedReason: reason,
  });

  if (sourceMime === "image/gif" && allowAnimated && isAnimatedGif(bytes)) {
    return unchanged("animated-gif");
  }

  const exceedsLimit = maxBytes !== undefined && bytes.byteLength >= maxBytes;

  if (preset === "off") {
    if ((!forceWechat || isWechatFormat) && !exceedsLimit) {
      return unchanged("off");
    }
  } else {
    const profile = IMAGE_OPTIMIZATION_PROFILES[preset];
    const effectiveMaxWidth = options.maxWidth ?? profile.maxWidth;
    const withinDims = Boolean(headerDims && headerDims.width <= effectiveMaxWidth && headerDims.height <= profile.maxHeight);
    if (isWechatFormat && withinDims && bytes.byteLength < skipThresholdFor(profile, sourceMime, bytes) && !exceedsLimit) {
      return unchanged("optimal");
    }
  }

  const limitLabel = maxBytes === undefined
    ? "目标上限"
    : maxBytes >= 1024 * 1024
      ? `${Math.round(maxBytes / (1024 * 1024))} MB`
      : `${Math.round(maxBytes / 1024)} KB`;
  if (typeof createImageBitmap !== "function") {
    if ((forceWechat && !isWechatFormat) || exceedsLimit) {
      throw new Error(`当前环境无法转换图片，请把图片另存为小于 ${limitLabel} 的 PNG 或 JPEG。`);
    }
    return unchanged("unsupported-env");
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes).buffer], { type: sourceMime }));
  } catch (error) {
    throw new Error(`图片无法解码：${error instanceof Error ? error.message : String(error)}`);
  }

  let canvas: HTMLCanvasElement | null = null;
  try {
    if (!bitmap.width || !bitmap.height) throw new Error("图片尺寸无效。");
    const profile = preset === "off" ? null : IMAGE_OPTIMIZATION_PROFILES[preset];
    const effectiveMaxWidth = options.maxWidth ?? profile?.maxWidth ?? 4096;
    const effectiveMaxHeight = profile?.maxHeight ?? 4096;

    if (
      profile &&
      isWechatFormat &&
      bitmap.width <= effectiveMaxWidth &&
      bitmap.height <= effectiveMaxHeight &&
      bytes.byteLength < skipThresholdFor(profile, sourceMime, bytes) &&
      !exceedsLimit
    ) {
      return unchanged("optimal", bitmap.width, bitmap.height);
    }

    canvas = createEl("canvas");
    const targetCanvas = canvas;
    const context = targetCanvas.getContext("2d");
    if (!context) throw new Error("当前环境无法处理图片。");

    const baseScale = Math.min(1, effectiveMaxWidth / bitmap.width, effectiveMaxHeight / bitmap.height);
    const targetW = Math.max(1, Math.round(bitmap.width * baseScale));
    const targetH = Math.max(1, Math.round(bitmap.height * baseScale));

    // Legacy strict-limit path when preset === "off" (preserves predictable fallback).
    if (!profile) {
      const legacyMaxWidth = options.maxWidth ?? 4096;
      const legacyScale = Math.min(1, legacyMaxWidth / bitmap.width, 4096 / bitmap.height);
      const formats = sourceMime === "image/jpeg" ? ["image/jpeg"] : ["image/png", "image/jpeg"];
      for (const format of formats) {
        const scales = format === "image/png" ? [1, 0.8, 0.6, 0.45] : [1, 0.85, 0.7, 0.55, 0.4, 0.25, 0.15];
        for (const scale of scales) {
          const w = Math.max(1, Math.round(bitmap.width * legacyScale * scale));
          const h = Math.max(1, Math.round(bitmap.height * legacyScale * scale));
          drawResized(bitmap, targetCanvas, context, w, h, format === "image/jpeg" ? (options.matteColor || "#ffffff") : false);
          const qualities = format === "image/jpeg" ? [0.82, 0.68] : [undefined];
          for (const quality of qualities) {
            const blob = await canvasBlob(targetCanvas, format, quality);
            if (!blob || !blob.size) continue;
            if (maxBytes === undefined || blob.size < maxBytes) {
              const out = new Uint8Array(await blob.arrayBuffer());
              return {
                bytes: out,
                mime: format,
                transformed: true,
                width: w,
                height: h,
                originalWidth: bitmap.width,
                originalHeight: bitmap.height,
                originalBytes: bytes.byteLength,
                optimizedBytes: out.byteLength,
              };
            }
          }
        }
      }
      throw new Error(`图片转换后仍超过 ${limitLabel}，请缩小尺寸或降低分辨率后重试。`);
    }

    // Content-aware path ("wechat-hd" / "compact").
    let pixels: Uint8ClampedArray | null = null;
    let analysis: ReturnType<typeof analyzeImagePixels> | null = null;
    let preferPng = false;
    if (sourceMime !== "image/jpeg") {
      drawResized(bitmap, targetCanvas, context, targetW, targetH, false);
      pixels = readPixels(context, targetW, targetH);
      analysis = pixels ? analyzeImagePixels(pixels, targetW, targetH) : null;
      preferPng = Boolean(analysis ? (analysis.hasAlpha || analysis.isGraphic) : true);
    }

    const fitsLimit = (candidate: Candidate): boolean => maxBytes === undefined || candidate.bytes.byteLength < maxBytes;
    const pickSmaller = (a: Candidate | null, b: Candidate | null): Candidate | null => {
      if (!a) return b;
      if (!b) return a;
      return b.bytes.byteLength < a.bytes.byteLength ? b : a;
    };

    const encodePngAt = async (
      w: number,
      h: number,
      maxColors = 256,
      preRenderedRgba?: Uint8ClampedArray | null,
    ): Promise<Candidate | null> => {
      if (preRenderedRgba === undefined) {
        drawResized(bitmap, targetCanvas, context, w, h, false);
      }
      let best: Candidate | null = null;
      const rgba = preRenderedRgba !== undefined ? preRenderedRgba : readPixels(context, w, h);
      if (rgba) {
        try {
          const quantized = encodeQuantizedPng(rgba, w, h, maxColors);
          const candidate: Candidate = { bytes: quantized, mime: "image/png", width: w, height: h };
          best = pickSmaller(best, candidate);
          if (
            fitsLimit(candidate) &&
            (analysis?.exactColors != null || quantized.byteLength < bytes.byteLength || sourceMime !== "image/png")
          ) {
            return candidate;
          }
        } catch {
          // Fall back to canvas PNG encoding below.
        }
      }
      const pngBlob = await canvasBlob(targetCanvas, "image/png");
      if (pngBlob && pngBlob.size > 0) {
        best = pickSmaller(best, { bytes: new Uint8Array(await pngBlob.arrayBuffer()), mime: "image/png", width: w, height: h });
      }
      return best;
    };

    const encodeJpegAt = async (w: number, h: number, qualities: number[]): Promise<Candidate | null> => {
      drawResized(bitmap, targetCanvas, context, w, h, options.matteColor || "#ffffff");
      for (const quality of qualities) {
        const blob = await canvasBlob(targetCanvas, "image/jpeg", quality);
        if (!blob || !blob.size) continue;
        const candidate: Candidate = { bytes: new Uint8Array(await blob.arrayBuffer()), mime: "image/jpeg", width: w, height: h };
        if (fitsLimit(candidate)) return candidate;
      }
      return null;
    };

    let best: Candidate | null = null;

    if (preferPng) {
      best = await encodePngAt(targetW, targetH, 256, pixels);
      let fullResJpeg: Candidate | null = null;
      // Guard against misclassified opaque photo-PNGs (including when maxBytes is exceeded).
      if (best && !analysis?.hasAlpha && (best.bytes.byteLength > 900 * 1024 || !fitsLimit(best))) {
        fullResJpeg = await encodeJpegAt(targetW, targetH, [profile.jpegQuality]);
        if (fullResJpeg && fitsLimit(fullResJpeg) && fullResJpeg.bytes.byteLength < best.bytes.byteLength * 0.55) {
          best = fullResJpeg;
        }
      }
      if (best && !fitsLimit(best)) {
        best = null;
        // Try smaller PNG scales (and 128 colors for alpha PNGs) before falling back to white-matted JPEG.
        const pngScales = analysis?.hasAlpha ? [0.85, 0.7, 0.55, 0.4] : [0.85, 0.7];
        for (const scale of pngScales) {
          const w = Math.max(1, Math.round(targetW * scale));
          const h = Math.max(1, Math.round(targetH * scale));
          const maxColors = analysis?.hasAlpha && scale <= 0.55 ? 128 : 256;
          const candidate = await encodePngAt(w, h, maxColors);
          if (candidate && fitsLimit(candidate)) {
            best = candidate;
            break;
          }
        }
      }
      if (!best) {
        if (fullResJpeg && fitsLimit(fullResJpeg)) {
          best = fullResJpeg;
        } else {
          for (const scale of [1, 0.85, 0.7, 0.55, 0.4, 0.25, 0.15]) {
            const w = Math.max(1, Math.round(targetW * scale));
            const h = Math.max(1, Math.round(targetH * scale));
            const candidate = await encodeJpegAt(w, h, [profile.jpegQuality, 0.68]);
            if (candidate) {
              best = candidate;
              break;
            }
          }
        }
      }
    } else {
      const qualities = [profile.jpegQuality, 0.72, 0.62];
      for (const scale of [1, 0.85, 0.7, 0.55, 0.4, 0.25, 0.15]) {
        const w = Math.max(1, Math.round(targetW * scale));
        const h = Math.max(1, Math.round(targetH * scale));
        const candidate = await encodeJpegAt(w, h, scale === 1 ? qualities : [profile.jpegQuality, 0.68]);
        if (candidate) {
          best = candidate;
          break;
        }
      }
    }

    if (!best || !fitsLimit(best)) {
      throw new Error(`图片转换后仍超过 ${limitLabel}，请缩小尺寸或降低分辨率后重试。`);
    }

    // Strict monotonic guard: never return a larger file when the source is already valid.
    if (isWechatFormat && !exceedsLimit && best.bytes.byteLength >= bytes.byteLength) {
      return unchanged("not-smaller", bitmap.width, bitmap.height);
    }

    return {
      bytes: best.bytes,
      mime: best.mime,
      transformed: true,
      width: best.width,
      height: best.height,
      originalWidth: bitmap.width,
      originalHeight: bitmap.height,
      originalBytes: bytes.byteLength,
      optimizedBytes: best.bytes.byteLength,
    };
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    bitmap.close();
  }
}

function readPixels(context: CanvasRenderingContext2D, width: number, height: number): Uint8ClampedArray | null {
  if (typeof context.getImageData !== "function") return null;
  try {
    return context.getImageData(0, 0, width, height).data;
  } catch {
    return null;
  }
}

/** Halves iteratively when downscaling > 2x so small text in Retina screenshots stays crisp. */
function drawResized(
  bitmap: ImageBitmap,
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  targetW: number,
  targetH: number,
  matteColor: string | false,
): void {
  let source: CanvasImageSource = bitmap;
  let srcW = bitmap.width;
  let srcH = bitmap.height;

  const intermediates: HTMLCanvasElement[] = [];
  try {
    while (srcW > targetW * 2 || srcH > targetH * 2) {
      const nextW = Math.max(targetW, Math.round(srcW / 2));
      const nextH = Math.max(targetH, Math.round(srcH / 2));
      const stepCanvas = createEl("canvas");
      const stepCtx = stepCanvas.getContext("2d");
      if (!stepCtx) break;
      intermediates.push(stepCanvas);
      stepCanvas.width = nextW;
      stepCanvas.height = nextH;
      stepCtx.imageSmoothingEnabled = true;
      stepCtx.imageSmoothingQuality = "high";
      stepCtx.drawImage(source, 0, 0, nextW, nextH);
      source = stepCanvas;
      srcW = nextW;
      srcH = nextH;
    }

    canvas.width = targetW;
    canvas.height = targetH;
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    if (matteColor) {
      context.fillStyle = matteColor;
      context.fillRect(0, 0, targetW, targetH);
    } else {
      context.clearRect(0, 0, targetW, targetH);
    }
    context.drawImage(source, 0, 0, targetW, targetH);
  } finally {
    for (const temp of intermediates) {
      temp.width = 0;
      temp.height = 0;
    }
  }
}

function canvasBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(resolve, mime, quality);
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
