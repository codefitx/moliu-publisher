import { Modal, Setting, type App } from "obsidian";

export interface DraftSummary {
  title: string;
  appId: string;
  accountId: string;
  apiHost?: string;
  imageCount: number;
  /** External images that will be downloaded from the listed sites before upload. */
  remote?: { count: number; hosts: string[] };
  coverName: string;
  update: boolean;
}

export class DraftConfirmModal extends Modal {
  private createNew = false;
  private untrackModal: (() => void) | null = null;

  constructor(
    app: App,
    private summary: DraftSummary,
    private onConfirm: (createNew: boolean) => void,
    private trackModal?: (modal: { close(): void }) => () => void,
  ) {
    super(app);
  }

  onOpen(): void {
    this.createNew = false;
    this.untrackModal = this.trackModal?.(this) ?? null;
    this.titleEl.setText(this.summary.update ? "更新公众号草稿" : "保存到公众号草稿箱");
    this.contentEl.addClass("ml-draft-confirm");
    const list = this.contentEl.createDiv({ cls: "ml-draft-summary" });
    const remote = this.summary.remote;
    const remoteHosts = remote?.hosts ?? [];
    for (const [label, value] of [
      ["标题", this.summary.title],
      ["公众号", this.summary.accountId || "未填写"],
      ["AppID", this.summary.appId],
      ...(this.summary.apiHost ? [["API 中转", this.summary.apiHost] as [string, string]] : []),
      ["正文图片", `${this.summary.imageCount} 张`],
      ...(remote ? [["外链图片", `${remote.count} 张，下载后转存：${remoteHosts.slice(0, 4).join("、")}${remoteHosts.length > 4 ? ` 等 ${remoteHosts.length} 个站点` : ""}`] as [string, string]] : []),
      ["封面", this.summary.coverName],
    ] as const) {
      const row = list.createDiv({ cls: "ml-draft-row" });
      row.createSpan({ cls: "ml-draft-label", text: label });
      row.createSpan({ text: value });
    }
    this.contentEl.createEl("p", {
      cls: "ml-wechat-help",
      text: this.summary.apiHost
        ? `只保存草稿，不会群发。正文、图片和封面会通过自建中转 ${this.summary.apiHost} 转发到微信，不经过墨流服务器；HTTPS 外链图片会先从原网站下载，超限或不支持的格式会转换、压缩，动图会变静态。保存后请到后台检查图片和排版，再保存重开、生成预览二维码。`
        : "只保存草稿，不会群发。正文、图片和封面会发送到 api.weixin.qq.com，不经过墨流服务器；HTTPS 外链图片会先从原网站下载，超限或不支持的格式会转换、压缩，动图会变静态。保存后请到后台检查图片和排版，再保存重开、生成预览二维码。",
    });
    if (this.summary.update) {
      new Setting(this.contentEl)
        .setName("新建一份草稿")
        .setDesc("默认更新本地记录的上一篇草稿；勾选后会新建一篇，不覆盖已有草稿。")
        .addToggle((toggle) => toggle.setValue(false).onChange((value) => { this.createNew = value; }));
    }
    const actions = this.contentEl.createDiv({ cls: "ml-modal-actions" });
    const cancel = actions.createEl("button", { text: "取消", attr: { type: "button" } });
    cancel.addEventListener("click", () => this.close());
    const confirm = actions.createEl("button", { text: this.summary.update ? "更新草稿" : "保存草稿", cls: "mod-cta", attr: { type: "button" } });
    confirm.addEventListener("click", () => { this.close(); this.onConfirm(this.createNew); });
  }

  onClose(): void {
    this.untrackModal?.();
    this.untrackModal = null;
    this.contentEl.empty();
  }
}
