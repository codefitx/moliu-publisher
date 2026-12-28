import { addIcon, removeIcon, Notice, Plugin, PluginSettingTab, requestUrl, type App, type SettingDefinitionItem, type WorkspaceLeaf } from "obsidian";
import { DEFAULT_SETTINGS, type ArticleDraft, type PublisherSettings } from "./types";
import { EditorialWorkspaceView, WORKSPACE_VIEW_TYPE } from "./ui/workspace-view";
import { publisherThemes } from "./themes";
import { newDraft, pruneCoverMedia, readDraft, readSettings, record, SaveQueue } from "./core/drafts";
import { chooseFollowFile } from "./core/follow";
import { WechatClient, wechatApiHostLabel } from "./core/wechat-api";
import { brandIconSvg, MOLIU_ICON } from "./ui/brand";
import { WechatAccountModal } from "./ui/wechat-account-modal";

export const WECHAT_SECRET_ID = "moliu-wechat-app-secret";
export const WECHAT_PROXY_TOKEN_ID = "moliu-wechat-proxy-token";

export default class EditorialPublisherPlugin extends Plugin {
  settings: PublisherSettings = { ...DEFAULT_SETTINGS };

  drafts: Record<string, ArticleDraft> = Object.create(null) as Record<string, ArticleDraft>;
  private writes = new SaveQueue();
  private wechatClient: { key: string; client: WechatClient } | null = null;
  private sidebarInitialized = false;
  private unloaded = false;
  private writeSeq = 0;
  private openModals = new Set<{ close(): void }>();
  private editorialSettingTab: EditorialSettingTab | null = null;

  trackModal(modal: { close(): void }): () => void {
    this.openModals.add(modal);
    return () => { this.openModals.delete(modal); };
  }

  getWechatClient(
    appId: string,
    secret: string,
    apiBaseUrl = this.settings.wechatApiBaseUrl,
    proxyToken = this.getWechatProxyToken(),
  ): WechatClient {
    const trimmedId = appId.trim();
    const trimmedSecret = secret.trim();
    const trimmedBase = apiBaseUrl.trim();
    const trimmedProxyToken = proxyToken.trim();
    const key = `${trimmedId}\u0000${trimmedSecret}\u0000${trimmedBase}\u0000${trimmedProxyToken}`;
    if (this.wechatClient?.key === key) return this.wechatClient.client;
    const client = new WechatClient({
      appId: trimmedId,
      secret: trimmedSecret,
      apiBaseUrl: trimmedBase,
      proxyToken: trimmedProxyToken,
      transport: (request) => requestUrl(request),
    });
    this.wechatClient = { key, client };
    return client;
  }
  clearWechatClient(): void {
    this.wechatClient = null;
  }

  getDraft(path: string): ArticleDraft {
    return this.drafts[path] ?? newDraft(this.settings);
  }
  persist(options: { throwOnUnloaded?: boolean } = {}): Promise<void> {
    if (this.unloaded) {
      return options.throwOnUnloaded
        ? Promise.reject(new Error("插件已重新加载，数据未写入。"))
        : Promise.resolve();
    }
    this.writeSeq += 1;
    const snapshot: unknown = JSON.parse(JSON.stringify({ ...this.settings, schemaVersion: 2, sidebarInitialized: this.sidebarInitialized, drafts: this.drafts }));
    return this.writes.write(() => this.saveData(snapshot));
  }
  saveArticleDraft(path: string, draft: ArticleDraft, sourceView?: EditorialWorkspaceView): Promise<void> {
    if (this.unloaded) {
      return Promise.reject(new Error("插件已重新加载，本篇排版记录未写入。"));
    }
    this.drafts[path] = { ...draft };
    const result = this.persist({ throwOnUnloaded: true });
    for (const leaf of this.app.workspace.getLeavesOfType(WORKSPACE_VIEW_TYPE)) {
      if (leaf.view instanceof EditorialWorkspaceView && leaf.view !== sourceView) {
        leaf.view.handleExternalSettingsChange(false);
      }
    }
    return result;
  }
  getWechatCoverMediaId(appId: string, hash: string): string {
    return hash ? this.settings.wechatCoverMedia[`${appId}:${hash}`]?.mediaId ?? "" : "";
  }
  cacheWechatCoverMedia(appId: string, hash: string, mediaId: string): void {
    if (!hash || !mediaId) return;
    const key = `${appId}:${hash}`, now = Date.now();
    const previous = this.settings.wechatCoverMedia[key];
    this.settings = {
      ...this.settings,
      // A different media id means the cover was uploaded again, so the upload time restarts.
      wechatCoverMedia: pruneCoverMedia({
        ...this.settings.wechatCoverMedia,
        [key]: { mediaId, uploadedAt: previous?.mediaId === mediaId ? previous.uploadedAt : now, usedAt: now },
      }),
    };
  }
  getWechatSecret(): string {
    try { return this.app.secretStorage?.getSecret(WECHAT_SECRET_ID) ?? ""; }
    catch { return ""; }
  }
  getWechatProxyToken(): string {
    try { return this.app.secretStorage?.getSecret(WECHAT_PROXY_TOKEN_ID) ?? ""; }
    catch { return ""; }
  }
  async saveWechatSettings(
    appId: string,
    accountId: string,
    secret?: string,
    proxy?: { apiBaseUrl?: string; proxyToken?: string },
  ): Promise<void> {
    if (this.unloaded) throw new Error("插件已重新加载，请关闭当前窗口后重新打开再保存。");
    const writesSecret = secret !== undefined || proxy?.proxyToken !== undefined;
    if (writesSecret && !this.app.secretStorage) {
      throw new Error("当前 Obsidian 不支持 SecretStorage，请升级到 1.15 或更高版本。");
    }
    const prevWechat = {
      wechatAppId: this.settings.wechatAppId,
      wechatAccountId: this.settings.wechatAccountId,
      wechatApiBaseUrl: this.settings.wechatApiBaseUrl,
    };
    this.settings = {
      ...this.settings,
      wechatAppId: appId.trim(),
      wechatAccountId: accountId.trim(),
      ...(proxy?.apiBaseUrl !== undefined ? { wechatApiBaseUrl: proxy.apiBaseUrl.trim() } : {}),
    };
    this.clearWechatClient();
    try {
      await this.persist({ throwOnUnloaded: true });
    } catch (error) {
      this.settings = { ...this.settings, ...prevWechat };
      this.clearWechatClient();
      throw error;
    }
    if (this.unloaded) {
      throw new Error("插件已重新加载，请关闭当前窗口后重新打开再保存。");
    }
    if (writesSecret) {
      const storage = this.app.secretStorage;
      let prevSecret = "";
      let secretWritten = false;
      try {
        if (secret !== undefined) {
          prevSecret = this.getWechatSecret();
          storage.setSecret(WECHAT_SECRET_ID, secret);
          secretWritten = true;
        }
        if (proxy?.proxyToken !== undefined) {
          storage.setSecret(WECHAT_PROXY_TOKEN_ID, proxy.proxyToken);
        }
      } catch (error) {
        if (secretWritten) {
          try { storage.setSecret(WECHAT_SECRET_ID, prevSecret); } catch { /* Best-effort rollback. */ }
        }
        this.settings = { ...this.settings, ...prevWechat };
        this.clearWechatClient();
        await this.persist().catch(() => undefined);
        throw error;
      }
      this.clearWechatClient();
    }
    this.editorialSettingTab?.refreshIfOpen({ markSaved: true });
    this.notifySettingsChanged(false);
  }
  openSettings(id = this.manifest.id): void {
    // Obsidian exposes the settings controller at runtime, but not in public typings.
    const host = this.app as App & { setting?: { open(): void; openTabById(id: string): void } };
    if (host.setting) { host.setting.open(); host.setting.openTabById(id); }
    else new Notice("请在 Obsidian 设置中打开墨流。");
  }

  async onload(): Promise<void> {
    this.unloaded = false;
    await this.loadSettings();
    addIcon(MOLIU_ICON, brandIconSvg());
    this.register(() => removeIcon(MOLIU_ICON));
    this.register(() => {
      this.unloaded = true;
      this.editorialSettingTab?.dispose();
      this.editorialSettingTab = null;
      for (const modal of [...this.openModals]) modal.close();
      this.openModals.clear();
    });
    this.register(() => this.clearWechatClient());
    this.registerView(WORKSPACE_VIEW_TYPE, (leaf) => new EditorialWorkspaceView(leaf, this));
    this.addRibbonIcon(MOLIU_ICON, "打开墨流排版", () => void this.openSidebar().catch((error: unknown) => this.reportError(error)));
    this.addCommand({ id: "open-sidebar", name: "打开墨流排版", callback: () => void this.openSidebar().catch((error: unknown) => this.reportError(error)) });
    this.addCommand({ id: "open-workspace", name: "在主编辑区打开墨流排版", callback: () => void this.openEditor().catch((error: unknown) => this.reportError(error)) });
    this.addCommand({
      id: "prepare-current-note",
      name: "准备当前公众号文章",
      checkCallback: (checking) => {
        if (!this.hasActiveMarkdownFile()) return false;
        if (!checking) void this.activateView().catch((error: unknown) => this.reportError(error));
        return true;
      },
    });
    this.addCommand({
      id: "generate-current-cover",
      name: "生成本篇独立封面",
      checkCallback: (checking) => {
        if (!this.hasActiveMarkdownFile()) return false;
        if (!checking) {
          void this.activateView().then((view) => view.createCover()).catch((error: unknown) => this.reportError(error));
        }
        return true;
      },
    });
    this.addCommand({
      id: "copy-current-wechat-html",
      name: "复制当前公众号正文",
      checkCallback: (checking) => {
        if (!this.hasActiveMarkdownFile()) return false;
        if (!checking) {
          void this.activateView({ refresh: false }).then((view) => view.copyArticle()).catch((error: unknown) => this.reportError(error));
        }
        return true;
      },
    });
    this.addCommand({
      id: "check-paste",
      name: "粘贴测试",
      checkCallback: (checking) => {
        if (!this.hasActiveMarkdownFile()) return false;
        if (!checking) {
          void this.activateView().then((view) => view.openPasteCheck()).catch((error: unknown) => this.reportError(error));
        }
        return true;
      },
    });
    this.addCommand({
      id: "send-draft",
      name: "保存到公众号草稿箱",
      checkCallback: (checking) => {
        if (!this.hasActiveMarkdownFile()) return false;
        if (!checking) {
          void this.activateView({ refresh: false }).then((view) => view.sendDraft()).catch((error: unknown) => this.reportError(error));
        }
        return true;
      },
    });
    this.addCommand({
      id: "optimize-local-images",
      name: "优化当前文章本地图片",
      checkCallback: (checking) => {
        if (!this.hasActiveMarkdownFile()) return false;
        if (!checking) {
          void this.activateView().then((view) => view.optimizeLocalImages()).catch((error: unknown) => this.reportError(error));
        }
        return true;
      },
    });
    this.addCommand({
      id: "configure-wechat",
      name: "配置微信草稿箱",
      callback: () => new WechatAccountModal(this.app, this).open(),
    });
    this.editorialSettingTab = new EditorialSettingTab(this.app, this);
    this.addSettingTab(this.editorialSettingTab);
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      let changed = false;
      if (this.drafts[oldPath]) {
        this.drafts[file.path] = this.drafts[oldPath]; delete this.drafts[oldPath];
        changed = true;
      }
      for (const draft of Object.values(this.drafts)) {
        if (draft.coverPath === oldPath) {
          draft.coverPath = file.path;
          changed = true;
        }
      }
      for (const leaf of this.app.workspace.getLeavesOfType(WORKSPACE_VIEW_TYPE)) {
        if (leaf.view instanceof EditorialWorkspaceView) leaf.view.handleRename(oldPath, file.path);
      }
      if (changed) void this.persist().catch((error: unknown) => this.reportError(error));
    }));
    this.registerEvent(this.app.vault.on("delete", (file) => {
      let changed = false;
      // On macOS, a delayed delete event can arrive after a same-path trash+recreate.
      if (!this.app.vault.getFileByPath?.(file.path)) {
        if (this.drafts[file.path]) {
          delete this.drafts[file.path];
          changed = true;
        }
        for (const draft of Object.values(this.drafts)) {
          if (draft.coverPath === file.path) {
            draft.coverPath = null;
            changed = true;
          }
        }
      }
      for (const leaf of this.app.workspace.getLeavesOfType(WORKSPACE_VIEW_TYPE)) {
        if (leaf.view instanceof EditorialWorkspaceView) leaf.view.handleDelete(file.path);
      }
      if (changed) void this.persist().catch((error: unknown) => this.reportError(error));
    }));
    this.registerEvent(this.app.workspace.on("file-open", (file) => {
      if (!file || file.extension !== "md") return;
      const leaves = this.app.workspace.getLeavesOfType(WORKSPACE_VIEW_TYPE);
      for (const leaf of leaves) {
        const apply = () => {
          // The user may switch notes while a deferred view loads; follow whichever file is active now.
          const target = chooseFollowFile(this.app.workspace.getActiveFile(), file);
          if (!target) return;
          const view = leaf.view;
          if (view instanceof EditorialWorkspaceView) view.followFile(target);
        };
        // Load deferred views from restored layouts before accessing the view instance.
        if (leaf.isDeferred) void leaf.loadIfDeferred().then(apply).catch((error: unknown) => this.reportError(error));
        else apply();
      }
    }));
    if (!this.sidebarInitialized) {
      this.app.workspace.onLayoutReady(() => {
        void this.dockSidebarOnFirstEnable().catch((error: unknown) => this.reportError(error));
      });
    }
  }

  private async dockSidebarOnFirstEnable(): Promise<void> {
    if (this.unloaded || this.sidebarInitialized) return;
    if (this.app.workspace.getLeavesOfType(WORKSPACE_VIEW_TYPE).length) {
      this.sidebarInitialized = true;
      await this.persist().catch(() => undefined);
      return;
    }
    const leaf = this.app.workspace.getRightLeaf(false);
    if (!leaf) return;
    try {
      await leaf.setViewState({ type: WORKSPACE_VIEW_TYPE, state: {}, active: false });
    } catch (error) {
      leaf.detach();
      throw error;
    }
    if (this.unloaded) return;
    this.sidebarInitialized = true;
    await this.persist().catch(() => undefined);
  }

  private reportError(error: unknown): void {
    new Notice(`墨流操作失败：${error instanceof Error ? error.message : String(error)}`);
  }

  private hasActiveMarkdownFile(): boolean {
    return this.app.workspace.getActiveFile()?.extension === "md";
  }

  /** Ribbon button and command: the workbench in the right sidebar. */
  private openSidebar(): Promise<EditorialWorkspaceView> { return this.openWorkbench("right"); }

  /** Command for a wider layout: the workbench in the main editing area. */
  private openEditor(): Promise<EditorialWorkspaceView> { return this.openWorkbench("main"); }

  /** Workbench for an action on the current note: used where it is, opened on the right when closed. */
  activateView(options?: { refresh?: boolean }): Promise<EditorialWorkspaceView> { return this.openWorkbench(undefined, options); }

  private async openWorkbench(side?: "right" | "main", options: { refresh?: boolean } = {}): Promise<EditorialWorkspaceView> {
    const { leaf, existed } = await this.workbenchLeaf(side);
    await this.app.workspace.revealLeaf(leaf);
    if (leaf.isDeferred) await leaf.loadIfDeferred();
    const view = leaf.view;
    if (!(view instanceof EditorialWorkspaceView)) {
      throw new Error("无法加载墨流排版视图");
    }
    // Read the active file after the view is ready. Newly opened views already
    // loaded it in setState, so only refresh when the file differs.
    const active = this.app.workspace.getActiveFile();
    const loaded = view.getState().file;
    const shouldSyncActive = existed || (active?.extension === "md" && loaded !== active.path);
    if (shouldSyncActive && view.shouldFollow()) view.setArticleFile(active);
    if (options.refresh !== false && (shouldSyncActive || view.hasPendingRefresh())) {
      await view.refresh();
    }
    return view;
  }

  /**
   * Leaf to open the workbench in. An open workbench is shown where it is unless
   * `side` names another area; then it moves there, keeping its state.
   */
  private async workbenchLeaf(side?: "right" | "main"): Promise<{ leaf: WorkspaceLeaf; existed: boolean }> {
    const workspace = this.app.workspace;
    const existing = workspace.getLeavesOfType(WORKSPACE_VIEW_TYPE)[0];
    if (existing && (!side || this.sideOf(existing) === side)) return { leaf: existing, existed: true };
    if (existing?.isDeferred) await existing.loadIfDeferred();
    const state = existing?.view instanceof EditorialWorkspaceView ? existing.view.getState() : {};
    // "tab" always lands in the main editing area, even while a sidebar has focus.
    const leaf = side === "main" ? workspace.getLeaf("tab") : workspace.getRightLeaf(false);
    if (!leaf) throw new Error("无法打开右侧栏。");
    try {
      await leaf.setViewState({ type: WORKSPACE_VIEW_TYPE, state, active: true });
    } catch (error) {
      leaf.detach();
      throw error;
    }
    if (existing && existing !== leaf) existing.detach();
    return { leaf, existed: Boolean(existing) };
  }

  private sideOf(leaf: WorkspaceLeaf): "right" | "main" | "other" {
    const root = leaf.getRoot();
    if (root === this.app.workspace.rightSplit) return "right";
    if (root === this.app.workspace.rootSplit) return "main";
    return "other";
  }

  async loadSettings(expectedWriteSeq?: number): Promise<boolean> {
    const values = record(await this.loadData());
    if (this.unloaded || (expectedWriteSeq !== undefined && this.writeSeq !== expectedWriteSeq)) {
      return false;
    }
    const nextSettings = readSettings(values);
    const nextDrafts: Record<string, ArticleDraft> = Object.create(null) as Record<string, ArticleDraft>;
    for (const [path, value] of Object.entries(record(values.drafts))) {
      nextDrafts[path] = readDraft(value, nextSettings);
    }
    this.sidebarInitialized = values.sidebarInitialized === true;
    this.settings = nextSettings;
    this.drafts = nextDrafts;
    return true;
  }

  notifySettingsChanged(imageOptimizationChanged: boolean): void {
    for (const leaf of this.app.workspace.getLeavesOfType(WORKSPACE_VIEW_TYPE)) {
      if (leaf.view instanceof EditorialWorkspaceView) {
        leaf.view.handleExternalSettingsChange(imageOptimizationChanged);
      }
    }
  }

  onExternalSettingsChange(): Promise<void> {
    return this.writes.write(async () => {
      if (this.unloaded) return;
      if (this.editorialSettingTab?.hasUnsavedChanges()) {
        this.editorialSettingTab.markExternalUpdateHandled();
        return;
      }
      const seqBefore = this.writeSeq;
      const prevImageOpt = this.settings.imageOptimization;
      let applied = false;
      try {
        applied = await this.loadSettings(seqBefore);
      } catch {
        this.editorialSettingTab?.markExternalUpdateHandled();
        return;
      }
      if (!applied || this.unloaded) {
        if (!this.unloaded) this.editorialSettingTab?.markExternalUpdateHandled();
        return;
      }
      this.clearWechatClient();
      this.editorialSettingTab?.refreshIfOpen({ suppressHostUpdate: true });
      this.notifySettingsChanged(this.settings.imageOptimization !== prevImageOpt);
    });
  }
}

class EditorialSettingTab extends PluginSettingTab {
  constructor(app: App, private publisher: EditorialPublisherPlugin) { super(app, publisher); }
  private saved = true;
  private pendingImageOptimizationNotify = false;
  private suppressHostUpdateUntil = 0;
  private pendingRefresh = false;
  private disposed = false;
  private focusOutEl: HTMLElement | null = null;
  private focusOutTimer: number | null = null;
  private focusOutWin: Window | null = null;
  private cancelFocusOutTimer(): void {
    if (this.focusOutTimer !== null) {
      this.focusOutWin?.clearTimeout?.(this.focusOutTimer);
      this.focusOutTimer = null;
      this.focusOutWin = null;
    }
  }
  private hasFocusInside(el: HTMLElement): boolean {
    const active = el.ownerDocument?.activeElement ?? null;
    return Boolean(active && typeof el.contains === "function" && el.contains(active));
  }
  private readonly handleFocusOut = (): void => {
    const el = this.focusOutEl;
    if (this.disposed || !el || !this.pendingRefresh) return;
    this.cancelFocusOutTimer();
    const win = el.ownerDocument?.defaultView ?? window;
    const flush = (): void => {
      this.focusOutTimer = null;
      this.focusOutWin = null;
      if (this.disposed || !this.pendingRefresh) return;
      if (!el.isConnected) {
        this.pendingRefresh = false;
        return;
      }
      if (!this.saved || this.hasFocusInside(el)) return;
      this.forceUpdate();
    };
    this.focusOutWin = win;
    this.focusOutTimer = win.setTimeout(flush, 0);
  };
  hide(): void {
    this.pendingRefresh = false;
    this.suppressHostUpdateUntil = 0;
    this.cancelFocusOutTimer();
    if (typeof super.hide === "function") super.hide();
  }
  dispose(): void {
    this.disposed = true;
    this.pendingRefresh = false;
    this.pendingImageOptimizationNotify = false;
    this.suppressHostUpdateUntil = 0;
    this.cancelFocusOutTimer();
    this.focusOutEl?.removeEventListener?.("focusout", this.handleFocusOut);
    this.focusOutEl = null;
  }
  hasUnsavedChanges(): boolean { return !this.saved; }
  markExternalUpdateHandled(): void {
    this.suppressHostUpdateUntil = Date.now() + 200;
  }
  private forceUpdate(): void {
    this.suppressHostUpdateUntil = 0;
    this.pendingRefresh = false;
    this.cancelFocusOutTimer();
    super.update();
  }
  update(): void {
    if (this.disposed) return;
    if (this.suppressHostUpdateUntil > 0 && Date.now() <= this.suppressHostUpdateUntil) {
      this.suppressHostUpdateUntil = 0;
      return;
    }
    this.suppressHostUpdateUntil = 0;
    if (!this.saved) return;
    const el = this.containerEl;
    if (el?.isConnected && this.hasFocusInside(el)) {
      this.pendingRefresh = true;
      this.ensureFocusOutListener(el);
      return;
    }
    this.pendingRefresh = false;
    this.cancelFocusOutTimer();
    super.update();
  }
  private ensureFocusOutListener(el: HTMLElement): void {
    if (this.disposed || this.focusOutEl === el) return;
    this.focusOutEl?.removeEventListener?.("focusout", this.handleFocusOut);
    this.focusOutEl = el;
    if (typeof el.addEventListener === "function") {
      el.addEventListener("focusout", this.handleFocusOut);
    }
  }
  refreshIfOpen(options: { markSaved?: boolean; suppressHostUpdate?: boolean } = {}): void {
    // Only suppress the unconditional settingTab.update() Obsidian runs right after onExternalSettingsChange().
    if (options.suppressHostUpdate) this.markExternalUpdateHandled();
    if (options.markSaved) this.saved = true;
    if (!this.saved) return;
    const el = this.containerEl;
    if (!el?.isConnected || typeof super.update !== "function") {
      this.pendingRefresh = false;
      this.cancelFocusOutTimer();
      return;
    }
    if (this.hasFocusInside(el)) {
      this.pendingRefresh = true;
      this.ensureFocusOutListener(el);
      return;
    }
    this.pendingRefresh = false;
    this.cancelFocusOutTimer();
    super.update();
  }
  getControlValue(key: string): unknown { return this.publisher.settings[key as keyof PublisherSettings]; }
  async setControlValue(key: string, value: unknown): Promise<void> {
    const imageOptChanged = key === "imageOptimization";
    this.publisher.settings = readSettings({ ...this.publisher.settings, [key]: value });
    try { await this.publisher.persist({ throwOnUnloaded: true }); this.saved = true; }
    catch (error) {
      this.saved = false;
      if (imageOptChanged) this.pendingImageOptimizationNotify = true;
      new Notice("设置未保存，请重试。");
      throw error;
    }
    finally { if (key === "footerEnabled" || !this.saved) { this.forceUpdate(); } }
    const notifyImageOpt = imageOptChanged || this.pendingImageOptimizationNotify;
    this.pendingImageOptimizationNotify = false;
    this.publisher.notifySettingsChanged(notifyImageOpt);
  }
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      { name: "墨流 · Moliu Publisher", desc: "默认值用于新建排版。已有文章不受影响。" },
      { name: this.saved ? "设置自动保存" : "设置未保存", desc: this.saved ? "修改后立即保存到本库。" : "点击重试，当前修改仍保留。", action: () => { void this.publisher.persist({ throwOnUnloaded: true }).then(() => { this.saved = true; const notifyImageOpt = this.pendingImageOptimizationNotify; this.pendingImageOptimizationNotify = false; this.forceUpdate(); this.publisher.notifySettingsChanged(notifyImageOpt); }).catch(() => new Notice("设置仍未保存，请检查磁盘空间。")); } },
      { type: "group", heading: "文章默认值", items: [
        { name: "公众号名称", desc: "用于阅读模拟和封面；正文默认不添加。发布时以微信登录账号为准。", control: { type: "text", key: "accountName", defaultValue: "", placeholder: "留空不显示" } },
        { name: "默认作者", desc: "可单独复制到公众号作者栏，不自动写入正文。", control: { type: "text", key: "authorName", defaultValue: "", placeholder: "选填" } },
      ] },
      { type: "group", heading: "默认排版", items: [
        { name: "工作台外观", desc: "切换墨流面板自身的配色风格，自动适配 Obsidian 浅色与深色模式。", control: { type: "dropdown", key: "workbenchTheme", defaultValue: "ink", options: { ink: "松墨（墨流松青绿，推荐）", graphite: "石墨（极简黑白高对比）" } } },
        { name: "默认排版主题", desc: "新建排版时使用，可在排版面板切换。", control: { type: "dropdown", key: "theme", defaultValue: "editorial", options: Object.fromEntries(publisherThemes.map(t => [t.id, `${t.name} · ${t.description}`])) } },
        { name: "导出图片压缩", desc: "复制正文、存草稿与导出补图时自动生效，不改动原文件。已达标图片自动跳过，截图优先保文字锐度。", control: { type: "dropdown", key: "imageOptimization", defaultValue: "wechat-hd", options: { "wechat-hd": "微信清晰（宽 ≤ 1440 px，推荐）", compact: "紧凑省流（宽 ≤ 1080 px）", off: "原图不压缩" } } },
      ] },
      { type: "group", heading: "默认正文装饰（可选）", items: [
        { name: "默认栏目", desc: "添加在正文开头，也用于生成封面。留空不显示。", control: { type: "text", key: "defaultLabel", placeholder: "留空不显示", defaultValue: "" } },
        { name: "正文开头另加标题", desc: "公众号已有独立标题栏，通常保持关闭。开启后会在正文中再显示一次。", control: { type: "toggle", key: "showTitle", defaultValue: false } },
        { name: "页尾文字", desc: "开启后，在文章末尾添加自定义文字。", control: { type: "toggle", key: "footerEnabled", defaultValue: false } },
        { name: "默认页尾内容", visible: () => this.publisher.settings.footerEnabled, control: { type: "textarea", key: "footerText", defaultValue: "", placeholder: "填写自己的页尾文字" } },
      ] },
      { type: "group", heading: "微信草稿箱", items: [
        { name: "账号与 AppSecret", desc: this.publisher.settings.wechatAppId ? `AppID ${this.publisher.settings.wechatAppId}${this.publisher.settings.wechatAccountId ? ` · ${this.publisher.settings.wechatAccountId}` : ""}${this.publisher.settings.wechatApiBaseUrl ? ` · 中转 ${wechatApiHostLabel(this.publisher.settings.wechatApiBaseUrl)}` : ""}` : "配置 AppID、公众号 ID 和 AppSecret；AppSecret 存入 Obsidian SecretStorage，不写入 data.json。", render: setting => { setting.addButton(button => button.setButtonText(this.publisher.settings.wechatAppId ? "修改配置" : "配置…").onClick(() => new WechatAccountModal(this.app, this.publisher).open())); } },
        { name: "IP 白名单", desc: "公众号后台 → 设置与开发 → 基本配置 → IP 白名单。首次测试若提示 40164，按提示把公网 IP 加入白名单后再试。" },
        { name: "只保存草稿", desc: "草稿箱接口只创建/更新草稿，不会群发。正文、图片和封面会发送到微信服务器；图片转存仍需后台保存重开确认。" },
      ] },
      { type: "group", heading: "使用说明", items: [
        { name: "图片保存位置", desc: "跟随 Obsidian 附件设置。", render: setting => { setting.addButton(button => button.setButtonText("前往文件与链接").onClick(() => this.publisher.openSettings("file"))); } },
        { name: "复制与粘贴", desc: "先复制标题，粘贴到标题栏；再复制正文，粘贴到正文区。作者和封面单独填写、上传。粘贴后检查图片与格式，再保存、重开并用微信预览确认。" },
      ] },
    ];
  }
}
