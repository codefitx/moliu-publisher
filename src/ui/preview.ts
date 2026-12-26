import { setIcon } from "obsidian";
import roboto from "./assets/roboto-latin.woff2";
import iphone from "./assets/iphone.webp";
import android from "./assets/android.webp";
import iosStatus from "./assets/ios-status.svg";
import androidStatus from "./assets/android-status.svg";
import androidNav from "./assets/android-nav.svg";
import { readingDocument, type ReadingMetadata } from "./reading-document";
import { deviceGeometry, layoutPreview, type DeviceGeometry, type PreviewLayout, type PreviewMode } from "./preview-layout";

export type { PreviewLayout, PreviewMode } from "./preview-layout";
const devices: Record<Exclude<PreviewMode, "web">, DeviceGeometry & { name: string; image: string }> = {
  iphone: { ...deviceGeometry.iphone, name: "iPhone", image: iphone },
  android: { ...deviceGeometry.android, name: "安卓 · Pixel", image: android },
};

export class PreviewSurface {
  readonly el: HTMLElement;
  readonly frame: HTMLIFrameElement;
  private stage: HTMLElement;
  private box: HTMLElement;
  private device: HTMLElement;
  private screen: HTMLElement;
  private bezel: HTMLImageElement;
  private status: HTMLImageElement;
  private navTitle: HTMLElement;
  private caption: HTMLElement;
  private readingButton: HTMLButtonElement;
  private deviceButton: HTMLButtonElement;
  private observer: ResizeObserver;
  private resizeFrame: number | null = null;
  private lastResizeKey = "";
  private mode: PreviewMode = "web";
  private oneToOne = false;
  private layout: PreviewLayout = "reading";
  private renderVersion = 0;
  private pendingScroll: number | null = null;
  constructor(parent: HTMLElement, onExpand?: () => void, onLayoutChange?: (layout: PreviewLayout) => void) {
    this.el = parent.createDiv({ cls: "ml-preview-surface", attr: { "data-mode": "web" } });
    const bar = this.el.createDiv({ cls: "ml-device-caption" });
    this.caption = bar.createSpan();
    const layouts = bar.createDiv({ cls: "ml-preview-layouts", attr: { "aria-label": "手机查看方式" } });
    this.readingButton = layouts.createEl("button", { text: "阅读", attr: { type: "button", "aria-label": "阅读模式" } });
    this.deviceButton = layouts.createEl("button", { text: "整机", attr: { type: "button", "aria-label": "整机模式" } });
    this.readingButton.addEventListener("click", () => { this.setLayout("reading"); onLayoutChange?.("reading"); });
    this.deviceButton.addEventListener("click", () => { this.setLayout("device"); onLayoutChange?.("device"); });
    if (onExpand) { const expand = bar.createEl("button", { text: "放大预览", cls: "ml-text-button" }); expand.addEventListener("click", onExpand); }
    this.stage = this.el.createDiv({ cls: "ml-device-stage" });
    this.box = this.stage.createDiv({ cls: "ml-scale-box" });
    this.device = this.box.createDiv({ cls: "ml-device-frame" });
    this.bezel = this.device.createEl("img", { cls: "ml-bezel", attr: { alt: "", "aria-hidden": "true" } });
    this.screen = this.device.createDiv({ cls: "ml-device-screen" });
    const status = this.screen.createDiv({ cls: "ml-phone-status", attr: { "aria-hidden": "true" } });
    status.createSpan({ text: "9:41" }); this.status = status.createEl("img", { attr: { alt: "" } });
    const nav = this.screen.createDiv({ cls: "ml-phone-nav", attr: { "aria-hidden": "true" } });
    setIcon(nav.createSpan(), "chevron-left"); this.navTitle = nav.createSpan(); setIcon(nav.createSpan(), "ellipsis");
    this.frame = this.screen.createEl("iframe", { cls: "ml-preview", attr: { title: "公众号文章预览", sandbox: "allow-same-origin" } });
    const bottom = this.screen.createDiv({ cls: "ml-phone-bottom", attr: { "aria-hidden": "true" } });
    bottom.createSpan({ cls: "ml-home-indicator" }); bottom.createEl("img", { attr: { src: androidNav, alt: "" } });
    this.screen.createSpan({ cls: "ml-device-camera", attr: { "aria-hidden": "true" } });
    this.el.createDiv({ text: "标题区仅供模拟，不随正文复制 · 实际效果以微信预览为准", cls: "ml-device-disclaimer" });
    const Observer = (this.el.win as (Window & { ResizeObserver?: typeof ResizeObserver }) | undefined)?.ResizeObserver ?? ResizeObserver;
    this.observer = new Observer(() => this.scheduleResize()); this.observer.observe(this.stage);
    this.setLayout("reading");
  }
  setLayout(layout: PreviewLayout): void {
    this.layout = layout; this.el.dataset.layout = layout;
    this.readingButton.setAttribute("aria-pressed", String(layout === "reading"));
    this.deviceButton.setAttribute("aria-pressed", String(layout === "device"));
    this.resize();
  }
  setMode(mode: PreviewMode, oneToOne = false): void {
    this.mode = mode; this.oneToOne = oneToOne; this.el.dataset.mode = mode;
    this.stage.toggleClass("ml-one-to-one", oneToOne);
    if (mode !== "web") {
      const d = devices[mode]; this.bezel.src = d.image; this.status.src = mode === "iphone" ? iosStatus : androidStatus;
      this.el.setCssProps({ "--device-width": `${d.width}px`, "--device-height": `${d.height}px`, "--screen-x": `${d.x}px`, "--screen-y": `${d.y}px`, "--screen-width": `${d.screenWidth}px`, "--screen-height": `${d.screenHeight}px`, "--safe-top": `${d.top}px`, "--safe-bottom": `${d.bottom}px` });
    }
    this.resize();
  }
  private scheduleResize(): void {
    if (this.resizeFrame !== null) return;
    const win = this.el.win as Window | undefined;
    if (typeof win?.requestAnimationFrame === "function") {
      this.resizeFrame = win.requestAnimationFrame(() => {
        this.resizeFrame = null;
        this.resize();
      });
    } else {
      this.resize();
    }
  }
  private resize(): void {
    if (this.mode === "web") {
      if (this.lastResizeKey === "web") return;
      this.lastResizeKey = "web";
      this.box.removeAttribute("style"); this.device.removeAttribute("style"); return;
    }
    const stageWidth = this.stage.clientWidth, stageHeight = this.stage.clientHeight;
    if (stageWidth <= 0 || stageHeight <= 0) return;
    const key = `${this.mode}:${this.layout}:${this.oneToOne}:${stageWidth}x${stageHeight}`;
    if (key === this.lastResizeKey) return;
    this.lastResizeKey = key;
    const d = devices[this.mode];
    const { scale, box, frame, transform } = layoutPreview(d, stageWidth, stageHeight, this.layout, this.oneToOne);
    this.box.setCssProps({ width: `${box[0]}px`, height: `${box[1]}px` });
    this.device.setCssProps({ width: `${frame[0]}px`, height: `${frame[1]}px`, transform });
    this.caption.setText(`${d.name} · ${this.layout === "reading" ? `${d.screenWidth}px 宽` : `${d.screenWidth} × ${d.screenHeight}`} · ${Math.round(scale * 100)}%`);
  }
  clear(): void {
    this.renderVersion++;
    this.pendingScroll = null;
    this.frame.srcdoc = "";
  }
  render(html: string, bodyStyle: string, metadata: ReadingMetadata, preserveScroll = true): void {
    this.navTitle.setText(metadata.account || "文章");
    const scrollTop = preserveScroll ? (this.pendingScroll ?? this.frame.contentWindow?.scrollY ?? 0) : 0;
    this.pendingScroll = scrollTop;
    const version = ++this.renderVersion;
    this.frame.addEventListener("load", () => {
      if (version !== this.renderVersion) return;
      this.pendingScroll = null;
      this.frame.contentWindow?.scrollTo(0, scrollTop);
    }, { once: true });
    // This sandbox never runs scripts; body HTML is escaped/parsed by our Markdown renderer.
    const androidFont = this.mode === "android" ? `@font-face{font-family:MoliuRoboto;src:url('${roboto}') format('woff2');font-weight:100 900}body,body>section{font-family:MoliuRoboto,'Noto Sans SC','PingFang SC',sans-serif!important}` : "";
    // A phone shows no persistent scrollbar; the web preview keeps a thin one.
    this.frame.srcdoc = readingDocument(html, bodyStyle, metadata, androidFont, this.mode === "web" ? "thin" : "none");
  }
  destroy(): void {
    if (this.resizeFrame !== null) {
      (this.el.win as Window | undefined)?.cancelAnimationFrame?.(this.resizeFrame);
      this.resizeFrame = null;
    }
    this.observer.disconnect(); this.renderVersion++; this.pendingScroll = null;
  }
}
