import { Modal, Setting, type App } from "obsidian";
import {
  formatBytes,
  formatMimeTransition,
  type LocalImagePlan,
  type LocalImagePlanItem,
} from "../core/local-image-optimize";

export interface ImageOptimizeConfirmOptions {
  selected: LocalImagePlanItem[];
  moveOriginalToTrash: boolean;
}

export class ImageOptimizeModal extends Modal {
  private selected = new Set<string>();
  private checkboxes: { path: string; input: HTMLInputElement }[] = [];
  private moveOriginalToTrash = true;
  private untrackModal: (() => void) | null = null;
  private summaryEl: HTMLElement | null = null;
  private toggleAllButton: HTMLButtonElement | null = null;
  private confirmButton: HTMLButtonElement | null = null;

  constructor(
    app: App,
    private plan: LocalImagePlan,
    private onConfirm: (options: ImageOptimizeConfirmOptions) => void,
    private onDismiss?: () => void,
    private trackModal?: (modal: { close(): void }) => () => void,
  ) {
    super(app);
    for (const item of plan.items) this.selected.add(item.oldPath);
  }

  onOpen(): void {
    this.untrackModal = this.trackModal?.(this) ?? null;
    this.checkboxes = [];
    this.titleEl.setText("优化当前文章本地图片");
    this.contentEl.addClass("ml-optimize-modal");

    const skippedParts: string[] = [];
    if (this.plan.skippedOptimalCount > 0) skippedParts.push(`${this.plan.skippedOptimalCount} 张已达标跳过`);
    if (this.plan.skippedUnsupportedCount > 0) skippedParts.push(`${this.plan.skippedUnsupportedCount} 张动图或非位图跳过`);
    if (this.plan.failedFiles?.length > 0) skippedParts.push(`${this.plan.failedFiles.length} 张读取或解码失败`);
    const skippedNote = skippedParts.length ? `（另有 ${skippedParts.join("，")}）` : "";

    this.contentEl.createEl("p", {
      cls: "ml-wechat-intro",
      text: `检测到 ${this.plan.items.length} 张可优化的本地图片${skippedNote}。确认后将就地优化；若格式变化，会自动更新本文（及其他引用笔记）的链接与封面路径。`,
    });

    const summaryBar = this.contentEl.createDiv({ cls: "ml-optimize-summary-bar" });
    this.summaryEl = summaryBar.createDiv({ cls: "ml-optimize-summary" });
    this.toggleAllButton = summaryBar.createEl("button", {
      text: "",
      cls: "ml-optimize-toggle-all",
      attr: { type: "button" },
    });
    this.toggleAllButton.addEventListener("click", () => {
      const allSelected = this.selected.size === this.plan.items.length;
      this.selected.clear();
      if (!allSelected) {
        for (const item of this.plan.items) this.selected.add(item.oldPath);
      }
      for (const { path, input } of this.checkboxes) {
        input.checked = this.selected.has(path);
      }
      this.updateSummary();
    });

    const nameCounts = new Map<string, number>();
    for (const item of this.plan.items) {
      nameCounts.set(item.file.name, (nameCounts.get(item.file.name) ?? 0) + 1);
    }

    const list = this.contentEl.createDiv({ cls: "ml-optimize-list" });
    for (const item of this.plan.items) {
      const row = list.createEl("label", { cls: "ml-optimize-item" });
      const checkbox = row.createEl("input", { type: "checkbox" });
      checkbox.checked = this.selected.has(item.oldPath);
      this.checkboxes.push({ path: item.oldPath, input: checkbox });
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) this.selected.add(item.oldPath);
        else this.selected.delete(item.oldPath);
        this.updateSummary();
      });

      const body = row.createDiv({ cls: "ml-optimize-body" });
      const head = body.createDiv({ cls: "ml-optimize-head" });
      head.createSpan({ cls: "ml-optimize-name", text: item.file.name, attr: { title: item.oldPath } });
      if (item.isCover) head.createSpan({ cls: "ml-optimize-badge", text: "封面" });
      head.createSpan({ cls: "ml-optimize-badge", text: formatMimeTransition(item.originalMime, item.targetMime) });
      if (item.sharedNotePaths?.length) {
        head.createSpan({
          cls: "ml-optimize-badge",
          text: `另 ${item.sharedNotePaths.length} 篇引用`,
          attr: { title: item.sharedNotePaths.join("\n") },
        });
      }

      if ((nameCounts.get(item.file.name) ?? 0) > 1) {
        body.createDiv({ cls: "ml-optimize-path", text: item.oldPath });
      }

      const fromDims = item.originalWidth && item.originalHeight ? `${item.originalWidth}×${item.originalHeight}` : "";
      const toDims = item.targetWidth && item.targetHeight ? `${item.targetWidth}×${item.targetHeight}` : "";
      const dimsText = fromDims && toDims ? `${fromDims} → ${toDims} · ` : "";
      body.createDiv({
        cls: "ml-optimize-meta",
        text: `${dimsText}${formatBytes(item.originalBytes)} → ${formatBytes(item.optimizedBytes)}（-${item.savedPercent}%）`,
      });
    }

    new Setting(this.contentEl)
      .setName("替换前将原图移入回收站")
      .setDesc("推荐开启。若原图未纳入版本控制，可在系统回收站随时恢复。")
      .addToggle((toggle) => {
        toggle.setValue(this.moveOriginalToTrash).onChange((value) => {
          this.moveOriginalToTrash = value;
        });
      });

    const actions = this.contentEl.createDiv({ cls: "ml-modal-actions" });
    const cancel = actions.createEl("button", { text: "取消", attr: { type: "button" } });
    cancel.addEventListener("click", () => this.close());
    this.confirmButton = actions.createEl("button", {
      text: "",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    this.confirmButton.addEventListener("click", () => {
      const chosen = this.plan.items.filter((item) => this.selected.has(item.oldPath));
      if (!chosen.length) return;
      this.close();
      this.onConfirm({ selected: chosen, moveOriginalToTrash: this.moveOriginalToTrash });
    });

    this.updateSummary();
  }

  private updateSummary(): void {
    const chosen = this.plan.items.filter((item) => this.selected.has(item.oldPath));
    const before = chosen.reduce((sum, item) => sum + item.originalBytes, 0);
    const after = chosen.reduce((sum, item) => sum + item.optimizedBytes, 0);
    const saved = before - after;
    const pct = before > 0 ? Math.round((saved / before) * 100) : 0;
    this.summaryEl?.setText(
      chosen.length
        ? `已选 ${chosen.length} 张：${formatBytes(before)} → ${formatBytes(after)}（预计节省 ${formatBytes(saved)} / -${pct}%）`
        : "未选择任何图片。",
    );
    if (this.toggleAllButton) {
      this.toggleAllButton.setText(chosen.length === this.plan.items.length ? "取消全选" : "全选");
    }
    if (this.confirmButton) {
      this.confirmButton.disabled = chosen.length === 0;
      this.confirmButton.setText(chosen.length ? `优化选中的 ${chosen.length} 张图片` : "请选择图片");
    }
  }

  onClose(): void {
    this.untrackModal?.();
    this.untrackModal = null;
    this.contentEl.empty();
    this.onDismiss?.();
  }
}
