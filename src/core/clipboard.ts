export async function copyRichText(html: string, plainText: string, ownerWindow: Window): Promise<"rich" | "plain"> {
  const realm = ownerWindow as Window & { ClipboardItem: typeof ClipboardItem; Blob: typeof Blob };
  try {
    const item = new realm.ClipboardItem({
      "text/html": new realm.Blob([html], { type: "text/html" }),
      "text/plain": new realm.Blob([plainText], { type: "text/plain" }),
    });
    await ownerWindow.navigator.clipboard.write([item]);
    return "rich";
  } catch {
    try {
      const { clipboard } = await import("electron");
      clipboard.write({ html, text: plainText });
      return "rich";
    } catch {
      await ownerWindow.navigator.clipboard.writeText(plainText);
      return "plain";
    }
  }
}
/** Metadata goes into native text fields, so never attach an HTML flavor. */
export async function copyPlainText(text: string, ownerWindow: Window): Promise<void> {
  try { await ownerWindow.navigator.clipboard.writeText(text); }
  catch {
    const { clipboard } = await import("electron");
    clipboard.writeText(text);
  }
}

/** Puts a single article image on the clipboard so the editor can upload it. */
export async function copyImageToClipboard(dataUrl: string, ownerWindow: Window): Promise<void> {
  const match = /^data:image\/(png|jpe?g|webp|gif);base64,([\s\S]+)$/i.exec(dataUrl);
  if (!match) throw new Error("只支持 PNG、JPEG、WebP 或 GIF 图片。");
  const mime = `image/${match[1].toLowerCase() === "jpg" ? "jpeg" : match[1].toLowerCase()}`;
  const binary = atob(match[2]);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  if (!bytes.length) throw new Error("图片内容为空。");
  // Electron nativeImage decodes PNG/JPEG without focus; Chromium's async
  // clipboard only accepts image/png, so WebP/GIF must be rasterized first.
  if (mime === "image/png" || mime === "image/jpeg") {
    try {
      const { clipboard, nativeImage } = await import("electron");
      const image = nativeImage.createFromBuffer(Buffer.from(bytes));
      if (!image.isEmpty()) { clipboard.writeImage(image); return; }
    } catch { /* Fall through to the browser clipboard. */ }
    if (await writeImageBlob(bytes, mime, ownerWindow)) return;
  }
  try {
    const png = await rasterizeToPng(bytes, mime, ownerWindow);
    if (await writeImageBlob(png, "image/png", ownerWindow)) return;
    const { clipboard, nativeImage } = await import("electron");
    const image = nativeImage.createFromBuffer(Buffer.from(png));
    if (!image.isEmpty()) { clipboard.writeImage(image); return; }
  } catch { /* Report a single actionable error below. */ }
  throw new Error("当前环境不支持复制图片，请改用「导出补图材料」。");
}

async function writeImageBlob(bytes: Uint8Array, mime: string, ownerWindow: Window): Promise<boolean> {
  try {
    const realm = ownerWindow as Window & { ClipboardItem: typeof ClipboardItem; Blob: typeof Blob };
    if (typeof realm.ClipboardItem !== "function" || !ownerWindow.navigator?.clipboard?.write) return false;
    const blob = new realm.Blob([new Uint8Array(bytes).buffer], { type: mime });
    await ownerWindow.navigator.clipboard.write([new realm.ClipboardItem({ [mime]: blob })]);
    return true;
  } catch {
    return false;
  }
}

async function rasterizeToPng(bytes: Uint8Array, mime: string, ownerWindow: Window): Promise<Uint8Array> {
  const win = ownerWindow as Window & { createImageBitmap?: typeof createImageBitmap; Blob: typeof Blob };
  if (typeof win.createImageBitmap !== "function") {
    throw new Error("当前环境无法转换图片格式。");
  }
  const bitmap = await win.createImageBitmap(new win.Blob([new Uint8Array(bytes).buffer], { type: mime }));
  let canvas: HTMLCanvasElement | null = null;
  try {
    if (!bitmap.width || !bitmap.height) throw new Error("图片尺寸无效。");
    canvas = (ownerWindow as Window & { createEl?: typeof createEl }).createEl?.("canvas") ?? createEl("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前环境无法绘制图片。");
    context.drawImage(bitmap, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas!.toBlob(resolve, "image/png"));
    if (!blob?.size) throw new Error("图片转 PNG 失败。");
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    if (canvas) { canvas.width = 0; canvas.height = 0; }
    bitmap.close();
  }
}
