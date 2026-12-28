import type { ImageOptimizationPreset } from "../types";
import { optimizeImage } from "./image-optimize";

export interface NormalizedWechatImage {
  bytes: Uint8Array;
  mime: string;
  transformed: boolean;
  width?: number;
}

export const WECHAT_IMAGE_LIMIT = 1024 * 1024;
export const WECHAT_COVER_LIMIT = 10 * 1024 * 1024;

export async function normalizeWechatImage(
  bytes: Uint8Array,
  mime: string,
  limit = WECHAT_IMAGE_LIMIT,
  preset: ImageOptimizationPreset = "off",
  matteColor?: string,
): Promise<NormalizedWechatImage> {
  const result = await optimizeImage(bytes, mime, {
    preset,
    maxBytes: limit,
    maxWidth: limit === WECHAT_COVER_LIMIT ? 1800 : undefined,
    allowAnimatedGif: false,
    forceWechatFormat: true,
    matteColor,
  });
  return {
    bytes: result.bytes,
    mime: result.mime,
    transformed: result.transformed,
    ...(result.width ? { width: result.width } : {}),
  };
}
