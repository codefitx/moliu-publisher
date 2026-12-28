import { Notice, requestUrl, type App, type TFile } from "obsidian";
import type EditorialPublisherPlugin from "../main";
import type { ArticleDraft, PreparedArticle } from "../types";
import { draftMediaIdForAccount } from "../core/drafts";
import { imageMime } from "../core/media";
import { getPublisherTheme } from "../themes";
import { normalizeWechatApiBaseUrl, wechatApiHostLabel, WechatApiError } from "../core/wechat-api";
import { compareDraftReadback, prepareDraft, remoteImageHosts, savePreparedDraft, uploadDraftCover } from "../core/wechat-draft";
import { fetchRemoteImage } from "../core/wechat-remote-image";
import type { DraftSummary } from "./draft-confirm-modal";

export interface DraftJob {
  article: PreparedArticle;
  file: TFile;
  draft: ArticleDraft;
  coverFile: TFile;
  appId: string;
  secret: string;
  apiBaseUrl?: string;
  proxyToken?: string;
}

export interface DraftSaveOptions {
  app: App;
  plugin: EditorialPublisherPlugin;
  job: DraftJob;
  createNew: boolean;
  isCurrentFile: () => boolean;
  getCurrentDraft: () => ArticleDraft;
  onUpdateCurrentDraft: (merged: ArticleDraft) => void;
  onDraftPersistResult?: (saved: boolean) => void;
  saveArticleDraft?: (path: string, draft: ArticleDraft) => Promise<void>;
}

export function formatDraftError(error: unknown): string {
  if (error instanceof WechatApiError && error.unknownResult) {
    return `草稿结果未知：${error.message}。请求可能已到达微信，请先到后台检查，不要直接重复新建。`;
  }
  if (error instanceof WechatApiError) return `草稿未保存：${error.message}`;
  return `草稿未保存：${error instanceof Error ? error.message : String(error)}`;
}

export function buildDraftSummary(job: { article: PreparedArticle; draft: ArticleDraft; coverFile: TFile; appId: string; accountId: string; apiBaseUrl?: string }): DraftSummary {
  const { article, draft, coverFile, appId, accountId, apiBaseUrl } = job;
  const remoteHosts = remoteImageHosts(article.images);
  let apiHost: string | undefined;
  try {
    if (normalizeWechatApiBaseUrl(apiBaseUrl)) apiHost = wechatApiHostLabel(apiBaseUrl);
  } catch {
    apiHost = wechatApiHostLabel(apiBaseUrl);
  }
  return {
    title: (draft.title || article.title).trim(),
    appId,
    accountId: accountId.trim(),
    ...(apiHost ? { apiHost } : {}),
    imageCount: article.images.length,
    // The user should see which sites will be contacted before confirming.
    remote: remoteHosts.length
      ? { hosts: remoteHosts, count: article.images.filter((image) => image.kind === "remote" && !image.issue).length }
      : undefined,
    coverName: coverFile.basename,
    update: Boolean(draftMediaIdForAccount(draft, appId)),
  };
}

export async function executeDraftSave(options: DraftSaveOptions): Promise<void> {
  const { app, plugin, job, createNew, isCurrentFile, getCurrentDraft, onUpdateCurrentDraft } = options;
  const { article, file, draft, coverFile, appId, secret, apiBaseUrl, proxyToken } = job;
  const notice = new Notice("正在准备草稿…", 0);
  const progress = (message: string) => notice.setMessage(message);
  try {
    const coverBytes = await app.vault.readBinary(coverFile);
    const coverMime = imageMime(coverFile.path) || "";
    if (!coverMime) throw new Error("封面格式不支持，请使用 PNG、JPEG 或 WebP。");
    const client = plugin.getWechatClient(appId, secret, apiBaseUrl, proxyToken);
    const prepared = await prepareDraft({
      title: draft.title || article.title,
      author: draft.author,
      html: article.html,
      plainText: article.plainText,
      bodyPlainText: article.bodyPlainText,
      images: article.images,
      imageMatte: getPublisherTheme(draft.theme).imageMatte,
      coverBytes,
      coverMime,
      client,
      cachedCoverMediaId: (hash) => plugin.getWechatCoverMediaId(appId, hash),
      fetchRemoteImage: (url) => fetchRemoteImage(url, (request) => requestUrl(request)),
      imageOptimization: plugin.settings?.imageOptimization,
      onProgress: progress,
    });
    if (!prepared.coverReused && prepared.coverHash && prepared.coverMediaId) {
      plugin.cacheWechatCoverMedia(appId, prepared.coverHash, prepared.coverMediaId);
      await plugin.persist().catch(() => undefined);
    }
    progress("正在写入草稿箱…");
    const saved = await savePreparedDraft({
      client,
      mediaId: draftMediaIdForAccount(draft, appId),
      createNew,
      prepared,
      refreshCover: async () => {
        const refreshed = await uploadDraftCover({ coverBytes, coverMime, client, imageOptimization: plugin.settings?.imageOptimization, onProgress: progress });
        if (refreshed.hash && refreshed.mediaId) {
          plugin.cacheWechatCoverMedia(appId, refreshed.hash, refreshed.mediaId);
          await plugin.persist().catch(() => undefined);
        }
        return refreshed;
      },
      onProgress: progress,
    });
    const { mediaId, created } = saved;
    let readbackNote = "已核对标题和封面";
    try {
      const remote = await client.getDraft(mediaId);
      const mismatch: string[] = [];
      if (remote.title !== saved.prepared.article.title || remote.thumbMediaId !== saved.prepared.coverMediaId) {
        mismatch.push("微信返回的标题或封面与本次提交不一致");
      }
      const hasRemoteContent = typeof remote.content === "string" && Boolean(remote.content.trim());
      if (hasRemoteContent) {
        const readback = compareDraftReadback(saved.prepared.article.content, remote.content!);
        mismatch.push(...readback.issues);
      }
      if (mismatch.length) {
        readbackNote = `${mismatch.slice(0, 3).join("；")}，请到后台核对`;
      } else if (hasRemoteContent) {
        readbackNote = "已核对标题、封面与正文结构一致";
      }
    } catch (error) {
      readbackNote = `保存后核对失败：${error instanceof Error ? error.message : String(error)}`;
    }
    plugin.cacheWechatCoverMedia(appId, saved.prepared.coverHash, saved.prepared.coverMediaId);
    const fileExists = Boolean(app.vault.getFileByPath(file.path));
    const imageNotes = [
      saved.prepared.remoteImages ? `${saved.prepared.remoteImages} 张外链已转存` : "",
      saved.prepared.transformedImages ? `${saved.prepared.transformedImages} 张图片已转换或压缩，请检查效果` : "",
    ].filter(Boolean).join("；");
    if (!fileExists) {
      await plugin.persist().catch(() => undefined);
      notice.hide();
      new Notice(`草稿已${created ? "保存" : "更新"}，但本地笔记已删除，未回写本地记录。${imageNotes ? `${imageNotes}。` : ""}${readbackNote}。请到公众号后台确认。`, 12000);
      return;
    }
    const current = isCurrentFile() ? getCurrentDraft() : plugin.drafts[file.path];
    const merged: ArticleDraft = { ...(current || draft), draftMediaId: mediaId, draftAppId: appId, draftUpdatedAt: Date.now() };
    if (isCurrentFile()) onUpdateCurrentDraft(merged);
    notice.hide();
    let savedLocally = true;
    const saveDraftRecord = options.saveArticleDraft ?? ((path: string, next: ArticleDraft) => plugin.saveArticleDraft(path, next));
    try { await saveDraftRecord(file.path, merged); }
    catch { savedLocally = false; }
    if (isCurrentFile()) options.onDraftPersistResult?.(savedLocally);
    new Notice(savedLocally
      ? `草稿已${created ? "保存" : "更新"}${isCurrentFile() ? "" : `到「${file.basename}」`}。${imageNotes ? `${imageNotes}。` : ""}${readbackNote}。请到公众号后台检查正文，再保存重开、生成预览二维码；尚未群发。`
      : "草稿已在微信创建，但本地记录 media_id 失败；请先到后台确认，避免重复创建。", 12000);
  } catch (error) {
    notice.hide();
    new Notice(formatDraftError(error), 12000);
  }
}
