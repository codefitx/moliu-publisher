import { Modal, type App } from "obsidian";
import { comparePastedHtml, type PasteCheckItem, type PasteCheckReport } from "../core/paste-check";

export class PasteCheckModal extends Modal {
  private frame: HTMLIFrameElement | null = null;
  private target: HTMLElement | null = null;
  private reportEl: HTMLElement | null = null;
  private untrackModal: (() => void) | null = null;
  private inspectTimer: number | null = null;

  constructor(
    app: App,
    private originalHtml: string | (() => string),
    private articleTitle: string,
    private copyArticle?: () => Promise<void>,
    private trackModal?: (modal: { close(): void }) => () => void,
  ) {
    super(app);
  }

  onOpen(): void {
    this.untrackModal = this.trackModal?.(this) ?? null;
    this.titleEl.setText("粘贴测试");
    this.modalEl.addClass("ml-paste-modal");
    this.contentEl.empty();
    this.contentEl.addClass("ml-paste-check");
    this.contentEl.createEl("p", { cls: "ml-paste-intro", text: `检查「${this.articleTitle || "当前文章"}」经过系统剪贴板和浏览器粘贴后还剩什么。内容只在本机比较，不会上传。` });
    const top = this.contentEl.createDiv({ cls: "ml-paste-actions" });
    if (this.copyArticle) {
      this.button(top, "重新复制正文", () => { this.clear(); void this.copyArticle?.(); });
    }
    this.button(top, "清空", () => this.clear());
    // A sandboxed iframe keeps pasted scripts and styles away from Obsidian's
    // document while still using the browser's real paste pipeline.
    this.frame = this.contentEl.createEl("iframe", {
      cls: "ml-paste-frame",
      attr: { sandbox: "allow-same-origin", title: "粘贴区域" },
    });
    this.frame.addEventListener("load", () => this.attachTarget());
    this.frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><style>
      html,body{margin:0;padding:0;background:#fff;color:#222;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI",sans-serif;font-size:16px;line-height:1.8}
      #paste-target{min-height:220px;padding:14px;box-sizing:border-box;outline:none}
      #paste-target:empty::before{content:attr(data-placeholder);color:#999}
      #paste-target img{max-width:100%;height:auto}
    </style></head><body><div id="paste-target" contenteditable="true" role="textbox" aria-label="粘贴区域" data-placeholder="在这里按 Cmd/Ctrl + V 粘贴刚复制的正文"></div></body></html>`;
    this.reportEl = this.contentEl.createDiv({ cls: "ml-paste-report" });
    this.renderEmpty();
    const actions = this.contentEl.createDiv({ cls: "ml-modal-actions" });
    this.button(actions, "关闭", () => this.close());
  }

  private attachTarget(): void {
    const target = this.frame?.contentDocument?.getElementById("paste-target");
    if (!target) return;
    this.target = target;
    target.addEventListener("paste", () => {
      // Do not preventDefault: keep the browser's own paste pipeline, then
      // inspect what actually landed in the editable area.
      if (this.inspectTimer !== null) this.contentEl.win?.clearTimeout?.(this.inspectTimer);
      this.inspectTimer = this.contentEl.win.setTimeout(() => {
        this.inspectTimer = null;
        this.inspect();
      }, 0);
    });
    target.focus();
  }

  private button(parent: HTMLElement, text: string, action: () => void): HTMLButtonElement {
    const button = parent.createEl("button", { text, attr: { type: "button" } });
    button.addEventListener("click", action);
    return button;
  }

  private clear(): void {
    if (this.inspectTimer !== null) {
      this.contentEl.win?.clearTimeout?.(this.inspectTimer);
      this.inspectTimer = null;
    }
    // target lives inside the sandboxed iframe realm and lacks Obsidian's .empty() helper.
    this.target?.replaceChildren();
    this.reportEl?.empty();
    this.renderEmpty();
    this.target?.focus();
  }

  private renderEmpty(): void {
    this.reportEl?.createEl("p", { cls: "ml-hint", text: "还没有粘贴内容。先复制正文，再点上方区域按 Cmd/Ctrl + V。" });
  }

  private inspect(): void {
    if (!this.target || !this.reportEl) return;
    const original = typeof this.originalHtml === "function" ? this.originalHtml() : this.originalHtml;
    const report = comparePastedHtml(original, this.target.innerHTML);
    this.render(report);
  }

  private render(report: PasteCheckReport): void {
    const reportEl = this.reportEl;
    if (!reportEl) return;
    reportEl.empty();
    const summary = reportEl.createDiv({ cls: "ml-paste-summary", attr: { "data-status": report.status } });
    summary.createEl("strong", { text: report.label });
    summary.createEl("p", { text: report.detail });

    const table = reportEl.createEl("table", { cls: "ml-paste-table" });
    const head = table.createEl("thead").createEl("tr");
    for (const label of ["项目", "原文", "粘贴后"]) head.createEl("th", { text: label });
    const body = table.createEl("tbody");
    const rows: [string, string | number, string | number][] = [
      ["文字（字数）", report.originalTextLength, report.pastedTextLength],
      ["section", report.original.section, report.pasted.section],
      ["段落", report.original.paragraph, report.pasted.paragraph],
      ["标题", report.original.heading, report.pasted.heading],
      ["表格", report.original.table, report.pasted.table],
      ["代码块", report.original.codeBlock + report.original.codeSection, report.pasted.codeBlock + report.pasted.codeSection],
      ["代码换行", report.original.codeBreaks, report.pasted.codeBreaks],
      ["代码缩进", report.original.codeIndent, report.pasted.codeIndent],
      ["图片", report.original.image, report.pasted.image],
      ["其中内嵌图", report.original.dataImage, report.pasted.dataImage],
      ["链接", report.original.link, report.pasted.link],
      ["内联样式", report.original.styled, report.pasted.styled],
      ["leaf 标记", report.original.leaf, report.pasted.leaf],
      ["class 残留", report.original.classed, report.pasted.classed],
    ];
    for (const [label, before, after] of rows) {
      const row = body.createEl("tr");
      row.createEl("td", { text: label });
      row.createEl("td", { text: String(before) });
      row.createEl("td", { text: String(after), cls: before !== after ? "ml-paste-diff" : "", attr: before !== after ? { "data-diff": "true" } : {} });
    }

    if (report.items.length) {
      const list = reportEl.createEl("ul", { cls: "ml-paste-items" });
      for (const item of report.items) this.renderItem(list, item);
    } else {
      reportEl.createEl("p", { cls: "ml-paste-pass", text: "没有发现文字、结构或样式的差异。" });
    }
    reportEl.createEl("p", { cls: "ml-paste-footnote", text: "本地粘贴通过只说明系统剪贴板和浏览器保留了内容。微信编辑器仍可能再过滤；图片是否真正转存，需要在公众号后台保存、重开后确认。" });
  }

  private renderItem(parent: HTMLElement, item: PasteCheckItem): void {
    const row = parent.createEl("li", { cls: "ml-paste-item", attr: { "data-level": item.level } });
    const head = row.createDiv({ cls: "ml-paste-item-head" });
    head.createSpan({ cls: "ml-paste-dot", attr: { "aria-hidden": "true" } });
    head.createEl("strong", { text: item.title });
    row.createEl("p", { text: item.detail });
  }

  onClose(): void {
    if (this.inspectTimer !== null) {
      this.contentEl.win?.clearTimeout?.(this.inspectTimer);
      this.inspectTimer = null;
    }
    this.untrackModal?.();
    this.untrackModal = null;
    this.frame = null;
    this.target = null;
    this.reportEl = null;
    this.contentEl.empty();
  }
}
