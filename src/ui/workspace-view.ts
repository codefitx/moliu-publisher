import { FuzzySuggestModal, ItemView, MarkdownView, Modal, Notice, requestUrl, setIcon, TFile, type Editor, type MarkdownFileInfo, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type EditorialPublisherPlugin from "../main";
import type { ArticleDraft, ArticleImage, PreparedArticle } from "../types";
import { prepareArticle } from "../core/article";
import { saveImportedCover } from "../core/attachments";
import { copyImageToClipboard, copyPlainText, copyRichText } from "../core/clipboard";
import { WechatApiError } from "../core/wechat-api";
import { prepareDraft, remoteImageHosts, remoteImageProblem, savePreparedDraft, uploadDraftCover } from "../core/wechat-draft";
import { fetchRemoteImage } from "../core/wechat-remote-image";
import { imageMime } from "../core/media";
import { createImageBundle, handoffFilename, imageLocation, imageStatus, imageSummary, readableImageSource } from "../core/image-handoff";
import { generateCover } from "../core/cover";
import { mergeIssues, preflightHash, runPreflight, summarize, type PreflightInput, type PreflightIssue, type PreflightReport } from "../core/preflight";
import { measurePreflight } from "../core/preflight-measure";
import { draftMediaIdForAccount, newDraft, readDraft, record, refreshTitle, restoreDefaults } from "../core/drafts";
import { extractTitle, imageReferences, plainTextFromHtml, renderDocument, stripTitleWithMap } from "../core/markdown";
import { getPublisherTheme, publisherThemes } from "../themes";
import { PasteCheckModal } from "./paste-check-modal";
import { DraftConfirmModal } from "./draft-confirm-modal";
import { WechatAccountModal } from "./wechat-account-modal";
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
  private previewMode: PreviewMode = "web";
  private previewLayout: PreviewLayout = "reading";
  private following = true;
  private busy = false;
  private copying = false;
  private loading = false;
  private refreshVersion = 0;
  private closed = false;
  private renderTimer: number | null = null;
  private sourceRefreshTimer: number | null = null;
  private sourceImageLinks: string[] = [];
  private sourceEditor: { editor: Editor; info: MarkdownFileInfo; content: string } | null = null;
  private sourceBody = "";
  private sourceLineMap: number[] = [];
  private sourceLineOffset = 0;
  private savedVersion = 0;
  private observer: ResizeObserver | null = null;
  private undo: ArticleDraft | null = null;
  private undoButton: HTMLButtonElement | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: EditorialPublisherPlugin) {
    super(leaf); this.draft = newDraft(plugin.settings);
  }
  getViewType(): string { return WORKSPACE_VIEW_TYPE; }
  getDisplayText(): string { return "墨流"; }
  getIcon(): string { return MOLIU_ICON; }
  shouldFollow(): boolean { return this.following; }
  handleRename(oldPath: string, newPath: string): void {
    this.sourceChanged(oldPath); this.sourceChanged(newPath);
    if (this.draft.coverPath === oldPath) { this.draft.coverPath = newPath; this.showCover(); }
    if (this.articleFile?.path === newPath) {
      this.fileNameEl?.setText(this.articleFile.basename);
      this.fileNameEl?.setAttribute("title", newPath);
      this.app.workspace.requestSaveLayout();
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
    this.setPreviewMode(saved.previewMode === "iphone" || saved.previewMode === "android" ? saved.previewMode : "web");
    await super.setState(state, result);
    if (path && !file) this.message("找不到这篇笔记。笔记可能已移动或删除，请选择其他笔记。", true);
    else await this.refresh();
    if (this.followInput) this.followInput.checked = this.following;
  }
  setArticleFile(file: TFile | null): void {
    if (file?.extension !== "md" || this.articleFile === file) return;
    this.cancelScheduledRender(); this.cancelSourceRefresh(); this.sourceImageLinks = []; this.sourceEditor = null; this.sourceBody = ""; this.sourceLineMap = []; this.sourceLineOffset = 0; this.refreshVersion++; this.savedVersion++;
    this.articleFile = file; this.article = null; this.undo = null;
    this.draft = { ...this.plugin.getDraft(file.path) };
    const hasSavedDraft = Boolean(this.plugin.drafts[file.path]);
    this.statusEl?.setText(hasSavedDraft ? "排版已保存" : "");
    this.statusEl?.setAttribute("title", hasSavedDraft ? "本篇排版设置已保存到 Obsidian" : "");
    this.resetPreflight();
    this.closePanel(false); this.syncFields(); this.updateActions();
    this.clearPreviewError();
    if (this.surface) this.surface.frame.srcdoc = "";
    this.fileNameEl?.setText(file.basename); this.fileNameEl?.setAttribute("title", file.path);
  }
  followFile(file: TFile): void {
    if (this.closed || !this.following || this.articleFile === file) return;
    this.setArticleFile(file); void this.refresh();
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
    for (const [mode, label, icon] of [["info", "文章信息", "file-text"], ["cover", "封面", "image"], ["preflight", "体检", "check-circle"]] as const) {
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
    const panelHeader = this.panel.createDiv({ cls: "ml-panel-header" });
    this.iconButton(panelHeader, "返回预览", "arrow-left", () => this.closePanel());
    this.panelTitle = panelHeader.createEl("h2"); this.iconButton(panelHeader, "关闭面板", "x", () => this.closePanel());
    const scroll = this.panel.createDiv({ cls: "ml-panel-scroll" });
    this.infoPanel = scroll.createDiv(); this.coverPanel = scroll.createDiv(); this.imagesPanel = scroll.createDiv(); this.preflightPanel = scroll.createDiv();
    this.buildInfo(this.infoPanel); this.buildCover(this.coverPanel); this.buildPreflight(this.preflightPanel);
    this.button(this.panel.createDiv({ cls: "ml-panel-bottom" }), "返回预览", () => this.closePanel());
    this.panel.addEventListener("keydown", event => this.panelKeys(event));
    const footer = shell.createDiv({ cls: "ml-footer" });
    footer.addEventListener("keydown", event => this.panelKeys(event));
    const footerStatus = footer.createDiv({ cls: "ml-footer-status" });
    this.imagesButton = this.button(footerStatus, "读取图片状态…", () => { if (this.imagesButton) this.openPanel("images", this.imagesButton); }, "ml-image-summary");
    this.imagesButton.dataset.panel = "images"; this.imagesButton.setAttribute("aria-expanded", "false");
    this.preflightStatusEl = this.button(footerStatus, "体检待运行", () => this.openPanel("preflight", this.preflightStatusEl ?? footerStatus), "ml-preflight-status");
    this.preflightStatusEl.setAttribute("aria-live", "polite"); this.preflightStatusEl.dataset.severity = "info";
    const copyActions = footer.createDiv({ cls: "ml-copy-actions" });
    this.metadataCopyButton(copyActions, "title");
    this.copyButton = this.button(copyActions, "复制正文", () => void this.copyArticle(), "ml-primary");
    this.draftButton = this.button(copyActions, "存草稿", () => void this.sendDraft(), "ml-draft-button");
    this.observer = new ResizeObserver(() => this.updatePanelInert()); this.observer.observe(shell);
    this.syncFields(); this.setPreviewMode(this.previewMode); this.updateActions();
    this.watchSource();
    if (this.articleFile) await this.refresh();
  }
  private watchSource(): void {
    // Following controls which note is selected. A pinned note still stays live.
    this.registerEvent(this.app.workspace.on("editor-change", (editor, info) => {
      if (info.file?.path === this.articleFile?.path) {
        this.sourceEditor = { editor, info, content: editor.getValue() }; this.scheduleSourceRefresh();
      }
    }));
    const changed = (file: { path: string }) => this.sourceChanged(file.path);
    this.registerEvent(this.app.vault.on("modify", file => {
      if (file.path === this.articleFile?.path && this.sourceEditor?.info.file?.path !== file.path) this.sourceEditor = null;
      changed(file);
    }));
    this.registerEvent(this.app.vault.on("create", changed));
    this.registerEvent(this.app.vault.on("delete", changed));
    // Pasting can insert the link before Obsidian has indexed its attachment.
    this.registerEvent(this.app.metadataCache.on("changed", file => {
      if (file.path === this.articleFile?.path) this.scheduleSourceRefresh();
    }));
  }
  private sourceChanged(path: string): void {
    if (!this.articleFile) return;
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
    // Only use an editor observed changing this note. During file-open the
    // editor may still hold the previous note even though view.file has changed.
    if (this.sourceEditor) return this.sourceEditor.info.file?.path === file.path
      ? this.sourceEditor.editor.getValue() : this.sourceEditor.content;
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
    new class extends FuzzySuggestModal<TFile> {
      getItems(): TFile[] { return files; }
      getItemText(file: TFile): string { return file.path; }
      onChooseItem(file: TFile): void { choose(file); }
    }(this.app).open();
  }
  private openPanel(mode: "info" | "cover" | "images" | "preflight", opener: HTMLElement): void {
    if (this.panelMode === mode) { this.closePanel(); return; }
    this.panelMode = mode; this.panelOpener = opener; this.panel?.show();
    this.infoPanel?.toggle(mode === "info"); this.coverPanel?.toggle(mode === "cover");
    this.imagesPanel?.toggle(mode === "images"); this.preflightPanel?.toggle(mode === "preflight");
    if (mode === "images") this.renderImageList();
    if (mode === "preflight") { this.renderPreflight(); void this.checkPreflight(false); }
    this.panelTitle?.setText(mode === "info" ? "文章信息" : mode === "cover" ? "封面（可选）" : mode === "preflight" ? "发布预检" : "图片与补图");
    this.syncFields(); this.updatePanelInert(); this.updateExpanded();
    this.panel?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }
  private closePanel(focus = true): void {
    this.panelMode = null; this.panel?.hide(); this.updatePanelInert(); this.updateExpanded();
    if (focus) this.panelOpener?.focus({ preventScroll: true });
  }
  private updateExpanded(): void {
    this.shell?.querySelectorAll<HTMLElement>("[data-panel]").forEach(button => button.setAttribute("aria-expanded", String(button.dataset.panel === this.panelMode)));
  }
  private updatePanelInert(): void {
    const blocked = Boolean(this.panelMode && (this.shell?.clientWidth ?? 0) < 900);
    this.shell?.querySelectorAll<HTMLElement>(".ml-header,.ml-toolbar,.ml-preview-surface").forEach(el => { el.inert = blocked; });
    this.updateActions();
  }
  private panelKeys(event: KeyboardEvent): void {
    if (!this.panelMode) return;
    if (event.key === "Escape") { event.preventDefault(); this.closePanel(); }
    if (event.key !== "Tab" || !this.panel || (this.shell?.clientWidth ?? 900) >= 900) return;
    const nodes = [...this.panel.querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled),select:not(:disabled),summary"),
      ...this.shell?.querySelectorAll<HTMLElement>(".ml-footer button:not(:disabled)") || []].filter(el => el.getClientRects().length);
    const first = nodes[0], last = nodes.at(-1), active = this.contentEl.doc.activeElement;
    if (event.shiftKey && active === first) { event.preventDefault(); last?.focus(); }
    if (!event.shiftKey && active === last) { event.preventDefault(); first?.focus(); }
  }
  private syncFields(): void {
    for (const [input, value] of [[this.titleInput, this.draft.title], [this.authorInput, this.draft.author], [this.signatureInput, this.draft.bodySignature], [this.labelInput, this.draft.label], [this.numberInput, this.draft.number], [this.coverTitleInput, this.draft.coverTitle], [this.themeSelect, this.draft.theme]] as const) if (input) input.value = value;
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
      if (!this.closed && version === this.savedVersion) { this.statusEl?.setText("排版已保存"); this.statusEl?.setAttribute("title", "本篇排版设置已保存到 Obsidian"); }
    }).catch(() => {
      if (!this.closed && version === this.savedVersion) {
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
  private setPreviewMode(mode: PreviewMode): void {
    this.previewMode = mode; this.surface?.setMode(mode);
    this.shell?.querySelectorAll<HTMLElement>(".ml-segments [data-mode]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.mode === mode)));
    if (this.deviceSelect) this.deviceSelect.value = mode;
    this.app.workspace.requestSaveLayout(); this.renderCurrentArticle();
  }
  private renderCurrentArticle(): void {
    if (!this.article) return;
    const styles = getPublisherTheme(this.draft.theme).styles;
    this.article.html = renderDocument(this.article.markdown, this.draft.title, this.draft.account, this.draft.author, this.draft.label, this.draft.number, styles, { ...this.draft, sourceHasTitle: this.article.hasSourceTitle }, this.article.imageSources);
    this.article.plainText = plainTextFromHtml(this.article.html);
    this.surface?.render(this.article.html, styles.body, this.draft);
    this.schedulePreflight();
  }
  async refresh(): Promise<void> {
    if (this.closed) return;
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
      const article = await prepareArticle(this.app, this.plugin.settings, { file, content });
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
      this.renderCurrentArticle(); this.messageEl?.hide();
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
    if (this.copyButton) { this.copyButton.disabled = this.loading || !this.article || this.copying; this.copyButton.setText(this.copying && !this.copyingMetadata ? "正在复制…" : "复制正文"); }
    for (const { field, button } of this.metadataButtons) {
      button.disabled = !this.articleFile || this.copying || ((field === "author" || this.draft.titleEdited) && !this.draft[field].trim());
      button.setText(this.copyingMetadata === field ? "正在复制…" : field === "title" ? "复制标题" : "复制作者");
    }
    if (this.generateButton) { this.generateButton.disabled = this.busy || !this.article; this.generateButton.setText(this.busy ? "正在处理…" : this.draft.coverPath ? "重新生成封面" : "生成封面"); }
    if (this.importButton) this.importButton.disabled = this.busy || !this.article;
    if (this.draftButton) {
      this.draftButton.disabled = this.drafting || this.loading || !this.article;
      this.draftButton.setText(this.drafting ? "存草稿中…" : draftMediaIdForAccount(this.draft, this.plugin.settings.wechatAppId) ? "更新草稿" : "存草稿");
    }
    this.updatePreflightStatus();
  }
  private clearPreviewError(): void { this.previewErrorEl?.empty(); this.previewErrorEl?.hide(); }
  private renderImageList(): void {
    const panel = this.imagesPanel; if (!panel) return;
    panel.empty();
    panel.createEl("p", { cls: "ml-intro", text: "复制不会自动上传图片到微信。先粘贴正文并记录结果；如有缺图，可按正文顺序逐张「复制这张图」再粘贴到后台，或导出补图材料。复制图片会覆盖剪贴板里的正文，建议先粘贴正文。封面单独保存。" });
    const images = this.article?.images || [];
    if (!images.length) { panel.createEl("p", { text: "当前正文没有图片。" }); return; }
    this.button(panel, "导出补图材料", () => this.downloadImages(), "ml-full-button");
    panel.createEl("p", { cls: "ml-hint", text: "包含已读取图片与逐张清单，解压后可用于后台补图。补图包不下载外链；未导出项会列在清单中。" });
    const list = panel.createEl("ol", { cls: "ml-image-list" });
    for (const image of images) {
      const row = list.createEl("li");
      row.createEl("strong", { text: `图片 ${image.number} · ${image.label}` });
      row.createEl("p", { cls: image.issue ? "ml-image-issue" : "ml-image-state", text: imageStatus(image) });
      row.createEl("p", { cls: "ml-image-source", text: readableImageSource(image) });
      if (image.dataUrl) {
        const actions = row.createDiv({ cls: "ml-image-actions" });
        this.button(actions, "复制这张图", () => void this.copyImage(image), "ml-text-button");
        this.button(actions, "查看大图", () => this.showImagePreview(image), "ml-text-button");
        row.createEl("img", { attr: { src: image.dataUrl, alt: image.label, loading: "lazy" } });
      }
    }
  }
  private async copyImage(image: ArticleImage): Promise<void> {
    if (!image.dataUrl) return;
    try {
      await copyImageToClipboard(image.dataUrl, this.contentEl.win);
      new Notice(`图片 ${image.number} 已复制（会覆盖剪贴板中的正文），请粘贴到公众号正文对应位置。保存重开后确认图片仍在。`, 6000);
    } catch (error) { new Notice(`图片复制失败：${this.errorText(error)}`); }
  }
  private showImagePreview(image: ArticleImage): void {
    if (!image.dataUrl) return;
    const modal = new Modal(this.app); modal.setTitle(`图片 ${image.number}`);
    modal.modalEl.addClass("ml-image-modal");
    modal.contentEl.createEl("img", { cls: "ml-image-large", attr: { src: image.dataUrl, alt: image.label } });
    modal.contentEl.createEl("p", { text: readableImageSource(image) });
    this.button(modal.contentEl, "复制这张图", () => void this.copyImage(image));
    modal.open();
  }
  private downloadImages(): void {
    if (!this.article || this.closed) return;
    try {
      const bundle = createImageBundle(this.article.images, this.draft.title);
      const url = URL.createObjectURL(new Blob([new Uint8Array(bundle.bytes).buffer], { type: "application/zip" }));
      const link = this.contentEl.createEl("a", { attr: { href: url, download: handoffFilename(this.draft.title) } });
      link.click(); link.remove(); this.contentEl.win.setTimeout(() => URL.revokeObjectURL(url), 30000);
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
      bodyTitleRepeated: Boolean(this.draft.showTitle && article.hasSourceTitle),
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
    if (issue.group !== "dark" || issue.line || !issue.text) return issue;
    const index = this.sourceBody.indexOf(issue.text);
    if (index < 0) return issue;
    return { ...issue, line: this.sourceBody.slice(0, index).split("\n").length, action: "source" };
  }
  private updatePreflightStatus(): void {
    const report = this.preflightReport;
    const summary = report ? summarize(report) : null;
    if (this.preflightButton) {
      const count = report ? report.issues.filter((issue) => issue.severity !== "info").length : 0;
      this.preflightButton.dataset.count = count ? String(count) : "";
      this.preflightButton.dataset.severity = summary?.status ?? "info";
      this.preflightButton.setAttribute("aria-label", count ? `体检，${count} 项${summary?.status === "error" ? "需处理" : "待确认"}` : "体检");
      this.preflightButton.title = "发布预检：结构、宽度、深色、图片与交付字段";
    }
    const el = this.preflightStatusEl;
    if (!el) return;
    if (this.loading) {
      el.setText("预览更新中…"); el.dataset.severity = "info"; el.title = "预览更新完成后会自动体检";
      return;
    }
    if (this.preflightChecking) {
      el.setText("体检中…"); el.dataset.severity = "info"; el.title = "正在测量 320/393/427/677px 宽度和微信深色对比度";
      return;
    }
    if (!report || !this.article) {
      el.setText("体检待运行"); el.dataset.severity = "info"; el.title = "打开体检，检查这篇的交付风险";
      return;
    }
    const current = summary ?? summarize(report);
    const stale = this.preflightStale;
    const measured = report.measured ? "" : " · 待测宽高";
    el.setText(stale ? "内容已变 · 待复检" : `${current.label}${measured}`);
    el.dataset.severity = stale ? "warn" : current.status;
    el.title = stale ? "内容或封面已变化，体检结果需要重跑。" : current.detail;
  }
  private renderPreflight(): void {
    const panel = this.preflightPanel;
    if (!panel) return;
    panel.empty();
    const report = this.preflightReport;
    const summary = report ? summarize(report) : null;
    const head = panel.createDiv({ cls: "ml-preflight-head" });
    const card = head.createDiv({ cls: "ml-preflight-summary", attr: { "data-severity": summary?.status ?? "info" } });
    card.createEl("strong", { text: this.preflightChecking ? "正在检查…" : summary?.label ?? "尚未检查" });
    const detail = this.preflightChecking
      ? "正在测量 320 / 393 / 427 / 677px 宽度和微信深色对比度。"
      : `${summary?.detail ?? "检查结构、宽度、深色、图片和交付字段。所有检查在本地完成。"}${report?.measured ? " 含宽度与深色检查。" : ""}`;
    card.createEl("p", { text: detail });
    const actions = head.createDiv({ cls: "ml-preflight-actions" });
    const refresh = this.button(actions, this.preflightChecking ? "检查中…" : "重新检查", () => void this.checkPreflight(true), "ml-text-button");
    refresh.disabled = this.preflightChecking;
    if (report) {
      this.button(actions, "复制报告", () => void this.copyPreflightReport(), "ml-text-button");
      if (this.article) {
        this.button(actions, "粘贴自检", () => this.openPasteCheck(), "ml-text-button");
        this.button(actions, "存草稿", () => void this.sendDraft(), "ml-text-button");
      }
    }
    if (!report) {
      panel.createEl("p", { cls: "ml-hint", text: "打开面板会自动检查；结果只在本机计算，不发起网络请求。" });
      return;
    }
    if (!report.measured && !this.preflightChecking) panel.createEl("p", { cls: "ml-hint", text: "宽度与深色检查会在预览稳定后自动运行；也可以点“重新检查”。" });
    const groups: { id: PreflightIssue["group"]; name: string }[] = [
      { id: "structure", name: "结构与语法" },
      { id: "width", name: "宽度" },
      { id: "dark", name: "深色模式" },
      { id: "images", name: "图片与补图" },
      { id: "delivery", name: "交付字段" },
    ];
    let shown = 0;
    for (const group of groups) {
      const issues = report.issues.filter((issue) => issue.group === group.id);
      if (!issues.length) continue;
      shown += issues.length;
      const section = panel.createDiv({ cls: "ml-preflight-group" });
      section.createEl("h3", { text: `${group.name} · ${issues.length}` });
      for (const issue of issues) this.renderPreflightIssue(section, issue);
    }
    if (!shown) panel.createEl("p", { cls: "ml-preflight-empty", text: "没有发现本地可检测的问题。仍需粘贴到后台确认图片和样式。" });
    panel.createEl("p", { cls: "ml-preflight-footnote", text: "本地预检不等于公众号后台验收；图片是否转存、样式是否保留，仍需粘贴、保存重开和手机预览确认。" });
  }
  private toSourceLine(bodyLine: number): number {
    return this.sourceLineMap[bodyLine - 1] ?? (bodyLine + this.sourceLineOffset);
  }
  private renderPreflightIssue(parent: HTMLElement, issue: PreflightIssue): void {
    const item = parent.createDiv({ cls: "ml-preflight-item", attr: { "data-severity": issue.severity } });
    const head = item.createDiv({ cls: "ml-preflight-item-head" });
    head.createSpan({ cls: "ml-preflight-dot", attr: { "aria-hidden": "true" } });
    head.createEl("strong", { text: issue.title });
    const line = issue.line ? this.toSourceLine(issue.line) : undefined;
    if (line) head.createSpan({ cls: "ml-preflight-line", text: `第 ${line} 行` });
    if (issue.detail) item.createEl("p", { cls: "ml-preflight-detail", text: issue.detail });
    const actions = item.createDiv({ cls: "ml-preflight-item-actions" });
    if (line && issue.action === "source") {
      this.button(actions, "定位原文", () => void this.openSourceAt(line), "ml-text-button");
    }
    if (issue.action === "images") this.button(actions, "查看图片", () => this.openPanel("images", this.imagesButton ?? actions), "ml-text-button");
    if (issue.action === "cover") this.button(actions, "去封面", () => this.openPanel("cover", this.shell?.querySelector<HTMLElement>('[data-panel="cover"]') ?? actions), "ml-text-button");
    if (!actions.childElementCount) actions.remove();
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
  async sendDraft(): Promise<void> {
    if (!this.article || !this.articleFile || this.drafting || this.loading) return;
    const appId = (this.plugin.settings.wechatAppId || "").trim();
    const secret = this.plugin.getWechatSecret();
    if (!appId || !secret) {
      new WechatAccountModal(this.app, this.plugin, () => void this.sendDraft()).open();
      return;
    }
    const file = this.articleFile;
    await this.refresh();
    if (this.closed || this.articleFile !== file || !this.article || this.loading) return;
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
    const remoteHosts = remoteImageHosts(article.images);
    const summary = {
      title,
      appId,
      accountId: (this.plugin.settings.wechatAccountId || "").trim(),
      imageCount: article.images.length,
      // The user should see which sites will be contacted before confirming.
      remote: remoteHosts.length ? { hosts: remoteHosts, count: article.images.filter((image) => image.kind === "remote" && !image.issue).length } : undefined,
      coverName: coverFile.basename,
      update: Boolean(draftMediaIdForAccount(draft, appId)),
    };
    new DraftConfirmModal(this.app, summary, (createNew) => void this.performDraft({ article, file, draft, coverFile, appId, secret }, createNew)).open();
  }
  private async performDraft(job: { article: PreparedArticle; file: TFile; draft: ArticleDraft; coverFile: TFile; appId: string; secret: string }, createNew: boolean): Promise<void> {
    if (this.drafting) return;
    const { article, file, draft, coverFile, appId, secret } = job;
    this.drafting = true; this.updateActions();
    const notice = new Notice("正在准备草稿…", 0);
    const progress = (message: string) => notice.setMessage(message);
    try {
      const coverBytes = await this.app.vault.readBinary(coverFile);
      const coverMime = imageMime(coverFile.path) || "";
      if (!coverMime) throw new Error("封面格式不支持，请使用 PNG、JPEG 或 WebP。");
      const client = this.plugin.getWechatClient(appId, secret);
      const prepared = await prepareDraft({
        title: draft.title || article.title,
        author: draft.author,
        html: article.html,
        plainText: article.plainText,
        images: article.images,
        coverBytes,
        coverMime,
        client,
        cachedCoverMediaId: (hash) => this.plugin.getWechatCoverMediaId(appId, hash),
        fetchRemoteImage: (url) => fetchRemoteImage(url, (request) => requestUrl(request)),
        onProgress: progress,
      });
      progress("正在写入草稿箱…");
      const saved = await savePreparedDraft({
        client,
        mediaId: draftMediaIdForAccount(draft, appId),
        createNew,
        prepared,
        refreshCover: () => uploadDraftCover({ coverBytes, coverMime, client, onProgress: progress }),
        onProgress: progress,
      });
      const { mediaId, created } = saved;
      let readbackNote = "已回读确认标题和封面";
      try {
        const remote = await client.getDraft(mediaId);
        if (remote.title !== saved.prepared.article.title || remote.thumbMediaId !== saved.prepared.coverMediaId) {
          readbackNote = "回读的标题或封面与本次提交不一致，请到后台核对";
        }
      } catch (error) {
        readbackNote = `回读确认失败：${this.errorText(error)}`;
      }
      this.plugin.cacheWechatCoverMedia(appId, saved.prepared.coverHash, saved.prepared.coverMediaId);
      const current = this.articleFile === file ? this.draft : this.plugin.drafts[file.path];
      const merged = { ...(current || draft), draftMediaId: mediaId, draftAppId: appId, draftUpdatedAt: Date.now() };
      if (this.articleFile === file) this.draft = merged;
      notice.hide();
      let savedLocally = true;
      try { await this.plugin.saveArticleDraft(file.path, merged); }
      catch { savedLocally = false; }
      const imageNotes = [
        saved.prepared.remoteImages ? `${saved.prepared.remoteImages} 张外链已转存` : "",
        saved.prepared.transformedImages ? `${saved.prepared.transformedImages} 张图片已转换或压缩，请检查效果` : "",
      ].filter(Boolean).join("；");
      new Notice(savedLocally
        ? `草稿已${created ? "保存" : "更新"}${this.articleFile === file ? "" : `到「${file.basename}」`}。${imageNotes ? `${imageNotes}。` : ""}${readbackNote}。请到公众号后台检查正文，再保存重开、生成预览二维码；尚未群发。`
        : "草稿已在微信创建，但本地记录 media_id 失败；请先到后台确认，避免重复创建。", 12000);
    } catch (error) {
      notice.hide();
      new Notice(this.draftError(error), 12000);
    } finally {
      this.drafting = false; this.updateActions();
    }
  }
  private draftError(error: unknown): string {
    if (error instanceof WechatApiError && error.unknownResult) {
      return `草稿结果未知：${error.message}。请求可能已到达微信，请先到后台检查，不要直接重复新建。`;
    }
    if (error instanceof WechatApiError) return `草稿未保存：${error.message}`;
    return `草稿未保存：${error instanceof Error ? error.message : String(error)}`;
  }
  openPasteCheck(): void {
    if (!this.article) { new Notice("先打开一篇笔记再自检。"); return; }
    if (this.preflightStale) this.renderCurrentArticle();
    new PasteCheckModal(this.app, () => this.article?.html ?? "", this.draft.title, () => this.copyArticle()).open();
  }
  private async copyPreflightReport(): Promise<void> {
    const report = this.preflightReport, article = this.article;
    if (!report || !article) return;
    const summary = summarize(report);
    const lines = [
      `# 发布预检 · ${this.draft.title || article.title}`,
      "",
      `状态：${summary.label}`,
      `检查时间：${new Date(report.checkedAt).toLocaleString("zh-CN")}`,
      `范围：${report.measured ? "结构、宽度、深色、图片、交付字段" : "结构、图片、交付字段（宽度与深色未完成）"}`,
      ...(this.preflightStale ? ["注意：当前内容或封面已变化，报告可能已过期。"] : []),
      "",
      ...report.issues.map((issue) => `- [${issue.severity}] ${issue.group} · ${issue.title}${issue.line ? `（第 ${this.toSourceLine(issue.line)} 行）` : ""}${issue.detail ? `：${issue.detail}` : ""}`),
      "",
      "本地预检不等于公众号后台验收。",
    ];
    try {
      await copyPlainText(lines.join("\n"), this.contentEl.win);
      new Notice("预检报告已复制。");
    } catch (error) {
      new Notice(`预检报告复制失败：${this.errorText(error)}`);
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
      if (this.articleFile?.path !== path) { modal.close(); return; }
      this.undo = { ...this.draft }; this.draft = restoreDefaults(this.draft, this.plugin.settings); this.syncFields(); this.edited(); modal.close();
    }, "mod-cta"); modal.open();
  }
  private showCover(): void {
    const file = this.draft.coverPath ? this.app.vault.getFileByPath(this.draft.coverPath) : null;
    this.coverEmpty?.toggle(!file); this.coverActions?.toggle(Boolean(file)); this.coverImage?.parentElement?.toggle(Boolean(file));
    if (this.coverImage && file) this.coverImage.src = this.app.vault.getResourcePath(file);
    if (!file) this.coverInfo?.setText(this.draft.coverPath ? "原封面文件不可用，请重新生成或导入。" : "");
  }
  private showCoverModal(): void {
    const file = this.draft.coverPath ? this.app.vault.getFileByPath(this.draft.coverPath) : null;
    if (!file) return;
    const modal = new Modal(this.app); modal.setTitle("本篇封面"); modal.modalEl.addClass("ml-cover-modal");
    modal.contentEl.createEl("img", { cls: "ml-cover-large", attr: { src: this.app.vault.getResourcePath(file), alt: "完整封面" } });
    modal.contentEl.createEl("p", { text: "封面已保存到本库附件，不随正文复制。" });
    this.button(modal.contentEl, "保存封面", () => void this.downloadCover()); modal.open();
  }
  private async downloadCover(): Promise<void> {
    const file = this.draft.coverPath ? this.app.vault.getFileByPath(this.draft.coverPath) : null;
    if (!file) return;
    try {
      const bytes = await this.app.vault.readBinary(file);
      const url = URL.createObjectURL(new Blob([bytes], { type: file.extension === "png" ? "image/png" : file.extension === "webp" ? "image/webp" : "image/jpeg" }));
      const link = this.contentEl.createEl("a", { attr: { href: url, download: file.name } }); link.click(); link.remove();
      this.contentEl.win.setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (error) { new Notice(`封面保存失败：${this.errorText(error)}`); }
  }
  private async commitCover(sourcePath: string, coverPath: string): Promise<void> {
    const draft = !this.closed && this.articleFile?.path === sourcePath
      ? { ...this.draft, coverPath }
      : { ...this.plugin.getDraft(sourcePath), coverPath };
    await this.plugin.saveArticleDraft(sourcePath, draft);
    if (!this.closed && this.articleFile?.path === sourcePath) {
      this.draft = { ...this.draft, coverPath };
      this.showCover();
      this.preflightStale = true; this.updateActions(); this.schedulePreflight();
    }
  }
  async createCover(): Promise<void> {
    if (this.busy || this.closed || !this.articleFile) return;
    const sourcePath = this.articleFile.path, spec = { title: this.draft.coverTitle, label: this.draft.label, number: this.draft.number, accountName: this.draft.account, legacyDecorations: this.draft.legacyDecorations };
    this.busy = true; this.updateActions(); this.coverError?.hide();
    try { const path = await generateCover(this.app, spec, sourcePath); await this.commitCover(sourcePath, path); new Notice("封面已生成并保存到附件。"); }
    catch (error) { this.coverError?.setText(this.errorText(error)); this.coverError?.show(); new Notice(`封面生成失败：${this.errorText(error)}`); }
    finally { this.busy = false; this.updateActions(); }
  }
  private async importCover(): Promise<void> {
    const file = this.coverInput?.files?.[0]; if (!file || this.busy || !this.articleFile) return;
    const sourcePath = this.articleFile.path; this.busy = true; this.updateActions(); this.coverError?.hide();
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error("图片超过 10 MB，请换一张小一些的图片。");
      const url = URL.createObjectURL(file);
      const image = this.contentEl.createEl("img", { attr: { hidden: "hidden" } });
      try { image.src = url; await image.decode(); if (image.naturalWidth > 8192 || image.naturalHeight > 8192) throw new Error("图片边长不能超过 8192 像素。"); }
      finally { image.remove(); URL.revokeObjectURL(url); }
      const path = await saveImportedCover(this.app, file.name, await file.arrayBuffer(), sourcePath);
      await this.commitCover(sourcePath, path); new Notice("封面已导入并保存到附件。");
    } catch (error) { this.coverError?.setText(this.errorText(error)); this.coverError?.show(); new Notice(`封面导入失败：${this.errorText(error)}`); }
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
    const apply = () => { surface.setMode(select.value as PreviewMode, oneToOne); surface.render(this.article?.html || "", getPublisherTheme(this.draft.theme).styles.body, this.draft, false); };
    const fit = this.button(controls, "适应窗口", () => { oneToOne = false; apply(); });
    const full = this.button(controls, "100%", () => { oneToOne = true; apply(); });
    const update = () => { fit.setAttribute("aria-pressed", String(!oneToOne)); full.setAttribute("aria-pressed", String(oneToOne)); };
    controls.addEventListener("click", update); select.addEventListener("change", apply);
    modal.onClose = () => surface.destroy(); modal.open(); apply(); update();
  }
  async copyArticle(): Promise<void> {
    if (this.closed || this.copying) return;
    const file = this.articleFile;
    const trigger = this.contentEl.doc?.activeElement;
    this.copying = true; this.updateActions();
    try {
      // Never copy an older snapshot when the user pastes and immediately copies.
      // refresh() already re-renders the current article synchronously before resolving.
      await this.refresh();
      if (this.closed || file !== this.articleFile || !this.article || this.loading) return;
      const summary = imageSummary(this.article.images);
      const check = this.preflightReport ? summarize(this.preflightReport) : null;
      const pending = check && check.errors + check.warnings > 0 ? `体检还有 ${check.errors + check.warnings} 项待确认。` : "";
      const result = await copyRichText(this.article.html, this.article.plainText, this.contentEl.win);
      new Notice(result === "rich" ? `正文已复制，请粘贴到公众号正文区。${summary}。${pending}标题需单独复制；保存、重开检查，缺图时使用补图材料。可用「粘贴自检」确认浏览器粘贴结果。` : `已复制纯文本，排版和图片未保留。${pending}请重试富文本复制，并查看图片清单。`, 7000);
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
    this.closed = true; this.refreshVersion++; this.savedVersion++; this.cancelPreflight(); this.cancelScheduledRender(); this.cancelSourceRefresh(); this.observer?.disconnect(); this.surface?.destroy(); this.article = null; this.contentEl.empty();
  }
}

function bodyLineOffset(source: string, body: string): number {
  if (!body) return 0;
  const index = source.indexOf(body);
  if (index < 0) return 0;
  return source.slice(0, index).split("\n").length - 1;
}
