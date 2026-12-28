import { isPrivateIpv4, isPrivateIpv6 } from "./net-address";
import { imageMime } from "./media";
import type { WechatResponse, WechatTransport } from "./wechat-api";

export interface RemoteImage {
  bytes: ArrayBuffer;
  mime: string;
}

const DOWNLOAD_LIMIT = 10 * 1024 * 1024;
const SUPPORTED = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "image/bmp"]);

/**
 * Downloads an external image so it can be re-hosted on WeChat.
 *
 * Known boundary: only the requested address is validated. Obsidian's
 * `requestUrl` follows redirects and resolves DNS itself, so a public HTTPS
 * URL that redirects to, or resolves to, a private address still gets fetched.
 * The exposure is limited to an unauthenticated GET that the user triggers by
 * saving a draft, and only image responses leave the machine.
 */
export async function fetchRemoteImage(url: string, transport: WechatTransport): Promise<RemoteImage> {
  const target = remoteImageUrl(url);
  let timer: number | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error("外链图片下载超时（20 秒）")), 20_000);
  });
  let response: WechatResponse;
  try {
    response = await Promise.race([transport({ url: target.toString(), method: "GET", throw: false }), timeout]);
  } catch (error) {
    throw new Error(`外链图片下载失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
  }
  if (response.status !== 200) throw new Error(`外链图片下载失败（HTTP ${response.status}）。`);
  const bytes = response.arrayBuffer;
  if (!bytes.byteLength) throw new Error("外链图片为空。");
  if (bytes.byteLength > DOWNLOAD_LIMIT) throw new Error("外链图片超过 10 MB，请先保存到本地并压缩。");
  const headers = response.headers || {};
  const contentType = Object.entries(headers).find(([key]) => key.toLowerCase() === "content-type")?.[1];
  const rawMime = contentType?.split(";")[0].trim().toLowerCase() || "";
  const normalizedHeader = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
  const fallbackMime = !normalizedHeader || normalizedHeader === "application/octet-stream" || normalizedHeader === "binary/octet-stream"
    ? (imageMime(target.pathname) || "")
    : "";
  const mime = fallbackMime || normalizedHeader;
  if (!SUPPORTED.has(mime)) throw new Error(`外链内容不是可转换的图片${rawMime ? `（${rawMime}）` : "，缺少图片 Content-Type"}。`);
  if (!matchesImageMagic(new Uint8Array(bytes), mime)) throw new Error("外链内容不是有效的图片文件。");
  return { bytes, mime };
}

function asciiAt(bytes: Uint8Array, start: number, text: string): boolean {
  if (bytes.byteLength < start + text.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[start + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function matchesImageMagic(bytes: Uint8Array, mime: string): boolean {
  if (mime === "image/png") {
    return bytes.byteLength >= 8
      && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  }
  if (mime === "image/jpeg") {
    return bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mime === "image/gif") {
    return asciiAt(bytes, 0, "GIF87a") || asciiAt(bytes, 0, "GIF89a");
  }
  if (mime === "image/webp") {
    return bytes.byteLength >= 12 && asciiAt(bytes, 0, "RIFF") && asciiAt(bytes, 8, "WEBP");
  }
  if (mime === "image/bmp") {
    return bytes.byteLength >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d;
  }
  if (mime === "image/avif") {
    return bytes.byteLength >= 12 && asciiAt(bytes, 4, "ftyp")
      && (asciiAt(bytes, 8, "avif") || asciiAt(bytes, 8, "avis") || asciiAt(bytes, 8, "mif1"));
  }
  return false;
}

/** Returns why an image at this address cannot be transferred, or null when the address is acceptable. */
export function remoteImageIssue(raw: string): string | null {
  try {
    remoteImageUrl(raw);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function remoteImageUrl(raw: string): URL {
  let url: URL;
  // Protocol-relative addresses are transferred over HTTPS, so judge them as such.
  try { url = new URL(raw.startsWith("//") ? `https:${raw}` : raw); } catch { throw new Error("外链图片地址无效。"); }
  if (url.protocol !== "https:") throw new Error("外链图片只支持 HTTPS，请先保存到本地。");
  if (url.username || url.password) throw new Error("外链图片地址不能包含账号或密码。");
  if (url.port && url.port !== "443") throw new Error("外链图片只支持标准 HTTPS 端口。");
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const ipv6 = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : "";
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || isPrivateIpv4(host) || (ipv6 && isPrivateIpv6(ipv6))) {
    throw new Error("外链图片不能指向本机或私网地址。");
  }
  return url;
}
