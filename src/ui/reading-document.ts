import { escapeHtml } from "../core/markdown";

export interface ReadingMetadata { title: string; author: string; account: string }
export interface ReadingDocumentOptions { dark?: boolean; darkCss?: string; fontScale?: number; foldHeight?: number }

/** Scales inline `px` font sizes for preview-only WeChat large-text simulation. */
export function scaleHtmlFontSizes(html: string, scale: number): string {
  if (scale === 1 || !Number.isFinite(scale) || scale <= 0) return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const el of Array.from(doc.body.querySelectorAll<HTMLElement>("[style]"))) {
    const size = el.style.fontSize;
    if (size && size.endsWith("px")) {
      const value = Number.parseFloat(size);
      if (Number.isFinite(value) && value > 0) {
        el.style.fontSize = `${Number((value * scale).toFixed(2))}px`;
      }
    }
  }
  return doc.body.innerHTML;
}

/** Preview chrome is composed here, never in PreparedArticle.html or clipboard HTML. */
export function readingDocument(
  bodyHtml: string,
  bodyStyle: string,
  metadata: ReadingMetadata,
  fontCss = "",
  scrollbar: "thin" | "none" = "thin",
  options: ReadingDocumentOptions = {},
): string {
  const title = escapeHtml(metadata.title.trim());
  const author = escapeHtml(metadata.author.trim());
  const account = escapeHtml(metadata.account.trim());
  const dark = Boolean(options.dark);
  const scale = options.fontScale && Number.isFinite(options.fontScale) && options.fontScale > 0 ? options.fontScale : 1;
  const scaled = (px: number) => `${Number((px * scale).toFixed(2))}px`;
  const foldTop = options.foldHeight && Number.isFinite(options.foldHeight) && options.foldHeight > 0 ? Math.round(options.foldHeight) : 0;
  const foldCss = foldTop
    ? `.wechat-page{position:relative;overflow-y:clip}.wechat-fold{position:absolute;left:0;right:0;top:${foldTop}px;border-top:1px dashed rgba(128,128,128,0.42);pointer-events:none;user-select:none;z-index:10;display:flex;justify-content:flex-end}.wechat-fold span{font-size:10px;line-height:1.4;padding:1px 6px;margin-top:2px;margin-right:8px;border-radius:3px;color:rgba(120,120,120,0.85);background:rgba(255,255,255,0.86)}html.data_color_scheme_dark .wechat-fold{border-top-color:rgba(255,255,255,0.22)}html.data_color_scheme_dark .wechat-fold span{color:rgba(200,200,200,0.75);background:rgba(25,25,25,0.86)}`
    : "";
  const foldEl = foldTop ? `<div class="wechat-fold" aria-hidden="true"><span>首屏参考线</span></div>` : "";
  const darkChrome = dark
    ? `html.data_color_scheme_dark{background:#191919}html.data_color_scheme_dark body{background:#191919;color:#989898}html.data_color_scheme_dark .wechat-heading{background:#191919;color:#d8d8d8}html.data_color_scheme_dark .wechat-meta{color:#8a8a8a}html.data_color_scheme_dark .wechat-account{color:#7d90a9}\n${options.darkCss || ""}`
    : "";
  return `<!doctype html><html lang="zh-CN"${dark ? ' class="data_color_scheme_dark"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
${fontCss}
html{background:#fff;scrollbar-width:${scrollbar}}*{box-sizing:border-box}
body{font-family:'mp-quote','PingFang SC',system-ui,-apple-system,BlinkMacSystemFont,'Helvetica Neue','Microsoft YaHei',Arial,sans-serif;overflow-wrap:anywhere}
.wechat-content{padding:0 20px 40px}.wechat-content>section,body>section{width:100%}pre{max-width:100%;white-space:pre}td,th{overflow-wrap:anywhere}img{max-width:100%}
.wechat-heading{padding:24px 20px 22px;background:#fff;color:#222;letter-spacing:normal;font-size:${scaled(15)};line-height:1.6}
.wechat-heading h1{font-size:${scaled(22)};font-weight:600;line-height:1.4;margin:0 0 14px;overflow-wrap:anywhere}
.wechat-meta{display:flex;flex-wrap:wrap;gap:4px 12px;color:#777;font-size:${scaled(14)}}
.wechat-account{color:#576b95}
${foldCss}
${darkChrome}
</style></head><body style="${escapeHtml(bodyStyle)}"><div class="wechat-page"><header class="wechat-heading" aria-label="微信文章信息（不随正文复制）"><h1>${title || "未填写标题"}</h1>${author || account ? `<div class="wechat-meta">${author ? `<span>${author}</span>` : ""}${account ? `<span class="wechat-account">${account}</span>` : ""}</div>` : ""}</header><div class="wechat-content">${bodyHtml}</div>${foldEl}</div></body></html>`;
}
