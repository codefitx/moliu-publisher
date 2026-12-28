import { summarize, type PreflightIssue, type PreflightReport } from "../core/preflight";

export interface PreflightPanelState {
  report: PreflightReport | null;
  checking: boolean;
  hasArticle: boolean;
  draftActionLabel?: string;
  toSourceLine: (line: number) => number;
}

export interface PreflightPanelActions {
  onRecheck: () => void;
  onCopyReport: () => void;
  onOpenPasteCheck: () => void;
  onSendDraft: () => void;
  onOpenSource: (line: number) => void;
  onOpenImages: (opener: HTMLElement) => void;
  onOpenCover: (opener: HTMLElement) => void;
}

const PREFLIGHT_GROUPS: { id: PreflightIssue["group"]; name: string }[] = [
  { id: "structure", name: "结构与语法" },
  { id: "width", name: "宽度" },
  { id: "dark", name: "深色模式" },
  { id: "images", name: "图片与补图" },
  { id: "delivery", name: "文章信息" },
];

export function locateMeasuredIssue(sourceBody: string, issue: PreflightIssue): PreflightIssue {
  if (issue.group !== "dark" || issue.line || !issue.text) return issue;
  const index = sourceBody.indexOf(issue.text);
  if (index < 0) return issue;
  return { ...issue, line: sourceBody.slice(0, index).split("\n").length, action: "source" };
}

export function formatPreflightReport(title: string, report: PreflightReport, stale: boolean, toSourceLine: (line: number) => number): string {
  const summary = summarize(report);
  const lines = [
    `# 发前检查 · ${title}`,
    "",
    `状态：${summary.label}`,
    `检查时间：${new Date(report.checkedAt).toLocaleString("zh-CN")}`,
    `范围：${report.measured ? "结构、宽度、深色、图片、文章信息" : "结构、图片、文章信息（宽度与深色未完成）"}`,
    ...(stale ? ["注意：当前内容或封面已变化，报告可能已过期。"] : []),
    "",
    ...report.issues.map((issue) => `- [${issue.severity}] ${issue.group} · ${issue.title}${issue.line ? `（第 ${toSourceLine(issue.line)} 行）` : ""}${issue.detail ? `：${issue.detail}` : ""}`),
    "",
    "本地检查仅供参考，最终效果请以公众号后台为准。",
  ];
  return lines.join("\n");
}

export function renderPreflightPanel(panel: HTMLElement, state: PreflightPanelState, actions: PreflightPanelActions): void {
  panel.empty();
  const { report, checking, hasArticle, toSourceLine } = state;
  const summary = report ? summarize(report) : null;
  const head = panel.createDiv({ cls: "ml-preflight-head" });
  const card = head.createDiv({ cls: "ml-preflight-summary", attr: { "data-severity": summary?.status ?? "info" } });
  card.createEl("strong", { text: checking ? "正在检查…" : summary?.label ?? "尚未检查" });
  const detail = checking
    ? "正在测量 320 / 393 / 427 / 677px 宽度和微信深色对比度。"
    : `${summary?.detail ?? "检查结构、宽度、深色、图片和文章信息，全程在本地完成。"}${report?.measured ? " 含宽度与深色检查。" : ""}`;
  card.createEl("p", { text: detail });
  const bar = head.createDiv({ cls: "ml-preflight-actions" });
  const refresh = textButton(bar, checking ? "检查中…" : "重新检查", actions.onRecheck);
  refresh.disabled = checking;
  if (report) {
    textButton(bar, "复制报告", actions.onCopyReport);
    if (hasArticle) {
      textButton(bar, "粘贴测试", actions.onOpenPasteCheck);
      textButton(bar, state.draftActionLabel ?? "存微信草稿", actions.onSendDraft);
    }
  }
  if (!report) {
    panel.createEl("p", { cls: "ml-hint", text: "打开面板会自动检查；结果只在本机计算，不发起网络请求。" });
    return;
  }
  if (!report.measured && !checking) {
    panel.createEl("p", { cls: "ml-hint", text: "宽度与深色检查会在预览稳定后自动运行；也可以点“重新检查”。" });
  }
  let shown = 0;
  for (const group of PREFLIGHT_GROUPS) {
    const issues = report.issues.filter((issue) => issue.group === group.id);
    if (!issues.length) continue;
    shown += issues.length;
    const section = panel.createDiv({ cls: "ml-preflight-group" });
    section.createEl("h3", { text: `${group.name} · ${issues.length}` });
    for (const issue of issues) renderIssue(section, issue, toSourceLine, actions);
  }
  if (!shown) {
    panel.createEl("p", { cls: "ml-preflight-empty", text: "没有发现本地可检测的问题。仍需粘贴到后台确认图片和样式。" });
  }
  panel.createEl("p", { cls: "ml-preflight-footnote", text: "本地检查仅供参考；图片是否转存、样式是否保留，仍需在公众号后台保存重开并用手机预览确认。" });
}

function renderIssue(parent: HTMLElement, issue: PreflightIssue, toSourceLine: (line: number) => number, actions: PreflightPanelActions): void {
  const item = parent.createDiv({ cls: "ml-preflight-item", attr: { "data-severity": issue.severity } });
  const head = item.createDiv({ cls: "ml-preflight-item-head" });
  head.createSpan({ cls: "ml-preflight-dot", attr: { "aria-hidden": "true" } });
  head.createEl("strong", { text: issue.title });
  const line = issue.line ? toSourceLine(issue.line) : undefined;
  if (line) head.createSpan({ cls: "ml-preflight-line", text: `第 ${line} 行` });
  if (issue.detail) item.createEl("p", { cls: "ml-preflight-detail", text: issue.detail });
  const bar = item.createDiv({ cls: "ml-preflight-item-actions" });
  if (line && issue.action === "source") textButton(bar, "定位原文", () => actions.onOpenSource(line));
  if (issue.action === "images") textButton(bar, "查看图片", () => actions.onOpenImages(bar));
  if (issue.action === "cover") textButton(bar, "去封面", () => actions.onOpenCover(bar));
  if (!bar.childElementCount) bar.remove();
}

function textButton(parent: HTMLElement, text: string, action: () => void): HTMLButtonElement {
  const button = parent.createEl("button", { text, cls: "ml-text-button", attr: { type: "button" } });
  button.addEventListener("click", action);
  return button;
}
