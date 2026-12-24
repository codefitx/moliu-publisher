import { Notice, Setting, Modal, requestUrl, type App } from "obsidian";
import type EditorialPublisherPlugin from "../main";
import { WechatClient, WechatApiError } from "../core/wechat-api";
import { copyPlainText } from "../core/clipboard";

export class WechatAccountModal extends Modal {
  private appId = "";
  private accountId = "";
  private secret = "";
  private publicIp = "";
  private detectingIp = false;
  private statusEl: HTMLElement | null = null;
  private secretInput: { setValue(value: string): void } | null = null;
  private ipSetting: Setting | null = null;
  private copyIpButton: { setDisabled(disabled: boolean): void } | null = null;

  constructor(app: App, private plugin: EditorialPublisherPlugin, private onSaved?: () => void) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText("微信草稿箱");
    this.contentEl.addClass("ml-wechat-account");
    this.appId = this.plugin.settings.wechatAppId;
    this.accountId = this.plugin.settings.wechatAccountId;
    this.contentEl.createEl("p", {
      cls: "ml-wechat-intro",
      text: "直连微信公众号草稿箱。AppSecret 只保存在 Obsidian SecretStorage，不写入插件 data.json；正文、图片和封面会通过 HTTPS 发送到微信服务器。",
    });

    new Setting(this.contentEl)
      .setName("AppID")
      .setDesc("公众号后台 → 设置与开发 → 基本配置 → 开发者ID。")
      .addText((text) => {
        text.setPlaceholder("wx...").setValue(this.appId).onChange((value) => { this.appId = value; });
      });

    new Setting(this.contentEl)
      .setName("公众号 ID")
      .setDesc("gh_ 开头的原始 ID，仅用于确认账号，不参与接口签名。")
      .addText((text) => {
        text.setPlaceholder("gh_...").setValue(this.accountId).onChange((value) => { this.accountId = value; });
      });

    const saved = Boolean(this.plugin.getWechatSecret());
    new Setting(this.contentEl)
      .setName("AppSecret")
      .setDesc(saved ? "已保存到 Obsidian SecretStorage；留空保持不变。" : "只保存到 Obsidian SecretStorage，不写入 data.json。")
      .addText((text) => {
        this.secretInput = text;
        text.setPlaceholder(saved ? "已保存，留空保持不变" : "填写 AppSecret").onChange((value) => { this.secret = value; });
        text.inputEl.type = "password";
        text.inputEl.autocomplete = "off";
      });

    this.ipSetting = new Setting(this.contentEl)
      .setName("IP 白名单辅助")
      .setDesc("只有直连微信 API 需要；复制排版不需要。优先检测微信接口实际看到的出口 IP。")
      .addButton((button) => button.setButtonText("检测微信出口 IP").onClick(() => void this.detectIp()))
      .addButton((button) => {
        this.copyIpButton = button;
        button.setButtonText("复制").setDisabled(!this.publicIp).onClick(() => void this.copyIp());
      })
      .addButton((button) => button.setButtonText("IP 设置").onClick(() => {
        this.contentEl.win.open("https://developers.weixin.qq.com/platform");
      }));

    this.statusEl = this.contentEl.createDiv({ cls: "ml-wechat-status", attr: { role: "status", "aria-live": "polite" } });
    this.setStatus(saved ? "已保存 AppSecret。可先测试连接。" : "尚未保存 AppSecret。");

    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText("测试连接").onClick(() => void this.test()))
      .addButton((button) => button.setButtonText("保存").setCta().onClick(() => void this.save()))
      .addButton((button) => button.setButtonText("清除密钥").setDestructive().onClick(() => void this.clear()));

    this.contentEl.createEl("p", {
      cls: "ml-wechat-help",
      text: "检测到 IP 后，点「复制」并到「IP 设置」中加入白名单；换网络或 VPN 后可能需要重新检测。连接成功时，会按需向 ipify、4.ipw.cn 或 icanhazip 查询公网 IP，不向这些服务发送密钥或正文。这里只保存草稿，不会群发。",
    });
  }

  private credentials(): { appId: string; accountId: string; secret: string } {
    return {
      appId: this.appId.trim(),
      accountId: this.accountId.trim(),
      secret: this.secret.trim() || this.plugin.getWechatSecret(),
    };
  }

  private client(appId: string, secret: string): WechatClient {
    if (appId === this.plugin.settings.wechatAppId.trim() && secret === this.plugin.getWechatSecret()) {
      return this.plugin.getWechatClient(appId, secret);
    }
    return new WechatClient({ appId, secret, transport: (request) => requestUrl(request) });
  }

  private async test(): Promise<void> {
    const { appId, secret } = this.credentials();
    if (!appId || !secret) { this.setStatus("请先填写 AppID 和 AppSecret。", true); return; }
    this.setStatus("正在测试连接…");
    try {
      await this.client(appId, secret).testConnection();
      this.setStatus("access_token 已获取；保存后发送草稿时会再验证草稿和素材权限。");
    } catch (error) {
      this.setStatus(this.errorText(error), true);
    }
  }

  private async detectIp(): Promise<void> {
    if (this.detectingIp) return;
    const { appId, secret } = this.credentials();
    if (!appId || !secret) { this.setStatus("请先填写 AppID 和 AppSecret。", true); return; }
    this.detectingIp = true;
    this.setStatus("正在检测微信实际看到的出口 IP…");
    try {
      const ip = await this.client(appId, secret).detectPublicIp();
      this.publicIp = ip;
      this.copyIpButton?.setDisabled(false);
      this.ipSetting?.setDesc(`当前公网 IP：${ip}。复制后加入公众号 IP 白名单。`);
      this.setStatus(`已检测到公网 IP：${ip}`);
    } catch (error) {
      this.setStatus(this.errorText(error), true);
    } finally {
      this.detectingIp = false;
    }
  }

  private async copyIp(): Promise<void> {
    if (!this.publicIp) return;
    try {
      await copyPlainText(this.publicIp, this.contentEl.win);
      new Notice("公网 IP 已复制，请到公众号后台加入 IP 白名单。");
    } catch (error) {
      this.setStatus(`IP 复制失败：${this.errorText(error)}`, true);
    }
  }

  private async save(): Promise<void> {
    const { appId, accountId, secret } = this.credentials();
    if (!appId) { this.setStatus("AppID 不能为空。", true); return; }
    if (!secret) { this.setStatus("请填写 AppSecret。", true); return; }
    try {
      await this.plugin.saveWechatSettings(appId, accountId, this.secret.trim() || undefined);
      new Notice("微信草稿箱配置已保存。");
      this.onSaved?.();
      this.close();
    } catch (error) {
      this.setStatus(this.errorText(error), true);
    }
  }

  private async clear(): Promise<void> {
    const { appId, accountId } = this.credentials();
    try {
      await this.plugin.saveWechatSettings(appId, accountId, "");
      this.secret = "";
      this.secretInput?.setValue("");
      this.setStatus("AppSecret 已从 Obsidian SecretStorage 清除。");
    } catch (error) {
      this.setStatus(this.errorText(error), true);
    }
  }

  private errorText(error: unknown): string {
    if (error instanceof WechatApiError) return error.message;
    return error instanceof Error ? error.message : String(error);
  }

  private setStatus(text: string, error = false): void {
    this.statusEl?.setText(text);
    this.statusEl?.toggleClass("ml-error", error);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
