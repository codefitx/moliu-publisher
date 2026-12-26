import { strToU8, zipSync } from "fflate";
import type { ArticleImage } from "../types";

const MAX_BUNDLE_BYTES = 50 * 1024 * 1024;
const extensions: Record<string, string> = { png: "png", jpeg: "jpg", jpg: "jpg", gif: "gif", webp: "webp" };

export function imageLocation(source: string): ArticleImage["kind"] {
  if (/^data:/i.test(source)) return "embedded";
  if (/^(?:https?:)?\/\//i.test(source)) {
    try { return new URL(source.startsWith("//") ? `https:${source}` : source).hostname === "mmbiz.qpic.cn" ? "wechat" : "remote"; }
    catch { return "remote"; }
  }
  return /^[a-z][a-z0-9+.-]*:/i.test(source) ? "temporary" : "local";
}

export function imageStatus(image: ArticleImage): string {
  if (image.issue) return image.issue;
  switch (image.kind) {
    case "local": return "本地已读取 · 待微信上传确认";
    case "embedded": return "内嵌图片 · 待微信上传确认";
    case "wechat": return "微信图片地址 · 待后台确认可用";
    case "remote": return "外链图片 · 待后台确认转存";
    case "temporary": return "临时地址 · 请补传原图";
  }
}

export function imageSummary(images: ArticleImage[]): string {
  if (!images.length) return "正文无图片 · 封面单独保存";
  const issues = images.filter(image => image.issue).length;
  return issues ? `${images.length} 张图片 · ${issues} 张需处理` : `${images.length} 张图片 · 待微信确认`;
}

export function readableImageSource(image: ArticleImage): string {
  if (image.kind === "embedded") return "文章内嵌图片";
  if (image.kind === "temporary") return "临时图片地址（无法作为补图文件）";
  if (image.kind === "remote" || image.kind === "wechat") {
    try { const url = new URL(image.source.startsWith("//") ? `https:${image.source}` : image.source); return `${url.origin}${url.pathname}`; }
    catch { return "无法识别的图片地址"; }
  }
  return image.source;
}

export function decodeImageData(dataUrl: string): { bytes: Uint8Array; extension: string } {
  const match = /^data:image\/(png|jpe?g|gif|webp);base64,([\s\S]*)$/i.exec(dataUrl);
  if (!match) throw new Error("无法导出此内嵌格式，请从原文保存图片后补传。");
  if (match[2].length > MAX_BUNDLE_BYTES * 4 / 3 + 4) throw new Error("图片超过 50 MB，请单独处理。");
  const decoded = atob(match[2]);
  if (!decoded.length) throw new Error("图片内容为空，请重新选择图片。");
  return { bytes: Uint8Array.from(decoded, char => char.charCodeAt(0)), extension: extensions[match[1].toLowerCase()] };
}

export function handoffFilename(title: string): string {
  return `${safeName(title) || "文章"}-补图材料.zip`;
}
function safeName(value: string): string {
  return Array.from(value, char => char.charCodeAt(0) < 32 ? "-" : char).join("").replace(/[\\/:*?"<>|]/g, "-").replace(/^\.+|\.+$/g, "").trim().slice(0, 60);
}

/** Bundle only bytes already read locally. Never fetch outside images or upload. */
export function createImageBundle(images: ArticleImage[], title: string): { bytes: Uint8Array; exported: number; pending: number } {
  const files: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>;
  const exportedSources = new Map<string, string>();
  let size = 0, pending = 0;
  const lines = ["# 公众号补图清单", "", title.replace(/[\r\n]/g, " "), "", "本包不代表图片已上传到微信。封面单独保存，不在此包中。", "", "1. 先粘贴正文，记录缺图或格式异常。", "2. 按下列正文顺序，把对应图片上传到公众号编辑器，替换缺图或“图片待补”位置。", "3. 保存草稿并重新打开，确认图片仍然完整。", "4. 在后台点击预览，生成二维码后用 iPhone / 安卓微信扫码检查。", "", "## 正文图片（重复图片会复用同一个文件）", ""];
  for (const image of images) {
    let name = image.dataUrl ? exportedSources.get(image.dataUrl) : undefined;
    let reason = imageStatus(image);
    if (!name && image.dataUrl) {
      try {
        const { bytes, extension } = decodeImageData(image.dataUrl);
        if (size + bytes.length > MAX_BUNDLE_BYTES) reason = "补图包达到 50 MB 限额，请单独保存这张图片。";
        else {
          name = `images/${String(image.number).padStart(2, "0")}-${safeName(image.label) || "图片"}.${extension}`;
          files[name] = bytes; size += bytes.length; exportedSources.set(image.dataUrl, name);
        }
      } catch { reason = "图片未能导出，请从原文保存后补传。"; }
    }
    if (!name) pending++;
    lines.push(`### 图片 ${image.number}：${image.label.replace(/[\r\n]/g, " ")}`, "", `来源：${readableImageSource(image)}`, "", name ? `补图文件：[${name}](<${name}>)` : `未导出：${reason}`, "");
  }
  lines.push(`已导出 ${exportedSources.size} 个图片文件；${pending} 处图片需要另行处理。`, "", "外链图片没有自动下载；请在原文中保存原图后上传。微信地址也仍需保存重开及手机预览确认。", "");
  files["补图清单.md"] = strToU8(lines.join("\n"));
  return { bytes: zipSync(files, { level: 0 }), exported: exportedSources.size, pending };
}
