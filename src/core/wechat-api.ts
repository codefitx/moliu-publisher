import { isPublicIpv4 } from "./net-address";

export interface WechatRequest {
  url: string;
  method?: string;
  contentType?: string;
  headers?: Record<string, string>;
  body?: string | ArrayBuffer;
  throw?: boolean;
}

export interface WechatResponse {
  status: number;
  json: unknown;
  text: string;
  arrayBuffer: ArrayBuffer;
  headers?: Record<string, string>;
}

export type WechatTransport = (request: WechatRequest) => Promise<WechatResponse>;

export interface WechatClientOptions {
  appId: string;
  secret: string;
  apiBaseUrl?: string;
  proxyToken?: string;
  transport: WechatTransport;
  now?: () => number;
}

export interface WechatEgressCheckResult {
  ip: string;
  alreadyWhitelisted: boolean;
  viaProxy: boolean;
}

export interface WechatArticlePayload {
  article_type?: "news";
  title: string;
  author?: string;
  digest?: string;
  content: string;
  content_source_url?: string;
  thumb_media_id: string;
  need_open_comment?: 0 | 1;
  only_fans_can_comment?: 0 | 1;
}

export interface WechatDraftRecord {
  title: string;
  thumbMediaId: string;
  updateTime: number;
  content?: string;
}

export class WechatApiError extends Error {
  constructor(message: string, readonly code?: number, readonly ip?: string, readonly unknownResult = false) {
    super(message);
    this.name = "WechatApiError";
  }
}

export const DEFAULT_WECHAT_API_BASE = "https://api.weixin.qq.com";
export const WECHAT_PROXY_TOKEN_HEADER = "X-Moliu-Proxy-Token";

/** Validates and normalizes an optional custom WeChat API reverse-proxy base URL. */
export function normalizeWechatApiBaseUrl(raw?: string): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new WechatApiError("微信 API 中转地址格式无效，请填写完整的 https:// 地址。");
  }
  const hostname = parsed.hostname.toLowerCase();
  const isLocalHttp = parsed.protocol === "http:" && (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]");
  if (parsed.protocol !== "https:" && !isLocalHttp) {
    throw new WechatApiError("微信 API 中转地址必须使用 https://（仅本机调试允许 http://localhost）。");
  }
  if (parsed.username || parsed.password) {
    throw new WechatApiError("微信 API 中转地址不能包含用户名或密码，请改用中转密钥。");
  }
  if (parsed.search || parsed.hash) {
    throw new WechatApiError("微信 API 中转地址不能包含查询参数或锚点。");
  }
  const pathname = parsed.pathname.replace(/\/+$/, "").replace(/\/cgi-bin$/i, "");
  const normalized = `${parsed.origin}${pathname}`;
  if (normalized.toLowerCase() === DEFAULT_WECHAT_API_BASE) return "";
  return normalized;
}

/** Returns a short host label for display in settings and confirmation dialogs. */
export function wechatApiHostLabel(raw?: string): string {
  try {
    const normalized = normalizeWechatApiBaseUrl(raw);
    if (!normalized) return "api.weixin.qq.com";
    return new URL(normalized).host;
  } catch {
    return (raw ?? "").trim() || "api.weixin.qq.com";
  }
}

/** Counts visible Unicode characters in HTML without requiring DOMParser. */
export function visibleTextLength(html: string): number {
  const withoutNoise = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]+);/g, " ");
  return [...withoutNoise].length;
}

/** Estimates post-upload draft HTML size by replacing data/external image URLs with a fixed-length placeholder. */
export function estimateDraftHtmlSize(html: string, imageUrlLength = 80): { characters: number; textCharacters: number; bytes: number } {
  const placeholder = `https://mmbiz.qpic.cn/${"x".repeat(Math.max(0, imageUrlLength - 22))}`;
  const estimated = html.replace(/<img\b[^>]*>/gi, (tag) => tag.replace(/\bsrc\s*=\s*(["'])([\s\S]*?)\1/gi, (match, quote: string, raw: string) => {
    const src = raw.trim();
    if (/^data:image\//i.test(src)) return `src=${quote}${placeholder}${quote}`;
    if (/^(?:https?:)?\/\//i.test(src)) {
      try {
        const host = new URL(src.startsWith("//") ? `https:${src}` : src).hostname.toLowerCase();
        if (host !== "mmbiz.qpic.cn") return `src=${quote}${placeholder}${quote}`;
      } catch {
        return `src=${quote}${placeholder}${quote}`;
      }
    }
    return match;
  }));
  return {
    characters: [...estimated].length,
    textCharacters: visibleTextLength(estimated),
    bytes: new TextEncoder().encode(estimated).length,
  };
}

/** Validates the fields WeChat's draft API enforces before any network call. */
export function validateArticleForDraft(article: WechatArticlePayload): void {
  const titleLength = [...article.title].length;
  if (!titleLength) throw new WechatApiError("标题不能为空。");
  if (titleLength > 32) throw new WechatApiError(`标题 ${titleLength} 字，公众号草稿接口上限 32 字，请缩短后再发送。`);
  if (article.author && [...article.author].length > 16) throw new WechatApiError(`作者 ${[...article.author].length} 字，公众号草稿接口上限 16 字。`);
  if (article.digest && [...article.digest].length > 120) throw new WechatApiError(`摘要 ${[...article.digest].length} 字，公众号草稿接口上限 120 字。`);
  if (!article.thumb_media_id) throw new WechatApiError("缺少封面素材 id，请先生成或导入封面。");
  if (!article.content.trim()) throw new WechatApiError("正文为空。");
  const textCharacters = visibleTextLength(article.content);
  if (textCharacters >= 20000) throw new WechatApiError(`正文纯文本约 ${textCharacters} 字，超过公众号草稿接口的 2 万字上限；请拆分文章或精简内容。`);
  const bytes = new TextEncoder().encode(article.content).length;
  if (bytes >= 1024 * 1024) throw new WechatApiError(`正文约 ${Math.round(bytes / 1024)} KB，超过公众号草稿接口的 1 MB 上限；请拆分文章或压缩内容。`);
}

export class WechatClient {
  private token = "";
  private expiresAt = 0;
  private tokenPromise: Promise<string> | null = null;
  private preferLegacyToken = false;

  constructor(private options: WechatClientOptions) {}

  async getAccessToken(force = false, forceRefresh = false): Promise<string> {
    if (!this.options.appId.trim() || !this.options.secret.trim()) throw new WechatApiError("请先配置公众号 AppID 和 AppSecret。");
    if (!force && this.token && this.now() < this.expiresAt) return this.token;
    if (this.tokenPromise) return this.tokenPromise;
    this.tokenPromise = this.fetchAccessToken(forceRefresh).finally(() => { this.tokenPromise = null; });
    return this.tokenPromise;
  }

  async testConnection(): Promise<void> {
    await this.getAccessToken(true);
  }

  async detectPublicIp(): Promise<string> {
    const result = await this.checkEgressIp();
    if (result.ip) return result.ip;
    throw new WechatApiError("通过中转地址已连通微信，说明中转服务器出口 IP 已在白名单中。");
  }

  async checkEgressIp(): Promise<WechatEgressCheckResult> {
    this.apiPrefix();
    const viaProxy = this.usesCustomBase();
    try {
      await this.getAccessToken(true);
    } catch (error) {
      if (error instanceof WechatApiError && error.code === 40164 && error.ip) {
        return { ip: error.ip, alreadyWhitelisted: false, viaProxy };
      }
      throw error;
    }
    if (viaProxy) {
      return { ip: "", alreadyWhitelisted: true, viaProxy: true };
    }
    const providers = ["https://api.ipify.org?format=json", "https://4.ipw.cn", "https://ipv4.icanhazip.com"];
    const errors: string[] = [];
    for (const url of providers) {
      try {
        const response = await this.send({ url, method: "GET", throw: false });
        if (response.status >= 400) { errors.push(`HTTP ${response.status}`); continue; }
        let raw: unknown = null;
        try { raw = response.json; } catch { raw = null; }
        const candidate = raw && typeof raw === "object" && "ip" in raw
          ? String(raw.ip)
          : response.text;
        const ip = candidate.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/)?.[0];
        // A provider answering with a private or reserved address would send
        // the user to the whitelist with an entry that can never work.
        if (ip && isPublicIpv4(ip)) return { ip, alreadyWhitelisted: true, viaProxy: false };
        errors.push("返回内容没有可用的公网 IPv4");
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
      }
    }
    throw new WechatApiError(`无法检测公网 IP：${errors.join("；") || "未知错误"}`);
  }

  async uploadContentImage(bytes: Uint8Array, mime: string): Promise<string> {
    const part = multipart("media", bytes, mime, `moliu-image.${extensionFor(mime)}`);
    const data = await this.requestWithToken(`${this.apiPrefix()}/media/uploadimg`, "POST", part.body, part.contentType);
    if (typeof data.url !== "string" || !data.url) throw new WechatApiError("微信没有返回正文图片地址，请重试。");
    return data.url;
  }

  async uploadCover(bytes: Uint8Array, mime: string): Promise<string> {
    const part = multipart("media", bytes, mime, `moliu-cover.${extensionFor(mime)}`);
    const data = await this.requestWithToken(`${this.apiPrefix()}/material/add_material?type=image`, "POST", part.body, part.contentType);
    if (typeof data.media_id !== "string" || !data.media_id) throw new WechatApiError("微信没有返回封面素材 id，请重试。");
    return data.media_id;
  }

  async createDraft(article: WechatArticlePayload): Promise<string> {
    validateArticleForDraft(article);
    const data = await this.requestWithToken(`${this.apiPrefix()}/draft/add`, "POST", JSON.stringify({ articles: [article] }), "application/json; charset=utf-8");
    if (typeof data.media_id !== "string" || !data.media_id) throw new WechatApiError("微信没有返回草稿 media_id，请到后台确认是否已创建。", undefined, undefined, true);
    return data.media_id;
  }

  async updateDraft(mediaId: string, article: WechatArticlePayload): Promise<void> {
    if (!mediaId) throw new WechatApiError("缺少要更新的草稿 media_id。");
    validateArticleForDraft(article);
    await this.requestWithToken(`${this.apiPrefix()}/draft/update`, "POST", JSON.stringify({ media_id: mediaId, index: 0, articles: article }), "application/json; charset=utf-8");
  }

  async getDraft(mediaId: string): Promise<WechatDraftRecord> {
    if (!mediaId) throw new WechatApiError("缺少要查询的草稿 media_id。");
    const data = await this.requestWithToken(`${this.apiPrefix()}/draft/get`, "POST", JSON.stringify({ media_id: mediaId }), "application/json; charset=utf-8");
    let content: Record<string, unknown> = {};
    if (typeof data.content === "string") {
      try {
        const parsed = JSON.parse(data.content) as unknown;
        if (parsed && typeof parsed === "object") content = parsed as Record<string, unknown>;
      } catch { /* The field validation below reports an incomplete response. */ }
    } else if (data.content && typeof data.content === "object") {
      content = data.content as Record<string, unknown>;
    }
    const source = Array.isArray(data.news_item) ? data : content;
    const items = Array.isArray(source.news_item) ? source.news_item : [];
    const first = items[0] && typeof items[0] === "object" ? items[0] as Record<string, unknown> : null;
    if (!first || typeof first.title !== "string" || typeof first.thumb_media_id !== "string") {
      throw new WechatApiError("微信返回的草稿缺少标题或封面信息。");
    }
    return {
      title: first.title,
      thumbMediaId: first.thumb_media_id,
      updateTime: typeof data.update_time === "number" && Number.isFinite(data.update_time) ? data.update_time : 0,
      ...(typeof first.content === "string" ? { content: first.content } : {}),
    };
  }

  private apiPrefix(): string {
    return `${normalizeWechatApiBaseUrl(this.options.apiBaseUrl) || DEFAULT_WECHAT_API_BASE}/cgi-bin`;
  }

  private usesCustomBase(): boolean {
    return Boolean(normalizeWechatApiBaseUrl(this.options.apiBaseUrl));
  }

  private proxyHeaders(): Record<string, string> | undefined {
    if (!this.usesCustomBase()) return undefined;
    const token = (this.options.proxyToken ?? "").trim();
    return token ? { [WECHAT_PROXY_TOKEN_HEADER]: token } : undefined;
  }

  private async fetchAccessToken(forceRefresh = false): Promise<string> {
    let data: Record<string, unknown>;
    if (this.preferLegacyToken) {
      data = await this.fetchLegacyToken();
    } else {
      try {
        data = await this.requestJson(
          `${this.apiPrefix()}/stable_token`,
          "POST",
          JSON.stringify({
            grant_type: "client_credential",
            appid: this.options.appId.trim(),
            secret: this.options.secret.trim(),
            force_refresh: forceRefresh,
          }),
          "application/json; charset=utf-8",
        );
      } catch (error) {
        const isMissingStableEndpoint = this.usesCustomBase()
          && error instanceof WechatApiError
          && error.code === undefined
          && /HTTP (?:404|405)\b/.test(error.message);
        if (!isMissingStableEndpoint) throw error;
        data = await this.fetchLegacyToken();
        this.preferLegacyToken = true;
      }
    }
    if (typeof data.access_token !== "string" || !data.access_token) throw new WechatApiError("微信没有返回 access_token，请检查 AppID 和 AppSecret。");
    const expires = Number(data.expires_in);
    const lifetime = Number.isFinite(expires) && expires > 0 ? expires : 7200;
    this.token = data.access_token;
    this.expiresAt = this.now() + Math.max(60, lifetime - 300) * 1000;
    return this.token;
  }

  private fetchLegacyToken(): Promise<Record<string, unknown>> {
    const url = `${this.apiPrefix()}/token?grant_type=client_credential&appid=${encodeURIComponent(this.options.appId.trim())}&secret=${encodeURIComponent(this.options.secret.trim())}`;
    return this.requestJson(url, "GET");
  }

  private async requestWithToken(url: string, method: string, body?: string | ArrayBuffer, contentType?: string): Promise<Record<string, unknown>> {
    const token = await this.getAccessToken();
    try {
      return await this.requestJson(withToken(url, token), method, body, contentType);
    } catch (error) {
      if (error instanceof WechatApiError && (error.code === 40001 || error.code === 42001)) {
        if (this.token === token) {
          this.token = "";
          this.expiresAt = 0;
        }
        const fresh = await this.getAccessToken(this.token === "", true);
        return this.requestJson(withToken(url, fresh), method, body, contentType);
      }
      throw error;
    }
  }

  private async requestJson(url: string, method: string, body?: string | ArrayBuffer, contentType?: string): Promise<Record<string, unknown>> {
    const unknownResult = method.toUpperCase() === "POST" && /\/draft\/(?:add|update)\?/.test(url);
    let response: WechatResponse;
    try {
      response = await this.send({ url, method, body, contentType, headers: this.proxyHeaders(), throw: false });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new WechatApiError(`无法连接微信接口：${this.redact(detail) || "网络错误"}`, undefined, undefined, unknownResult);
    }
    let data: Record<string, unknown> | null = null;
    let raw: unknown = null;
    try { raw = response.json; } catch { raw = null; }
    if (raw && typeof raw === "object") data = raw as Record<string, unknown>;
    else {
      try { data = JSON.parse(response.text) as Record<string, unknown>; } catch { data = null; }
    }
    const isWechatError = Boolean(data && typeof data.errcode === "number" && data.errcode !== 0);
    if (this.usesCustomBase() && !isWechatError) {
      if (response.status === 401 || response.status === 403) {
        throw new WechatApiError(`中转服务鉴权失败（HTTP ${response.status}），请检查中转密钥。`);
      }
      if (response.status === 404) {
        throw new WechatApiError("中转地址路径无效（HTTP 404），请检查微信 API 中转地址。");
      }
      if (response.status === 405) {
        throw new WechatApiError("中转地址不支持当前请求方法（HTTP 405），请检查微信 API 中转地址。");
      }
    }
    if (!data) throw new WechatApiError(`微信接口返回了无法解析的响应（HTTP ${response.status}）。`, undefined, undefined, unknownResult);
    if (isWechatError) {
      const error = toWechatError(data);
      throw new WechatApiError(this.redact(error.message), error.code, error.ip, error.unknownResult);
    }
    if (response.status >= 400) throw new WechatApiError(`微信接口请求失败（HTTP ${response.status}）。`, undefined, undefined, unknownResult && response.status >= 500);
    return data;
  }

  private async send(request: WechatRequest): Promise<WechatResponse> {
    let timer: number | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(new Error("请求超时（60 秒）")), 60_000);
    });
    try {
      return await Promise.race([this.options.transport(request), timeout]);
    } finally {
      if (timer !== undefined) window.clearTimeout(timer);
    }
  }

  private redact(text: string): string {
    let safe = text;
    const replaceSecret = (raw: string | undefined, label: string) => {
      if (!raw) return;
      const candidates = new Set<string>([raw, raw.trim()].filter(Boolean));
      for (const value of candidates) {
        safe = safe.split(value).join(label);
        const encoded = encodeURIComponent(value);
        if (encoded) safe = safe.split(encoded).join(label);
      }
    };
    replaceSecret(this.options.secret, "[secret]");
    replaceSecret(this.options.proxyToken, "[proxy-token]");
    replaceSecret(this.token, "[token]");
    return safe;
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }
}

export function toWechatError(data: Record<string, unknown>): WechatApiError {
  const code = typeof data.errcode === "number" ? data.errcode : undefined;
  const message = typeof data.errmsg === "string" ? data.errmsg : "";
  const ip = /invalid ip ([0-9a-f.:]+)/i.exec(message)?.[1];
  const hints: Record<number, string> = {
    40001: "AppSecret 或 access_token 无效，请重新检查 AppSecret",
    40125: "AppSecret 无效，请重新复制",
    42001: "access_token 已过期",
    40164: "当前公网 IP 不在公众号 IP 白名单",
    48001: "该公众号没有草稿箱接口权限",
    45009: "接口调用频率超限，请稍后再试",
    40007: "封面或草稿 media_id 无效或已失效",
    41005: "上传素材缺少文件数据",
    40013: "AppID 无效",
    40005: "图片文件类型不支持，请改用 PNG 或 JPEG",
    40006: "图片超过微信大小限制",
    40009: "图片大小或格式不符合微信要求",
    45002: "正文超出公众号接口大小限制（可精简内容或分段发布，或改用「复制正文」手动粘贴）",
    45003: "标题超出公众号接口限制",
    45004: "摘要超出公众号接口限制",
  };
  let text = (code !== undefined ? hints[code] : "") || message || "微信接口返回错误";
  if (ip) text += `（公网 IP ${ip}，请加入公众号后台 IP 白名单）`;
  return new WechatApiError(`${text}${code !== undefined ? `（errcode ${code}）` : ""}`, code, ip);
}

function withToken(url: string, token: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(token)}`;
}

function extensionFor(mime: string): string {
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/webp") return "webp";
  if (mime === "image/gif") return "gif";
  return "png";
}

function multipart(field: string, bytes: Uint8Array, mime: string, filename: string): { body: ArrayBuffer; contentType: string } {
  const boundary = `----Moliu${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`;
  const tail = `\r\n--${boundary}--\r\n`;
  const encoder = new TextEncoder();
  const headBytes = encoder.encode(head);
  const tailBytes = encoder.encode(tail);
  const body = new Uint8Array(headBytes.length + bytes.length + tailBytes.length);
  body.set(headBytes, 0);
  body.set(bytes, headBytes.length);
  body.set(tailBytes, headBytes.length + bytes.length);
  return { body: body.buffer, contentType: `multipart/form-data; boundary=${boundary}` };
}
