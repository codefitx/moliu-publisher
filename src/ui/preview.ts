import { setIcon } from "obsidian";
import roboto from "./assets/roboto-latin.woff2";
import iphone from "./assets/iphone.webp";
import android from "./assets/android.webp";
import iosStatus from "./assets/ios-status.svg";
import androidStatus from "./assets/android-status.svg";
import androidNav from "./assets/android-nav.svg";
import { readingDocument, scaleHtmlFontSizes, type ReadingMetadata } from "./reading-document";
import { renderWechatCards, type CardPreviewData } from "./card-preview";
import { deviceGeometry, layoutPreview, type DeviceGeometry, type PreviewLayout, type PreviewMode } from "./preview-layout";
import { renderWechatDarkPreview } from "../core/preflight-measure";

export type { PreviewLayout, PreviewMode } from "./preview-layout";
export type PreviewColorScheme = "light" | "dark";
export type PreviewFontScale = 1 | 1.3;

export interface PreviewSurfaceCallbacks {
  onExpand?: () => void;
  onLayoutChange?: (layout: PreviewLayout) => void;
  onSyncScrollToggle?: () => void;
}

const devices: Record<"iphone" | "android", DeviceGeometry & { name: string; image: string }> = {
  iphone: { ...deviceGeometry.iphone, name: "iPhone", image: iphone },
  android: { ...deviceGeometry.android, name: "安卓 · Pixel", image: android },
};

const DISCLAIMER_TEXT = "标题区仅供模拟，不随正文复制 · 实际效果以微信预览为准";

export class PreviewSurface {
  readonly el: HTMLElement;
  readonly frame: HTMLIFrameElement;
  private stage: HTMLElement;
  private cardsStage: HTMLElement;
  private box: HTMLElement;
  private device: HTMLElement;
  private screen: HTMLElement;
  private bezel: HTMLImageElement;
  private status: HTMLImageElement;
  private navTitle: HTMLElement;
  private caption: HTMLElement;
  private readingButton: HTMLButtonElement;
  private deviceButton: HTMLButtonElement;
  private syncButton: HTMLButtonElement | null = null;
  private observer: ResizeObserver;
  private resizeFrame: number | null = null;
  private lastResizeKey = "";
  private mode: PreviewMode = "iphone";
  private colorScheme: PreviewColorScheme = "light";
  private fontScale: PreviewFontScale = 1;
  private syncScroll = true;
  private oneToOne = false;
  private layout: PreviewLayout = "device";
  private renderVersion = 0;
  private pendingScroll: number | null = null;

  constructor(
    parent: HTMLElement,
    onExpandOrOptions?: (() => void) | PreviewSurfaceCallbacks,
    onLayoutChange?: (layout: PreviewLayout) => void,
  ) {
    const callbacks: PreviewSurfaceCallbacks = typeof onExpandOrOptions === "function"
      ? { onExpand: onExpandOrOptions, onLayoutChange }
      : (onExpandOrOptions ?? { onLayoutChange });

    this.el = parent.createDiv({
      cls: "ml-preview-surface",
      attr: { "data-mode": this.mode, "data-color-scheme": this.colorScheme, "data-layout": this.layout },
    });
    const bar = this.el.createDiv({ cls: "ml-device-caption" });
    const layouts = bar.createDiv({ cls: "ml-preview-layouts", attr: { "aria-label": "手机查看方式" } });
    this.readingButton = layouts.createEl("button", { text: "阅读", attr: { type: "button", "aria-label": "阅读模式" } });
    this.deviceButton = layouts.createEl("button", { text: "整机", attr: { type: "button", "aria-label": "整机模式" } });
    this.readingButton.addEventListener("click", () => { this.setLayout("reading"); callbacks.onLayoutChange?.("reading"); });
    this.deviceButton.addEventListener("click", () => { this.setLayout("device"); callbacks.onLayoutChange?.("device"); });

    this.caption = bar.createSpan({ cls: "ml-device-meta" });

    const barActions = bar.createDiv({ cls: "ml-preview-bar-actions" });
    if (callbacks.onSyncScrollToggle) {
      this.syncButton = barActions.createEl("button", {
        cls: "ml-icon-button ml-sync-toggle",
        attr: { type: "button" },
      });
      this.syncButton.addEventListener("click", () => callbacks.onSyncScrollToggle?.());
      this.setSyncScroll(this.syncScroll);
    }
    if (callbacks.onExpand) {
      const expand = barActions.createEl("button", {
        text: "放大",
        cls: "ml-text-button ml-preview-expand",
        attr: { type: "button", "aria-label": "放大预览", title: "放大预览" },
      });
      expand.addEventListener("click", callbacks.onExpand);
    }
    const info = barActions.createSpan({
      cls: "ml-preview-info",
      attr: { "aria-label": "预览说明", title: DISCLAIMER_TEXT },
    });
    setIcon(info, "info");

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

    this.cardsStage = this.el.createDiv({ cls: "ml-cards-stage" });

    const Observer = (this.el.win as (Window & { ResizeObserver?: typeof ResizeObserver }) | undefined)?.ResizeObserver ?? ResizeObserver;
    this.observer = new Observer(() => this.scheduleResize()); this.observer.observe(this.stage);
    this.setMode(this.mode);
    this.setLayout(this.layout);
  }

  setColorScheme(scheme: PreviewColorScheme): void {
    this.colorScheme = scheme;
    this.el.dataset.colorScheme = scheme;
  }

  setFontScale(scale: PreviewFontScale): void {
    this.fontScale = scale;
    this.el.dataset.fontScale = String(scale);
  }

  setSyncScroll(enabled: boolean): void {
    this.syncScroll = enabled;
    if (!this.syncButton) return;
    const label = enabled ? "已开启编辑联动滚动（点击暂停）" : "已暂停编辑联动滚动（点击开启）";
    this.syncButton.setAttribute("aria-pressed", String(enabled));
    this.syncButton.setAttribute("aria-label", label);
    this.syncButton.title = label;
    setIcon(this.syncButton, "link-2");
  }

  setLayout(layout: PreviewLayout): void {
    this.layout = layout;
    this.el.dataset.layout = layout;
    this.readingButton.setAttribute("aria-pressed", String(layout === "reading"));
    this.deviceButton.setAttribute("aria-pressed", String(layout === "device"));
    this.resize();
  }

  setMode(mode: PreviewMode, oneToOne = false): void {
    this.mode = mode;
    this.oneToOne = oneToOne;
    this.el.dataset.mode = mode;
    this.stage.toggleClass("ml-one-to-one", oneToOne);
    if (mode === "cards") {
      this.renderVersion += 1;
      this.pendingScroll = null;
    }
    if (mode === "iphone" || mode === "android") {
      const d = devices[mode];
      this.bezel.src = d.image;
      this.status.src = mode === "iphone" ? iosStatus : androidStatus;
      this.el.setCssProps({
        "--device-width": `${d.width}px`,
        "--device-height": `${d.height}px`,
        "--screen-x": `${d.x}px`,
        "--screen-y": `${d.y}px`,
        "--screen-width": `${d.screenWidth}px`,
        "--screen-height": `${d.screenHeight}px`,
        "--safe-top": `${d.top}px`,
        "--safe-bottom": `${d.bottom}px`,
      });
    }
    this.resize();
  }

  renderCards(data: CardPreviewData): void {
    renderWechatCards(this.cardsStage, data);
  }

  getBodyHeadingOffsets(): { offsets: number[]; maxScrollTop: number } | null {
    const doc = this.frame.contentDocument;
    const win = this.frame.contentWindow;
    if (!doc || !win) return null;
    const root = doc.querySelector(".wechat-content > section");
    const headings = root
      ? Array.from(root.children).filter((el): el is HTMLElement => /^H[1-6]$/.test(el.tagName))
      : [];
    const offsets = headings.map((heading) => {
      const rect = heading.getBoundingClientRect();
      return Math.max(0, rect.top + (win.scrollY || 0));
    });
    const maxScrollTop = Math.max(0, (doc.documentElement?.scrollHeight || 0) - (win.innerHeight || 0));
    return { offsets, maxScrollTop };
  }

  scrollTo(scrollTop: number): void {
    const target = Math.max(0, scrollTop);
    if (this.pendingScroll !== null) {
      this.pendingScroll = target;
      return;
    }
    this.frame.contentWindow?.scrollTo({ top: target, behavior: "auto" });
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
    if (this.mode === "web" || this.mode === "cards") {
      if (this.lastResizeKey === this.mode) return;
      this.lastResizeKey = this.mode;
      this.box.removeAttribute("style");
      this.device.removeAttribute("style");
      if (this.mode === "web") {
        this.caption.setText("桌面微信 · 677px");
        this.caption.title = "桌面微信正文参考宽度 677px";
      }
      return;
    }
    const stageWidth = this.stage.clientWidth;
    const stageHeight = this.stage.clientHeight;
    if (stageWidth <= 0 || stageHeight <= 0) return;
    const key = `${this.mode}:${this.layout}:${this.oneToOne}:${stageWidth}x${stageHeight}`;
    if (key === this.lastResizeKey) return;
    this.lastResizeKey = key;
    const d = devices[this.mode];
    const { scale, box, frame, transform } = layoutPreview(d, stageWidth, stageHeight, this.layout, this.oneToOne);
    this.box.setCssProps({ width: `${box[0]}px`, height: `${box[1]}px` });
    this.device.setCssProps({ width: `${frame[0]}px`, height: `${frame[1]}px`, transform });
    const pct = Math.round(scale * 100);
    this.caption.setText(this.layout === "reading" ? `${d.screenWidth}px · ${pct}%` : `${d.screenWidth}×${d.screenHeight} · ${pct}%`);
    this.caption.title = `${d.name} · ${d.screenWidth} × ${d.screenHeight} · ${pct}%`;
  }

  clear(): void {
    this.renderVersion++;
    this.pendingScroll = null;
    this.frame.srcdoc = "";
    this.cardsStage.empty();
  }

  render(html: string, bodyStyle: string, metadata: ReadingMetadata, preserveScroll = true, onReady?: () => void): void {
    this.navTitle.setText(metadata.account || "文章");
    const scrollTop = preserveScroll ? (this.pendingScroll ?? this.frame.contentWindow?.scrollY ?? 0) : 0;
    this.pendingScroll = scrollTop;
    const version = ++this.renderVersion;
    const apply = (srcdoc: string) => {
      this.frame.addEventListener("load", () => {
        if (version !== this.renderVersion) return;
        const target = this.pendingScroll ?? scrollTop;
        this.pendingScroll = null;
        this.frame.contentWindow?.scrollTo(0, target);
        onReady?.();
      }, { once: true });
      this.frame.srcdoc = srcdoc;
    };
    const scaledHtml = this.fontScale !== 1 ? scaleHtmlFontSizes(html, this.fontScale) : html;
    const foldHeight = (this.mode === "iphone" || this.mode === "android") && this.layout === "reading"
      ? devices[this.mode].screenHeight - devices[this.mode].top - (this.mode === "android" ? 48 : 44) - devices[this.mode].bottom
      : undefined;
    // This sandbox never runs scripts; body HTML is escaped/parsed by our Markdown renderer.
    const androidFont = this.mode === "android" ? `@font-face{font-family:MoliuRoboto;src:url('${roboto}') format('woff2');font-weight:100 900}body,.wechat-content>section,body>section{font-family:MoliuRoboto,'Noto Sans SC','PingFang SC',sans-serif!important}` : "";
    // A phone shows no persistent scrollbar; the web preview keeps a thin one.
    const scrollbar = this.mode === "web" ? "thin" : "none";
    const docOptions = { fontScale: this.fontScale, foldHeight };
    if (this.colorScheme === "dark") {
      void renderWechatDarkPreview(scaledHtml, bodyStyle).then((converted) => {
        if (version !== this.renderVersion) return;
        apply(readingDocument(converted?.html ?? scaledHtml, bodyStyle, metadata, androidFont, scrollbar, { ...docOptions, dark: true, darkCss: converted?.css ?? "" }));
      });
      return;
    }
    apply(readingDocument(scaledHtml, bodyStyle, metadata, androidFont, scrollbar, docOptions));
  }

  destroy(): void {
    if (this.resizeFrame !== null) {
      (this.el.win as Window | undefined)?.cancelAnimationFrame?.(this.resizeFrame);
      this.resizeFrame = null;
    }
    this.observer.disconnect();
    this.renderVersion++;
    this.pendingScroll = null;
  }
}
