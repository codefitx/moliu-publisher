import { Notice, type App, type Editor, type TFile } from "obsidian";
import type EditorialPublisherPlugin from "../main";
import type { ArticleDraft, ArticleImage, PreparedArticle } from "../types";
import { copyImageToClipboard } from "../core/clipboard";
import { createImageBundle, handoffFilename } from "../core/image-handoff";
import { applyLocalImageOptimization, formatBytes, planLocalImageOptimization, type LocalImagePlanItem } from "../core/local-image-optimize";
import { ImageOptimizeModal } from "./image-optimize-modal";
import { openImagePreviewModal, renderImagesPanel, triggerBlobDownload } from "./images-panel";
import { normalizeEol, type WorkspaceInteractionState } from "./workspace-state";

export interface LocalImagesHost {
  app: App;
  plugin: EditorialPublisherPlugin;
  contentEl: HTMLElement;
  interaction: WorkspaceInteractionState;
  isClosed: () => boolean;
  isLoading: () => boolean;
  getArticle: () => PreparedArticle | null;
  getArticleFile: () => TFile | null;
  getDraft: () => ArticleDraft;
  getImagesPanel: () => HTMLElement | null;
  readSource: (file: TFile) => Promise<string>;
  getSourceEditor: () => { editor: Editor; info: { file?: TFile | null } } | null;
  clearSourceEditor: () => void;
  setSuppressSourceRefresh: (suppressed: boolean) => void;
  commitCover: (sourcePath: string, coverPath: string) => Promise<void>;
  refresh: (options?: { preferDisk?: boolean }) => Promise<void>;
  updateActions: () => void;
  modalTracker: () => ((modal: { close(): void }) => () => void) | undefined;
  errorText: (error: unknown) => string;
}

export class WorkspaceLocalImagesController {
  optimizeModalOpen = false;

  constructor(private host: LocalImagesHost) {}

  renderImageList(): void {
    const panel = this.host.getImagesPanel();
    if (!panel) return;
    const coverPath = this.host.getDraft().coverPath;
    renderImagesPanel(panel, this.host.getArticle()?.images || [], {
      hasCover: Boolean(coverPath && this.host.app.vault.getFileByPath(coverPath)),
      optimizeDisabled: this.host.interaction.isBusy() || this.optimizeModalOpen || this.host.isLoading(),
      onDownloadBundle: () => this.downloadImages(),
      onOptimizeLocalImages: () => void this.optimizeLocalImages(),
      onCopyImage: (image) => void this.copyImage(image),
      onPreviewImage: (image) => this.showImagePreview(image),
    });
  }

  async copyImage(image: ArticleImage): Promise<void> {
    if (!image.dataUrl) return;
    try {
      await copyImageToClipboard(image.dataUrl, this.host.contentEl.win);
      new Notice(`图片 ${image.number} 已复制（会覆盖剪贴板中的正文），请粘贴到公众号正文对应位置。保存重开后确认图片仍在。`, 6000);
    } catch (error) {
      new Notice(`图片复制失败：${this.host.errorText(error)}`);
    }
  }

  showImagePreview(image: ArticleImage): void {
    openImagePreviewModal(this.host.app, image, (target) => void this.copyImage(target), this.host.modalTracker());
  }

  downloadImages(): void {
    const article = this.host.getArticle();
    if (!article || this.host.isClosed()) return;
    const title = this.host.getDraft().title;
    try {
      const bundle = createImageBundle(article.images, title);
      triggerBlobDownload(this.host.contentEl, new Blob([new Uint8Array(bundle.bytes).buffer], { type: "application/zip" }), handoffFilename(title));
      new Notice(`补图包已生成：${bundle.exported} 个图片文件，${bundle.pending} 处需另行处理。保存并解压后查看清单。`);
    } catch (error) {
      new Notice(`补图包生成失败：${this.host.errorText(error)}`);
    }
  }

  openEditorTextForPath(path: string): string | null {
    const leaves = this.host.app.workspace.getLeavesOfType("markdown");
    for (const leaf of leaves) {
      const candidate = leaf.view as { file?: TFile | null; editor?: Editor };
      if (candidate.file?.path === path && typeof candidate.editor?.getValue === "function") {
        return candidate.editor.getValue();
      }
    }
    const sourceEditor = this.host.getSourceEditor();
    if (!leaves.length && sourceEditor?.info.file?.path === path) {
      return sourceEditor.editor.getValue();
    }
    return null;
  }

  async optimizeLocalImages(): Promise<void> {
    const file = this.host.getArticleFile();
    if (this.host.isClosed() || this.host.interaction.busy || this.optimizeModalOpen || !file) return;
    if (this.host.interaction.isBusy()) {
      new Notice(this.host.interaction.busyNotice());
      return;
    }
    this.host.interaction.busy = true;
    this.host.updateActions();
    const notice = new Notice("正在分析本文本地图片…", 0);
    try {
      const content = await this.host.readSource(file);
      if (this.host.isClosed() || this.host.getArticleFile() !== file) return;
      const plan = await planLocalImageOptimization(
        this.host.app,
        file,
        content,
        this.host.getDraft(),
        this.host.plugin.settings.imageOptimization,
        this.host.plugin.drafts,
      );
      if (this.host.isClosed() || this.host.getArticleFile() !== file) return;
      notice.hide();
      if (!plan.items.length) {
        if (plan.failedFiles.length) {
          const names = plan.failedFiles.slice(0, 3).map((item) => item.name).join("、");
          new Notice(`没有可优化的图片；另有 ${plan.failedFiles.length} 张读取或解码失败（${names}）。`, 8000);
        } else {
          new Notice("当前文章的本地图片均已达标，无需重复压缩。");
        }
        return;
      }
      this.optimizeModalOpen = true;
      try {
        new ImageOptimizeModal(
          this.host.app,
          plan,
          ({ selected, moveOriginalToTrash }) => {
            void this.applyLocalOptimization(file, selected, moveOriginalToTrash);
          },
          () => {
            this.optimizeModalOpen = false;
            this.host.updateActions();
          },
          this.host.modalTracker(),
        ).open();
      } catch (error) {
        this.optimizeModalOpen = false;
        throw error;
      }
    } catch (error) {
      new Notice(`图片分析失败：${this.host.errorText(error)}`);
    } finally {
      notice.hide();
      this.host.interaction.busy = false;
      this.host.updateActions();
    }
  }

  async applyLocalOptimization(file: TFile, selected: LocalImagePlanItem[], moveOriginalToTrash: boolean): Promise<void> {
    if (this.host.isClosed()) {
      new Notice("排版视图已关闭，请重新打开后再执行优化。");
      return;
    }
    if (this.host.interaction.busy || !selected.length) return;
    if (this.host.interaction.isBusy()) {
      new Notice(this.host.interaction.busyNotice());
      return;
    }
    this.host.interaction.busy = true;
    this.host.updateActions();
    let didRunApply = false;
    let rewroteActiveBody = false;
    let notice: Notice | null = null;
    try {
      const crossExtItems = selected.filter((item) => item.targetPath !== item.oldPath);
      if (crossExtItems.length && typeof this.host.app.vault.read === "function") {
        const checkPaths = new Set<string>();
        for (const item of crossExtItems) {
          if (item.inBody !== false) checkPaths.add(file.path);
          for (const sharedPath of item.sharedNotePaths ?? []) checkPaths.add(sharedPath);
        }
        for (const notePath of checkPaths) {
          const editorText = this.openEditorTextForPath(notePath);
          if (editorText === null) continue;
          const targetFile = notePath === file.path ? file : this.host.app.vault.getFileByPath(notePath);
          if (!targetFile) continue;
          try {
            const diskText = await this.host.app.vault.read(targetFile);
            if (normalizeEol(editorText) !== normalizeEol(diskText)) {
              new Notice(
                notePath === file.path
                  ? "当前笔记有未保存的编辑，请先按 Cmd/Ctrl + S 保存后再执行跨格式图片优化。"
                  : `引用该图片的笔记「${targetFile.name}」有未保存的编辑，请先保存后再执行跨格式图片优化。`,
                8000,
              );
              return;
            }
          } catch {
            // Proceed if disk comparison is unavailable; applyLocalImageOptimization still guards reference rewrites.
          }
        }
      }
      if (this.host.isClosed()) return;
      this.host.setSuppressSourceRefresh(true);
      didRunApply = true;
      notice = new Notice(`正在优化本地图片 0/${selected.length}…`, 0);
      const result = await applyLocalImageOptimization(this.host.app, file, selected, {
        moveOriginalToTrash,
        onProgress: (current, total, name) => notice?.setMessage(`正在优化 ${current}/${total}：${name}`),
        onCoverPathChange: async (oldPath, newPath, affectedNotePaths, rollback = false) => {
          const paths = new Set<string>();
          if (selected.some((item) => item.isCover && (item.oldPath === oldPath || item.targetPath === newPath || item.oldPath === newPath || item.targetPath === oldPath))) {
            paths.add(file.path);
          }
          for (const notePath of affectedNotePaths ?? []) paths.add(notePath);
          for (const notePath of paths) {
            if (rollback) {
              try {
                await this.host.commitCover(notePath, newPath);
              } catch {
                // Best-effort rollback: keep reverting the remaining shared-cover notes.
              }
            } else {
              await this.host.commitCover(notePath, newPath);
            }
          }
        },
      });
      if (result.applied > 0 && crossExtItems.some((item) => item.inBody !== false)) {
        rewroteActiveBody = true;
        this.host.clearSourceEditor();
      }
      notice.hide();
      notice = null;
      const saved = result.totalBefore - result.totalAfter;
      const pct = result.totalBefore > 0 ? Math.round((saved / result.totalBefore) * 100) : 0;
      if (result.applied > 0) {
        new Notice(
          `已优化 ${result.applied} 张本地图片：${formatBytes(result.totalBefore)} → ${formatBytes(result.totalAfter)}（节省 ${formatBytes(saved)} / -${pct}%）${moveOriginalToTrash ? "，原图已移入回收站。" : "。"}${result.failed ? ` 另有 ${result.failed} 张失败。` : ""}`,
          9000,
        );
      } else {
        new Notice(`优化失败：${result.errors.join("；")}`, 9000);
      }
    } catch (error) {
      notice?.hide();
      notice = null;
      new Notice(`优化本地图片失败：${this.host.errorText(error)}`);
    } finally {
      notice?.hide();
      this.host.setSuppressSourceRefresh(false);
      this.host.interaction.busy = false;
      this.host.updateActions();
      if (didRunApply && !this.host.isClosed() && this.host.getArticleFile() === file) {
        if (rewroteActiveBody) this.host.clearSourceEditor();
        await this.host.refresh(rewroteActiveBody ? { preferDisk: true } : undefined);
      }
    }
  }
}
