import { Modal, type App } from "obsidian";
import type { ArticleImage } from "../types";
import { imageStatus, readableImageSource } from "../core/image-handoff";
import { formatBytes } from "../core/local-image-optimize";

export interface ImagesPanelActions {
  hasCover?: boolean;
  optimizeDisabled?: boolean;
  onDownloadBundle: () => void;
  onOptimizeLocalImages?: () => void;
  onCopyImage: (image: ArticleImage) => void;
  onPreviewImage: (image: ArticleImage) => void;
}

export function triggerBlobDownload(container: HTMLElement, blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = container.createEl("a", { attr: { href: url, download: filename } });
  link.click();
  link.remove();
  container.win.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function openImagePreviewModal(
  app: App,
  image: ArticleImage,
  onCopyImage: (image: ArticleImage) => void,
  trackModal?: (modal: { close(): void }) => () => void,
): void {
  if (!image.dataUrl) return;
  const modal = new Modal(app);
  const untrack = trackModal?.(modal);
  const prevOnClose = typeof modal.onClose === "function" ? modal.onClose.bind(modal) : undefined;
  modal.onClose = () => {
    untrack?.();
    prevOnClose?.();
  };
  modal.setTitle(`图片 ${image.number}`);
  modal.modalEl.addClass("ml-image-modal");
  modal.contentEl.createEl("img", { cls: "ml-image-large", attr: { src: image.dataUrl, alt: image.label } });
  modal.contentEl.createEl("p", { text: readableImageSource(image) });
  const copy = modal.contentEl.createEl("button", { text: "复制这张图", attr: { type: "button" } });
  copy.addEventListener("click", () => onCopyImage(image));
  try {
    modal.open();
  } catch (error) {
    untrack?.();
    throw error;
  }
}

function imageMetricsText(image: ArticleImage): string {
  const parts: string[] = [];
  if (image.width && image.height) parts.push(`${image.width} × ${image.height} px`);
  const effectiveBytes = image.optimizedBytes ?? image.originalBytes;
  if (effectiveBytes !== undefined) {
    if (image.optimized && image.originalBytes !== undefined && effectiveBytes < image.originalBytes) {
      const pct = Math.round(((image.originalBytes - effectiveBytes) / image.originalBytes) * 100);
      parts.push(`${formatBytes(effectiveBytes)}（原 ${formatBytes(image.originalBytes)}，导出已省 ${pct}%）`);
    } else {
      parts.push(formatBytes(effectiveBytes));
    }
  }
  return parts.join(" · ");
}

export function renderImagesPanel(panel: HTMLElement, images: ArticleImage[], actions: ImagesPanelActions): void {
  panel.empty();
  panel.createEl("p", {
    cls: "ml-intro",
    text: "复制不会自动上传图片到微信。先粘贴正文并记录结果；如有缺图，可按正文顺序逐张「复制这张图」再粘贴到后台，或导出补图材料。复制图片会覆盖剪贴板里的正文，建议先粘贴正文。封面单独保存。",
  });
  if (!images.length) {
    panel.createEl("p", { text: "当前正文没有图片。" });
    if (actions.hasCover && actions.onOptimizeLocalImages) {
      const topActions = panel.createDiv({ cls: "ml-image-actions-top" });
      const optimizeButton = topActions.createEl("button", {
        text: "优化本地原图…",
        cls: "ml-full-button",
        attr: { type: "button", "data-action": "optimize-local" },
      });
      optimizeButton.disabled = Boolean(actions.optimizeDisabled);
      optimizeButton.addEventListener("click", actions.onOptimizeLocalImages);
    }
    return;
  }
  const topActions = panel.createDiv({ cls: "ml-image-actions-top" });
  const bundleButton = topActions.createEl("button", { text: "导出补图材料", cls: "ml-full-button", attr: { type: "button" } });
  bundleButton.addEventListener("click", actions.onDownloadBundle);
  if (actions.onOptimizeLocalImages) {
    const optimizeButton = topActions.createEl("button", {
      text: "优化本地原图…",
      cls: "ml-full-button",
      attr: { type: "button", "data-action": "optimize-local" },
    });
    optimizeButton.disabled = Boolean(actions.optimizeDisabled);
    optimizeButton.addEventListener("click", actions.onOptimizeLocalImages);
  }
  panel.createEl("p", { cls: "ml-hint", text: "包含已读取图片与逐张清单，解压后可用于后台补图。补图包不下载外链；未导出项会列在清单中。导出时已按设置自动优化图片，不会改动原文件。" });
  const list = panel.createEl("ol", { cls: "ml-image-list" });
  for (const image of images) {
    const row = list.createEl("li");
    row.createEl("strong", { text: `图片 ${image.number} · ${image.label}` });
    row.createEl("p", { cls: image.issue ? "ml-image-issue" : "ml-image-state", text: imageStatus(image) });
    const metrics = imageMetricsText(image);
    if (metrics) row.createEl("p", { cls: "ml-hint", text: metrics });
    row.createEl("p", { cls: "ml-image-source", text: readableImageSource(image) });
    if (image.dataUrl) {
      const bar = row.createDiv({ cls: "ml-image-actions" });
      const copyButton = bar.createEl("button", { text: "复制这张图", cls: "ml-text-button", attr: { type: "button" } });
      copyButton.addEventListener("click", () => actions.onCopyImage(image));
      const previewButton = bar.createEl("button", { text: "查看大图", cls: "ml-text-button", attr: { type: "button" } });
      previewButton.addEventListener("click", () => actions.onPreviewImage(image));
      row.createEl("img", { attr: { src: image.dataUrl, alt: image.label, loading: "lazy" } });
    }
  }
}
