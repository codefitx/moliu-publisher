import type { App } from "obsidian";
import { type CoverSpec } from "../types";
import { escapeHtml } from "./markdown";

const ACCENTS = ["#69e2d3", "#baa1ff", "#a4dc85", "#f4b183", "#81b8e8"];

export function wrapTitle(title: string, maxUnits = 16): string[] {
  if (title.includes("|")) {
    return title.split("|").map((line) => line.trim()).filter(Boolean);
  }
  const tokens = title.match(/[A-Za-z0-9]+|\s+|./gu) || [];
  const lines: string[] = [];
  let current = "";
  let units = 0;
  for (const token of tokens) {
    if (!current && /^\s+$/.test(token)) continue;
    const weight = /^[A-Za-z0-9]+$/.test(token) ? token.length * 0.6 : token.length;
    if (current && units + weight > maxUnits) {
      lines.push(current.trim());
      current = token.trimStart();
      units = current === token ? weight : 0;
    } else {
      current += token;
      units += weight;
    }
  }
  if (current.trim()) lines.push(current.trim());
  return lines;
}

export function renderCoverSvg({ title, label, number, accountName, legacyDecorations = false }: CoverSpec): string {
  const displayLabel = label.trim() ? label.trim().toUpperCase() : legacyDecorations ? "FIELD NOTES" : "";
  const displayAccount = accountName?.trim() || "";
  const accent = ACCENTS[Array.from(displayLabel).reduce((sum, char) => sum + (char.codePointAt(0) || 0), 0) % ACCENTS.length];
  const lines = wrapTitle(title);
  if (!lines.length) throw new Error("请先填写封面标题。");
  if (lines.length > 3 || lines.some(line => Array.from(line).reduce((n, c) => n + (/[A-Za-z0-9\s]/.test(c) ? .6 : 1), 0) > 24)) throw new Error("标题最多排三行，请缩短文字或用 | 调整分行。");
  const fontSize = lines.length > 2 ? 33 : 41;
  const titleSvg = lines.map((line, index) => `<text x="45" y="${lines.length > 2 ? 137 + index * 47 : 181 + index * 56}" class="title" font-size="${fontSize}">${escapeHtml(line)}</text>`).join("");
  const numberSvg = number.trim() ? `<text x="190" y="51" class="meta">/ ${escapeHtml(number.trim())}</text>` : "";
  const steps = ["问题", "方法", "实践"].map((step, index) => {
    const y = 71 + index * 101;
    const arrow = index < 2 ? `<path d="M750 ${y + 56}v33" stroke="${accent}" stroke-width="1.5"/><path d="M746 ${y + 84}l4 7 4-7" fill="${accent}"/>` : "";
    return `${arrow}<rect x="665" y="${y}" width="170" height="56" rx="11" fill="#1c2e42" stroke="${accent}" stroke-opacity=".55"/><text x="682" y="${y + 23}" class="step">0${index + 1}</text><text x="728" y="${y + 24}" class="stepLabel">${step}</text>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="383" viewBox="0 0 900 383">
  <defs><linearGradient id="bg" x2="0" y2="1"><stop stop-color="#0e182b"/><stop offset="1" stop-color="#16263a"/></linearGradient>
  <style>.title{font-family:'Arial Unicode MS','PingFang SC',sans-serif;font-weight:700;fill:#f6f9fc}.label{font:700 13px Arial,sans-serif;letter-spacing:.5px}.meta{font:700 14px Arial,sans-serif;fill:#99a9bc}.small{font:14px 'Arial Unicode MS','PingFang SC',sans-serif;fill:#aab9cb}.step{font:700 13px Arial,sans-serif;fill:${accent}}.stepLabel{font:18px 'Arial Unicode MS','PingFang SC',sans-serif;fill:#eff5fa}</style></defs>
  <rect width="900" height="383" fill="url(#bg)"/><circle cx="790" cy="30" r="170" fill="${accent}" opacity=".035"/><circle cx="720" cy="400" r="150" fill="${accent}" opacity=".025"/>
  ${displayLabel ? `<rect x="45" y="38" width="134" height="30" rx="15" fill="#17303c" stroke="${accent}" stroke-opacity=".7"/><text x="58" y="51" class="label" fill="${accent}">${escapeHtml(displayLabel)}</text>` : ""}${numberSvg}
  <text x="45" y="103" class="small">${escapeHtml(displayAccount)}${legacyDecorations ? " · 独立创作" : ""}</text>${titleSvg}
  ${legacyDecorations ? `<rect x="45" y="322" width="14" height="17" rx="3" fill="${accent}"/><text x="70" y="337" class="small">记录问题，也记录方法与验证</text>` : ""}${steps}
  </svg>`;
}

export function slugify(value: string): string {
  const slug = value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || "article";
}

export function contentHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

const MAX_CANVAS_EDGE = 4096;

export async function svgToPng(svg: string, width = 900, height = 383): Promise<ArrayBuffer> {
  const bytes = new TextEncoder().encode(svg);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  const url = `data:image/svg+xml;base64,${btoa(binary)}`;
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 900;
  const safeHeight = Number.isFinite(height) && height > 0 ? height : 383;
  const scale = Math.min(2, MAX_CANVAS_EDGE / Math.max(safeWidth, safeHeight));
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("无法渲染 SVG"));
    image.src = url;
  });
  const canvas = createEl("canvas");
  canvas.width = Math.max(1, Math.ceil(safeWidth * scale));
  canvas.height = Math.max(1, Math.ceil(safeHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法创建图片画布");
  // Dark-mode conversion cannot see text inside images. Preserve the light
  // canvas when rasterizing transparent SVG/Mermaid diagrams (spec 4.3.2).
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(scale, scale);
  context.drawImage(image, 0, 0, safeWidth, safeHeight);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("无法生成 PNG");
  return await blob.arrayBuffer();
}

export async function generateCover(app: App, spec: CoverSpec, sourcePath?: string): Promise<string> {
  const fileName = `${slugify(`cover-${spec.title}`)}.png`;
  const path = await app.fileManager.getAvailablePathForAttachment(fileName, sourcePath);
  await app.vault.createBinary(path, await svgToPng(renderCoverSvg(spec)));
  return path;
}
