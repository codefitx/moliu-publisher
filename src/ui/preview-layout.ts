export type PreviewMode = "web" | "iphone" | "android" | "cards";
export type PreviewLayout = "reading" | "device";

export interface DeviceGeometry {
  /** The bezel image, in CSS pixels. */
  width: number;
  height: number;
  /** The part of the bezel image that is not transparent. */
  body: [x: number, y: number, width: number, height: number];
  /** Where the screen sits inside the bezel image. */
  x: number;
  y: number;
  screenWidth: number;
  screenHeight: number;
  top: number;
  bottom: number;
}

const STAGE_SLACK = 16;

/** Geometry of the simulated phones. Body bounds are the opaque pixels of each bezel image. */
export const deviceGeometry: Record<"iphone" | "android", DeviceGeometry> = {
  // 1533 x 2904 image, drawn at 3x.
  iphone: { width: 511, height: 968, body: [39.33, 41, 431.67, 886], x: 59, y: 58, screenWidth: 393, screenHeight: 852, top: 54, bottom: 34 },
  // 1132 x 2044 image, drawn at 2x.
  android: { width: 566, height: 1022, body: [50, 16, 470, 990], x: 70, y: 35, screenWidth: 427, screenHeight: 952, top: 64, bottom: 48 },
};

/**
 * Fits a device into the stage. Reading mode is limited by its width only; device
 * mode is sized by the visible body of the bezel, so its transparent margin does not
 * spend stage space. The frame is shifted to crop that margin.
 */
export function layoutPreview(device: DeviceGeometry, stageWidth: number, stageHeight: number, layout: PreviewLayout, oneToOne: boolean) {
  const reading = layout === "reading";
  const [bodyX, bodyY, bodyWidth, bodyHeight] = device.body;
  const width = reading ? device.screenWidth : bodyWidth;
  const scale = oneToOne ? 1 : Math.max(.1, Math.min(1, (stageWidth - STAGE_SLACK) / width, reading ? 1 : (stageHeight - STAGE_SLACK) / bodyHeight));
  const height = reading ? Math.max(1, stageHeight - STAGE_SLACK) / scale : bodyHeight;
  return {
    scale,
    box: [width * scale, height * scale] as const,
    frame: [reading ? width : device.width, reading ? height : device.height] as const,
    transform: reading ? `scale(${scale})` : `translate(${-bodyX * scale}px, ${-bodyY * scale}px) scale(${scale})`,
  };
}
