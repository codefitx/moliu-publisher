import { FuzzySuggestModal, ItemView, MarkdownView, Modal, Notice, setIcon, TFile, type Editor, type MarkdownFileInfo, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type EditorialPublisherPlugin from "../main";
import type { ArticleDraft, ArticleImage, PreparedArticle } from "../types";
import { prepareArticle } from "../core/article";
import { saveImportedCover } from "../core/attachments";
import { copyImageToClipboard, copyPlainText, copyRichText } from "../core/clipboard";
import { remoteImageProblem } from "../core/wechat-draft";
import { estimateDraftHtmlSize, normalizeWechatApiBaseUrl } from "../core/wechat-api";
import { imageMime } from "../core/media";
import { createImageBundle, handoffFilename, imageLocation, imageSummary } from "../core/image-handoff";
import { applyLocalImageOptimization, formatBytes, planLocalImageOptimization, type LocalImagePlanItem } from "../core/local-image-optimize";
import { generateCover } from "../core/cover";
import { mergeIssues, preflightHash, runPreflight, summarize, type PreflightInput, type PreflightIssue, type PreflightReport } from "../core/preflight";
import { measurePreflight } from "../core/preflight-measure";
import { draftMediaIdForAccount, newDraft, readDraft, record, refreshTitle, restoreDefaults } from "../core/drafts";
import { extractTitle, imageReferences, plainTextFromHtml, renderDocument, stripTitleWithMap } from "../core/markdown";
import { getPublisherTheme, publisherThemes } from "../themes";
import { PasteCheckModal } from "./paste-check-modal";
import { DraftConfirmModal } from "./draft-confirm-modal";
import { WechatAccountModal } from "./wechat-account-modal";
import { buildDraftSummary, executeDraftSave, type DraftJob } from "./draft-delivery";
import { openImagePreviewModal, renderImagesPanel, triggerBlobDownload } from "./images-panel";
import { ImageOptimizeModal } from "./image-optimize-modal";
import { formatPreflightReport, locateMeasuredIssue, renderPreflightPanel } from "./preflight-panel";
import { PreviewSurface, type PreviewLayout, type PreviewMode } from "./preview";
import { MOLIU_ICON } from "./brand";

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
  private preflightReport: PreflightReport | null = null;
  private preflightHashValue = "";
  private preflightTimer: number | null = null;
  private preflightVersion = 0;
  private preflightChecking = false;
  private preflightStale = false;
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
  private drafting = false;
  private preparingDraft = false;
  private previewMode: PreviewMode = "web";
  private previewLayout: PreviewLayout = "reading";
  private following = true;
  private busy = false;
  private copying = false;
  private loading = false;
  private suppressSourceRefresh = false;
  private optimizeModalOpen = false;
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

  constructor(leaf: WorkspaceLeaf, private plugin: EditorialPublisherPlugin) {
    super(leaf); this.draft = newDraft(plugin.settings);
  }
  getViewType(): string { return WORKSPACE_VIEW_TYPE; }
  getDisplayText(): string { return "墨流"; }
  getIcon(): string { return MOLIU_ICON; }
  shouldFollow(): boolean { return this.following; }
  hasPendingRefresh(): boolean { return this.needsRefresh || this.loading; }
  handleRename(oldPath: string, newPath: string): void {
    this.sourceChanged(oldPath); this.sourceChanged(newPath);
    if (this.draft.coverPath === oldPath) { this.draft.coverPath = newPath; this.showCover(); }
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
      this.showCover();
      this.preflightStale = true;
      this.updateActions();
      this.schedulePreflight();
    }
    if (this.articleFile?.path === path && !stillExists) {
      this.cancelScheduledRender(); this.cancelSourceRefresh(); this.cancelPreflight();
      this.refreshVersion++; this.savedVersion++;
      this.loading = false;
      this.needsRefresh = false;
      this.draftSaveFailed = false;
      this.pendingExternalSync = null;
      this.articleFile = null; this.article = null; this.sourceEditor = null;
      this.sourceImageLinks = []; this.sourceBody = ""; this.sourceLineMap = []; this.sourceLineOffset = 0;
      this.undo = null; this.draft = newDraft(this.plugin.settings);
      this.resetPreflight(); this.closePanel(false); this.clearPreviewError(); this.coverError?.hide();
      if (this.surface) { if (typeof this.surface.clear === "function") this.surface.clear(); else this.surface.frame.srcdoc = ""; }
      this.fileNameEl?.setText("选择一篇笔记"); this.fileNameEl?.setAttribute("title", "");
      this.statusEl?.setText(""); this.statusEl?.setAttribute("title", "");
      this.syncFields(); this.updateActions();
      this.message("当前笔记已删除，请选择其他笔记。");
      this.app.workspace.requestSaveLayout();
      return;
    }
    this.sourceChanged(path);
  }
  private isInteractionBusy(): boolean {
    return this.busy || this.drafting || this.preparingDraft || this.copying;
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
  private draftsEqual(a: ArticleDraft, b: ArticleDraft): boolean {
    const keys: (keyof ArticleDraft)[] = [
      "title", "titleEdited", "author", "account", "label", "number", "theme",
      "showTitle", "showAccount", "bodySignature", "footerEnabled", "footerText",
      "coverTitle", "coverEdited", "coverPath", "legacyDecorations",
      "draftMediaId", "draftAppId", "draftUpdatedAt",
    ];
    return keys.every((key) => a[key] === b[key]);
  }
  handleExternalSettingsChange(imageOptimizationChanged = false): void {
    if (this.closed) return;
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
    const draftChanged = !this.draftsEqual(this.draft, merged);
    if (draftChanged) {
      this.draft = merged;
      this.undo = null;
    }
    const hasSavedDraft = Boolean(this.plugin.drafts[this.articleFile.path]);
    this.statusEl?.setText(hasSavedDraft ? "排版已保存" : "");
    this.statusEl?.setAttribute("title", hasSavedDraft ? "本篇排版设置已保存到 Obsidian" : "");
    if (draftChanged) this.syncFields();
    this.updateActions();
    if (imageOptimizationChanged) {
      if (this.isVisible()) void this.refresh();
      else {
        this.needsRefresh = true;
        this.preflightStale = true;
        this.updatePreflightStatus();
      }
    } else if (draftChanged && this.article) {
      if (this.isVisible()) this.renderCurrentArticle();
      else {
        this.needsRefresh = true;
        this.preflightStale = true;
        this.updatePreflightStatus();
      }
    }
  }
  getState(): Record<string, unknown> {
    return { schemaVersion: 2, file: this.articleFile?.path, previewMode: this.previewMode, previewLayout: this.previewLayout, following: this.following };
  }
  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const saved = record(state), path = typeof saved.file === "string" ? saved.file : null;
    this.following = saved.following !== false;
    this.previewLayout = saved.previewLayout === "device" ? "device" : "reading";
    this.surface?.setLayout(this.previewLayout);
    const file = path ? this.app.vault.getFileByPath(path) : this.app.workspace.getActiveFile();
    if (file?.extension === "md") {
      if (!this.plugin.drafts[file.path] && saved.draft) {
        const legacy = readDraft({ ...record(saved.draft), coverPath: saved.coverPath }, this.plugin.settings, saved.schemaVersion !== 2);
        await this.plugin.saveArticleDraft(file.path, legacy).catch(() => new Notice("旧排版未能保存，请重试。"));
      }
      this.setArticleFile(file);
    }
    this.setPreviewMode(saved.previewMode === "iphone" || saved.previewMode === "android" ? saved.previewMode : "web", false);
    await super.setState(state, result);
    if (path && !file) this.message("找不到这篇笔记。笔记可能已移动或删除，请选择其他笔记。", true);
    else if (this.isVisible()) await this.refresh();
    else this.needsRefresh = true;
    if (this.followInput) this.followInput.checked = this.following;
  }
  setArticleFile(file: TFile | null): void {
    if (file?.extension !== "md" || this.articleFile === file) return;
    this.cancelScheduledRender(); this.cancelSourceRefresh(); this.sourceImageLinks = []; this.sourceEditor = null; this.sourceBody = ""; this.sourceLineMap = []; this.sourceLineOffset = 0; this.refreshVersion++; this.savedVersion++;
    this.articleFile = file; this.article = null; this.undo = null;
    this.draftSaveFailed = false;
    this.pendingExternalSync = null;
    this.draft = { ...this.plugin.getDraft(file.path) };
    const hasSavedDraft = Boolean(this.plugin.drafts[file.path]);
    this.statusEl?.setText(hasSavedDraft ? "排版已保存" : "");
    this.statusEl?.setAttribute("title", hasSavedDraft ? "本篇排版设置已保存到 Obsidian" : "");
    this.resetPreflight();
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
    const theme = toolbar.createDiv({ cls: "ml-theme-control" }); theme.createSpan({ text: "排版主题" });
    this.themeSwatch = theme.createSpan({ cls: "ml-theme-swatch", attr: { "aria-hidden": "true" } });
    this.themeSwatch.createSpan(); this.themeSwatch.createSpan();
    this.themeSelect = theme.createEl("select", { attr: { "aria-label": "排版主题" } });
    for (const item of publisherThemes) this.themeSelect.createEl("option", { text: item.name, value: item.id, attr: { title: `${item.name} · ${item.description}` } });
    this.themeSelect.addEventListener("change", () => { this.draft.theme = this.themeSelect?.value || "editorial"; this.updateThemeSwatch(); this.edited(); });
    const tools = toolbar.createDiv({ cls: "ml-document-tools" });
    for (const [mode, label, icon] of [["info", "文章信息", "file-text"], ["cover", "封面", "image"], ["preflight", "检查", "check-circle"]] as const) {
      const button = this.button(tools, label, () => this.openPanel(mode, button), "ml-tool");
      setIcon(button.createSpan({ cls: "ml-tool-icon" }), icon); button.setAttribute("aria-expanded", "false"); button.dataset.panel = mode;
      if (mode === "preflight") this.preflightButton = button;
    }
    const devices = toolbar.createDiv({ cls: "ml-device-controls" });
    const segments = devices.createDiv({ cls: "ml-segments", attr: { "aria-label": "阅读预览模式" } });
    this.deviceSelect = devices.createEl("select", { cls: "ml-device-select", attr: { "aria-label": "预览设备" } });
    for (const [mode, label] of [["web", "自适应"], ["iphone", "iPhone"], ["android", "安卓"]] as const) {
      const button = this.button(segments, label, () => this.setPreviewMode(mode)); button.dataset.mode = mode;
      this.deviceSelect.createEl("option", { text: label, value: mode });
    }
    this.deviceSelect.addEventListener("change", () => this.setPreviewMode(this.deviceSelect?.value as PreviewMode));
    this.previewStatusEl = toolbar.createSpan({ cls: "ml-preview-status", attr: { role: "status", "aria-live": "polite" } });
    this.previewStatusEl.hide();
    this.messageEl = shell.createDiv({ cls: "ml-message", attr: { role: "status" } }); this.messageEl.hide();
    this.previewErrorEl = shell.createDiv({ cls: "ml-preview-error", attr: { role: "alert" } }); this.previewErrorEl.hide();
    const body = shell.createDiv({ cls: "ml-body" });
    this.surface = new PreviewSurface(body, () => this.expandPreview(), layout => { this.previewLayout = layout; this.app.workspace.requestSaveLayout(); });
    this.surface.setLayout(this.previewLayout);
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
    this.imagesButton = this.button(footerStatus, "读取图片状态…", () => { if (this.imagesButton) this.openPanel("images", this.imagesButton); }, "ml-image-summary");
    this.imagesButton.dataset.panel = "images"; this.imagesButton.setAttribute("aria-expanded", "false");
    this.preflightStatusEl = this.button(footerStatus, "检查待运行", () => this.openPanel("preflight", this.preflightStatusEl ?? footerStatus), "ml-preflight-status");
    this.preflightStatusEl.setAttribute("aria-live", "polite"); this.preflightStatusEl.dataset.severity = "info";
    const copyActions = footer.createDiv({ cls: "ml-copy-actions" });
    this.metadataCopyButton(copyActions, "title");
    this.copyButton = this.button(copyActions, "复制正文", () => void this.copyArticle(), "ml-primary");
    this.draftButton = this.button(copyActions, "存草稿", () => void this.sendDraft(), "ml-draft-button");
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
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.flushPendingRefresh()));
    this.registerEvent(this.app.workspace.on("layout-change", () => this.flushPendingRefresh()));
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
  private async readSource(file: TFile): Promise<string> {
    if (this.sourceEditor) {
      if (this.sourceEditor.info.file?.path === file.path) {
        const leaves = this.app.workspace.getLeavesOfType("markdown");
        const stillOpen = !leaves.length || leaves.some(leaf =>
          (leaf.view as unknown) === this.sourceEditor?.info || (leaf.view as { editor?: Editor }).editor === this.sourceEditor?.editor);
        if (stillOpen) return this.sourceEditor.editor.getValue();
      }
      this.sourceEditor = null;
    }
    return this.app.vault.cachedRead(file);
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
    const preview = this.button(parent, "", () => this.showCoverModal(), "ml-cover-preview"); preview.setAttribute("aria-label", "查看封面大图");
    this.coverImage = preview.createEl("img", { attr: { alt: "本篇文章封面" } });
    this.coverImage.addEventListener("load", () => this.coverInfo?.setText(`${this.coverImage?.naturalWidth} × ${this.coverImage?.naturalHeight} px · 已保存到附件`));
    this.coverImage.addEventListener("error", () => this.coverInfo?.setText("封面无法读取，请重新生成或导入。"));
    this.coverInfo = parent.createDiv({ cls: "ml-hint" });
    this.coverActions = parent.createDiv({ cls: "ml-cover-actions" });
    this.button(this.coverActions, "保存封面", () => void this.downloadCover()); this.button(this.coverActions, "查看大图", () => this.showCoverModal(), "ml-text-button");
    this.coverTitleInput = this.field(parent, "封面标题", "可用 | 手动分行", value => { this.draft.coverTitle = value; this.draft.coverEdited = true; this.saveDraft(); });
    parent.createEl("p", { text: "可用 | 手动分行，最多三行。不会改变文章标题。", cls: "ml-hint" });
    this.coverError = parent.createDiv({ cls: "ml-cover-error", attr: { role: "alert" } }); this.coverError.hide();
    this.generateButton = this.button(parent, "生成封面", () => void this.createCover(), "ml-full-button");
    this.importButton = this.button(parent, "导入图片", () => this.coverInput?.click(), "ml-full-button");
    // File-format names retain their standard capitalization.
    const formatHint = "PNG、JPEG、WebP · 最大 10 MB。更换封面不会删除旧文件。";
    parent.createEl("p", { text: formatHint, cls: "ml-hint" });
    this.coverInput = parent.createEl("input", { type: "file", attr: { accept: ".png,.jpg,.jpeg,.webp", hidden: "hidden" } });
    this.coverInput.addEventListener("change", () => void this.importCover());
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
  private metadataCopyButton(parent: HTMLElement, field: "title" | "author"): void {
    const button = this.button(parent, field === "title" ? "复制标题" : "复制作者", () => void this.copyMetadata(field));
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
    if (mode === "images") this.renderImageList();
    if (mode === "preflight") { this.renderPreflight(); void this.checkPreflight(false); }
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
    this.undoButton?.toggle(Boolean(this.undo)); this.showCover();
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
    const version = ++this.savedVersion;
    this.statusEl?.setText("排版保存中…");
    this.statusEl?.setAttribute("title", "正在保存本篇排版");
    void this.plugin.saveArticleDraft(this.articleFile.path, this.draft).then(() => {
      if (!this.closed && version === this.savedVersion) {
        const hadSaveError = this.draftSaveFailed;
        this.draftSaveFailed = false;
        this.statusEl?.setText("排版已保存");
        this.statusEl?.setAttribute("title", "本篇排版设置已保存到 Obsidian");
        if (hadSaveError) this.messageEl?.hide();
        this.flushPendingExternalSync();
      }
    }).catch(() => {
      if (!this.closed && version === this.savedVersion) {
        this.draftSaveFailed = true;
        this.statusEl?.setText("排版未保存"); this.statusEl?.setAttribute("title", "排版保存失败，请重试"); this.message("排版设置未保存，当前修改仍保留。", true);
        if (this.messageEl) this.button(this.messageEl, "重试保存", () => this.saveDraft());
      }
    });
    this.app.workspace.requestSaveLayout();
  }
  private scheduleRender(): void {
    this.cancelScheduledRender(); this.renderTimer = this.contentEl.win.setTimeout(() => { this.renderTimer = null; this.renderCurrentArticle(); }, 150);
  }
  private cancelScheduledRender(): void { if (this.renderTimer !== null) this.contentEl.win.clearTimeout(this.renderTimer); this.renderTimer = null; }
  private setPreviewMode(mode: PreviewMode, persist = true): void {
    this.previewMode = mode; this.surface?.setMode(mode);
    this.shell?.querySelectorAll<HTMLElement>(".ml-segments [data-mode]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.mode === mode)));
    if (this.deviceSelect) this.deviceSelect.value = mode;
    if (persist) this.app.workspace.requestSaveLayout();
    if (this.article) this.surface?.render(this.article.html, getPublisherTheme(this.draft.theme).styles.body, this.draft);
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
    this.article.html = renderDocument(this.article.markdown, this.draft.title, this.draft.account, this.draft.author, this.draft.label, this.draft.number, styles, { ...this.draft, sourceHasTitle: this.article.hasSourceTitle }, this.article.imageSources, imageWidths);
    this.article.plainText = plainTextFromHtml(this.article.html);
    this.surface?.render(this.article.html, styles.body, this.draft);
    this.schedulePreflight();
  }
  async refresh(): Promise<void> {
    if (this.closed) return;
    this.needsRefresh = false;
    this.cancelScheduledRender(); this.cancelSourceRefresh();
    if (!this.articleFile) this.setArticleFile(this.app.workspace.getActiveFile());
    const file = this.articleFile, version = ++this.refreshVersion;
    if (!file) { this.message("打开一篇笔记开始排版，或点击上方选择笔记。"); return; }
    this.loading = true; this.article = null; this.clearPreviewError(); this.updateActions();
    try {
      const content = await this.readSource(file);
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
      this.article = article;
      const previousTitle = this.draft.title, previousCoverTitle = this.draft.coverTitle;
      this.draft = refreshTitle(this.draft, article.title);
      this.syncFields();
      // Do not persist untouched notes merely opened while browsing with follow mode.
      if (this.plugin.drafts[file.path] && (this.draft.title !== previousTitle || this.draft.coverTitle !== previousCoverTitle)) {
        this.saveDraft();
      }
      this.renderCurrentArticle(); if (!this.draftSaveFailed) this.messageEl?.hide();
      if (this.panelMode === "images") this.renderImageList();
    } catch (error) {
      if (!this.closed && version === this.refreshVersion && this.previewErrorEl) {
        this.sourceBody = ""; this.sourceLineMap = []; this.sourceLineOffset = 0; this.resetPreflight();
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
      this.imagesButton.setText(this.loading ? "正在检查图片…" : this.article ? imageSummary(this.article.images) : "图片状态待检查");
    }
    const interactionBusy = this.isInteractionBusy();
    if (this.copyButton) { this.copyButton.disabled = this.loading || !this.article || interactionBusy; this.copyButton.setText(this.copying && !this.copyingMetadata ? "正在复制…" : "复制正文"); }
    for (const { field, button } of this.metadataButtons) {
      button.disabled = !this.articleFile || this.copying || ((field === "author" || this.draft.titleEdited) && !this.draft[field].trim());
      button.setText(this.copyingMetadata === field ? "正在复制…" : field === "title" ? "复制标题" : "复制作者");
    }
    if (this.generateButton) { this.generateButton.disabled = interactionBusy || !this.article; this.generateButton.setText(this.busy ? "正在处理…" : this.draft.coverPath ? "重新生成封面" : "生成封面"); }
    if (this.importButton) this.importButton.disabled = interactionBusy || !this.article;
    if (this.draftButton) {
      this.draftButton.disabled = interactionBusy || this.loading || !this.article;
      this.draftButton.setText(this.drafting ? "存草稿中…" : draftMediaIdForAccount(this.draft, this.plugin.settings.wechatAppId) ? "更新草稿" : "存草稿");
    }
    const optimizeButton = this.imagesPanel?.querySelector<HTMLButtonElement>('[data-action="optimize-local"]');
    if (optimizeButton) optimizeButton.disabled = interactionBusy || this.optimizeModalOpen || this.loading;
    this.updatePreflightStatus();
    this.flushPendingExternalSync();
  }
  private clearPreviewError(): void { this.previewErrorEl?.empty(); this.previewErrorEl?.hide(); }
  private renderImageList(): void {
    if (!this.imagesPanel) return;
    renderImagesPanel(this.imagesPanel, this.article?.images || [], {
      hasCover: Boolean(this.draft.coverPath && this.app.vault.getFileByPath(this.draft.coverPath)),
      optimizeDisabled: this.isInteractionBusy() || this.optimizeModalOpen || this.loading,
      onDownloadBundle: () => this.downloadImages(),
      onOptimizeLocalImages: () => void this.optimizeLocalImages(),
      onCopyImage: (image) => void this.copyImage(image),
      onPreviewImage: (image) => this.showImagePreview(image),
    });
  }
  private async copyImage(image: ArticleImage): Promise<void> {
    if (!image.dataUrl) return;
    try {
      await copyImageToClipboard(image.dataUrl, this.contentEl.win);
      new Notice(`图片 ${image.number} 已复制（会覆盖剪贴板中的正文），请粘贴到公众号正文对应位置。保存重开后确认图片仍在。`, 6000);
    } catch (error) { new Notice(`图片复制失败：${this.errorText(error)}`); }
  }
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
  private showImagePreview(image: ArticleImage): void {
    openImagePreviewModal(this.app, image, (target) => void this.copyImage(target), this.modalTracker());
  }
  async optimizeLocalImages(): Promise<void> {
    if (this.closed || this.busy || this.optimizeModalOpen || !this.articleFile) return;
    if (this.isInteractionBusy()) {
      new Notice("当前正在复制或保存草稿，请稍候。");
      return;
    }
    const file = this.articleFile;
    this.busy = true;
    this.updateActions();
    const notice = new Notice("正在分析本文本地图片…", 0);
    try {
      const content = await this.readSource(file);
      if (this.closed || this.articleFile !== file) return;
      const plan = await planLocalImageOptimization(
        this.app,
        file,
        content,
        this.draft,
        this.plugin.settings.imageOptimization,
        this.plugin.drafts,
      );
      if (this.closed || this.articleFile !== file) return;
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
          this.app,
          plan,
          ({ selected, moveOriginalToTrash }) => {
            void this.applyLocalOptimization(file, selected, moveOriginalToTrash);
          },
          () => {
            this.optimizeModalOpen = false;
            this.updateActions();
          },
          this.modalTracker(),
        ).open();
      } catch (error) {
        this.optimizeModalOpen = false;
        throw error;
      }
    } catch (error) {
      new Notice(`图片分析失败：${this.errorText(error)}`);
    } finally {
      notice.hide();
      this.busy = false;
      this.updateActions();
    }
  }
  private openEditorTextForPath(path: string): string | null {
    const leaves = this.app.workspace.getLeavesOfType("markdown");
    for (const leaf of leaves) {
      const candidate = leaf.view as { file?: TFile | null; editor?: Editor };
      if (candidate.file?.path === path && typeof candidate.editor?.getValue === "function") {
        return candidate.editor.getValue();
      }
    }
    if (!leaves.length && this.sourceEditor?.info.file?.path === path) {
      return this.sourceEditor.editor.getValue();
    }
    return null;
  }
  private async applyLocalOptimization(file: TFile, selected: LocalImagePlanItem[], moveOriginalToTrash: boolean): Promise<void> {
    if (this.closed) {
      new Notice("排版视图已关闭，请重新打开后再执行优化。");
      return;
    }
    if (this.busy || !selected.length) return;
    if (this.isInteractionBusy()) {
      new Notice("当前正在复制或保存草稿，请稍候。");
      return;
    }
    this.busy = true;
    this.updateActions();
    let didRunApply = false;
    let rewroteActiveBody = false;
    let notice: Notice | null = null;
    try {
      const crossExtItems = selected.filter((item) => item.targetPath !== item.oldPath);
      if (crossExtItems.length && typeof this.app.vault.read === "function") {
        const normalizeEol = (value: string) => value.replace(/\r\n?/g, "\n");
        const checkPaths = new Set<string>();
        for (const item of crossExtItems) {
          if (item.inBody !== false) checkPaths.add(file.path);
          for (const sharedPath of item.sharedNotePaths ?? []) checkPaths.add(sharedPath);
        }
        for (const notePath of checkPaths) {
          const editorText = this.openEditorTextForPath(notePath);
          if (editorText === null) continue;
          const targetFile = notePath === file.path ? file : this.app.vault.getFileByPath(notePath);
          if (!targetFile) continue;
          try {
            const diskText = await this.app.vault.read(targetFile);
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
      if (this.closed) return;
      this.suppressSourceRefresh = true;
      didRunApply = true;
      notice = new Notice(`正在优化本地图片 0/${selected.length}…`, 0);
      const result = await applyLocalImageOptimization(this.app, file, selected, {
        moveOriginalToTrash,
        onProgress: (current, total, name) => notice?.setMessage(`正在优化 ${current}/${total}：${name}`),
        onCoverPathChange: async (_oldPath, newPath, affectedNotePaths, rollback = false) => {
          const paths = new Set<string>();
          if (selected.some((item) => item.isCover && (item.oldPath === _oldPath || item.targetPath === newPath || item.oldPath === newPath || item.targetPath === _oldPath))) {
            paths.add(file.path);
          }
          for (const notePath of affectedNotePaths ?? []) paths.add(notePath);
          for (const notePath of paths) {
            if (rollback) {
              try {
                await this.commitCover(notePath, newPath);
              } catch {
                // Best-effort rollback: keep reverting the remaining shared-cover notes.
              }
            } else {
              await this.commitCover(notePath, newPath);
            }
          }
        },
      });
      if (result.applied > 0 && crossExtItems.some((item) => item.inBody !== false)) {
        rewroteActiveBody = true;
        this.sourceEditor = null;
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
      new Notice(`优化本地图片失败：${this.errorText(error)}`);
    } finally {
      notice?.hide();
      this.suppressSourceRefresh = false;
      this.busy = false;
      this.updateActions();
      if (didRunApply && !this.closed && this.articleFile === file) {
        if (rewroteActiveBody) this.sourceEditor = null;
        await this.refresh();
      }
    }
  }
  private downloadImages(): void {
    if (!this.article || this.closed) return;
    try {
      const bundle = createImageBundle(this.article.images, this.draft.title);
      triggerBlobDownload(this.contentEl, new Blob([new Uint8Array(bundle.bytes).buffer], { type: "application/zip" }), handoffFilename(this.draft.title));
      new Notice(`补图包已生成：${bundle.exported} 个图片文件，${bundle.pending} 处需另行处理。保存并解压后查看清单。`);
    } catch (error) { new Notice(`补图包生成失败：${this.errorText(error)}`); }
  }
  private buildPreflight(parent: HTMLElement): void {
    parent.addClass("ml-preflight");
    this.renderPreflight();
  }
  private resetPreflight(): void {
    this.cancelPreflight();
    this.preflightReport = null;
    this.preflightHashValue = "";
    this.preflightChecking = false;
    this.preflightStale = false;
    this.updatePreflightStatus();
    this.renderPreflight();
  }
  private preflightInput(article: PreparedArticle): PreflightInput {
    const cover = this.draft.coverPath ? this.app.vault.getFileByPath(this.draft.coverPath) : null;
    return {
      markdown: this.sourceBody || article.markdown,
      html: article.html,
      images: article.images,
      title: this.draft.title,
      author: this.draft.author,
      hasCover: Boolean(this.draft.coverPath),
      coverReady: Boolean(cover),
      bodyTitleRepeated: Boolean(this.draft.showTitle && article.hasSourceTitle && this.draft.title.trim()),
    };
  }
  private schedulePreflight(): void {
    if (!this.article || !this.articleFile) { this.resetPreflight(); return; }
    const input = this.preflightInput(this.article);
    const hash = preflightHash(input);
    if (this.preflightReport?.hash === hash) {
      this.preflightStale = false;
      this.updatePreflightStatus();
      if (!this.preflightReport.measured && !this.preflightChecking) this.scheduleMeasurement();
      return;
    }
    this.cancelPreflight();
    this.preflightReport = runPreflight(input);
    this.preflightHashValue = hash;
    this.preflightChecking = false;
    this.preflightStale = false;
    this.updatePreflightStatus();
    if (this.panelMode === "preflight") this.renderPreflight();
    this.scheduleMeasurement();
  }
  private scheduleMeasurement(): void {
    if (this.preflightChecking || this.preflightTimer !== null) return;
    const win = this.contentEl.win as Window | undefined;
    if (!win) return;
    this.preflightTimer = win.setTimeout(() => {
      this.preflightTimer = null;
      void this.checkPreflight(false);
    }, 600);
  }
  private cancelPreflight(): void {
    const win = this.contentEl.win as Window | undefined;
    if (this.preflightTimer !== null) win?.clearTimeout(this.preflightTimer);
    this.preflightTimer = null;
    this.preflightVersion += 1;
  }
  private async checkPreflight(force = false): Promise<void> {
    const article = this.article, file = this.articleFile;
    if (!article || !file || this.closed) return;
    const input = this.preflightInput(article);
    const hash = preflightHash(input);
    if (!force && this.preflightReport?.hash === hash && this.preflightReport.measured) return;
    if (!force && this.preflightChecking && this.preflightHashValue === hash) return;
    this.cancelPreflight();
    const version = ++this.preflightVersion;
    // Rebuild the static layer so a forced re-check cannot keep stale width or
    // dark-mode issues from the previous measurement.
    const base = runPreflight(input);
    this.preflightReport = base;
    this.preflightHashValue = hash;
    this.preflightChecking = true;
    this.preflightStale = false;
    this.updatePreflightStatus();
    if (this.panelMode === "preflight") this.renderPreflight();
    try {
      const extra = await measurePreflight(article.html, getPublisherTheme(this.draft.theme).styles.body);
      if (this.closed || version !== this.preflightVersion || file !== this.articleFile || hash !== this.preflightHashValue) return;
      this.preflightReport = mergeIssues(base, extra.map((issue) => this.locateMeasuredIssue(issue)), true);
    } catch (error) {
      if (this.closed || version !== this.preflightVersion) return;
      this.preflightReport = mergeIssues(base, [{ id: "measure:error", group: "width", severity: "info", title: "宽度/深色检查未完成", detail: this.errorText(error) }], true);
    } finally {
      if (!this.closed && version === this.preflightVersion) {
        this.preflightChecking = false;
        this.updatePreflightStatus();
        if (this.panelMode === "preflight") this.renderPreflight();
      }
    }
  }
  private locateMeasuredIssue(issue: PreflightIssue): PreflightIssue {
    return locateMeasuredIssue(this.sourceBody, issue);
  }
  private updatePreflightStatus(): void {
    const report = this.preflightReport;
    const summary = report ? summarize(report) : null;
    if (this.preflightButton) {
      const count = report ? report.issues.filter((issue) => issue.severity !== "info").length : 0;
      this.preflightButton.dataset.count = count ? String(count) : "";
      this.preflightButton.dataset.severity = summary?.status ?? "info";
      this.preflightButton.setAttribute("aria-label", count ? `发前检查，${count} 项${summary?.status === "error" ? "需处理" : "待确认"}` : "发前检查");
      this.preflightButton.title = "发前检查：结构、宽度、深色、图片与文章信息";
    }
    const el = this.preflightStatusEl;
    if (!el) return;
    if (this.loading) {
      el.setText("预览更新中…"); el.dataset.severity = "info"; el.title = "预览更新完成后会自动检查";
      return;
    }
    if (this.preflightChecking) {
      el.setText("检查中…"); el.dataset.severity = "info"; el.title = "正在测量 320/393/427/677px 宽度和微信深色对比度";
      return;
    }
    if (!report || !this.article) {
      el.setText("检查待运行"); el.dataset.severity = "info"; el.title = "打开发前检查，排查发布前的问题";
      return;
    }
    const current = summary ?? summarize(report);
    const stale = this.preflightStale;
    const measured = report.measured ? "" : " · 待测宽高";
    el.setText(stale ? "内容已变 · 待重检" : `${current.label}${measured}`);
    el.dataset.severity = stale ? "warn" : current.status;
    el.title = stale ? "内容或封面已变化，需要重新检查。" : current.detail;
  }
  private toSourceLine(bodyLine: number): number {
    return this.sourceLineMap[bodyLine - 1] ?? (bodyLine + this.sourceLineOffset);
  }
  private renderPreflight(): void {
    if (!this.preflightPanel) return;
    renderPreflightPanel(
      this.preflightPanel,
      {
        report: this.preflightReport,
        checking: this.preflightChecking,
        hasArticle: Boolean(this.article),
        toSourceLine: (line) => this.toSourceLine(line),
      },
      {
        onRecheck: () => void this.checkPreflight(true),
        onCopyReport: () => void this.copyPreflightReport(),
        onOpenPasteCheck: () => this.openPasteCheck(),
        onSendDraft: () => void this.sendDraft(),
        onOpenSource: (line) => void this.openSourceAt(line),
        onOpenImages: (opener) => this.openPanel("images", this.imagesButton ?? opener),
        onOpenCover: (opener) => this.openPanel("cover", this.shell?.querySelector<HTMLElement>('[data-panel="cover"]') ?? opener),
      },
    );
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
      new Notice(this.busy ? "当前正在处理图片或封面，请稍候。" : "当前正在复制，请稍候。");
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
      if (estimated.characters >= 20000) {
        new Notice(`正文约 ${estimated.characters} 字符，超过公众号草稿接口的 2 万字符上限；请拆分文章或压缩内容。`);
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
    try {
      await executeDraftSave({
        app: this.app,
        plugin: this.plugin,
        job,
        createNew,
        isCurrentFile: () => this.articleFile === job.file,
        getCurrentDraft: () => this.draft,
        onUpdateCurrentDraft: (merged) => { this.draft = merged; },
        onDraftPersistResult: (saved) => {
          if (this.closed || this.articleFile !== job.file) return;
          const hadSaveError = this.draftSaveFailed;
          this.draftSaveFailed = !saved;
          if (saved) {
            this.statusEl?.setText("排版已保存");
            this.statusEl?.setAttribute("title", "本篇排版设置已保存到 Obsidian");
            if (hadSaveError) this.messageEl?.hide();
          } else {
            this.statusEl?.setText("排版未保存");
            this.statusEl?.setAttribute("title", "排版保存失败，请重试");
          }
        },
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
  private async copyPreflightReport(): Promise<void> {
    const report = this.preflightReport, article = this.article;
    if (!report || !article) return;
    const text = formatPreflightReport(this.draft.title || article.title, report, this.preflightStale, (line) => this.toSourceLine(line));
    try {
      await copyPlainText(text, this.contentEl.win);
      new Notice("检查报告已复制。");
    } catch (error) {
      new Notice(`检查报告复制失败：${this.errorText(error)}`);
    }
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
  private showCover(): void {
    const file = this.draft.coverPath ? this.app.vault.getFileByPath(this.draft.coverPath) : null;
    this.coverEmpty?.toggle(!file); this.coverActions?.toggle(Boolean(file)); this.coverImage?.parentElement?.toggle(Boolean(file));
    if (this.coverImage) {
      if (file) {
        this.coverImage.src = this.app.vault.getResourcePath(file);
        if (this.coverImage.complete && this.coverImage.naturalWidth > 0) {
          this.coverInfo?.setText(`${this.coverImage.naturalWidth} × ${this.coverImage.naturalHeight} px · 已保存到附件`);
        }
      } else {
        this.coverImage.removeAttribute("src");
      }
    }
    if (!file) this.coverInfo?.setText(this.draft.coverPath ? "原封面文件不可用，请重新生成或导入。" : "");
  }
  private showCoverModal(): void {
    const file = this.draft.coverPath ? this.app.vault.getFileByPath(this.draft.coverPath) : null;
    if (!file) return;
    const modal = new Modal(this.app); modal.setTitle("本篇封面"); modal.modalEl.addClass("ml-cover-modal");
    modal.contentEl.createEl("img", { cls: "ml-cover-large", attr: { src: this.app.vault.getResourcePath(file), alt: "完整封面" } });
    modal.contentEl.createEl("p", { text: "封面已保存到本库附件，不随正文复制。" });
    this.button(modal.contentEl, "保存封面", () => void this.downloadCover()); this.openTrackedModal(modal);
  }
  private async downloadCover(): Promise<void> {
    const file = this.draft.coverPath ? this.app.vault.getFileByPath(this.draft.coverPath) : null;
    if (!file) return;
    try {
      const bytes = await this.app.vault.readBinary(file);
      const type = imageMime(file.path) || "image/jpeg";
      triggerBlobDownload(this.contentEl, new Blob([bytes], { type }), file.name);
    } catch (error) { new Notice(`封面保存失败：${this.errorText(error)}`); }
  }
  private async commitCover(sourcePath: string, coverPath: string): Promise<void> {
    const draft = !this.closed && this.articleFile?.path === sourcePath
      ? { ...this.draft, coverPath }
      : { ...this.plugin.getDraft(sourcePath), coverPath };
    await this.plugin.saveArticleDraft(sourcePath, draft);
    if (!this.closed && this.articleFile?.path === sourcePath) {
      const hadSaveError = this.draftSaveFailed;
      this.draftSaveFailed = false;
      this.statusEl?.setText("排版已保存");
      this.statusEl?.setAttribute("title", "本篇排版设置已保存到 Obsidian");
      if (hadSaveError) this.messageEl?.hide();
      this.draft = { ...this.draft, coverPath };
      this.showCover();
      this.preflightStale = true; this.updateActions(); this.schedulePreflight();
    }
  }
  async createCover(): Promise<void> {
    if (this.busy || this.closed || !this.articleFile) return;
    if (this.isInteractionBusy()) {
      new Notice("当前正在复制或保存草稿，请稍候。");
      return;
    }
    const sourcePath = this.articleFile.path, spec = { title: this.draft.coverTitle, label: this.draft.label, number: this.draft.number, accountName: this.draft.account, legacyDecorations: this.draft.legacyDecorations };
    this.busy = true; this.updateActions(); this.coverError?.hide();
    try { const path = await generateCover(this.app, spec, sourcePath); await this.commitCover(sourcePath, path); new Notice("封面已生成并保存到附件。"); }
    catch (error) {
      if (!this.closed && this.articleFile?.path === sourcePath) {
        this.coverError?.setText(this.errorText(error)); this.coverError?.show();
      }
      new Notice(`封面生成失败：${this.errorText(error)}`);
    }
    finally { this.busy = false; this.updateActions(); }
  }
  private async importCover(): Promise<void> {
    const file = this.coverInput?.files?.[0]; if (!file || this.busy || this.closed || !this.articleFile) return;
    if (this.isInteractionBusy()) {
      new Notice("当前正在复制或保存草稿，请稍候。");
      if (this.coverInput) this.coverInput.value = "";
      return;
    }
    const sourcePath = this.articleFile.path; this.busy = true; this.updateActions(); this.coverError?.hide();
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error("图片超过 10 MB，请换一张小一些的图片。");
      const url = URL.createObjectURL(file);
      const image = this.contentEl.createEl("img", { attr: { hidden: "hidden" } });
      try { image.src = url; await image.decode(); if (image.naturalWidth > 8192 || image.naturalHeight > 8192) throw new Error("图片边长不能超过 8192 像素。"); }
      finally { image.remove(); URL.revokeObjectURL(url); }
      const path = await saveImportedCover(this.app, file.name, await file.arrayBuffer(), sourcePath);
      await this.commitCover(sourcePath, path); new Notice("封面已导入并保存到附件。");
    } catch (error) {
      if (!this.closed && this.articleFile?.path === sourcePath) {
        this.coverError?.setText(this.errorText(error)); this.coverError?.show();
      }
      new Notice(`封面导入失败：${this.errorText(error)}`);
    }
    finally { this.busy = false; if (this.coverInput) this.coverInput.value = ""; this.updateActions(); }
  }
  private expandPreview(): void {
    if (!this.article) return;
    const modal = new Modal(this.app); modal.setTitle("手机阅读预览"); modal.modalEl.addClass("ml-phone-modal");
    const controls = modal.contentEl.createDiv({ cls: "ml-modal-controls" });
    const select = controls.createEl("select", { attr: { "aria-label": "放大预览设备" } });
    for (const [value, text] of [["iphone", "iPhone"], ["android", "安卓"]]) select.createEl("option", { text, value });
    select.value = this.previewMode === "android" ? "android" : "iphone";
    const surface = new PreviewSurface(modal.contentEl); let oneToOne = false;
    surface.setLayout(this.previewLayout);
    const render = (preserveScroll: boolean) => { surface.setMode(select.value as PreviewMode, oneToOne); surface.render(this.article?.html || "", getPublisherTheme(this.draft.theme).styles.body, this.draft, preserveScroll); };
    const updateZoom = () => {
      surface.setMode(select.value as PreviewMode, oneToOne);
      fit.setAttribute("aria-pressed", String(!oneToOne));
      full.setAttribute("aria-pressed", String(oneToOne));
    };
    const fit = this.button(controls, "适应窗口", () => { oneToOne = false; updateZoom(); });
    const full = this.button(controls, "100%", () => { oneToOne = true; updateZoom(); });
    select.addEventListener("change", () => render(true));
    this.openTrackedModal(modal, () => surface.destroy()); render(false);
    fit.setAttribute("aria-pressed", "true");
    full.setAttribute("aria-pressed", "false");
  }
  async copyArticle(): Promise<void> {
    if (this.closed || this.copying) return;
    if (this.busy || this.drafting || this.preparingDraft) {
      new Notice(this.busy ? "当前正在处理图片或封面，请稍候。" : "当前正在保存草稿，请稍候。");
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
    this.closed = true; this.needsRefresh = false; this.draftSaveFailed = false; this.pendingExternalSync = null; this.optimizeModalOpen = false; this.refreshVersion++; this.savedVersion++; this.cancelPreflight(); this.cancelScheduledRender(); this.cancelSourceRefresh(); this.observer?.disconnect(); this.surface?.destroy(); this.article = null; this.contentEl.empty();
  }
}

function bodyLineOffset(source: string, body: string): number {
  if (!body) return 0;
  const index = source.indexOf(body);
  if (index < 0) return 0;
  return source.slice(0, index).split("\n").length - 1;
}
