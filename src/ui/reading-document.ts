import { escapeHtml } from "../core/markdown";

export interface ReadingMetadata { title: string; author: string; account: string }

/** Preview chrome is composed here, never in PreparedArticle.html or clipboard HTML. */
export function readingDocument(bodyHtml: string, bodyStyle: string, metadata: ReadingMetadata, fontCss = "", scrollbar: "thin" | "none" = "thin"): string {
  const title = escapeHtml(metadata.title.trim());
  const author = escapeHtml(metadata.author.trim());
  const account = escapeHtml(metadata.account.trim());
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
${fontCss}
html{background:#fff;scrollbar-width:${scrollbar}}*{box-sizing:border-box}
body{font-family:'mp-quote','PingFang SC',system-ui,-apple-system,BlinkMacSystemFont,'Helvetica Neue','Microsoft YaHei',Arial,sans-serif;overflow-wrap:anywhere}
body>section{width:100%}pre{max-width:100%;white-space:pre}td,th{overflow-wrap:anywhere}img{max-width:100%}
.wechat-heading{padding:24px 20px 0;background:#fff;color:#222;letter-spacing:normal;font-size:15px;line-height:1.6}
.wechat-heading h1{font-size:22px;font-weight:600;line-height:1.4;margin:0 0 14px;overflow-wrap:anywhere}
.wechat-meta{display:flex;flex-wrap:wrap;gap:4px 12px;color:#777;font-size:14px}
.wechat-account{color:#576b95}
</style></head><body style="${escapeHtml(bodyStyle)}"><header class="wechat-heading" aria-label="微信文章信息（不随正文复制）"><h1>${title || "未填写标题"}</h1>${author || account ? `<div class="wechat-meta">${author ? `<span>${author}</span>` : ""}${account ? `<span class="wechat-account">${account}</span>` : ""}</div>` : ""}</header>${bodyHtml}</body></html>`;
}
