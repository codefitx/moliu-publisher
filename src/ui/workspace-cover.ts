import { Modal, Notice, type App, type TFile } from "obsidian";
import type EditorialPublisherPlugin from "../main";
import type { ArticleDraft } from "../types";
import { saveImportedCover } from "../core/attachments";
import { generateCover } from "../core/cover";
import { imageMime } from "../core/media";
import { triggerBlobDownload } from "./images-panel";
import type { WorkspaceInteractionState } from "./workspace-state";

export interface CoverHost {
  app: App;
  plugin: EditorialPublisherPlugin;
  contentEl: HTMLElement;
  interaction: WorkspaceInteractionState;
  isClosed: () => boolean;
  getArticleFile: () => TFile | null;
  getDraft: () => ArticleDraft;
  setDraft: (draft: ArticleDraft) => void;
  getCoverElements: () => {
    empty: HTMLElement | null;
    actions: HTMLElement | null;
    image: HTMLImageElement | null;
    info: HTMLElement | null;
    error: HTMLElement | null;
    input: HTMLInputElement | null;
  };
  beginDraftPersist: () => number;
  finishDraftPersist: (version: number, saved: boolean) => void;
  saveDraftForPath: (path: string, draft: ArticleDraft) => Promise<void>;
  updateActions: () => void;
  onCoverUpdated?: () => void;
  markPreflightStaleAndSchedule: () => void;
  openTrackedModal: (modal: Modal, onClose?: () => void) => void;
  errorText: (error: unknown) => string;
}

export class WorkspaceCoverController {
  constructor(private host: CoverHost) {}

  showCover(): void {
    const els = this.host.getCoverElements();
    const coverPath = this.host.getDraft().coverPath;
    const file = coverPath ? this.host.app.vault.getFileByPath(coverPath) : null;
    els.empty?.toggle(!file);
    els.actions?.toggle(Boolean(file));
    els.image?.parentElement?.toggle(Boolean(file));
    if (els.image) {
      if (file) {
        els.image.src = this.host.app.vault.getResourcePath(file);
        if (els.image.complete && els.image.naturalWidth > 0) {
          els.info?.setText(`${els.image.naturalWidth} × ${els.image.naturalHeight} px · 已保存到附件`);
        }
      } else {
        els.image.removeAttribute("src");
      }
    }
    if (!file) els.info?.setText(coverPath ? "原封面文件不可用，请重新生成或导入。" : "");
  }

  showCoverModal(): void {
    const coverPath = this.host.getDraft().coverPath;
    const file = coverPath ? this.host.app.vault.getFileByPath(coverPath) : null;
    if (!file) return;
    const modal = new Modal(this.host.app);
    modal.setTitle("本篇封面");
    modal.modalEl.addClass("ml-cover-modal");
    modal.contentEl.createEl("img", { cls: "ml-cover-large", attr: { src: this.host.app.vault.getResourcePath(file), alt: "完整封面" } });
    modal.contentEl.createEl("p", { text: "封面已保存到本库附件，不随正文复制。" });
    const button = modal.contentEl.createEl("button", { text: "保存封面", attr: { type: "button" } });
    button.addEventListener("click", () => void this.downloadCover());
    this.host.openTrackedModal(modal);
  }

  async downloadCover(): Promise<void> {
    const coverPath = this.host.getDraft().coverPath;
    const file = coverPath ? this.host.app.vault.getFileByPath(coverPath) : null;
    if (!file) return;
    try {
      const bytes = await this.host.app.vault.readBinary(file);
      const type = imageMime(file.path) || "image/jpeg";
      triggerBlobDownload(this.host.contentEl, new Blob([bytes], { type }), file.name);
    } catch (error) {
      new Notice(`封面保存失败：${this.host.errorText(error)}`);
    }
  }

  async commitCover(sourcePath: string, coverPath: string): Promise<void> {
    const isActive = !this.host.isClosed() && this.host.getArticleFile()?.path === sourcePath;
    const draft = isActive
      ? { ...this.host.getDraft(), coverPath }
      : { ...this.host.plugin.getDraft(sourcePath), coverPath };
    const persistVersion = isActive ? this.host.beginDraftPersist() : -1;
    try {
      await this.host.saveDraftForPath(sourcePath, draft);
    } catch (error) {
      if (isActive && !this.host.isClosed() && this.host.getArticleFile()?.path === sourcePath) {
        this.host.finishDraftPersist(persistVersion, false);
      }
      throw error;
    }
    if (!this.host.isClosed() && this.host.getArticleFile()?.path === sourcePath) {
      this.host.setDraft({ ...this.host.getDraft(), coverPath });
      this.showCover();
      this.host.onCoverUpdated?.();
      this.host.finishDraftPersist(persistVersion, true);
      this.host.markPreflightStaleAndSchedule();
      this.host.updateActions();
    }
  }

  async createCover(): Promise<void> {
    const file = this.host.getArticleFile();
    if (this.host.interaction.busy || this.host.isClosed() || !file) return;
    if (this.host.interaction.isBusy()) {
      new Notice(this.host.interaction.busyNotice());
      return;
    }
    const draft = this.host.getDraft();
    const sourcePath = file.path;
    const spec = { title: draft.coverTitle, label: draft.label, number: draft.number, accountName: draft.account, legacyDecorations: draft.legacyDecorations };
    const errorEl = this.host.getCoverElements().error;
    this.host.interaction.busy = true;
    this.host.updateActions();
    errorEl?.hide();
    try {
      const path = await generateCover(this.host.app, spec, sourcePath);
      await this.commitCover(sourcePath, path);
      new Notice("封面已生成并保存到附件。");
    } catch (error) {
      if (!this.host.isClosed() && this.host.getArticleFile()?.path === sourcePath) {
        const currentErrorEl = this.host.getCoverElements().error;
        currentErrorEl?.setText(this.host.errorText(error));
        currentErrorEl?.show();
      }
      new Notice(`封面生成失败：${this.host.errorText(error)}`);
    } finally {
      this.host.interaction.busy = false;
      this.host.updateActions();
    }
  }

  async importCover(): Promise<void> {
    const input = this.host.getCoverElements().input;
    const file = input?.files?.[0];
    const articleFile = this.host.getArticleFile();
    if (!file || this.host.interaction.busy || this.host.isClosed() || !articleFile) return;
    if (this.host.interaction.isBusy()) {
      new Notice(this.host.interaction.busyNotice());
      if (input) input.value = "";
      return;
    }
    const sourcePath = articleFile.path;
    const errorEl = this.host.getCoverElements().error;
    this.host.interaction.busy = true;
    this.host.updateActions();
    errorEl?.hide();
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error("图片超过 10 MB，请换一张小一些的图片。");
      const url = URL.createObjectURL(file);
      const image = this.host.contentEl.createEl("img", { attr: { hidden: "hidden" } });
      try {
        image.src = url;
        await image.decode();
        if (image.naturalWidth > 8192 || image.naturalHeight > 8192) throw new Error("图片边长不能超过 8192 像素。");
      } finally {
        image.remove();
        URL.revokeObjectURL(url);
      }
      const path = await saveImportedCover(this.host.app, file.name, await file.arrayBuffer(), sourcePath);
      await this.commitCover(sourcePath, path);
      new Notice("封面已导入并保存到附件。");
    } catch (error) {
      if (!this.host.isClosed() && this.host.getArticleFile()?.path === sourcePath) {
        const currentErrorEl = this.host.getCoverElements().error;
        currentErrorEl?.setText(this.host.errorText(error));
        currentErrorEl?.show();
      }
      new Notice(`封面导入失败：${this.host.errorText(error)}`);
    } finally {
      this.host.interaction.busy = false;
      if (input) input.value = "";
      this.host.updateActions();
    }
  }
}
