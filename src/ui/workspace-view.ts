import { FuzzySuggestModal, ItemView, MarkdownView, Modal, Notice, setIcon, TFile, type Editor, type MarkdownFileInfo, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type EditorialPublisherPlugin from "../main";
import type { ArticleDraft, ArticleImage, PreparedArticle } from "../types";
import { prepareArticle } from "../core/article";
import { copyPlainText, copyRichText } from "../core/clipboard";
import { draftDigest, draftDigestFromBody, remoteImageProblem } from "../core/wechat-draft";
import { computePreviewScrollTop, extractTopLevelHeadingLines, rawLineToBodyLine } from "../core/sync-scroll";
import { estimateDraftHtmlSize, normalizeWechatApiBaseUrl } from "../core/wechat-api";
import { imageLocation, imageSummary } from "../core/image-handoff";
import { formatBytes, type LocalImagePlanItem } from "../core/local-image-optimize";
import { summarize, type PreflightInput, type PreflightReport } from "../core/preflight";
import { draftMediaIdForAccount, newDraft, readDraft, record, refreshTitle, restoreDefaults } from "../core/drafts";
import { extractTitle, imageReferences, renderDocumentOutput, stripTitleWithMap } from "../core/markdown";
import { getPublisherTheme, publisherThemes } from "../themes";
import { PasteCheckModal } from "./paste-check-modal";
import { DraftConfirmModal } from "./draft-confirm-modal";
import { WechatAccountModal } from "./wechat-account-modal";
import { buildDraftSummary, executeDraftSave, type DraftJob } from "./draft-delivery";
import { PreviewSurface, type PreviewColorScheme, type PreviewFontScale, type PreviewLayout, type PreviewMode } from "./preview";
import { MOLIU_ICON } from "./brand";
import { bodyLineOffset, draftsEqual, normalizeEol, WorkspaceInteractionState } from "./workspace-state";
import { WorkspacePreflightController } from "./workspace-preflight";
import { WorkspaceCoverController } from "./workspace-cover";
import { WorkspaceLocalImagesController } from "./workspace-local-images";

export const WORKSPACE_VIEW_TYPE = "editorial-publisher-workspace";

export class EditorialWorkspaceView extends ItemView {
  private article: PreparedArticle | null = null;
  private articleFile: TFile | null = null;
  private draft: ArticleDraft;
  private surface: PreviewSurface | null = null;
  private shell: HTMLElement | null = null;
  private panel: HTMLElement | null = null;
  private infoPanel: HTMLElement | null = null;
  private coverPanel: HTMLElement | null = null;
  private imagesPanel: HTMLElement | null = null;
  private preflightPanel: HTMLElement | null = null;
  private imagesButton: HTMLButtonElement | null = null;
  private preflightButton: HTMLButtonElement | null = null;
  private preflightStatusEl: HTMLButtonElement | null = null;
  private panelTitle: HTMLElement | null = null;
  private panelOpener: HTMLElement | null = null;
  private panelMode: "info" | "cover" | "images" | "preflight" | null = null;
  private fileNameEl: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  private messageEl: HTMLElement | null = null;
  private previewStatusEl: HTMLElement | null = null;
  private previewErrorEl: HTMLElement | null = null;
  private titleInput: HTMLInputElement | null = null;
  private authorInput: HTMLInputElement | null = null;
  private labelInput: HTMLInputElement | null = null;
  private numberInput: HTMLInputElement | null = null;
  private coverTitleInput: HTMLInputElement | null = null;
  private showTitleInput: HTMLInputElement | null = null;
  private showAccountInput: HTMLInputElement | null = null;
  private signatureInput: HTMLInputElement | null = null;
  private decorationSummary: HTMLElement | null = null;
  private repeatedInfoEl: HTMLElement | null = null;
  private metadataButtons: { field: "title" | "author"; button: HTMLButtonElement }[] = [];
  private copyingMetadata: "title" | "author" | null = null;
  private themeSelect: HTMLSelectElement | null = null;
  private themeSwatch: HTMLElement | null = null;
  private deviceSelect: HTMLSelectElement | null = null;
  private followInput: HTMLInputElement | null = null;
  private coverInput: HTMLInputElement | null = null;
  private coverImage: HTMLImageElement | null = null;
  private coverInfo: HTMLElement | null = null;
  private coverEmpty: HTMLElement | null = null;
  private coverActions: HTMLElement | null = null;
  private coverError: HTMLElement | null = null;
  private generateButton: HTMLButtonElement | null = null;
  private importButton: HTMLButtonElement | null = null;
  private copyButton: HTMLButtonElement | null = null;
  private draftButton: HTMLButtonElement | null = null;
  private pasteCheckButton: HTMLButtonElement | null = null;
  private previewMode: PreviewMode = "iphone";
  private previewLayout: PreviewLayout = "device";
  private previewColorScheme: PreviewColorScheme = "light";
  private previewFontScale: PreviewFontScale = 1;
  private syncScroll = true;
  private darkToggleButton: HTMLButtonElement | null = null;
  private fontScaleButton: HTMLButtonElement | null = null;
  private editorScroller: HTMLElement | null = null;
  private editorScrollHandler: (() => void) | null = null;
  private syncScrollFrame: number | null = null;
  private bodyHeadingLines: number[] = [];
  private following = true;
  private loading = false;
  private suppressSourceRefresh = false;
  private needsRefresh = false;
  private draftSaveFailed = false;
  private pendingExternalSync: { imageOptimizationChanged: boolean } | null = null;
  private refreshVersion = 0;
  private closed = false;
  private renderTimer: number | null = null;
  private sourceRefreshTimer: number | null = null;
  private sourceImageLinks: string[] = [];
  private sourceEditor: { editor: Editor; info: MarkdownFileInfo } | null = null;
  private sourceBody = "";
  private sourceLineMap: number[] = [];
  private sourceLineOffset = 0;
  private savedVersion = 0;
  private observer: ResizeObserver | null = null;
  private lastInertBlocked: boolean | null = null;
  private undo: ArticleDraft | null = null;
  private undoButton: HTMLButtonElement | null = null;

  private readonly interaction = new WorkspaceInteractionState();
  private readonly preflight: WorkspacePreflightController;
  private readonly cover: WorkspaceCoverController;
  private readonly localImages: WorkspaceLocalImagesController;

  // Backwards-compatible accessors for state inspected by tests.
  private get busy(): boolean { return this.interaction.busy; }
  private set busy(value: boolean) { this.interaction.busy = value; }
  private get copying(): boolean { return this.interaction.copying; }
  private set copying(value: boolean) { this.interaction.copying = value; }
  private get preparingDraft(): boolean { return this.interaction.preparingDraft; }
  private set preparingDraft(value: boolean) { this.interaction.preparingDraft = value; }
  private get drafting(): boolean { return this.interaction.drafting; }
  private set drafting(value: boolean) { this.interaction.drafting = value; }
  private get optimizeModalOpen(): boolean { return this.localImages.optimizeModalOpen; }
  private set optimizeModalOpen(value: boolean) { this.localImages.optimizeModalOpen = value; }
  private get preflightReport(): PreflightReport | null { return this.preflight.report; }
  private set preflightReport(value: PreflightReport | null) { this.preflight.report = value; }
  private get preflightStale(): boolean { return this.preflight.stale; }
  private set preflightStale(value: boolean) { this.preflight.stale = value; }
  get preflightTimer(): number | null { return this.preflight.timer; }

  constructor(leaf: WorkspaceLeaf, private plugin: EditorialPublisherPlugin) {
    super(leaf);
    this.draft = newDraft(plugin.settings);
    this.preflight = new WorkspacePreflightController({
      app: this.app,
      getWindow: () => this.contentEl.win,
      isClosed: () => this.closed,
      isLoading: () => this.loading,
      isPanelOpen: () => this.panelMode === "preflight",
      getArticle: () => this.article,
      getArticleFile: () => this.articleFile,
      getDraft: () => this.draft,
      getSourceBody: () => this.sourceBody,
      toSourceLine: (bodyLine) => this.toSourceLine(bodyLine),
      getPreflightButton: () => this.preflightButton,
      getPreflightStatusEl: () => this.preflightStatusEl,
      getPreflightPanel: () => this.preflightPanel,
      getDraftActionLabel: () => this.draftActionLabel(),
      onOpenPasteCheck: () => this.openPasteCheck(),
      onSendDraft: () => void this.sendDraft(),
      onOpenSource: (line) => void this.openSourceAt(line),
      onOpenImages: (opener) => this.openPanel("images", this.imagesButton ?? opener),
      onOpenCover: (opener) => this.openPanel("cover", this.shell?.querySelector<HTMLElement>('[data-panel="cover"]') ?? opener),
      errorText: (error) => this.errorText(error),
    });
    this.cover = new WorkspaceCoverController({
      app: this.app,
      plugin: this.plugin,
      contentEl: this.contentEl,
      interaction: this.interaction,
      isClosed: () => this.closed,
      getArticleFile: () => this.articleFile,
      getDraft: () => this.draft,
      setDraft: (draft) => { this.draft = draft; },
      getCoverElements: () => ({
        empty: this.coverEmpty,
        actions: this.coverActions,
        image: this.coverImage,
        info: this.coverInfo,
        error: this.coverError,
        input: this.coverInput,
      }),
      beginDraftPersist: () => this.beginDraftPersist(),
      finishDraftPersist: (version, saved) => this.finishDraftPersist(version, saved),
      saveDraftForPath: (path, draft) => this.saveDraftRecord(path, draft),
      updateActions: () => this.updateActions(),
      onCoverUpdated: () => this.renderCardPreview(),
      markPreflightStaleAndSchedule: () => {
        this.preflightStale = true;
        this.preflight.schedule();
      },
      openTrackedModal: (modal, onClose) => this.openTrackedModal(modal, onClose),
      errorText: (error) => this.errorText(error),
    });
    this.localImages = new WorkspaceLocalImagesController({
      app: this.app,
      plugin: this.plugin,
      contentEl: this.contentEl,
      interaction: this.interaction,
      isClosed: () => this.closed,
      isLoading: () => this.loading,
      getArticle: () => this.article,
      getArticleFile: () => this.articleFile,
      getDraft: () => this.draft,
      getImagesPanel: () => this.imagesPanel,
      readSource: (file) => this.readSource(file),
      getSourceEditor: () => this.sourceEditor,
      clearSourceEditor: () => { this.sourceEditor = null; },
      setSuppressSourceRefresh: (suppressed) => { this.suppressSourceRefresh = suppressed; },
      commitCover: (sourcePath, coverPath) => this.commitCover(sourcePath, coverPath),
      refresh: (options) => this.refresh(options),
      updateActions: () => this.updateActions(),
      modalTracker: () => this.modalTracker(),
      errorText: (error) => this.errorText(error),
    });
  }

  getViewType(): string { return WORKSPACE_VIEW_TYPE; }
  getDisplayText(): string { return "墨流"; }
  getIcon(): string { return MOLIU_ICON; }
  shouldFollow(): boolean { return this.following; }
  hasPendingRefresh(): boolean { return this.needsRefresh || this.loading; }

  private saveDraftRecord(path: string, draft: ArticleDraft): Promise<void> {
    return this.plugin.saveArticleDraft(path, draft, this);
  }
  private syncWorkbenchTheme(): void {
    if (this.shell?.dataset) this.shell.dataset.uiTheme = this.plugin.settings.workbenchTheme || "ink";
  }
  private setSaveStatus(state: "empty" | "saving" | "saved" | "error", text: string, title: string): void {
    if (!this.statusEl) return;
    if (this.statusEl.dataset) this.statusEl.dataset.state = state;
    this.statusEl.setText(text);
    this.statusEl.setAttribute("title", title);
  }
  private setButtonLabel(button: HTMLButtonElement, text: string): void {
    const label = button.querySelector?.<HTMLElement>(".ml-btn-label");
    if (label) label.setText(text);
    else button.setText(text);
  }
  private iconTextButton(parent: HTMLElement, text: string, icon: string, action: () => void, cls = ""): HTMLButtonElement {
    const button = parent.createEl("button", { cls, attr: { type: "button" } });
    setIcon(button.createSpan({ cls: "ml-btn-icon", attr: { "aria-hidden": "true" } }), icon);
    button.createSpan({ cls: "ml-btn-label", text });
    button.addEventListener("click", action);
    return button;
  }
  private hasWechatConfigured(): boolean {
    return Boolean((this.plugin.settings.wechatAppId || "").trim() && this.plugin.getWechatSecret?.());
  }
  private draftActionLabel(): string {
    return draftMediaIdForAccount(this.draft, this.plugin.settings.wechatAppId) ? "更新微信草稿" : "存微信草稿";
  }
  private beginDraftPersist(): number {
    return ++this.savedVersion;
  }
  private finishDraftPersist(version: number, saved: boolean): void {
    if (this.closed || version !== this.savedVersion) return;
    const hadSaveError = this.draftSaveFailed;
    this.draftSaveFailed = !saved;
    if (saved) {
      this.setSaveStatus("saved", "排版已保存", "本篇排版设置已保存到 Obsidian");
      if (hadSaveError) this.messageEl?.hide();
      this.flushPendingExternalSync();
    } else {
      this.setSaveStatus("error", "排版未保存", "排版保存失败，请重试");
    }
  }

  handleRename(oldPath: string, newPath: string): void {
    this.sourceChanged(oldPath); this.sourceChanged(newPath);
    if (this.draft.coverPath === oldPath) { this.draft.coverPath = newPath; this.cover.showCover(); this.renderCardPreview(); }
    if (this.articleFile?.path === newPath) {
      this.fileNameEl?.setText(this.articleFile.basename);
      this.fileNameEl?.setAttribute("title", newPath);
      this.app.workspace.requestSaveLayout();
    }
  }
  handleDelete(path: string): void {
    const stillExists = Boolean(this.app.vault.getFileByPath?.(path));
    if (this.draft.coverPath === path && !stillExists) {
      this.draft.coverPath = null;
      this.cover.showCover();
      this.renderCardPreview();
      this.preflightStale = true;
      this.updateActions();
      this.preflight.schedule();
    }
    if (this.articleFile?.path === path && !stillExists) {
      this.detachEditorScroll();
      this.cancelScheduledRender(); this.cancelSourceRefresh(); this.preflight.cancel();
      this.refreshVersion++; this.savedVersion++;
      this.loading = false;
      this.needsRefresh = false;
      this.draftSaveFailed = false;
      this.pendingExternalSync = null;
      this.articleFile = null; this.article = null; this.sourceEditor = null;
      this.sourceImageLinks = []; this.sourceBody = ""; this.sourceLineMap = []; this.sourceLineOffset = 0;
      this.undo = null; this.draft = newDraft(this.plugin.settings);
      this.preflight.reset(); this.closePanel(false); this.clearPreviewError(); this.coverError?.hide();
      if (this.surface) { if (typeof this.surface.clear === "function") this.surface.clear(); else this.surface.frame.srcdoc = ""; }
      this.fileNameEl?.setText("选择一篇笔记"); this.fileNameEl?.setAttribute("title", "");
      this.setSaveStatus("empty", "", "");
      this.syncFields(); this.updateActions();
      this.message("当前笔记已删除，请选择其他笔记。");
      this.app.workspace.requestSaveLayout();
      return;
    }
    this.sourceChanged(path);
  }
  private isInteractionBusy(): boolean {
    return this.interaction.isBusy();
  }
  private hasActiveDraftEditorFocus(): boolean {
    if (this.panelMode !== "info" && this.panelMode !== "cover") return false;
    const active = this.panel?.ownerDocument?.activeElement ?? null;
    if (!active) return false;
    const inInfo = Boolean(this.infoPanel && typeof this.infoPanel.contains === "function" && this.infoPanel.contains(active));
    const inCover = Boolean(this.coverPanel && typeof this.coverPanel.contains === "function" && this.coverPanel.contains(active));
    return inInfo || inCover;
  }
  private shouldDeferExternalSync(): boolean {
    return this.isInteractionBusy() || this.draftSaveFailed || this.hasActiveDraftEditorFocus();
  }
  private flushPendingExternalSync(): void {
    if (this.pendingExternalSync && !this.closed && !this.shouldDeferExternalSync()) {
      const pending = this.pendingExternalSync;
      this.pendingExternalSync = null;
      this.handleExternalSettingsChange(pending.imageOptimizationChanged);
    }
  }
  handleExternalSettingsChange(imageOptimizationChanged = false): void {
    if (this.closed) return;
    this.syncWorkbenchTheme();
    if (!this.articleFile) {
      this.draft = newDraft(this.plugin.settings);
      this.undo = null;
      this.syncFields();
      this.updateActions();
      return;
    }
    if (this.shouldDeferExternalSync()) {
      this.pendingExternalSync = {
        imageOptimizationChanged: Boolean(this.pendingExternalSync?.imageOptimizationChanged || imageOptimizationChanged),
      };
      this.updateActions();
      return;
    }
    const nextDraft = { ...this.plugin.getDraft(this.articleFile.path) };
    const merged = this.article ? refreshTitle(nextDraft, this.article.title) : nextDraft;
    const draftChanged = !draftsEqual(this.draft, merged);
    if (draftChanged) {
      this.draft = merged;
      this.undo = null;
    }
    const hasSavedDraft = Boolean(this.plugin.drafts[this.articleFile.path]);
    this.setSaveStatus(hasSavedDraft ? "saved" : "empty", hasSavedDraft ? "排版已保存" : "", hasSavedDraft ? "本篇排版设置已保存到 Obsidian" : "");
    if (draftChanged) this.syncFields();
    this.updateActions();
    if (this.panelMode === "preflight") this.preflight.render();
    if (imageOptimizationChanged) {
      if (this.isVisible()) void this.refresh();
      else {
        this.needsRefresh = true;
        this.preflightStale = true;
        this.preflight.updateStatus();
      }
    } else if (draftChanged && this.article) {
      if (this.isVisible()) this.renderCurrentArticle();
      else {
        this.needsRefresh = true;
        this.preflightStale = true;
        this.preflight.updateStatus();
      }
    }
  }
  getState(): Record<string, unknown> {
    return {
      schemaVersion: 2,
      file: this.articleFile?.path,
      previewMode: this.previewMode,
      previewLayout: this.previewLayout,
      previewColorScheme: this.previewColorScheme,
      previewFontScale: this.previewFontScale,
      syncScroll: this.syncScroll,
      following: this.following,
    };
  }
  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const saved = record(state), path = typeof saved.file === "string" ? saved.file : null;
    this.following = saved.following !== false;
    this.previewLayout = saved.previewLayout === "reading" ? "reading" : "device";
    this.previewColorScheme = saved.previewColorScheme === "dark" ? "dark" : "light";
    this.previewFontScale = saved.previewFontScale === 1.3 ? 1.3 : 1;
    this.syncScroll = saved.syncScroll !== false;
    this.surface?.setLayout(this.previewLayout);
    this.surface?.setColorScheme?.(this.previewColorScheme);
    this.surface?.setFontScale?.(this.previewFontScale);
    this.surface?.setSyncScroll?.(this.syncScroll);
    this.syncDarkToggleButton();
    this.syncFontScaleButton();
    const file = path ? this.app.vault.getFileByPath(path) : this.app.workspace.getActiveFile();
    if (file?.extension === "md") {
      if (!this.plugin.drafts[file.path] && saved.draft) {
        const legacy = readDraft({ ...record(saved.draft), coverPath: saved.coverPath }, this.plugin.settings, saved.schemaVersion !== 2);
        await this.saveDraftRecord(file.path, legacy).catch(() => new Notice("旧排版未能保存，请重试。"));
      }
      this.setArticleFile(file);
    }
    const mode = saved.previewMode === "android" || saved.previewMode === "web" || saved.previewMode === "cards" ? saved.previewMode : "iphone";
    this.setPreviewMode(mode, false);
    await super.setState(state, result);
    if (path && !file) this.message("找不到这篇笔记。笔记可能已移动或删除，请选择其他笔记。", true);
    else if (this.isVisible()) await this.refresh();
    else this.needsRefresh = true;
    if (this.followInput) this.followInput.checked = this.following;
  }
  setArticleFile(file: TFile | null): void {
    if (file?.extension !== "md" || this.articleFile === file) return;
    this.cancelScheduledRender(); this.cancelSourceRefresh(); this.detachEditorScroll(); this.bodyHeadingLines = []; this.sourceImageLinks = []; this.sourceEditor = null; this.sourceBody = ""; this.sourceLineMap = []; this.sourceLineOffset = 0; this.refreshVersion++; this.savedVersion++;
    this.articleFile = file; this.article = null; this.undo = null;
    this.draftSaveFailed = false;
    this.pendingExternalSync = null;
    this.draft = { ...this.plugin.getDraft(file.path) };
    const hasSavedDraft = Boolean(this.plugin.drafts[file.path]);
    this.setSaveStatus(hasSavedDraft ? "saved" : "empty", hasSavedDraft ? "排版已保存" : "", hasSavedDraft ? "本篇排版设置已保存到 Obsidian" : "");
    this.preflight.reset();
    this.closePanel(false); this.syncFields(); this.updateActions();
    this.clearPreviewError();
    this.coverError?.hide();
    this.messageEl?.hide();
    if (this.surface) { if (typeof this.surface.clear === "function") this.surface.clear(); else this.surface.frame.srcdoc = ""; }
    this.fileNameEl?.setText(file.basename); this.fileNameEl?.setAttribute("title", file.path);
  }
  followFile(file: TFile): void {
    if (this.closed || !this.following || this.articleFile === file) return;
    this.setArticleFile(file);
    if (this.isVisible()) void this.refresh();
    else this.needsRefresh = true;
  }
  private isVisible(): boolean {
    return typeof this.containerEl?.isShown === "function" ? this.containerEl.isShown() : true;
  }
  private flushPendingRefresh(): void {
    if (this.closed || !this.needsRefresh || this.loading || !this.isVisible()) return;
    this.needsRefresh = false;
    void this.refresh();
  }
  async onOpen(): Promise<void> {
    this.metadataButtons = [];
    this.closed = false; this.contentEl.empty(); this.contentEl.addClass("editorial-publisher-view");
    const shell = this.shell = this.contentEl.createDiv({ cls: "ml-shell" });
    this.syncWorkbenchTheme();
    const header = shell.createDiv({ cls: "ml-header" });
    const brand = header.createDiv({ cls: "ml-brand" }); setIcon(brand.createSpan({ attr: { "aria-hidden": "true" } }), MOLIU_ICON); brand.createEl("strong", { text: "墨流" });
    const source = header.createDiv({ cls: "ml-source" });
    this.fileNameEl = this.button(source, "选择一篇笔记", () => this.chooseNote(), "ml-source-name");
    this.statusEl = source.createSpan({ cls: "ml-save-status", attr: { role: "status" } });
    const actions = header.createDiv({ cls: "ml-header-actions" });
    this.followInput = this.toggle(actions, "跟随笔记", this.following, value => {
      this.following = value; this.app.workspace.requestSaveLayout();
      if (value) { this.setArticleFile(this.app.workspace.getActiveFile()); void this.refresh(); }
      this.message(value ? "已跟随当前笔记。" : "已固定这篇。浏览其他笔记不会切换预览。");
    });
    this.followInput.title = "开启时自动切换到当前笔记；关闭时固定本篇，内容仍会自动更新。";
    this.iconButton(actions, "插件设置", "settings", () => this.plugin.openSettings());
    const toolbar = shell.createDiv({ cls: "ml-toolbar" });
    const theme = toolbar.createDiv({ cls: "ml-theme-control" }); theme.createSpan({ cls: "ml-theme-label", text: "排版主题" });
    this.themeSwatch = theme.createSpan({ cls: "ml-theme-swatch", attr: { "aria-hidden": "true" } });
    this.themeSwatch.createSpan(); this.themeSwatch.createSpan();
    this.themeSelect = theme.createEl("select", { attr: { "aria-label": "排版主题" } });
    for (const item of publisherThemes) this.themeSelect.createEl("option", { text: item.name, value: item.id, attr: { title: `${item.name} · ${item.description}` } });
    this.themeSelect.addEventListener("change", () => { this.draft.theme = this.themeSelect?.value || "editorial"; this.updateThemeSwatch(); this.edited(); });
    const tools = toolbar.createDiv({ cls: "ml-document-tools" });
    for (const [mode, label, icon, tooltip] of [
      ["info", "信息", "file-text", "文章信息（标题、作者与正文装饰）"],
      ["cover", "封面", "image", "封面设置"],
      ["preflight", "检查", "check-circle", "发前检查"],
    ] as const) {
      const button = this.button(tools, label, () => this.openPanel(mode, button), "ml-tool");
      button.title = tooltip;
      button.setAttribute("aria-label", tooltip);
      setIcon(button.createSpan({ cls: "ml-tool-icon" }), icon); button.setAttribute("aria-expanded", "false"); button.dataset.panel = mode;
      if (mode === "preflight") this.preflightButton = button;
    }
    const devices = toolbar.createDiv({ cls: "ml-device-controls" });
    const segments = devices.createDiv({ cls: "ml-segments", attr: { "aria-label": "阅读预览模式" } });
    this.deviceSelect = devices.createEl("select", { cls: "ml-device-select", attr: { "aria-label": "预览设备" } });
    for (const [mode, label] of [["iphone", "iPhone"], ["android", "安卓"], ["web", "桌面"], ["cards", "卡片"]] as const) {
      const button = this.button(segments, label, () => this.setPreviewMode(mode)); button.dataset.mode = mode;
      this.deviceSelect.createEl("option", { text: label, value: mode });
    }
    this.deviceSelect.addEventListener("change", () => this.setPreviewMode(this.deviceSelect?.value as PreviewMode));
    this.fontScaleButton = this.button(devices, "A+", () => {
      this.setPreviewFontScale(this.previewFontScale === 1.3 ? 1 : 1.3);
    }, "ml-icon-button ml-font-scale-toggle");
    this.syncFontScaleButton();
    this.darkToggleButton = this.iconButton(devices, "微信深色预览", "moon", () => {
      this.setPreviewColorScheme(this.previewColorScheme === "dark" ? "light" : "dark");
    });
    this.darkToggleButton.addClass("ml-dark-toggle");
    this.syncDarkToggleButton();
    this.messageEl = shell.createDiv({ cls: "ml-message", attr: { role: "status" } }); this.messageEl.hide();
    this.previewErrorEl = shell.createDiv({ cls: "ml-preview-error", attr: { role: "alert" } }); this.previewErrorEl.hide();
    const body = shell.createDiv({ cls: "ml-body" });
    this.surface = new PreviewSurface(body, {
      onExpand: () => this.expandPreview(),
      onLayoutChange: (layout) => {
        this.previewLayout = layout;
        this.app.workspace.requestSaveLayout();
        if (this.article) {
          this.surface?.render(this.article.html, getPublisherTheme(this.draft.theme).styles.body, this.draft, true, () => {
            if (!this.closed && this.syncScroll && this.previewMode !== "cards") {
              this.bindEditorScroll();
              if (this.editorScroller && this.editorScroller.scrollTop > 0) this.syncPreviewToEditor();
            }
          });
        }
      },
      onSyncScrollToggle: () => this.setSyncScroll(!this.syncScroll),
    });
    this.surface.setLayout(this.previewLayout);
    this.surface.setColorScheme?.(this.previewColorScheme);
    this.surface.setFontScale?.(this.previewFontScale);
    this.surface.setSyncScroll?.(this.syncScroll);
    this.previewStatusEl = body.createSpan({ cls: "ml-preview-status", attr: { role: "status", "aria-live": "polite" } });
    this.previewStatusEl.hide();
    this.panel = body.createDiv({ cls: "ml-panel", attr: { role: "region", "aria-label": "本篇排版" } }); this.panel.hide();
    this.panel.addEventListener("focusout", () => {
      this.contentEl.win?.setTimeout(() => this.flushPendingExternalSync(), 0);
    });
    const panelHeader = this.panel.createDiv({ cls: "ml-panel-header" });
    this.iconButton(panelHeader, "返回预览", "arrow-left", () => this.closePanel());
    this.panelTitle = panelHeader.createEl("h2"); this.iconButton(panelHeader, "关闭面板", "x", () => this.closePanel());
    const scroll = this.panel.createDiv({ cls: "ml-panel-scroll" });
    this.infoPanel = scroll.createDiv(); this.coverPanel = scroll.createDiv(); this.imagesPanel = scroll.createDiv(); this.preflightPanel = scroll.createDiv();
    this.buildInfo(this.infoPanel); this.buildCover(this.coverPanel); this.buildPreflight(this.preflightPanel);
    this.button(this.panel.createDiv({ cls: "ml-panel-bottom" }), "返回预览", () => this.closePanel());
    shell.addEventListener("keydown", event => this.panelKeys(event));
    const footer = shell.createDiv({ cls: "ml-footer" });
    const footerStatus = footer.createDiv({ cls: "ml-footer-status" });
    this.imagesButton = this.iconTextButton(footerStatus, "读取图片状态…", "image", () => { if (this.imagesButton) this.openPanel("images", this.imagesButton); }, "ml-status-chip ml-image-summary");
    this.imagesButton.dataset.panel = "images"; this.imagesButton.setAttribute("aria-expanded", "false");
    this.preflightStatusEl = this.button(footerStatus, "检查待运行", () => this.openPanel("preflight", this.preflightStatusEl ?? footerStatus), "ml-status-chip ml-preflight-status");
    this.preflightStatusEl.setAttribute("aria-live", "polite"); this.preflightStatusEl.dataset.severity = "info";
    const copyActions = footer.createDiv({ cls: "ml-copy-actions" });
    this.copyButton = this.iconTextButton(copyActions, "复制正文", "copy", () => void this.copyArticle(), "ml-action-button ml-copy-button ml-primary");
    this.draftButton = this.iconTextButton(copyActions, "存微信草稿", "send", () => void this.sendDraft(), "ml-action-button ml-draft-button ml-secondary");
    this.draftButton.title = "通过微信接口存入公众号草稿箱（仅存草稿，不会群发）；已同步过的文章会原地更新。";
    const footerQuick = footer.createDiv({ cls: "ml-footer-quick" });
    this.metadataCopyButton(footerQuick, "title", "ml-quick-action");
    this.metadataCopyButton(footerQuick, "author", "ml-quick-action");
    this.pasteCheckButton = this.button(footerQuick, "粘贴测试", () => this.openPasteCheck(), "ml-quick-action");
    this.lastInertBlocked = null;
    const Observer = (shell.win as (Window & { ResizeObserver?: typeof ResizeObserver }) | undefined)?.ResizeObserver ?? ResizeObserver;
    const observer = this.observer = new Observer(() => { this.updatePanelInert(); this.flushPendingRefresh(); }); observer.observe(shell);
    this.syncFields(); this.setPreviewMode(this.previewMode, false); this.updateActions();
    this.watchSource();
    if (this.articleFile) await this.refresh();
  }
  private watchSource(): void {
    // Following controls which note is selected. A pinned note still stays live.
    this.registerEvent(this.app.workspace.on("editor-change", (editor, info) => {
      if (info.file?.path === this.articleFile?.path) {
        this.sourceEditor = { editor, info }; this.scheduleSourceRefresh();
      }
    }));
    const changed = (file: { path: string }) => this.sourceChanged(file.path);
    this.registerEvent(this.app.vault.on("modify", file => {
      if (file.path === this.articleFile?.path && this.sourceEditor?.info.file?.path !== file.path) this.sourceEditor = null;
      changed(file);
    }));
    this.registerEvent(this.app.vault.on("create", changed));
    // Pasting can insert the link before Obsidian has indexed its attachment.
    this.registerEvent(this.app.metadataCache.on("changed", file => {
      if (file.path === this.articleFile?.path) this.scheduleSourceRefresh();
    }));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => { this.flushPendingRefresh(); this.bindEditorScroll(); }));
    this.registerEvent(this.app.workspace.on("layout-change", () => { this.flushPendingRefresh(); this.bindEditorScroll(); }));
  }
  private sourceChanged(path: string): void {
    if (!this.articleFile || this.suppressSourceRefresh) return;
    const relevant = path === this.articleFile.path || this.sourceImageLinks.some(link =>
      link === path || this.app.metadataCache.getFirstLinkpathDest(link, this.articleFile!.path)?.path === path ||
      // Also detect newly created/deleted attachments not yet in the link index.
      link === path.split("/").at(-1));
    if (relevant) this.scheduleSourceRefresh();
  }
  private scheduleSourceRefresh(): void {
    if (this.closed || !this.articleFile) return;
    // Invalidate older async work immediately, including during the debounce.
    this.refreshVersion++; this.cancelSourceRefresh();
    if (!this.isVisible()) {
      this.loading = false; this.article = null; this.needsRefresh = true;
      this.updateActions();
      return;
    }
    this.loading = true; this.clearPreviewError(); this.updateActions();
    this.sourceRefreshTimer = this.contentEl.win.setTimeout(() => {
      this.sourceRefreshTimer = null; void this.refresh();
    }, 300);
  }
  private cancelSourceRefresh(): void {
    if (this.sourceRefreshTimer !== null) this.contentEl.win.clearTimeout(this.sourceRefreshTimer);
    this.sourceRefreshTimer = null;
  }
  private async readSource(file: TFile, options: { preferDisk?: boolean } = {}): Promise<string> {
    if (!options.preferDisk && this.sourceEditor) {
      if (this.sourceEditor.info.file?.path === file.path) {
        const leaves = this.app.workspace.getLeavesOfType("markdown");
        const stillOpen = !leaves.length || leaves.some(leaf =>
          (leaf.view as unknown) === this.sourceEditor?.info || (leaf.view as { editor?: Editor }).editor === this.sourceEditor?.editor);
        if (stillOpen) return this.sourceEditor.editor.getValue();
      }
      this.sourceEditor = null;
    }
    const diskText = await this.app.vault.cachedRead(file);
    if (!options.preferDisk) {
      const diskNorm = normalizeEol(diskText);
      const leaves = this.app.workspace.getLeavesOfType("markdown");
      for (const leaf of leaves) {
        const candidate = leaf.view as { file?: TFile | null; data?: unknown; editor?: Editor };
        // Only trust an untracked open MarkdownView buffer when its loaded disk baseline
        // (`view.data`) matches `diskText`, avoiding stale buffers during tab switches.
        if (
          candidate.file?.path === file.path
          && typeof candidate.data === "string"
          && typeof candidate.editor?.getValue === "function"
          && normalizeEol(candidate.data) === diskNorm
        ) {
          return candidate.editor.getValue();
        }
      }
    }
    return diskText;
  }
  private buildInfo(parent: HTMLElement): void {
    parent.createEl("p", { text: "标题、作者分别粘贴到公众号对应栏位。修改只用于本篇文章，不改源笔记。", cls: "ml-intro" });
    this.titleInput = this.field(parent, "文章标题", "默认读取笔记标题", value => {
      this.draft.title = value; this.draft.titleEdited = true;
      if (!this.draft.coverEdited) this.draft.coverTitle = value;
      this.edited();
    });
    const titleActions = parent.createDiv({ cls: "ml-field-actions" });
    this.metadataCopyButton(titleActions, "title");
    this.button(titleActions, "恢复笔记标题", () => {
      if (!this.article) return; this.draft = refreshTitle({ ...this.draft, titleEdited: false }, this.article.title); this.syncFields(); this.edited();
    }, "ml-text-button");
    this.authorInput = this.field(parent, "作者（可选）", "填写公众号作者栏", value => { this.draft.author = value; this.edited(); });
    this.metadataCopyButton(parent.createDiv({ cls: "ml-field-actions" }), "author");
    const decorations = parent.createEl("details", { cls: "ml-decorations" });
    this.decorationSummary = decorations.createEl("summary", { text: "正文装饰 · 未启用" });
    decorations.createEl("p", { text: "以下内容会进入正文；通常无需重复标题、公众号名和作者。", cls: "ml-hint" });
    this.repeatedInfoEl = decorations.createDiv({ cls: "ml-repeated-info" });
    this.repeatedInfoEl.createEl("p", { text: "此篇在正文中另加了标题、公众号名或署名。", cls: "ml-hint" });
    this.button(this.repeatedInfoEl, "移除重复信息", () => {
      this.undo = { ...this.draft };
      this.draft.showTitle = false; this.draft.showAccount = false; this.draft.bodySignature = "";
      this.draft.legacyDecorations = false;
      this.syncFields(); this.edited();
      this.showTitleInput?.focus({ preventScroll: true });
    }, "ml-text-button");
    this.showTitleInput = this.toggle(decorations, "正文开头另加标题", this.draft.showTitle, value => { this.draft.showTitle = value; this.edited(); });
    this.showAccountInput = this.toggle(decorations, "正文显示公众号名", this.draft.showAccount, value => { this.draft.showAccount = value; this.edited(); });
    this.signatureInput = this.field(decorations, "正文署名", "例如：文 / 小墨", value => { this.draft.bodySignature = value; this.edited(); });
    const labels = decorations.createDiv({ cls: "ml-decoration-fields" });
    this.labelInput = this.field(labels, "栏目", "如：技术随笔", value => { this.draft.label = value; this.edited(); });
    this.numberInput = this.field(labels, "期号", "如：03", value => { this.draft.number = value; this.edited(); });
    const reset = parent.createDiv({ cls: "ml-reset" });
    this.button(reset, "恢复默认排版", () => this.confirmReset(), "ml-text-button");
    reset.createEl("p", { text: "采用插件默认值，保留手工标题、期号和封面。旧版附加文案也会更新。", cls: "ml-hint" });
    this.undoButton = this.button(reset, "撤销上次排版调整", () => {
      if (this.undo) { this.draft = this.undo; this.undo = null; this.syncFields(); this.edited(); this.titleInput?.focus({ preventScroll: true }); }
    }, "ml-text-button"); this.undoButton.hide();
  }
  private buildCover(parent: HTMLElement): void {
    parent.createEl("p", { text: "封面单独保存，不随正文复制。", cls: "ml-intro" });
    this.coverEmpty = parent.createDiv({ text: "还没有封面\n生成一张，或导入已有图片", cls: "ml-cover-empty" });
    const preview = this.button(parent, "", () => this.cover.showCoverModal(), "ml-cover-preview"); preview.setAttribute("aria-label", "查看封面大图");
    this.coverImage = preview.createEl("img", { attr: { alt: "本篇文章封面" } });
    this.coverImage.addEventListener("load", () => this.coverInfo?.setText(`${this.coverImage?.naturalWidth} × ${this.coverImage?.naturalHeight} px · 已保存到附件`));
    this.coverImage.addEventListener("error", () => this.coverInfo?.setText("封面无法读取，请重新生成或导入。"));
    this.coverInfo = parent.createDiv({ cls: "ml-hint" });
    this.coverActions = parent.createDiv({ cls: "ml-cover-actions" });
    this.button(this.coverActions, "保存封面", () => void this.cover.downloadCover()); this.button(this.coverActions, "查看大图", () => this.cover.showCoverModal(), "ml-text-button");
    this.coverTitleInput = this.field(parent, "封面标题", "可用 | 手动分行", value => { this.draft.coverTitle = value; this.draft.coverEdited = true; this.saveDraft(); });
    parent.createEl("p", { text: "可用 | 手动分行，最多三行。不会改变文章标题。", cls: "ml-hint" });
    this.coverError = parent.createDiv({ cls: "ml-cover-error", attr: { role: "alert" } }); this.coverError.hide();
    this.generateButton = this.button(parent, "生成封面", () => void this.createCover(), "ml-full-button");
    this.importButton = this.button(parent, "导入图片", () => this.coverInput?.click(), "ml-full-button");
    // File-format names retain their standard capitalization.
    const formatHint = "PNG、JPEG、WebP · 最大 10 MB。更换封面不会删除旧文件。";
    parent.createEl("p", { text: formatHint, cls: "ml-hint" });
    this.coverInput = parent.createEl("input", { type: "file", attr: { accept: ".png,.jpg,.jpeg,.webp", hidden: "hidden" } });
    this.coverInput.addEventListener("change", () => void this.cover.importCover());
  }
  private field(parent: HTMLElement, label: string, placeholder: string, change: (value: string) => void): HTMLInputElement {
    const field = parent.createEl("label", { cls: "ml-field" }); field.createSpan({ text: label });
    const input = field.createEl("input", { type: "text", placeholder, attr: { "aria-label": label } }); input.addEventListener("input", () => change(input.value)); return input;
  }
  private toggle(parent: HTMLElement, label: string, checked: boolean, change: (value: boolean) => void): HTMLInputElement {
    const field = parent.createEl("label", { cls: "ml-toggle" }); field.createSpan({ text: label });
    const input = field.createEl("input", { type: "checkbox", attr: { role: "switch", "aria-label": label } }); input.checked = checked; input.addEventListener("change", () => change(input.checked)); return input;
  }
  private button(parent: HTMLElement, text: string, action: () => void, cls = ""): HTMLButtonElement {
    const button = parent.createEl("button", { text, cls, attr: { type: "button" } }); button.addEventListener("click", action); return button;
  }
  private metadataCopyButton(parent: HTMLElement, field: "title" | "author", cls = ""): void {
    const button = this.button(parent, field === "title" ? "复制标题" : "复制作者", () => void this.copyMetadata(field), cls);
    this.metadataButtons.push({ field, button });
  }
  private iconButton(parent: HTMLElement, label: string, icon: string, action: () => void): HTMLButtonElement {
    const button = this.button(parent, "", action, "ml-icon-button"); button.setAttribute("aria-label", label); button.title = label; setIcon(button, icon); return button;
  }
  private chooseNote(): void {
    const files = this.app.vault.getMarkdownFiles();
    const choose = (file: TFile) => { this.setArticleFile(file); void this.refresh(); };
    this.openTrackedModal(new class extends FuzzySuggestModal<TFile> {
      getItems(): TFile[] { return files; }
      getItemText(file: TFile): string { return file.path; }
      onChooseItem(file: TFile): void { choose(file); }
    }(this.app));
  }
  private openPanel(mode: "info" | "cover" | "images" | "preflight", opener: HTMLElement): void {
    if (this.panelMode === mode) { this.closePanel(); return; }
    this.panelMode = mode; this.panelOpener = opener; this.panel?.show();
    this.infoPanel?.toggle(mode === "info"); this.coverPanel?.toggle(mode === "cover");
    this.imagesPanel?.toggle(mode === "images"); this.preflightPanel?.toggle(mode === "preflight");
    if (mode === "images") this.localImages.renderImageList();
    if (mode === "preflight") { this.preflight.render(); void this.preflight.check(false); }
    this.panelTitle?.setText(mode === "info" ? "文章信息" : mode === "cover" ? "封面（可选）" : mode === "preflight" ? "发前检查" : "图片与补图");
    this.syncFields(); this.updatePanelInert(); this.updateExpanded();
    this.panel?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }
  private closePanel(focus = true): void {
    this.panelMode = null; this.panel?.hide(); this.updatePanelInert(); this.updateExpanded();
    if (focus) this.panelOpener?.focus({ preventScroll: true });
    this.flushPendingExternalSync();
  }
  private updateExpanded(): void {
    this.shell?.querySelectorAll<HTMLElement>("[data-panel]").forEach(button => button.setAttribute("aria-expanded", String(button.dataset.panel === this.panelMode)));
  }
  private updatePanelInert(): void {
    const blocked = Boolean(this.panelMode && (this.shell?.clientWidth ?? 0) < 900);
    if (blocked === this.lastInertBlocked) return;
    this.lastInertBlocked = blocked;
    this.shell?.querySelectorAll<HTMLElement>(".ml-preview-surface").forEach(el => { el.inert = blocked; });
  }
  private panelKeys(event: KeyboardEvent): void {
    if (!this.panelMode || event.key !== "Escape") return;
    event.preventDefault();
    this.closePanel();
  }
  private syncFields(): void {
    for (const [input, value] of [[this.titleInput, this.draft.title], [this.authorInput, this.draft.author], [this.signatureInput, this.draft.bodySignature], [this.labelInput, this.draft.label], [this.numberInput, this.draft.number], [this.coverTitleInput, this.draft.coverTitle], [this.themeSelect, this.draft.theme]] as const) if (input && input.value !== value) input.value = value;
    if (this.showTitleInput) this.showTitleInput.checked = this.draft.showTitle;
    if (this.showAccountInput) { this.showAccountInput.checked = this.draft.showAccount; this.showAccountInput.disabled = !this.draft.account.trim(); }
    this.updateThemeSwatch();
    this.updateDecorationState();
    this.undoButton?.toggle(Boolean(this.undo));
    this.cover.showCover();
    this.renderCardPreview();
  }
  private updateThemeSwatch(): void {
    const current = getPublisherTheme(this.draft.theme);
    this.themeSwatch?.style.setProperty("--ml-swatch-accent", current.swatch.accent);
    this.themeSwatch?.style.setProperty("--ml-swatch-surface", current.swatch.surface);
    this.themeSwatch?.style.setProperty("--ml-swatch-ink", current.swatch.ink);
    if (this.themeSwatch) this.themeSwatch.title = `${current.name} · ${current.description}`;
  }
  private updateDecorationState(): void {
    const repeated = Boolean((this.draft.showTitle && this.article?.hasSourceTitle) || (this.draft.showAccount && this.draft.account.trim()) || this.draft.bodySignature?.trim() || this.draft.legacyDecorations);
    this.repeatedInfoEl?.toggle(repeated);
    this.decorationSummary?.setText(`正文装饰 · ${repeated || this.draft.label.trim() || this.draft.number.trim() ? "已启用" : "未启用"}`);
  }
  private edited(): void { this.preflightStale = true; this.saveDraft(); this.updateDecorationState(); this.updateActions(); this.scheduleRender(); }
  private saveDraft(): void {
    if (!this.articleFile) return;
    const version = this.beginDraftPersist();
    this.setSaveStatus("saving", "排版保存中…", "正在保存本篇排版");
    void this.saveDraftRecord(this.articleFile.path, this.draft).then(() => {
      this.finishDraftPersist(version, true);
    }).catch(() => {
      if (!this.closed && version === this.savedVersion) {
        this.finishDraftPersist(version, false);
        this.message("排版设置未保存，当前修改仍保留。", true);
        if (this.messageEl) this.button(this.messageEl, "重试保存", () => this.saveDraft());
      }
    });
    this.app.workspace.requestSaveLayout();
  }
  private scheduleRender(): void {
    this.cancelScheduledRender(); this.renderTimer = this.contentEl.win.setTimeout(() => { this.renderTimer = null; this.renderCurrentArticle(); }, 150);
  }
  private cancelScheduledRender(): void { if (this.renderTimer !== null) this.contentEl.win.clearTimeout(this.renderTimer); this.renderTimer = null; }
  private syncFontScaleButton(): void {
    const button = this.fontScaleButton;
    if (!button) return;
    const disabled = this.previewMode === "cards";
    const large = this.previewFontScale === 1.3;
    const label = disabled
      ? "卡片预览不支持字号缩放"
      : large
        ? "大字预览 130%（点击恢复标准）"
        : "切换为微信大字预览（130%）";
    button.disabled = disabled;
    button.setAttribute("aria-pressed", String(large));
    button.setAttribute("aria-label", label);
    button.title = label;
  }
  private setPreviewFontScale(scale: PreviewFontScale, persist = true): void {
    this.previewFontScale = scale;
    this.surface?.setFontScale?.(scale);
    this.syncFontScaleButton();
    if (persist) this.app.workspace.requestSaveLayout();
    if (this.article && this.previewMode !== "cards") this.surface?.render(this.article.html, getPublisherTheme(this.draft.theme).styles.body, this.draft);
  }
  private setSyncScroll(enabled: boolean, persist = true): void {
    this.syncScroll = enabled;
    this.surface?.setSyncScroll?.(enabled);
    if (persist) this.app.workspace.requestSaveLayout();
    if (enabled) {
      this.bindEditorScroll();
      this.syncPreviewToEditor();
    }
  }
  private renderCardPreview(): void {
    if (!this.surface?.renderCards) return;
    const title = this.draft.title || this.article?.title || "";
    const digest = this.article
      ? (this.article.bodyPlainText !== undefined
        ? draftDigestFromBody(this.article.bodyPlainText, title)
        : draftDigest(this.article.plainText, title, this.draft.author))
      : "";
    const coverFile = this.draft.coverPath ? this.app.vault.getFileByPath(this.draft.coverPath) : null;
    const coverUrl = coverFile ? this.app.vault.getResourcePath(coverFile) : null;
    this.surface.renderCards({
      title,
      account: this.draft.account,
      digest,
      coverUrl,
      onOpenCover: () => this.openPanel("cover", this.shell?.querySelector<HTMLElement>('[data-panel="cover"]') ?? this.contentEl),
    });
  }
  private bindEditorScroll(): void {
    if (this.closed || !this.articleFile) { this.detachEditorScroll(); return; }
    const activeView = this.app.workspace.getActiveViewOfType?.(MarkdownView);
    const targetView = activeView?.file?.path === this.articleFile.path
      ? activeView
      : this.app.workspace.getLeavesOfType("markdown")
        .find((leaf) => (leaf.view as { file?: TFile | null }).file?.path === this.articleFile?.path)
        ?.view;
    const modeView = targetView as { containerEl?: HTMLElement; getMode?: () => string } | undefined;
    const container = modeView?.containerEl;
    const isReading = typeof modeView?.getMode === "function" && modeView.getMode() === "preview";
    const scroller = (isReading
      ? container?.querySelector?.<HTMLElement>(".markdown-preview-view")
      : container?.querySelector?.<HTMLElement>(".cm-scroller"))
      ?? container?.querySelector?.<HTMLElement>(".cm-scroller, .markdown-preview-view")
      ?? null;
    if (scroller === this.editorScroller) return;
    this.detachEditorScroll();
    if (!scroller) return;
    const handler = () => this.scheduleSyncScroll();
    scroller.addEventListener("scroll", handler, { passive: true });
    this.editorScroller = scroller;
    this.editorScrollHandler = handler;
  }
  private detachEditorScroll(): void {
    if (this.syncScrollFrame !== null) {
      this.contentEl.win?.cancelAnimationFrame?.(this.syncScrollFrame);
      this.syncScrollFrame = null;
    }
    if (this.editorScroller && this.editorScrollHandler) {
      this.editorScroller.removeEventListener("scroll", this.editorScrollHandler);
    }
    this.editorScroller = null;
    this.editorScrollHandler = null;
  }
  private scheduleSyncScroll(): void {
    if (!this.syncScroll || this.closed || this.previewMode === "cards" || this.syncScrollFrame !== null) return;
    const win = this.contentEl.win;
    if (typeof win?.requestAnimationFrame === "function") {
      this.syncScrollFrame = win.requestAnimationFrame(() => {
        this.syncScrollFrame = null;
        this.syncPreviewToEditor();
      });
    } else {
      this.syncPreviewToEditor();
    }
  }
  private syncPreviewToEditor(): void {
    if (!this.syncScroll || this.closed || this.previewMode === "cards" || !this.article || !this.editorScroller || !this.surface?.getBodyHeadingOffsets || !this.surface?.scrollTo) return;
    const scroller = this.editorScroller;
    const scrollable = scroller.scrollHeight - scroller.clientHeight;
    if (scrollable <= 0) {
      this.surface.scrollTo(0);
      return;
    }
    const scrollRatio = Math.max(0, Math.min(1, scroller.scrollTop / scrollable));
    const totalBodyLines = Math.max(1, this.sourceBody.split("\n").length);
    const totalRawLines = Math.max(1, this.sourceLineMap.at(-1) ?? (totalBodyLines + this.sourceLineOffset));
    const approxRawLine = 1 + scrollRatio * Math.max(0, totalRawLines - 1);
    const bodyLine = rawLineToBodyLine(approxRawLine, this.sourceLineMap, this.sourceLineOffset);
    const frameMetrics = this.surface.getBodyHeadingOffsets();
    if (!frameMetrics) return;
    const targetTop = computePreviewScrollTop({
      bodyLine,
      totalBodyLines,
      headingBodyLines: this.bodyHeadingLines,
      headingOffsets: frameMetrics.offsets,
      maxScrollTop: frameMetrics.maxScrollTop,
    });
    this.surface.scrollTo(targetTop);
  }
  private syncDarkToggleButton(): void {
    const button = this.darkToggleButton;
    if (!button) return;
    const isDark = this.previewColorScheme === "dark";
    const label = isDark ? "切换为浅色预览" : "切换为微信深色预览";
    button.setAttribute("aria-pressed", String(isDark));
    button.setAttribute("aria-label", label);
    button.title = label;
    setIcon(button, isDark ? "sun" : "moon");
  }
  private setPreviewColorScheme(scheme: PreviewColorScheme, persist = true): void {
    this.previewColorScheme = scheme;
    this.surface?.setColorScheme?.(scheme);
    this.syncDarkToggleButton();
    if (persist) this.app.workspace.requestSaveLayout();
    if (this.article && this.previewMode !== "cards") this.surface?.render(this.article.html, getPublisherTheme(this.draft.theme).styles.body, this.draft);
  }
  private setPreviewMode(mode: PreviewMode, persist = true): void {
    this.previewMode = mode; this.surface?.setMode(mode);
    this.shell?.querySelectorAll<HTMLElement>(".ml-segments [data-mode]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.mode === mode)));
    if (this.deviceSelect) this.deviceSelect.value = mode;
    this.syncFontScaleButton();
    if (persist) this.app.workspace.requestSaveLayout();
    if (mode === "cards") {
      this.renderCardPreview();
      return;
    }
    if (this.article) {
      this.surface?.render(this.article.html, getPublisherTheme(this.draft.theme).styles.body, this.draft, true, () => {
        if (!this.closed && this.syncScroll && this.previewMode !== "cards") {
          this.bindEditorScroll();
          if (this.editorScroller && this.editorScroller.scrollTop > 0) this.syncPreviewToEditor();
        }
      });
    }
  }
  private renderCurrentArticle(): void {
    if (!this.article) return;
    const styles = getPublisherTheme(this.draft.theme).styles;
    const imageWidths: Record<string, number> = Object.create(null) as Record<string, number>;
    for (const image of this.article.images) {
      if (image.dataUrl && image.width && Number.isFinite(image.width) && image.width > 0) {
        imageWidths[image.dataUrl] = image.width;
      }
    }
    const rendered = renderDocumentOutput(this.article.markdown, this.draft.title, this.draft.account, this.draft.author, this.draft.label, this.draft.number, styles, { ...this.draft, sourceHasTitle: this.article.hasSourceTitle }, this.article.imageSources, imageWidths);
    this.article.html = rendered.html;
    this.article.plainText = rendered.plainText;
    this.article.bodyPlainText = rendered.bodyPlainText;
    if (this.previewMode !== "cards") this.surface?.render(this.article.html, styles.body, this.draft);
    this.renderCardPreview();
    this.preflight.schedule();
  }
  async refresh(options: { preferDisk?: boolean } = {}): Promise<void> {
    if (this.closed) return;
    this.needsRefresh = false;
    this.cancelScheduledRender(); this.cancelSourceRefresh();
    if (!this.articleFile) this.setArticleFile(this.app.workspace.getActiveFile());
    const file = this.articleFile, version = ++this.refreshVersion;
    if (!file) { this.message("打开一篇笔记开始排版，或点击上方选择笔记。"); return; }
    this.loading = true; this.article = null; this.clearPreviewError(); this.updateActions();
    try {
      const content = await this.readSource(file, options);
      if (this.closed || version !== this.refreshVersion) return;
      this.sourceImageLinks = imageReferences(content).filter(ref => imageLocation(ref.source) === "local").map(ref => {
        const link = ref.source.split(/[?#]/)[0];
        try { return decodeURIComponent(link); } catch { return link; }
      });
      const stripped = stripTitleWithMap(content);
      const sourceBody = stripped.body;
      const article = await prepareArticle(this.app, this.plugin.settings, { file, content }, { render: false });
      if (this.closed || version !== this.refreshVersion) return;
      this.sourceImageLinks.push(...article.images.filter(image => image.kind === "local").map(image => image.source));
      this.sourceBody = sourceBody;
      this.sourceLineMap = stripped.lineMap;
      this.sourceLineOffset = bodyLineOffset(content, sourceBody);
      this.bodyHeadingLines = extractTopLevelHeadingLines(sourceBody);
      this.article = article;
      const previousTitle = this.draft.title, previousCoverTitle = this.draft.coverTitle;
      this.draft = refreshTitle(this.draft, article.title);
      this.syncFields();
      // Do not persist untouched notes merely opened while browsing with follow mode.
      if (this.plugin.drafts[file.path] && (this.draft.title !== previousTitle || this.draft.coverTitle !== previousCoverTitle)) {
        this.saveDraft();
      }
      this.renderCurrentArticle(); if (!this.draftSaveFailed) this.messageEl?.hide();
      if (this.panelMode === "images") this.localImages.renderImageList();
      this.bindEditorScroll();
    } catch (error) {
      if (!this.closed && version === this.refreshVersion && this.previewErrorEl) {
        this.sourceBody = ""; this.sourceLineMap = []; this.sourceLineOffset = 0; this.preflight.reset();
        this.clearPreviewError();
        this.previewErrorEl.createSpan({ text: `预览更新失败：${this.errorText(error)}` });
        this.button(this.previewErrorEl, "重试", () => { if (!this.loading) void this.refresh(); });
        this.previewErrorEl.show();
      }
    } finally { if (version === this.refreshVersion) { this.loading = false; this.updateActions(); } }
  }
  private updateActions(): void {
    this.previewStatusEl?.setText(this.loading ? "正在更新预览…" : "");
    this.previewStatusEl?.toggle(this.loading);
    if (this.imagesButton) {
      this.imagesButton.disabled = this.loading || !this.article;
      this.setButtonLabel(this.imagesButton, this.loading ? "正在检查图片…" : this.article ? imageSummary(this.article.images) : "图片状态待检查");
      if (this.imagesButton.dataset) {
        this.imagesButton.dataset.hasIssue = String(Boolean(this.article?.images.some((image) => image.issue)));
      }
    }
    const interactionBusy = this.isInteractionBusy();
    const wechatPrimary = this.hasWechatConfigured();
    if (this.copyButton) {
      this.copyButton.disabled = this.loading || !this.article || interactionBusy;
      this.setButtonLabel(this.copyButton, this.copying && !this.copyingMetadata ? "正在复制…" : "复制正文");
      this.copyButton.toggleClass?.("ml-primary", !wechatPrimary);
      this.copyButton.toggleClass?.("ml-secondary", wechatPrimary);
    }
    for (const { field, button } of this.metadataButtons) {
      button.disabled = !this.articleFile || this.copying || ((field === "author" || this.draft.titleEdited) && !this.draft[field].trim());
      this.setButtonLabel(button, this.copyingMetadata === field ? "正在复制…" : field === "title" ? "复制标题" : "复制作者");
    }
    if (this.generateButton) { this.generateButton.disabled = interactionBusy || !this.article; this.generateButton.setText(this.busy ? "正在处理…" : this.draft.coverPath ? "重新生成封面" : "生成封面"); }
    if (this.importButton) this.importButton.disabled = interactionBusy || !this.article;
    if (this.draftButton) {
      this.draftButton.disabled = interactionBusy || this.loading || !this.article;
      this.setButtonLabel(
        this.draftButton,
        this.drafting ? "推送草稿中…" : this.draftActionLabel(),
      );
      this.draftButton.toggleClass?.("ml-primary", wechatPrimary);
      this.draftButton.toggleClass?.("ml-secondary", !wechatPrimary);
    }
    if (this.pasteCheckButton) {
      this.pasteCheckButton.disabled = this.loading || !this.article || interactionBusy;
    }
    const optimizeButton = this.imagesPanel?.querySelector<HTMLButtonElement>('[data-action="optimize-local"]');
    if (optimizeButton) optimizeButton.disabled = interactionBusy || this.optimizeModalOpen || this.loading;
    this.preflight.updateStatus();
    this.flushPendingExternalSync();
  }
  private clearPreviewError(): void { this.previewErrorEl?.empty(); this.previewErrorEl?.hide(); }
  private modalTracker(): ((modal: { close(): void }) => () => void) | undefined {
    return typeof this.plugin.trackModal === "function"
      ? (modal) => this.plugin.trackModal(modal)
      : undefined;
  }
  private openTrackedModal(modal: Modal, onClose?: () => void): void {
    const untrack = this.modalTracker()?.(modal);
    const prevOnClose = typeof modal.onClose === "function" ? modal.onClose.bind(modal) : undefined;
    modal.onClose = () => {
      untrack?.();
      onClose?.();
      prevOnClose?.();
    };
    try {
      modal.open();
    } catch (error) {
      untrack?.();
      throw error;
    }
  }
  async optimizeLocalImages(): Promise<void> {
    return this.localImages.optimizeLocalImages();
  }
  applyLocalOptimization(file: TFile, selected: LocalImagePlanItem[], moveOriginalToTrash: boolean): Promise<void> {
    return this.localImages.applyLocalOptimization(file, selected, moveOriginalToTrash);
  }
  private buildPreflight(parent: HTMLElement): void {
    parent.addClass("ml-preflight");
    this.preflight.render();
  }
  preflightInput(article: PreparedArticle): PreflightInput {
    return this.preflight.buildInput(article);
  }
  updatePreflightStatus(): void {
    this.preflight.updateStatus();
  }
  renderPreflight(): void {
    this.preflight.render();
  }
  locateMeasuredIssue(issue: Parameters<WorkspacePreflightController["locate"]>[0]): ReturnType<WorkspacePreflightController["locate"]> {
    return this.preflight.locate(issue);
  }
  showCover(): void {
    this.cover.showCover();
    this.renderCardPreview();
  }
  private toSourceLine(bodyLine: number): number {
    return this.sourceLineMap[bodyLine - 1] ?? (bodyLine + this.sourceLineOffset);
  }
  private async openSourceAt(line: number): Promise<void> {
    const file = this.articleFile;
    if (!file) return;
    try {
      const existing = this.app.workspace.getLeavesOfType("markdown").find((leaf) =>
        (leaf.view as { file?: TFile | null }).file?.path === file.path);
      const leaf = existing ?? this.app.workspace.getLeaf("tab");
      if (leaf.isDeferred) await leaf.loadIfDeferred();
      if (!existing || (leaf.view as { file?: TFile | null }).file?.path !== file.path) await leaf.openFile(file);
      this.app.workspace.setActiveLeaf(leaf, { focus: true });
      if (leaf.view instanceof MarkdownView) {
        const editor = leaf.view.editor;
        const target = Math.max(0, Math.min(line - 1, Math.max(0, editor.lineCount() - 1)));
        const pos = { line: target, ch: 0 };
        editor.setCursor(pos);
        editor.scrollIntoView({ from: pos, to: pos }, true);
        editor.focus();
      }
    } catch (error) {
      new Notice(`无法打开原文：${this.errorText(error)}`);
    }
  }
  private async refreshForAction(file: TFile): Promise<boolean> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await this.refresh();
      if (this.closed || this.articleFile !== file) return false;
      if (this.article && !this.loading) return true;
      // A genuine refresh error leaves loading=false, timer=null, needsRefresh=false; do not retry it.
      if (!this.loading && this.sourceRefreshTimer === null && !this.needsRefresh) return false;
    }
    if (!this.closed && this.articleFile === file) {
      new Notice("笔记正在更新，请稍后再试。");
    }
    return false;
  }
  async sendDraft(): Promise<void> {
    if (this.closed || !this.articleFile || this.drafting || this.preparingDraft) return;
    if (this.busy || this.copying) {
      new Notice(this.interaction.busyNotice());
      return;
    }
    const appId = (this.plugin.settings.wechatAppId || "").trim();
    const secret = this.plugin.getWechatSecret();
    if (!appId || !secret) {
      new WechatAccountModal(this.app, this.plugin, (action) => { if (action === "save") void this.sendDraft(); }).open();
      return;
    }
    let apiBaseUrl: string;
    try {
      apiBaseUrl = normalizeWechatApiBaseUrl(this.plugin.settings.wechatApiBaseUrl);
    } catch (error) {
      new Notice(this.errorText(error), 8000);
      new WechatAccountModal(this.app, this.plugin, (action) => { if (action === "save") void this.sendDraft(); }).open();
      return;
    }
    const proxyToken = this.plugin.getWechatProxyToken();
    const file = this.articleFile;
    this.preparingDraft = true;
    this.updateActions();
    try {
      if (!(await this.refreshForAction(file))) return;
      if (!this.article) return;
      const article = {
        ...this.article,
        assets: [...this.article.assets],
        images: this.article.images.map((image) => ({ ...image })),
        imageSources: { ...this.article.imageSources },
      };
      const draft = { ...this.draft };
      const title = (draft.title || article.title).trim();
      const titleLength = [...title].length;
      if (!titleLength) { new Notice("请先填写文章标题。"); return; }
      if (titleLength > 32) { new Notice(`标题 ${titleLength} 字，公众号草稿接口上限 32 字，请缩短后再发送。`); return; }
      if (draft.author && [...draft.author.trim()].length > 16) { new Notice("作者超过公众号草稿接口的 16 字上限。"); return; }
      const coverFile = draft.coverPath ? this.app.vault.getFileByPath(draft.coverPath) : null;
      if (!coverFile) {
        new Notice("请先生成或导入封面，再保存到草稿箱。");
        if (this.panelMode !== "cover") this.openPanel("cover", this.shell?.querySelector<HTMLElement>('[data-panel="cover"]') ?? this.contentEl);
        return;
      }
      const badImages = article.images.filter((image) => image.issue || image.kind === "temporary");
      if (badImages.length) {
        new Notice(`有 ${badImages.length} 张图片不能直接上传（缺图或临时地址），请先在图片面板处理。`);
        if (this.panelMode !== "images") this.openPanel("images", this.imagesButton ?? this.contentEl);
        return;
      }
      // Address problems stop here; network failures can only surface mid-upload.
      const remoteProblem = remoteImageProblem(article.images);
      if (remoteProblem) {
        new Notice(remoteProblem);
        if (this.panelMode !== "images") this.openPanel("images", this.imagesButton ?? this.contentEl);
        return;
      }
      const estimated = estimateDraftHtmlSize(article.html, 40);
      if (estimated.textCharacters >= 20000) {
        new Notice(`正文纯文本约 ${estimated.textCharacters} 字，超过公众号草稿接口的 2 万字上限；请拆分文章或精简内容。`);
        return;
      }
      if (estimated.bytes >= 1024 * 1024) {
        new Notice(`正文约 ${Math.round(estimated.bytes / 1024)} KB，超过公众号草稿接口的 1 MB 上限；请拆分文章或压缩内容。`);
        return;
      }
      const summary = buildDraftSummary({
        article,
        draft,
        coverFile,
        appId,
        accountId: this.plugin.settings.wechatAccountId || "",
        apiBaseUrl,
      });
      new DraftConfirmModal(
        this.app,
        summary,
        (createNew) => void this.performDraft({ article, file, draft, coverFile, appId, secret, apiBaseUrl, proxyToken }, createNew),
        this.modalTracker(),
      ).open();
    } finally {
      this.preparingDraft = false;
      this.updateActions();
    }
  }
  private async performDraft(job: DraftJob, createNew: boolean): Promise<void> {
    if (this.drafting) return;
    this.drafting = true; this.updateActions();
    let persistVersion = -1;
    try {
      await executeDraftSave({
        app: this.app,
        plugin: this.plugin,
        job,
        createNew,
        isCurrentFile: () => this.articleFile === job.file,
        getCurrentDraft: () => this.draft,
        onUpdateCurrentDraft: (merged) => {
          this.draft = merged;
          persistVersion = this.beginDraftPersist();
          if (this.panelMode === "preflight") this.preflight.render();
        },
        onDraftPersistResult: (saved) => {
          if (this.closed || this.articleFile !== job.file) return;
          if (persistVersion !== -1 && persistVersion !== this.savedVersion) return;
          this.finishDraftPersist(persistVersion === -1 ? this.savedVersion : persistVersion, saved);
        },
        saveArticleDraft: (path, merged) => this.saveDraftRecord(path, merged),
      });
    } finally {
      this.drafting = false; this.updateActions();
    }
  }
  openPasteCheck(): void {
    if (!this.article) { new Notice("先打开一篇笔记再测试粘贴。"); return; }
    if (this.preflightStale) this.renderCurrentArticle();
    new PasteCheckModal(
      this.app,
      () => this.article?.html ?? "",
      this.draft.title,
      () => this.copyArticle(),
      this.modalTracker(),
    ).open();
  }
  private message(text: string, error = false): void { this.messageEl?.setText(text); this.messageEl?.toggleClass("ml-error", error); this.messageEl?.show(); }
  private errorText(error: unknown): string { return error instanceof Error ? error.message : String(error); }
  private confirmReset(): void {
    const path = this.articleFile?.path;
    const modal = new Modal(this.app); modal.setTitle("恢复默认排版？");
    modal.contentEl.createEl("p", { text: "将采用插件默认的公众号名、作者、主题、栏目和页尾，清除正文署名及旧版附加文案。手工标题、期号与封面保留，完成后可以撤销。" });
    const actions = modal.contentEl.createDiv({ cls: "ml-modal-actions" });
    this.button(actions, "取消", () => modal.close());
    this.button(actions, "恢复默认排版", () => {
      if (this.closed || this.articleFile?.path !== path) { modal.close(); return; }
      this.undo = { ...this.draft }; this.draft = restoreDefaults(this.draft, this.plugin.settings); this.syncFields(); this.edited(); modal.close();
    }, "mod-cta"); this.openTrackedModal(modal);
  }
  private commitCover(sourcePath: string, coverPath: string): Promise<void> {
    return this.cover.commitCover(sourcePath, coverPath);
  }
  async createCover(): Promise<void> {
    return this.cover.createCover();
  }
  private expandPreview(): void {
    if (!this.article) return;
    const modal = new Modal(this.app); modal.setTitle("手机阅读预览"); modal.modalEl.addClass("ml-phone-modal");
    if (modal.modalEl.dataset) modal.modalEl.dataset.uiTheme = this.plugin.settings.workbenchTheme || "ink";
    const controls = modal.contentEl.createDiv({ cls: "ml-modal-controls" });
    const select = controls.createEl("select", { attr: { "aria-label": "放大预览设备" } });
    for (const [value, text] of [["iphone", "iPhone"], ["android", "安卓"]]) select.createEl("option", { text, value });
    select.value = this.previewMode === "android" ? "android" : "iphone";
    let render = (_preserveScroll: boolean) => {};
    const surface = new PreviewSurface(modal.contentEl, { onLayoutChange: () => render(true) }); let oneToOne = false;
    let modalScheme: PreviewColorScheme = this.previewColorScheme;
    let modalScale: PreviewFontScale = this.previewFontScale;
    surface.setLayout(this.previewLayout);
    surface.setColorScheme(modalScheme);
    surface.setFontScale(modalScale);
    render = (preserveScroll: boolean) => { surface.setMode(select.value as PreviewMode, oneToOne); surface.setColorScheme(modalScheme); surface.setFontScale(modalScale); surface.render(this.article?.html || "", getPublisherTheme(this.draft.theme).styles.body, this.draft, preserveScroll); };
    const updateZoom = () => {
      surface.setMode(select.value as PreviewMode, oneToOne);
      fit.setAttribute("aria-pressed", String(!oneToOne));
      full.setAttribute("aria-pressed", String(oneToOne));
    };
    const fit = this.button(controls, "适应窗口", () => { oneToOne = false; updateZoom(); });
    const full = this.button(controls, "100%", () => { oneToOne = true; updateZoom(); });
    fit.setAttribute("aria-pressed", String(!oneToOne));
    full.setAttribute("aria-pressed", String(oneToOne));
    const largeText = this.button(controls, "大字 130%", () => {
      modalScale = modalScale === 1.3 ? 1 : 1.3;
      largeText.setAttribute("aria-pressed", String(modalScale === 1.3));
      render(true);
    });
    largeText.setAttribute("aria-pressed", String(modalScale === 1.3));
    const dark = this.button(controls, "微信深色", () => {
      modalScheme = modalScheme === "dark" ? "light" : "dark";
      dark.setAttribute("aria-pressed", String(modalScheme === "dark"));
      render(true);
    });
    dark.setAttribute("aria-pressed", String(modalScheme === "dark"));
    select.addEventListener("change", () => render(true));
    this.openTrackedModal(modal, () => surface.destroy()); render(false);
    fit.setAttribute("aria-pressed", "true");
    full.setAttribute("aria-pressed", "false");
  }
  async copyArticle(): Promise<void> {
    if (this.closed || this.copying) return;
    if (this.busy || this.drafting || this.preparingDraft) {
      new Notice(this.interaction.busyNotice());
      return;
    }
    if (!this.articleFile) this.setArticleFile(this.app.workspace.getActiveFile());
    const file = this.articleFile;
    const trigger = this.contentEl.doc?.activeElement;
    this.copying = true; this.updateActions();
    try {
      if (!file) { await this.refresh(); return; }
      // Never copy an older snapshot when the user pastes and immediately copies.
      // refreshForAction() retries if an auto-save event supersedes the in-flight refresh.
      if (!(await this.refreshForAction(file)) || !this.article) return;
      const summary = imageSummary(this.article.images);
      const uniqueOptimized = new Map<string, ArticleImage>();
      for (const image of this.article.images) {
        if (!image.optimized || !image.originalBytes || image.optimizedBytes === undefined || image.optimizedBytes >= image.originalBytes) continue;
        const key = image.source || image.dataUrl || String(image.number);
        if (!uniqueOptimized.has(key)) uniqueOptimized.set(key, image);
      }
      const optimized = [...uniqueOptimized.values()];
      const optBefore = optimized.reduce((sum, image) => sum + (image.originalBytes ?? 0), 0);
      const optAfter = optimized.reduce((sum, image) => sum + (image.optimizedBytes ?? 0), 0);
      const optNote = optimized.length ? `已自动优化 ${optimized.length} 张图片（${formatBytes(optBefore)} → ${formatBytes(optAfter)}）。` : "";
      const check = this.preflightReport ? summarize(this.preflightReport) : null;
      const pending = check && check.errors + check.warnings > 0 ? `发前检查还有 ${check.errors + check.warnings} 项待确认。` : "";
      const result = await copyRichText(this.article.html, this.article.plainText, this.contentEl.win);
      new Notice(result === "rich" ? `正文已复制，请粘贴到公众号正文区。${summary}。${optNote}${pending}标题需单独复制；保存、重开检查，缺图时使用补图材料。可用「粘贴测试」确认浏览器粘贴结果。` : `已复制纯文本，排版和图片未保留。${pending}请重试富文本复制，并查看图片清单。`, 7000);
    } catch (error) { new Notice(`复制失败，请重试。${this.errorText(error)}`); }
    finally { this.copying = false; this.updateActions(); this.restoreCopyFocus(trigger, file); }
  }
  async copyMetadata(field: "title" | "author"): Promise<void> {
    if (this.closed || this.copying || !this.articleFile) return;
    const file = this.articleFile, version = this.refreshVersion, name = field === "title" ? "标题" : "作者";
    const trigger = this.contentEl.doc?.activeElement;
    this.copying = true; this.copyingMetadata = field; this.updateActions();
    try {
      // Text fields remain usable even if an image or Mermaid render failed.
      let sourceTitle = this.draft.title;
      if (field === "title" && !this.draft.titleEdited) sourceTitle = extractTitle(await this.readSource(file), file.basename);
      if (this.closed || file !== this.articleFile || version !== this.refreshVersion) return;
      const text = (field === "title" && !this.draft.titleEdited ? sourceTitle : this.draft[field]).trim();
      if (!text) { new Notice(`请先填写${name}。`); return; }
      await copyPlainText(text, this.contentEl.win);
      new Notice(`${name}已复制，请粘贴到公众号${name}栏。`);
    } catch (error) { new Notice(`${name}复制失败，请重试。${this.errorText(error)}`); }
    finally { this.copying = false; this.copyingMetadata = null; this.updateActions(); this.restoreCopyFocus(trigger, file); }
  }
  private restoreCopyFocus(trigger: Element | null | undefined, file: TFile | null): void {
    // Disabling the clicked button can drop keyboard focus to the document.
    // Restore it only if the user has not moved to a different control or note.
    if (!this.closed && file === this.articleFile && trigger?.tagName === "BUTTON" && this.contentEl.contains(trigger) && this.contentEl.doc.activeElement === this.contentEl.doc.body) {
      (trigger as HTMLButtonElement).focus({ preventScroll: true });
    }
  }
  async onClose(): Promise<void> {
    this.closed = true; this.needsRefresh = false; this.draftSaveFailed = false; this.pendingExternalSync = null; this.optimizeModalOpen = false; this.refreshVersion++; this.savedVersion++; this.detachEditorScroll(); this.preflight.cancel(); this.cancelScheduledRender(); this.cancelSourceRefresh(); this.observer?.disconnect(); this.surface?.destroy(); this.article = null; this.contentEl.empty();
  }
}
