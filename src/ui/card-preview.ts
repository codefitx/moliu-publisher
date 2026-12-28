export interface CardPreviewData {
  title: string;
  account: string;
  digest: string;
  coverUrl: string | null;
  onOpenCover?: () => void;
}

/**
 * Renders WeChat distribution cards (2.35:1 subscription feed hero card and
 * 1:1 chat/group share card with digest & center-crop inspection).
 */
export function renderWechatCards(container: HTMLElement, data: CardPreviewData): void {
  container.empty();
  const wrap = container.createDiv({ cls: "ml-cards-wrap" });
  const titleText = data.title.trim();
  const accountText = data.account.trim() || "未填写公众号名";
  const digestText = data.digest.trim();
  const titleLen = [...titleText].length;
  const digestLen = [...digestText].length;

  // 1) Subscription feed hero card (2.35:1)
  const feedSection = wrap.createDiv({ cls: "ml-card-section" });
  const feedHeader = feedSection.createDiv({ cls: "ml-card-section-header" });
  feedHeader.createSpan({ text: "订阅号消息列表 · 头条（2.35:1）", cls: "ml-card-label" });
  const titleBadge = feedHeader.createSpan({ text: `${titleLen} / 32 字`, cls: "ml-card-badge" });
  if (titleLen === 0 || titleLen > 32) titleBadge.addClass("ml-card-badge-warn");

  const feedCard = feedSection.createDiv({ cls: "ml-feed-card" });
  const feedMeta = feedCard.createDiv({ cls: "ml-feed-account" });
  feedMeta.createSpan({ text: accountText });
  feedMeta.createSpan({ text: "刚刚", cls: "ml-feed-time" });

  const feedCover = feedCard.createDiv({ cls: "ml-feed-cover" });
  if (data.coverUrl) {
    feedCover.createEl("img", { attr: { src: data.coverUrl, alt: "封面预览" } });
  } else {
    const empty = feedCover.createDiv({ cls: "ml-card-cover-empty" });
    empty.createSpan({ text: "尚未设置封面" });
    if (data.onOpenCover) {
      const btn = empty.createEl("button", { text: "设置封面", cls: "ml-text-button", attr: { type: "button" } });
      btn.addEventListener("click", () => data.onOpenCover?.());
    }
  }
  feedCard.createDiv({ text: titleText || "未填写标题", cls: "ml-feed-title" });

  // 2) Chat / group share card (1:1 center crop + digest)
  const shareSection = wrap.createDiv({ cls: "ml-card-section" });
  const shareHeader = shareSection.createDiv({ cls: "ml-card-section-header" });
  shareHeader.createSpan({ text: "聊天转发卡片 · 1:1 裁切与摘要", cls: "ml-card-label" });
  const digestBadge = shareHeader.createSpan({ text: `摘要 ${digestLen} / 120 字`, cls: "ml-card-badge" });
  if (digestLen > 120) digestBadge.addClass("ml-card-badge-warn");

  const shareCard = shareSection.createDiv({ cls: "ml-share-card" });
  shareCard.createDiv({ text: titleText || "未填写标题", cls: "ml-share-title" });
  const shareBody = shareCard.createDiv({ cls: "ml-share-body" });
  shareBody.createDiv({ text: digestText || "正文暂无可提取摘要", cls: "ml-share-digest" });
  const shareThumb = shareBody.createDiv({ cls: "ml-share-thumb" });
  if (data.coverUrl) {
    shareThumb.createEl("img", { attr: { src: data.coverUrl, alt: "转发缩略图" } });
  } else {
    shareThumb.createSpan({ text: "无图" });
  }
  shareCard.createDiv({ text: `公众号 · ${accountText}`, cls: "ml-share-footer" });

  if (data.coverUrl) {
    const cropCheck = shareSection.createDiv({ cls: "ml-crop-check" });
    const cropBox = cropCheck.createDiv({ cls: "ml-crop-thumb" });
    cropBox.createEl("img", { attr: { src: data.coverUrl, alt: "1:1 居中裁切预览" } });
    cropCheck.createEl("p", {
      text: "微信转发与次条会从封面正中裁出 1:1 方图，请确认关键主体或文字未被切边。",
      cls: "ml-crop-tip",
    });
  }
}
