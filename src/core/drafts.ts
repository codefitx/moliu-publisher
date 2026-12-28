import { DEFAULT_SETTINGS, type ArticleDraft, type ImageOptimizationPreset, type PublisherSettings, type WorkbenchTheme } from "../types";
import { getPublisherTheme } from "../themes";

/** Upper bound for the per-account cover cache kept in data.json. */
const COVER_MEDIA_LIMIT = 200;

export function readSettings(value: unknown): PublisherSettings {
  const source = record(value);
  return {
    accountName: string(source.accountName, DEFAULT_SETTINGS.accountName),
    authorName: string(source.authorName, ""), defaultLabel: string(source.defaultLabel, ""),
    theme: getPublisherTheme(string(source.theme, "editorial")).id,
    workbenchTheme: workbenchTheme(source.workbenchTheme),
    showTitle: bool(source.showTitle, false), footerEnabled: bool(source.footerEnabled, false),
    footerText: string(source.footerText, ""),
    imageOptimization: optimizationPreset(source.imageOptimization),
    wechatAppId: string(source.wechatAppId, ""), wechatAccountId: string(source.wechatAccountId, ""),
    wechatApiBaseUrl: string(source.wechatApiBaseUrl, "").trim(),
    wechatCoverMedia: coverMediaRecords(source.wechatCoverMedia),
  };
}
function coverMediaRecords(value: unknown): PublisherSettings["wechatCoverMedia"] {
  const result: PublisherSettings["wechatCoverMedia"] = {};
  for (const [key, raw] of Object.entries(record(value))) {
    const item = record(raw);
    if (typeof item.mediaId !== "string" || !item.mediaId) continue;
    const uploadedAt = finite(item.uploadedAt) ?? 0;
    result[key] = {
      mediaId: item.mediaId,
      uploadedAt,
      // Older cover cache entries may omit usedAt; fall back to uploadedAt.
      usedAt: finite(item.usedAt) ?? uploadedAt,
    };
  }
  return pruneCoverMedia(result);
}
/** Keeps the cover cache bounded; the least recently used entries are dropped first. */
export function pruneCoverMedia(records: PublisherSettings["wechatCoverMedia"], limit = COVER_MEDIA_LIMIT): PublisherSettings["wechatCoverMedia"] {
  const entries = Object.entries(records);
  if (entries.length <= limit) return records;
  entries.sort((first, second) => second[1].usedAt - first[1].usedAt || second[1].uploadedAt - first[1].uploadedAt);
  return Object.fromEntries(entries.slice(0, limit));
}
export function newDraft(settings: PublisherSettings, title = ""): ArticleDraft {
  return { title, titleEdited: false, author: settings.authorName, account: settings.accountName,
    label: settings.defaultLabel, number: "", theme: settings.theme, showTitle: settings.showTitle,
    showAccount: false, bodySignature: "",
    footerEnabled: settings.footerEnabled, footerText: settings.footerText,
    coverTitle: title, coverEdited: false, coverPath: null, legacyDecorations: false,
    draftMediaId: "", draftAppId: "", draftUpdatedAt: 0 };
}
export function readDraft(value: unknown, settings: PublisherSettings, legacy = false): ArticleDraft {
  const source = record(value), draft = newDraft(settings);
  for (const key of ["title", "author", "account", "label", "number", "theme", "footerText", "coverTitle"] as const) {
    if (typeof source[key] === "string") draft[key] = source[key];
  }
  for (const key of ["titleEdited", "showTitle", "footerEnabled", "coverEdited", "legacyDecorations"] as const) {
    if (typeof source[key] === "boolean") draft[key] = source[key];
  }
  draft.coverPath = typeof source.coverPath === "string" ? source.coverPath : null;
  draft.draftMediaId = typeof source.draftMediaId === "string" ? source.draftMediaId : "";
  // Older drafts saved before multi-account binding adopt the currently
  // configured account so they update in place instead of creating duplicates.
  draft.draftAppId = typeof source.draftAppId === "string" ? source.draftAppId
    : draft.draftMediaId ? settings.wechatAppId.trim() : "";
  draft.draftUpdatedAt = typeof source.draftUpdatedAt === "number" && Number.isFinite(source.draftUpdatedAt) ? source.draftUpdatedAt : 0;
  draft.theme = getPublisherTheme(draft.theme).id;
  // Old drafts rendered account/author inside the body. Preserve that choice
  // separately; metadata edits must no longer change a decorative signature.
  draft.bodySignature = string(source.bodySignature, string(source.author, ""));
  draft.showAccount = bool(source.showAccount, Boolean(string(source.account, "").trim()));
  if (legacy) {
    if (typeof source.showTitle !== "boolean") draft.showTitle = true;
    draft.titleEdited = Boolean(draft.title);
    draft.coverTitle = draft.title;
    draft.legacyDecorations = true;
    draft.account = settings.accountName || "老卫工坊";
    draft.showAccount = true;
  }
  return draft;
}
export function restoreDefaults(draft: ArticleDraft, settings: PublisherSettings): ArticleDraft {
  return { ...draft, ...newDraft(settings), title: draft.title, titleEdited: draft.titleEdited,
    number: draft.number, coverTitle: draft.coverTitle, coverEdited: draft.coverEdited, coverPath: draft.coverPath,
    draftMediaId: draft.draftMediaId, draftAppId: draft.draftAppId, draftUpdatedAt: draft.draftUpdatedAt };
}
export function draftMediaIdForAccount(draft: ArticleDraft, appId: string | undefined): string {
  const target = (appId ?? "").trim();
  return target && draft.draftAppId === target ? draft.draftMediaId : "";
}
export function refreshTitle(draft: ArticleDraft, title: string): ArticleDraft {
  const next = { ...draft, title: draft.titleEdited ? draft.title : title };
  if (!draft.coverEdited) next.coverTitle = next.title;
  return next;
}
export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function string(value: unknown, fallback: string): string { return typeof value === "string" ? value : fallback; }
function bool(value: unknown, fallback: boolean): boolean { return typeof value === "boolean" ? value : fallback; }
function finite(value: unknown): number | null { return typeof value === "number" && Number.isFinite(value) ? value : null; }
function optimizationPreset(value: unknown): ImageOptimizationPreset {
  return value === "wechat-hd" || value === "compact" || value === "off" ? value : DEFAULT_SETTINGS.imageOptimization;
}
function workbenchTheme(value: unknown): WorkbenchTheme {
  return value === "graphite" ? "graphite" : DEFAULT_SETTINGS.workbenchTheme;
}

/** Serializes disk writes so rapid edits and settings changes cannot finish out of order. */
export class SaveQueue {
  private pending: Promise<void> = Promise.resolve();
  write(action: () => Promise<void>): Promise<void> {
    const task = this.pending.catch(() => {}).then(action);
    this.pending = task;
    return task;
  }
}
