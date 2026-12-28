import { Notice, type App, type TFile } from "obsidian";
import type { ArticleDraft, PreparedArticle } from "../types";
import { copyPlainText } from "../core/clipboard";
import { mergeIssues, preflightHash, runPreflight, summarize, type PreflightInput, type PreflightIssue, type PreflightReport } from "../core/preflight";
import { measurePreflight } from "../core/preflight-measure";
import { getPublisherTheme } from "../themes";
import { formatPreflightReport, locateMeasuredIssue, renderPreflightPanel } from "./preflight-panel";

export interface PreflightHost {
  app: App;
  getWindow: () => Window | undefined;
  isClosed: () => boolean;
  isLoading: () => boolean;
  isPanelOpen: () => boolean;
  getArticle: () => PreparedArticle | null;
  getArticleFile: () => TFile | null;
  getDraft: () => ArticleDraft;
  getSourceBody: () => string;
  toSourceLine: (bodyLine: number) => number;
  getPreflightButton: () => HTMLButtonElement | null;
  getPreflightStatusEl: () => HTMLButtonElement | null;
  getPreflightPanel: () => HTMLElement | null;
  getDraftActionLabel?: () => string;
  onOpenPasteCheck: () => void;
  onSendDraft: () => void;
  onOpenSource: (line: number) => void;
  onOpenImages: (opener: HTMLElement) => void;
  onOpenCover: (opener: HTMLElement) => void;
  errorText: (error: unknown) => string;
}

export class WorkspacePreflightController {
  report: PreflightReport | null = null;
  hashValue = "";
  timer: number | null = null;
  version = 0;
  checking = false;
  stale = false;

  constructor(private host: PreflightHost) {}

  reset(): void {
    this.cancel();
    this.report = null;
    this.hashValue = "";
    this.checking = false;
    this.stale = false;
    this.updateStatus();
    this.render();
  }

  buildInput(article: PreparedArticle): PreflightInput {
    const draft = this.host.getDraft();
    const cover = draft.coverPath ? this.host.app.vault.getFileByPath(draft.coverPath) : null;
    return {
      markdown: this.host.getSourceBody() || article.markdown,
      html: article.html,
      images: article.images,
      title: draft.title,
      author: draft.author,
      hasCover: Boolean(draft.coverPath),
      coverReady: Boolean(cover),
      bodyTitleRepeated: Boolean(draft.showTitle && article.hasSourceTitle && draft.title.trim()),
    };
  }

  schedule(): void {
    const article = this.host.getArticle();
    const file = this.host.getArticleFile();
    if (!article || !file) {
      this.reset();
      return;
    }
    const input = this.buildInput(article);
    const hash = preflightHash(input);
    if (this.report?.hash === hash) {
      this.stale = false;
      this.updateStatus();
      if (!this.report.measured && !this.checking) this.scheduleMeasurement();
      return;
    }
    this.cancel();
    this.report = runPreflight(input);
    this.hashValue = hash;
    this.checking = false;
    this.stale = false;
    this.updateStatus();
    if (this.host.isPanelOpen()) this.render();
    this.scheduleMeasurement();
  }

  private scheduleMeasurement(): void {
    if (this.checking || this.timer !== null) return;
    const win = this.host.getWindow();
    if (!win) return;
    this.timer = win.setTimeout(() => {
      this.timer = null;
      void this.check(false);
    }, 600);
  }

  cancel(): void {
    const win = this.host.getWindow();
    if (this.timer !== null) win?.clearTimeout(this.timer);
    this.timer = null;
    this.version += 1;
  }

  async check(force = false): Promise<void> {
    const article = this.host.getArticle();
    const file = this.host.getArticleFile();
    if (!article || !file || this.host.isClosed()) return;
    const input = this.buildInput(article);
    const hash = preflightHash(input);
    if (!force && this.report?.hash === hash && this.report.measured) return;
    if (!force && this.checking && this.hashValue === hash) return;
    this.cancel();
    const version = ++this.version;
    // Rebuild the static layer so a forced re-check cannot keep stale width or
    // dark-mode issues from the previous measurement.
    const base = runPreflight(input);
    this.report = base;
    this.hashValue = hash;
    this.checking = true;
    this.stale = false;
    this.updateStatus();
    if (this.host.isPanelOpen()) this.render();
    try {
      const extra = await measurePreflight(article.html, getPublisherTheme(this.host.getDraft().theme).styles.body);
      if (this.host.isClosed() || version !== this.version || file !== this.host.getArticleFile() || hash !== this.hashValue) return;
      this.report = mergeIssues(base, extra.map((issue) => this.locate(issue)), true);
    } catch (error) {
      if (this.host.isClosed() || version !== this.version) return;
      this.report = mergeIssues(base, [{ id: "measure:error", group: "width", severity: "info", title: "宽度/深色检查未完成", detail: this.host.errorText(error) }], true);
    } finally {
      if (!this.host.isClosed() && version === this.version) {
        this.checking = false;
        this.updateStatus();
        if (this.host.isPanelOpen()) this.render();
      }
    }
  }

  locate(issue: PreflightIssue): PreflightIssue {
    return locateMeasuredIssue(this.host.getSourceBody(), issue);
  }

  updateStatus(): void {
    const report = this.report;
    const summary = report ? summarize(report) : null;
    const button = this.host.getPreflightButton();
    if (button) {
      const count = report ? report.issues.filter((issue) => issue.severity !== "info").length : 0;
      button.dataset.count = count ? String(count) : "";
      button.dataset.severity = summary?.status ?? "info";
      button.setAttribute("aria-label", count ? `发前检查，${count} 项${summary?.status === "error" ? "需处理" : "待确认"}` : "发前检查");
      button.title = "发前检查：结构、宽度、深色、图片与文章信息";
    }
    const el = this.host.getPreflightStatusEl();
    if (!el) return;
    if (this.host.isLoading()) {
      el.setText("预览更新中…"); el.dataset.severity = "info"; el.title = "预览更新完成后会自动检查";
      return;
    }
    if (this.checking) {
      el.setText("检查中…"); el.dataset.severity = "info"; el.title = "正在测量 320/393/427/677px 宽度和微信深色对比度";
      return;
    }
    if (!report || !this.host.getArticle()) {
      el.setText("检查待运行"); el.dataset.severity = "info"; el.title = "打开发前检查，排查发布前的问题";
      return;
    }
    const current = summary ?? summarize(report);
    const stale = this.stale;
    const measured = report.measured ? "" : " · 待测宽高";
    el.setText(stale ? "内容已变 · 待重检" : `${current.label}${measured}`);
    el.dataset.severity = stale ? "warn" : current.status;
    el.title = stale ? "内容或封面已变化，需要重新检查。" : current.detail;
  }

  render(): void {
    const panel = this.host.getPreflightPanel();
    if (!panel) return;
    renderPreflightPanel(
      panel,
      {
        report: this.report,
        checking: this.checking,
        hasArticle: Boolean(this.host.getArticle()),
        draftActionLabel: this.host.getDraftActionLabel?.() ?? "存微信草稿",
        toSourceLine: (line) => this.host.toSourceLine(line),
      },
      {
        onRecheck: () => void this.check(true),
        onCopyReport: () => void this.copyReport(),
        onOpenPasteCheck: () => this.host.onOpenPasteCheck(),
        onSendDraft: () => this.host.onSendDraft(),
        onOpenSource: (line) => this.host.onOpenSource(line),
        onOpenImages: (opener) => this.host.onOpenImages(opener),
        onOpenCover: (opener) => this.host.onOpenCover(opener),
      },
    );
  }

  async copyReport(): Promise<void> {
    const report = this.report;
    const article = this.host.getArticle();
    const win = this.host.getWindow();
    if (!report || !article || !win) return;
    const draft = this.host.getDraft();
    const text = formatPreflightReport(draft.title || article.title, report, this.stale, (line) => this.host.toSourceLine(line));
    try {
      await copyPlainText(text, win);
      new Notice("检查报告已复制。");
    } catch (error) {
      new Notice(`检查报告复制失败：${this.host.errorText(error)}`);
    }
  }
}
