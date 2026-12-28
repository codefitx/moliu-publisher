import type { TFile } from "obsidian";

export interface WechatCoverMediaRecord {
  mediaId: string;
  uploadedAt: number;
  /** Last successful save that reused the record; drives cache eviction. */
  usedAt: number;
}

export type ImageOptimizationPreset = "wechat-hd" | "compact" | "off";
export type WorkbenchTheme = "ink" | "graphite";

export interface PublisherSettings {
  accountName: string;
  authorName: string;
  defaultLabel: string;
  theme: string;
  workbenchTheme: WorkbenchTheme;
  showTitle: boolean;
  footerEnabled: boolean;
  footerText: string;
  imageOptimization: ImageOptimizationPreset;
  wechatAppId: string;
  wechatAccountId: string;
  wechatApiBaseUrl: string;
  wechatCoverMedia: Record<string, WechatCoverMediaRecord>;
}

export interface CoverSpec {
  title: string;
  label: string;
  number: string;
  accountName?: string;
  legacyDecorations?: boolean;
}

export interface ArticleInput {
  file: TFile;
  content: string;
}

export interface PreparedArticle {
  title: string;
  hasSourceTitle: boolean;
  markdown: string;
  html: string;
  plainText: string;
  bodyPlainText?: string;
  assets: string[];
  images: ArticleImage[];
  imageSources: Record<string, string>;
}

export interface ArticleImage {
  number: number;
  label: string;
  source: string;
  kind: "local" | "embedded" | "remote" | "wechat" | "temporary";
  dataUrl?: string;
  issue?: string;
  wiki?: boolean;
  wikiTarget?: string;
  originalBytes?: number;
  optimizedBytes?: number;
  width?: number;
  height?: number;
  originalWidth?: number;
  originalHeight?: number;
  optimized?: boolean;
}

export const DEFAULT_SETTINGS: PublisherSettings = {
  accountName: "",
  authorName: "",
  defaultLabel: "",
  theme: "editorial",
  workbenchTheme: "ink",
  showTitle: false,
  footerEnabled: false,
  footerText: "",
  imageOptimization: "wechat-hd",
  wechatAppId: "",
  wechatAccountId: "",
  wechatApiBaseUrl: "",
  wechatCoverMedia: {},
};

export interface ArticleDraft {
  title: string;
  titleEdited: boolean;
  author: string;
  account: string;
  label: string;
  number: string;
  theme: string;
  showTitle: boolean;
  showAccount: boolean;
  bodySignature: string;
  footerEnabled: boolean;
  footerText: string;
  coverTitle: string;
  coverEdited: boolean;
  coverPath: string | null;
  legacyDecorations: boolean;
  draftMediaId: string;
  draftAppId: string;
  draftUpdatedAt: number;
}
