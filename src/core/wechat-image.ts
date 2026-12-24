export interface NormalizedWechatImage {
  bytes: Uint8Array;
  mime: string;
  transformed: boolean;
}

export const WECHAT_IMAGE_LIMIT = 1024 * 1024;
export const WECHAT_COVER_LIMIT = 10 * 1024 * 1024;

export async function normalizeWechatImage(bytes: Uint8Array, mime: string, limit = WECHAT_IMAGE_LIMIT): Promise<NormalizedWechatImage> {
  const sourceMime = mime.toLowerCase();
  if ((sourceMime === "image/png" || sourceMime === "image/jpeg") && bytes.byteLength < limit) {
    return { bytes, mime: sourceMime, transformed: false };
  }
  const limitLabel = `${Math.round(limit / (1024 * 1024))} MB`;
  if (typeof createImageBitmap !== "function") {
    throw new Error(`当前环境无法转换图片，请把图片另存为小于 ${limitLabel} 的 PNG 或 JPEG。`);
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes).buffer], { type: sourceMime }));
  } catch (error) {
    throw new Error(`图片无法解码：${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    if (!bitmap.width || !bitmap.height) throw new Error("图片尺寸无效。");
    const canvas = createEl("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前环境无法处理图片。");
    const baseScale = Math.min(1, 4096 / Math.max(bitmap.width, bitmap.height));
    const formats = sourceMime === "image/jpeg" ? ["image/jpeg"] : ["image/png", "image/jpeg"];
    for (const format of formats) {
      const scales = format === "image/png" ? [1, 0.8, 0.6, 0.45] : [1, 0.85, 0.7, 0.55, 0.4, 0.25, 0.15];
      for (const scale of scales) {
        canvas.width = Math.max(1, Math.round(bitmap.width * baseScale * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * baseScale * scale));
        if (format === "image/jpeg") {
          context.fillStyle = "#ffffff";
          context.fillRect(0, 0, canvas.width, canvas.height);
        } else {
          context.clearRect(0, 0, canvas.width, canvas.height);
        }
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const qualities = format === "image/jpeg" ? [0.82, 0.68] : [undefined];
        for (const quality of qualities) {
          const blob = await canvasBlob(canvas, format, quality);
          if (!blob || !blob.size) continue;
          if (blob.size < limit) {
            return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: format, transformed: true };
          }
        }
      }
    }
    throw new Error(`图片转换后仍超过 ${limitLabel}，请缩小尺寸或降低分辨率后重试。`);
  } finally {
    bitmap.close();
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
