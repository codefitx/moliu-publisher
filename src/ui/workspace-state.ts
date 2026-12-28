import type { ArticleDraft } from "../types";

export class WorkspaceInteractionState {
  busy = false;
  copying = false;
  preparingDraft = false;
  drafting = false;

  isBusy(): boolean {
    return this.busy || this.drafting || this.preparingDraft || this.copying;
  }

  busyNotice(): string {
    if (this.busy) return "当前正在处理图片或封面，请稍候。";
    if (this.copying) return "当前正在复制，请稍候。";
    return "当前正在保存草稿，请稍候。";
  }
}

const DRAFT_KEYS: (keyof ArticleDraft)[] = [
  "title", "titleEdited", "author", "account", "label", "number", "theme",
  "showTitle", "showAccount", "bodySignature", "footerEnabled", "footerText",
  "coverTitle", "coverEdited", "coverPath", "legacyDecorations",
  "draftMediaId", "draftAppId", "draftUpdatedAt",
];

export function draftsEqual(a: ArticleDraft, b: ArticleDraft): boolean {
  return DRAFT_KEYS.every((key) => a[key] === b[key]);
}

export function normalizeEol(value: string): string {
  return value.replace(/\r\n?/g, "\n");
}

export function bodyLineOffset(source: string, body: string): number {
  if (!body) return 0;
  const index = source.indexOf(body);
  if (index < 0) return 0;
  return source.slice(0, index).split("\n").length - 1;
}
