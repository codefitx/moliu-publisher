import type { App } from "obsidian";
import { slugify } from "./cover";

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp"]);

export function safeImageExtension(fileName: string): string {
  const extension = fileName.split(".").pop()?.toLowerCase() || "png";
  if (!IMAGE_EXTENSIONS.has(extension)) throw new Error("请选择 PNG、JPEG 或 WebP 封面");
  return extension === "jpeg" ? "jpg" : extension;
}

export async function saveImportedCover(app: App, fileName: string, data: ArrayBuffer, sourcePath?: string): Promise<string> {
  const extension = safeImageExtension(fileName);
  const stem = fileName.replace(/\.[^.]+$/, "");
  const path = await app.fileManager.getAvailablePathForAttachment(`${slugify(stem)}.${extension}`, sourcePath);
  await app.vault.createBinary(path, data);
  return path;
}
