import { Notice, Setting, Modal, requestUrl, type App } from "obsidian";
import type EditorialPublisherPlugin from "../main";
import { normalizeWechatApiBaseUrl, WECHAT_PROXY_TOKEN_HEADER, WechatClient, WechatApiError } from "../core/wechat-api";
import { copyPlainText } from "../core/clipboard";

const DEFAULT_IP_SETTING_DESC = "直连微信或首次配置中转服务器时，都需要把出口 IP 加入白名单；复制排版不需要。优先检测微信接口实际看到的出口 IP。";

export class WechatAccountModal extends Modal {
  private appId = "";
  private accountId = "";
  private secret = "";
  private apiBaseUrl = "";
  private proxyToken = "";
  private clearProxyToken = false;
  private untrackModal: (() => void) | null = null;
  private publicIp = "";
  private detectingIp = false;
  private ipCheckSeq = 0;
  private closed = false;
  private busyAction: "test" | "save" | "clear" | null = null;
  private statusEl: HTMLElement | null = null;
  private secretSetting: Setting | null = null;
  private proxyTokenSetting: Setting | null = null;
  private proxyTokenClearButtonEl: HTMLElement | null = null;
  private secretInput: { setValue(value: string): unknown; setPlaceholder(placeholder: string): unknown } | null = null;
  private proxyTokenInput: { setValue(value: string): unknown; setPlaceholder(placeholder: string): unknown } | null = null;
  private ipSetting: Setting | null = null;
  private copyIpButton: { setDisabled(disabled: boolean): void } | null = null;

  constructor(app: App, private plugin: EditorialPublisherPlugin, private onSaved?: (action: "save" | "clear") => void) {
    super(app);
  }

  onOpen(): void {
    this.closed = false;
    this.busyAction = null;
    this.detectingIp = false;
    this.ipCheckSeq += 1;
    this.untrackModal = this.plugin.trackModal?.(this) ?? null;
    this.secret = "";
    this.proxyToken = "";
    this.clearProxyToken = false;
    this.titleEl.setText("微信草稿箱");
    this.contentEl.addClass("ml-wechat-account");
    this.appId = this.plugin.settings.wechatAppId;
    this.accountId = this.plugin.settings.wechatAccountId;
    this.apiBaseUrl = this.plugin.settings.wechatApiBaseUrl;
    this.contentEl.createEl("p", {
      cls: "ml-wechat-intro",
      text: "直连微信公众号草稿箱，或通过自建 HTTPS 反代转发。AppSecret 和中转密钥只保存在 Obsidian SecretStorage，不写入插件 data.json；正文、图片和封面会通过 HTTPS 发送到微信或你配置的自建中转。",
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
    this.secretSetting = new Setting(this.contentEl)
      .setName("AppSecret")
      .setDesc(saved ? "已保存到 Obsidian SecretStorage；留空保持不变。" : "只保存到 Obsidian SecretStorage，不写入 data.json。")
      .addText((text) => {
        this.secretInput = text;
        text.setPlaceholder(saved ? "已保存，留空保持不变" : "填写 AppSecret").onChange((value) => { this.secret = value; });
        text.inputEl.type = "password";
        text.inputEl.autocomplete = "off";
      });

    new Setting(this.contentEl)
      .setName("API 中转地址（可选）")
      .setDesc("固定出口 IP 的 HTTPS 反代地址，留空则直连 api.weixin.qq.com。适合动态 IP 或常切代理的环境。")
      .addText((text) => {
        text.setPlaceholder("https://your-proxy.example.com/moliu-wx").setValue(this.apiBaseUrl).onChange((value) => {
          this.apiBaseUrl = value;
          this.ipCheckSeq += 1;
          this.detectingIp = false;
          this.publicIp = "";
          this.copyIpButton?.setDisabled(true);
          this.ipSetting?.setDesc(DEFAULT_IP_SETTING_DESC);
        });
      });

    const proxyTokenSaved = Boolean(this.plugin.getWechatProxyToken());
    const proxyTokenSetting = this.proxyTokenSetting = new Setting(this.contentEl)
      .setName("中转密钥（可选）")
      .setDesc(
        proxyTokenSaved
          ? `已保存到 Obsidian SecretStorage；留空保持不变。仅在填写中转地址时通过 ${WECHAT_PROXY_TOKEN_HEADER} 发送。`
          : `仅在填写中转地址时通过 ${WECHAT_PROXY_TOKEN_HEADER} 发送；只保存到 Obsidian SecretStorage，不写入 data.json。`,
      )
      .addText((text) => {
        this.proxyTokenInput = text;
        text.setPlaceholder(proxyTokenSaved ? "已保存，留空保持不变" : "填写中转密钥").onChange((value) => {
          this.proxyToken = value;
          if (value.trim()) this.clearProxyToken = false;
        });
        text.inputEl.type = "password";
        text.inputEl.autocomplete = "off";
      });
    this.proxyTokenClearButtonEl = null;
    if (proxyTokenSaved) {
      proxyTokenSetting.addButton((button) => {
        this.proxyTokenClearButtonEl = button.buttonEl;
        button.setButtonText("清除").onClick(() => {
          this.proxyToken = "";
          this.clearProxyToken = true;
          this.proxyTokenInput?.setValue("");
          this.setStatus("已标记清除中转密钥，点保存后生效。");
        });
      });
    }

    this.ipSetting = new Setting(this.contentEl)
      .setName("IP 白名单辅助")
      .setDesc(DEFAULT_IP_SETTING_DESC)
      .addButton((button) => button.setButtonText("检测微信出口 IP").onClick(() => void this.detectIp()))
      .addButton((button) => {
        this.copyIpButton = button;
        button.setButtonText("复制").setDisabled(!this.publicIp).onClick(() => void this.copyIp());
      })
      .addButton((button) => button.setButtonText("IP 设置").onClick(() => {
        this.contentEl.win.open("https://developers.weixin.qq.com/platform");
      }));

    this.statusEl = this.contentEl.createDiv({ cls: "ml-wechat-status", attr: { role: "status", "aria-live": "polite" } });
    this.setStatus(
      saved && proxyTokenSaved
        ? "已保存 AppSecret 和中转密钥。可先测试连接。"
        : saved
          ? "已保存 AppSecret。可先测试连接。"
          : "尚未保存 AppSecret。",
    );

    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText("测试连接").onClick(() => void this.test()))
      .addButton((button) => button.setButtonText("保存").setCta().onClick(() => void this.save()))
      .addButton((button) => button.setButtonText("清除密钥").setDestructive().onClick(() => void this.clear()));

    this.contentEl.createEl("p", {
      cls: "ml-wechat-help",
      text: "检测到 IP 后，点「复制」并到「IP 设置」中加入白名单；换网络或 VPN 后可能需要重新检测。直连模式下连接成功时，会按需向 ipify、4.ipw.cn 或 icanhazip 查询公网 IP，不向这些服务发送密钥或正文。这里只保存草稿，不会群发。",
    });
  }

  private credentials(): { appId: string; accountId: string; secret: string; apiBaseUrl: string; proxyToken: string } {
    return {
      appId: this.appId.trim(),
      accountId: this.accountId.trim(),
      secret: this.secret.trim() || this.plugin.getWechatSecret(),
      apiBaseUrl: normalizeWechatApiBaseUrl(this.apiBaseUrl),
      proxyToken: this.clearProxyToken ? "" : (this.proxyToken.trim() || this.plugin.getWechatProxyToken()),
    };
  }

  private client(appId: string, secret: string, apiBaseUrl: string, proxyToken: string): WechatClient {
    if (
      appId === this.plugin.settings.wechatAppId.trim()
      && secret === this.plugin.getWechatSecret()
      && apiBaseUrl === this.plugin.settings.wechatApiBaseUrl.trim()
      && proxyToken === this.plugin.getWechatProxyToken()
    ) {
      return this.plugin.getWechatClient(appId, secret, apiBaseUrl, proxyToken);
    }
    return new WechatClient({ appId, secret, apiBaseUrl, proxyToken, transport: (request) => requestUrl(request) });
  }

  private async test(): Promise<void> {
    if (this.closed || this.busyAction !== null) return;
    let creds: ReturnType<WechatAccountModal["credentials"]>;
    try { creds = this.credentials(); } catch (error) { this.setStatus(this.errorText(error), true); return; }
    const { appId, secret, apiBaseUrl, proxyToken } = creds;
    if (!appId || !secret) { this.setStatus("请先填写 AppID 和 AppSecret。", true); return; }
    this.busyAction = "test";
    this.setStatus("正在测试连接…");
    try {
      await this.client(appId, secret, apiBaseUrl, proxyToken).testConnection();
      if (this.closed) return;
      this.setStatus("access_token 已获取；保存后发送草稿时会再验证草稿和素材权限。");
    } catch (error) {
      if (this.closed) return;
      this.setStatus(this.errorText(error), true);
    } finally {
      if (this.busyAction === "test") this.busyAction = null;
    }
  }

  private async detectIp(): Promise<void> {
    if (this.closed || this.detectingIp) return;
    let creds: ReturnType<WechatAccountModal["credentials"]>;
    try { creds = this.credentials(); } catch (error) { this.setStatus(this.errorText(error), true); return; }
    const { appId, secret, apiBaseUrl, proxyToken } = creds;
    if (!appId || !secret) { this.setStatus("请先填写 AppID 和 AppSecret。", true); return; }
    const seq = ++this.ipCheckSeq;
    this.detectingIp = true;
    this.setStatus("正在检测微信实际看到的出口 IP…");
    try {
      const result = await this.client(appId, secret, apiBaseUrl, proxyToken).checkEgressIp();
      if (this.closed || seq !== this.ipCheckSeq) return;
      if (result.ip) {
        this.publicIp = result.ip;
        this.copyIpButton?.setDisabled(false);
        const label = result.viaProxy ? "中转出口 IP" : "当前公网 IP";
        this.ipSetting?.setDesc(`${label}：${result.ip}。复制后加入公众号 IP 白名单。`);
        this.setStatus(`已检测到${label}：${result.ip}`);
      } else {
        this.publicIp = "";
        this.copyIpButton?.setDisabled(true);
        this.ipSetting?.setDesc("已通过中转地址连通微信，中转服务器出口 IP 已在白名单中。");
        this.setStatus("中转服务器出口 IP 已在公众号白名单中，无需再添加本机 IP。");
      }
    } catch (error) {
      if (this.closed || seq !== this.ipCheckSeq) return;
      this.setStatus(this.errorText(error), true);
    } finally {
      if (seq === this.ipCheckSeq) this.detectingIp = false;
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
    if (this.closed || this.busyAction !== null) return;
    let creds: ReturnType<WechatAccountModal["credentials"]>;
    try { creds = this.credentials(); } catch (error) { this.setStatus(this.errorText(error), true); return; }
    const { appId, accountId, secret, apiBaseUrl } = creds;
    if (!appId) { this.setStatus("AppID 不能为空。", true); return; }
    if (!secret) { this.setStatus("请填写 AppSecret。", true); return; }
    this.busyAction = "save";
    try {
      await this.plugin.saveWechatSettings(appId, accountId, this.secret.trim() || undefined, {
        apiBaseUrl,
        proxyToken: this.clearProxyToken ? "" : (this.proxyToken.trim() || undefined),
      });
      if (this.closed) return;
      new Notice("微信草稿箱配置已保存。");
      this.onSaved?.("save");
      this.close();
    } catch (error) {
      if (this.closed) return;
      this.setStatus(this.errorText(error), true);
    } finally {
      if (this.busyAction === "save") this.busyAction = null;
    }
  }

  private async clear(): Promise<void> {
    if (this.closed || this.busyAction !== null) return;
    const appId = this.plugin.settings.wechatAppId;
    const accountId = this.plugin.settings.wechatAccountId;
    this.ipCheckSeq += 1;
    this.detectingIp = false;
    this.busyAction = "clear";
    try {
      await this.plugin.saveWechatSettings(appId, accountId, "", { proxyToken: "" });
      if (this.closed) return;
      this.secret = "";
      this.proxyToken = "";
      this.clearProxyToken = false;
      this.publicIp = "";
      this.copyIpButton?.setDisabled(true);
      this.ipSetting?.setDesc(DEFAULT_IP_SETTING_DESC);
      this.secretInput?.setValue("");
      this.secretInput?.setPlaceholder("填写 AppSecret");
      this.secretSetting?.setDesc("只保存到 Obsidian SecretStorage，不写入 data.json。");
      this.proxyTokenInput?.setValue("");
      this.proxyTokenInput?.setPlaceholder("填写中转密钥");
      this.proxyTokenSetting?.setDesc(`仅在填写中转地址时通过 ${WECHAT_PROXY_TOKEN_HEADER} 发送；只保存到 Obsidian SecretStorage，不写入 data.json。`);
      this.proxyTokenClearButtonEl?.remove();
      this.proxyTokenClearButtonEl = null;
      this.onSaved?.("clear");
      this.setStatus("AppSecret 和中转密钥已从 Obsidian SecretStorage 清除。");
    } catch (error) {
      if (this.closed) return;
      this.setStatus(this.errorText(error), true);
    } finally {
      if (this.busyAction === "clear") this.busyAction = null;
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
    this.closed = true;
    this.ipCheckSeq += 1;
    this.detectingIp = false;
    this.busyAction = null;
    this.untrackModal?.();
    this.untrackModal = null;
    this.contentEl.empty();
  }
}
