import type { App } from "obsidian";
import type { ArticleInput, PreparedArticle, PublisherSettings } from "../types";
import { prepareAssets } from "./assets";
import { extractTitle, hasTitleHeading, renderDocumentOutput, stripTitle } from "./markdown";
import { getPublisherTheme } from "../themes";

// Keep only the active view's result. A path/content cache misses attachment edits
// and retains large base64 images for every historical revision.
export async function prepareArticle(app: App, settings: PublisherSettings, { file, content }: ArticleInput, options: { render?: boolean } = {}): Promise<PreparedArticle> {
  const title = extractTitle(content, file.basename);
  const hasSourceTitle = hasTitleHeading(content);
  const prepared = await prepareAssets(app, file, stripTitle(content), { imageOptimization: settings.imageOptimization });
  const body = prepared.content;
  const imageWidths: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const image of prepared.images) {
    if (image.dataUrl && image.width && Number.isFinite(image.width) && image.width > 0) {
      imageWidths[image.dataUrl] = image.width;
    }
  }
  const rendered = options.render === false
    ? null
    : renderDocumentOutput(body, title, settings.accountName, settings.authorName, settings.defaultLabel, "", getPublisherTheme(settings.theme).styles, { ...settings, legacyDecorations: false, sourceHasTitle: hasSourceTitle }, prepared.imageSources, imageWidths);
  return {
    title,
    hasSourceTitle,
    markdown: body,
    html: rendered?.html ?? "",
    plainText: rendered?.plainText ?? "",
    bodyPlainText: rendered?.bodyPlainText ?? "",
    assets: prepared.assets,
    images: prepared.images,
    imageSources: prepared.imageSources,
  };
}
