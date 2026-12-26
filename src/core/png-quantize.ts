import { zlibSync } from "fflate";

export interface PixelAnalysis {
  hasAlpha: boolean;
  exactColors: number | null;
  flatRatio: number;
  isGraphic: boolean;
}

interface ColorBucket {
  count: number;
  rSum: number;
  gSum: number;
  bSum: number;
  aSum: number;
  rMin: number;
  rMax: number;
  gMin: number;
  gMax: number;
  bMin: number;
  bMax: number;
  aMin: number;
  aMax: number;
}

interface ColorBox {
  buckets: ColorBucket[];
  count: number;
  rSpan: number;
  gSpan: number;
  bSpan: number;
  aSpan: number;
  score: number;
}

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

/** Inspects RGBA pixels to decide whether palette PNG or JPEG suits the image better. */
export function analyzeImagePixels(rgba: Uint8ClampedArray, width: number, height: number): PixelAnalysis {
  const totalPixels = width * height;
  if (totalPixels <= 0 || rgba.length < totalPixels * 4) {
    return { hasAlpha: false, exactColors: 0, flatRatio: 1, isGraphic: true };
  }
  const colorSet = new Set<number>();
  let overflow = false;
  let hasAlpha = false;

  // Scan alpha and up to 256 exact colors (fast early-exit on color overflow for photos).
  // Use a checkerboard pattern on large images so even-width images never skip odd columns.
  const sampledAll = totalPixels <= 250_000;
  if (sampledAll) {
    for (let p = 0; p < totalPixels; p += 1) {
      const i = p * 4;
      const a = rgba[i + 3];
      if (a < 250) hasAlpha = true;
      if (!overflow) {
        const key = (((rgba[i] << 24) | (rgba[i + 1] << 16) | (rgba[i + 2] << 8) | a) >>> 0);
        colorSet.add(key);
        if (colorSet.size > 256) overflow = true;
      }
      if (overflow && hasAlpha) break;
    }
  } else {
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = y & 1; x < width; x += 2) {
        const i = (row + x) * 4;
        const a = rgba[i + 3];
        if (a < 250) hasAlpha = true;
        if (!overflow) {
          const key = (((rgba[i] << 24) | (rgba[i + 1] << 16) | (rgba[i + 2] << 8) | a) >>> 0);
          colorSet.add(key);
          if (colorSet.size > 256) overflow = true;
        }
        if (overflow && hasAlpha) break;
      }
      if (overflow && hasAlpha) break;
    }
  }

  // Sample up to ~60,000 horizontal neighbor pairs to measure flat UI / text area ratio.
  const maxSamples = 60_000;
  let sampleStep = Math.max(1, Math.floor(totalPixels / maxSamples));
  if (width > 1 && sampleStep > 1 && width % sampleStep === 0) {
    sampleStep += 1;
  }
  let sampled = 0;
  let flat = 0;
  for (let p = 0; p < totalPixels; p += sampleStep) {
    const x = p % width;
    if (x + 1 >= width) continue;
    const i = p * 4;
    const diff =
      Math.abs(rgba[i] - rgba[i + 4]) +
      Math.abs(rgba[i + 1] - rgba[i + 5]) +
      Math.abs(rgba[i + 2] - rgba[i + 6]) +
      Math.abs(rgba[i + 3] - rgba[i + 7]);
    sampled += 1;
    if (diff <= 12) flat += 1;
  }
  const flatRatio = sampled > 0 ? flat / sampled : 1;
  const exactColors = sampledAll && !overflow ? colorSet.size : null;
  return {
    hasAlpha,
    exactColors,
    flatRatio,
    isGraphic: !overflow || flatRatio >= 0.52,
  };
}

function alphaBin(a: number): number {
  if (a === 0) return 0;
  if (a === 255) return 17;
  return 1 + ((a - 1) >> 4); // 1..16 for 1..254
}

function bucketKey(r: number, g: number, b: number, a: number): number {
  // 6-bit RGB (step 4 separates #f8f8f8 from #ffffff) + 5-bit isolated alpha bins
  return ((r >> 2) << 17) | ((g >> 2) << 11) | ((b >> 2) << 5) | alphaBin(a);
}

function sortPaletteByAlphaAndLuminance(palette: [number, number, number, number][]): [number, number, number, number][] {
  return [...palette].sort((left, right) => {
    const leftOpaque = left[3] === 255 ? 1 : 0;
    const rightOpaque = right[3] === 255 ? 1 : 0;
    if (leftOpaque !== rightOpaque) return leftOpaque - rightOpaque;
    if (left[3] !== right[3]) return left[3] - right[3];
    const leftLum = left[0] * 299 + left[1] * 587 + left[2] * 114;
    const rightLum = right[0] * 299 + right[1] * 587 + right[2] * 114;
    return leftLum - rightLum;
  });
}

/**
 * Encodes an RGBA buffer as an indexed PNG-8 (256-color palette max) using
 * exact lossless mapping when <= maxColors unique colors exist, otherwise
 * weighted median-cut quantization without noisy dithering so text stays crisp.
 */
export function encodeQuantizedPng(rgba: Uint8ClampedArray, width: number, height: number, maxColors = 256): Uint8Array {
  const totalPixels = width * height;
  if (width <= 0 || height <= 0 || rgba.length < totalPixels * 4) {
    throw new Error("无效的图片像素缓冲区。");
  }
  const clampedMax = Math.max(2, Math.min(256, Math.round(maxColors)));

  // Fast exact lossless path when the image already fits within the palette.
  const exactMap = new Map<number, number>();
  const exactPalette: [number, number, number, number][] = [];
  let exactFits = true;
  for (let p = 0; p < totalPixels; p += 1) {
    const i = p * 4;
    const a = rgba[i + 3];
    const r = a === 0 ? 0 : rgba[i];
    const g = a === 0 ? 0 : rgba[i + 1];
    const b = a === 0 ? 0 : rgba[i + 2];
    const key = (((r << 24) | (g << 16) | (b << 8) | a) >>> 0);
    if (!exactMap.has(key)) {
      if (exactPalette.length >= clampedMax) {
        exactFits = false;
        break;
      }
      exactMap.set(key, exactPalette.length);
      exactPalette.push([r, g, b, a]);
    }
  }

  const indices = new Uint8Array(totalPixels);
  let palette: [number, number, number, number][];

  if (exactFits) {
    palette = sortPaletteByAlphaAndLuminance(exactPalette);
    const sortedMap = new Map<number, number>();
    for (let idx = 0; idx < palette.length; idx += 1) {
      const [r, g, b, a] = palette[idx];
      const key = (((r << 24) | (g << 16) | (b << 8) | a) >>> 0);
      sortedMap.set(key, idx);
    }
    for (let p = 0; p < totalPixels; p += 1) {
      const i = p * 4;
      const a = rgba[i + 3];
      const r = a === 0 ? 0 : rgba[i];
      const g = a === 0 ? 0 : rgba[i + 1];
      const b = a === 0 ? 0 : rgba[i + 2];
      const key = (((r << 24) | (g << 16) | (b << 8) | a) >>> 0);
      indices[p] = sortedMap.get(key) ?? 0;
    }
  } else {
    const bucketsMap = new Map<number, ColorBucket>();
    for (let p = 0; p < totalPixels; p += 1) {
      const i = p * 4;
      const a = rgba[i + 3];
      const r = a === 0 ? 0 : rgba[i];
      const g = a === 0 ? 0 : rgba[i + 1];
      const b = a === 0 ? 0 : rgba[i + 2];
      const key = bucketKey(r, g, b, a);
      const bucket = bucketsMap.get(key);
      if (bucket) {
        bucket.count += 1;
        bucket.rSum += r;
        bucket.gSum += g;
        bucket.bSum += b;
        bucket.aSum += a;
        if (r < bucket.rMin) bucket.rMin = r;
        if (r > bucket.rMax) bucket.rMax = r;
        if (g < bucket.gMin) bucket.gMin = g;
        if (g > bucket.gMax) bucket.gMax = g;
        if (b < bucket.bMin) bucket.bMin = b;
        if (b > bucket.bMax) bucket.bMax = b;
        if (a < bucket.aMin) bucket.aMin = a;
        if (a > bucket.aMax) bucket.aMax = a;
      } else {
        bucketsMap.set(key, {
          count: 1,
          rSum: r, gSum: g, bSum: b, aSum: a,
          rMin: r, rMax: r, gMin: g, gMax: g, bMin: b, bMax: b, aMin: a, aMax: a,
        });
      }
    }

    const boxes: ColorBox[] = [makeBox([...bucketsMap.values()])];
    while (boxes.length < clampedMax) {
      let bestIndex = -1;
      let bestScore = -1;
      for (let i = 0; i < boxes.length; i += 1) {
        const box = boxes[i];
        if (box.buckets.length <= 1) continue;
        if (box.score > bestScore) {
          bestScore = box.score;
          bestIndex = i;
        }
      }
      if (bestIndex === -1 || bestScore <= 0) break;
      const [first, second] = splitBox(boxes[bestIndex]);
      if (!second) break;
      boxes[bestIndex] = first;
      boxes.push(second);
    }

    const rawPalette: [number, number, number, number][] = boxes.map((box) => {
      let rSum = 0, gSum = 0, bSum = 0, aSum = 0, total = 0;
      for (const bucket of box.buckets) {
        rSum += bucket.rSum;
        gSum += bucket.gSum;
        bSum += bucket.bSum;
        aSum += bucket.aSum;
        total += bucket.count;
      }
      if (!total) return [0, 0, 0, 255];
      const a = Math.round(aSum / total);
      if (a === 0) return [0, 0, 0, 0];
      return [Math.round(rSum / total), Math.round(gSum / total), Math.round(bSum / total), a];
    });
    palette = sortPaletteByAlphaAndLuminance(rawPalette);

    // Precompute palette mapping from each bucket's weighted mean color (no scanline bias).
    const bucketToPalette = new Map<number, number>();
    for (const [key, bucket] of bucketsMap) {
      const a = Math.round(bucket.aSum / bucket.count);
      const r = a === 0 ? 0 : Math.round(bucket.rSum / bucket.count);
      const g = a === 0 ? 0 : Math.round(bucket.gSum / bucket.count);
      const b = a === 0 ? 0 : Math.round(bucket.bSum / bucket.count);
      bucketToPalette.set(key, nearestPaletteIndex(palette, r, g, b, a));
    }

    for (let p = 0; p < totalPixels; p += 1) {
      const i = p * 4;
      const a = rgba[i + 3];
      const r = a === 0 ? 0 : rgba[i];
      const g = a === 0 ? 0 : rgba[i + 1];
      const b = a === 0 ? 0 : rgba[i + 2];
      indices[p] = bucketToPalette.get(bucketKey(r, g, b, a)) ?? 0;
    }
  }

  return buildIndexedPng(width, height, palette, indices);
}

function makeBox(buckets: ColorBucket[]): ColorBox {
  let count = 0;
  let rMin = 255, rMax = 0, gMin = 255, gMax = 0, bMin = 255, bMax = 0, aMin = 255, aMax = 0;
  for (const b of buckets) {
    count += b.count;
    if (b.rMin < rMin) rMin = b.rMin;
    if (b.rMax > rMax) rMax = b.rMax;
    if (b.gMin < gMin) gMin = b.gMin;
    if (b.gMax > gMax) gMax = b.gMax;
    if (b.bMin < bMin) bMin = b.bMin;
    if (b.bMax > bMax) bMax = b.bMax;
    if (b.aMin < aMin) aMin = b.aMin;
    if (b.aMax > aMax) aMax = b.aMax;
  }
  const rSpan = rMax - rMin;
  const gSpan = gMax - gMin;
  const bSpan = bMax - bMin;
  const aSpan = aMax - aMin;
  const maxSpan = Math.max(rSpan, gSpan, bSpan, aSpan * 1.5);
  const mixesAlphaBoundary = (aMin === 0 && aMax > 0) || (aMin < 255 && aMax === 255);
  const alphaBonus = mixesAlphaBoundary ? 10_000 : 0;
  return { buckets, count, rSpan, gSpan, bSpan, aSpan, score: maxSpan * Math.sqrt(Math.max(1, count)) + alphaBonus };
}

function splitBox(box: ColorBox): [ColorBox, ColorBox | null] {
  const { buckets } = box;
  if (buckets.length <= 1) return [box, null];
  const hasMixedOpaque = buckets.some((b) => b.aMin === 255 && b.aMax === 255) && buckets.some((b) => b.aMin < 255);
  const hasMixedZero = buckets.some((b) => b.aMin === 0 && b.aMax === 0) && buckets.some((b) => b.aMax > 0);
  const aWeighted = box.aSpan * 1.5;
  let channel: "r" | "g" | "b" | "a" = "r";
  let span = box.rSpan;
  if (box.gSpan > span) { channel = "g"; span = box.gSpan; }
  if (box.bSpan > span) { channel = "b"; span = box.bSpan; }
  if (aWeighted > span || hasMixedOpaque || hasMixedZero) { channel = "a"; }

  const mean = (b: ColorBucket): number => {
    if (channel === "r") return b.rSum / b.count;
    if (channel === "g") return b.gSum / b.count;
    if (channel === "b") return b.bSum / b.count;
    return b.aSum / b.count;
  };
  buckets.sort((left, right) => mean(left) - mean(right));

  if (channel === "a") {
    const firstOpaque = buckets.findIndex((b) => b.aMin === 255 && b.aMax === 255);
    if (firstOpaque > 0) {
      return [makeBox(buckets.slice(0, firstOpaque)), makeBox(buckets.slice(firstOpaque))];
    }
    const firstNonZero = buckets.findIndex((b) => b.aMax > 0);
    if (firstNonZero > 0) {
      return [makeBox(buckets.slice(0, firstNonZero)), makeBox(buckets.slice(firstNonZero))];
    }
  }

  const half = box.count / 2;
  let accumulated = 0;
  let splitAt = 1;
  for (let i = 0; i < buckets.length - 1; i += 1) {
    accumulated += buckets[i].count;
    if (accumulated >= half) {
      splitAt = i + 1;
      break;
    }
    splitAt = i + 1;
  }
  return [makeBox(buckets.slice(0, splitAt)), makeBox(buckets.slice(splitAt))];
}

function nearestPaletteIndex(palette: [number, number, number, number][], r: number, g: number, b: number, a: number): number {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < palette.length; i += 1) {
    const entry = palette[i];
    const dr = r - entry[0];
    const dg = g - entry[1];
    const db = b - entry[2];
    const da = (a - entry[3]) * 4;
    let penalty = 0;
    if (a === 255 && entry[3] < 255) penalty = 1_000_000;
    else if (a === 0 && entry[3] > 0) penalty = 1_000_000;
    const dist = dr * dr + dg * dg + db * db + da * da + penalty;
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
      if (dist === 0) break;
    }
  }
  return best;
}

function buildIndexedPng(width: number, height: number, palette: [number, number, number, number][], indices: Uint8Array): Uint8Array {
  const rowSize = width + 1;
  const raw = new Uint8Array(rowSize * height);

  // Per PNG spec §12.8, Filter 0 (None) is faster and usually compresses better for indexed images.
  for (let y = 0; y < height; y += 1) {
    const srcOffset = y * width;
    const dstOffset = y * rowSize;
    raw[dstOffset] = 0;
    raw.set(indices.subarray(srcOffset, srcOffset + width), dstOffset + 1);
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 3; // color type: indexed
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const plte = new Uint8Array(palette.length * 3);
  let lastAlphaIndex = -1;
  for (let i = 0; i < palette.length; i += 1) {
    const [r, g, b, a] = palette[i];
    plte[i * 3] = r;
    plte[i * 3 + 1] = g;
    plte[i * 3 + 2] = b;
    if (a < 255) lastAlphaIndex = i;
  }

  const chunks: Uint8Array[] = [
    PNG_SIGNATURE,
    pngChunk("IHDR", ihdr),
    pngChunk("PLTE", plte),
  ];

  if (lastAlphaIndex >= 0) {
    const trns = new Uint8Array(lastAlphaIndex + 1);
    for (let i = 0; i <= lastAlphaIndex; i += 1) trns[i] = palette[i][3];
    chunks.push(pngChunk("tRNS", trns));
  }

  const idat = zlibSync(raw, { level: 6 });
  chunks.push(pngChunk("IDAT", idat));
  chunks.push(pngChunk("IEND", new Uint8Array(0)));

  const totalLength = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const output = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.byteLength);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.byteLength, false);
  chunk[4] = type.charCodeAt(0);
  chunk[5] = type.charCodeAt(1);
  chunk[6] = type.charCodeAt(2);
  chunk[7] = type.charCodeAt(3);
  chunk.set(data, 8);
  view.setUint32(8 + data.byteLength, crc32(chunk, 4, 4 + data.byteLength), false);
  return chunk;
}

function crc32(buffer: Uint8Array, start: number, length: number): number {
  let crc = 0xffffffff;
  const end = start + length;
  for (let i = start; i < end; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
