import type { ConfigOption } from "mp-darkmode";
import { composite, contrastRatio, formatRatio, parseCssColor, type Rgb } from "./contrast";
import type { PreflightIssue } from "./preflight";

const MEASURE_WIDTHS = [320, 393, 427, 677];
const HOST_STYLE = "position:fixed;left:-10000px;top:0;opacity:0;pointer-events:none;z-index:-1;contain:layout style;";
const DARK_WIDTH = 393;

interface DarkmodeApi {
  run: (nodes: HTMLElement[], options?: ConfigOption, container?: HTMLElement) => void;
  reset?: (nodes: HTMLElement[]) => void;
}

interface ContrastFailure {
  text: string;
  ratio: number;
  required: number;
}

let darkmodePromise: Promise<DarkmodeApi | null> | null = null;
let measurementQueue: Promise<void> = Promise.resolve();

/** Measures real layout and official dark-mode contrast without touching the preview. */
export function measurePreflight(html: string, bodyStyle: string): Promise<PreflightIssue[]> {
  // The official algorithm keeps module-level state and injects one stylesheet.
  // Serialize runs so a newer article cannot race an older cleanup.
  const task = measurementQueue.then(() => measurePreflightNow(html, bodyStyle));
  measurementQueue = task.then(() => undefined, () => undefined);
  return task;
}

async function measurePreflightNow(html: string, bodyStyle: string): Promise<PreflightIssue[]> {
  if (typeof document === "undefined" || !document.body) return [];
  const issues: PreflightIssue[] = [];
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.setAttribute("inert", "");
  host.style.cssText = HOST_STYLE;
  const wrapper = createArticle(html, bodyStyle);
  host.append(wrapper);
  document.body.append(host);
  try {
    await waitForDataImages(wrapper);
    for (const width of MEASURE_WIDTHS) {
      host.style.width = `${width}px`;
      await nextFrame();
      issues.push(...checkWidth(articleRoot(wrapper), width));
    }
    issues.push(...await checkDark(host));
  } finally {
    host.remove();
  }
  return issues;
}

async function waitForDataImages(container: HTMLElement, timeoutMs = 500): Promise<void> {
  const pending = [...container.querySelectorAll<HTMLImageElement>("img")]
    .filter((image) => /^data:image\//i.test(image.getAttribute("src") ?? "") && !image.complete && typeof image.decode === "function");
  if (!pending.length) return;
  let timer: number | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = window.setTimeout(resolve, timeoutMs);
  });
  try {
    await Promise.race([
      Promise.allSettled(pending.map((image) => image.decode())).then(() => undefined),
      timeout,
    ]);
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
  }
}

function articleRoot(wrapper: HTMLElement): HTMLElement {
  const child = wrapper.firstElementChild;
  return child instanceof HTMLElement ? child : wrapper;
}

function createArticle(html: string, bodyStyle: string): HTMLElement {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const wrapper = document.createElement("div");
  wrapper.style.cssText = `width:100%;box-sizing:border-box;${bodyStyle};padding:0 20px;`;
  wrapper.append(...Array.from(parsed.body.childNodes));
  return wrapper;
}

function checkWidth(root: HTMLElement, width: number): PreflightIssue[] {
  const rect = root.getBoundingClientRect();
  const style = getComputedStyle(root);
  const paddingRight = Number.parseFloat(style.paddingRight) || 0;
  const contentWidth = Math.max(0, root.clientWidth - (Number.parseFloat(style.paddingLeft) || 0) - paddingRight);
  const contentRight = rect.right - paddingRight;
  const tables = [...root.querySelectorAll<HTMLElement>("table")].filter((table) => table.getBoundingClientRect().right > contentRight + 0.5);
  const codeBlocks = [...root.querySelectorAll<HTMLElement>("pre, [data-moliu-code]")].filter((block) => block.scrollWidth > block.clientWidth + 1);
  const images = [...root.querySelectorAll<HTMLImageElement>("img")].filter((image) => image.naturalWidth > 0 && image.getBoundingClientRect().width > contentWidth + 0.5);
  const bodyOverflow = root.scrollWidth > root.clientWidth + 1;
  if (!bodyOverflow && !tables.length && !codeBlocks.length && !images.length) return [];
  const parts = [
    tables.length ? `表格 ${tables.length} 处` : "",
    codeBlocks.length ? `代码 ${codeBlocks.length} 处` : "",
    images.length ? `图片 ${images.length} 处` : "",
  ].filter(Boolean);
  const hasContentOverflow = Boolean(tables.length || codeBlocks.length || images.length);
  return [{
    id: `layout:overflow:${width}`,
    group: "width",
    severity: hasContentOverflow ? "error" : "warn",
    title: `正文在 ${width}px 下横向溢出`,
    detail: parts.length ? `${parts.join("，")}超出正文宽度。` : "正文整体超出可视宽度，请在手机上检查表格、代码和长链接。",
  }];
}

async function checkDark(host: HTMLElement): Promise<PreflightIssue[]> {
  const api = await loadDarkmode();
  if (!api) {
    return [{
      id: "dark:unavailable",
      group: "dark",
      severity: "info",
      title: "深色检查未运行",
      detail: "官方深色算法没有加载成功；本次只完成了结构、宽度和图片检查。",
    }];
  }
  host.style.width = `${DARK_WIDTH}px`;
  const root = document.documentElement;
  const body = document.body;
  const rootAttributes = snapshotAttributes(root);
  const bodyAttributes = snapshotAttributes(body);
  const previousStyles = new Set(document.querySelectorAll("style"));
  const nodes = [...host.querySelectorAll<HTMLElement>("*")];
  const errors: string[] = [];
  try {
    const options: ConfigOption = {
      mode: "dark",
      needJudgeFirstPage: false,
      defaultDarkTextColor: "#989898",
      container: host,
      error: (error) => { errors.push(String(error)); },
    };
    // The official algorithm emits a scoped stylesheet. Keep it only for the
    // measurement, then remove it so Obsidian's own theme is untouched.
    api.run(nodes, options, host);
    const failures = collectContrast(host);
    if (!failures.length && !errors.length) return [];
    const issues: PreflightIssue[] = failures.slice(0, 4).map((failure, index) => ({
      id: `dark:contrast:${index}`,
      group: "dark",
      severity: failure.ratio < 3 ? "error" : "warn",
      title: `深色模式对比度 ${formatRatio(failure.ratio)}`,
      detail: `「${failure.text}」低于 ${failure.required}:1；微信深色算法转换后可能看不清。`,
      text: failure.text,
    }));
    if (failures.length > 4) {
      issues.push({ id: "dark:more", group: "dark", severity: "info", title: `还有 ${failures.length - 4} 处低对比度文字`, detail: "建议调整主题色或正文背景后重新检查。" });
    }
    if (errors.length) {
      issues.push({ id: "dark:error", group: "dark", severity: "info", title: "深色检查有未处理项", detail: errors.slice(0, 2).join("；") });
    }
    return issues;
  } finally {
    // Reset the algorithm's state as well as its classes and stylesheet so the
    // next article can be converted from light mode again.
    try { api.reset?.(nodes); } catch { /* cleanup must not mask a result */ }
    for (const style of document.querySelectorAll("style")) {
      // The algorithm names its generated stylesheet; leave other plugins'
      // styles alone if they appear at the same time.
      if (!previousStyles.has(style) && style.id.startsWith("js_darkmode_style__")) style.remove();
    }
    restoreAttributes(root, rootAttributes);
    restoreAttributes(body, bodyAttributes);
  }
}

function snapshotAttributes(element: Element): Map<string, string> {
  return new Map([...element.attributes].map((attribute) => [attribute.name, attribute.value]));
}

function restoreAttributes(element: Element, snapshot: Map<string, string>): void {
  for (const attribute of [...element.attributes]) {
    if (!snapshot.has(attribute.name)) element.removeAttribute(attribute.name);
  }
  for (const [name, value] of snapshot) {
    if (element.getAttribute(name) !== value) element.setAttribute(name, value);
  }
}

function collectContrast(container: HTMLElement): ContrastFailure[] {
  const failures: ContrastFailure[] = [];
  const seen = new Set<string>();
  const walker = container.ownerDocument.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    if (!text) continue;
    const element = node.parentElement;
    if (!element) continue;
    const style = element.ownerDocument.defaultView?.getComputedStyle(element);
    if (!style || style.display === "none" || style.visibility === "hidden") continue;
    const foreground = parseCssColor(style.color);
    const background = backgroundOf(element, container);
    if (!foreground || !background) continue;
    const ratio = contrastRatio(composite(foreground, background), background);
    const size = Number.parseFloat(style.fontSize) || 16;
    const weight = Number.parseInt(style.fontWeight, 10) || 400;
    const required = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
    if (ratio + 0.01 >= required) continue;
    const key = `${text.slice(0, 24)}:${ratio.toFixed(2)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    failures.push({ text: text.slice(0, 24), ratio, required });
  }
  return failures;
}

function backgroundOf(element: HTMLElement, stopAt: HTMLElement): Rgb | null {
  const chain: HTMLElement[] = [];
  for (let node: HTMLElement | null = element; node; node = node === stopAt ? null : node.parentElement) chain.unshift(node);
  // Measure against WeChat's dark canvas instead of Obsidian's host body theme.
  let background: Rgb = [25, 25, 25];
  for (const node of chain) {
    const style = node.ownerDocument.defaultView?.getComputedStyle(node);
    if (!style) continue;
    const color = parseCssColor(style.backgroundColor);
    if (!color || color[3] === 0) continue;
    background = composite(color, background);
  }
  return background;
}

function nextFrame(): Promise<void> {
  // A timeout is enough: measuring forces layout synchronously. Requesting an
  // animation frame would stall when the Obsidian window is occluded.
  return new Promise((resolve) => { window.setTimeout(resolve, 0); });
}

/** Converts article HTML with WeChat's official `mp-darkmode` algorithm without touching the host DOM. */
export function renderWechatDarkPreview(html: string, bodyStyle: string): Promise<{ html: string; css: string } | null> {
  const task = measurementQueue.then(() => renderWechatDarkPreviewNow(html, bodyStyle));
  measurementQueue = task.then(() => undefined, () => undefined);
  return task;
}

async function renderWechatDarkPreviewNow(html: string, bodyStyle: string): Promise<{ html: string; css: string } | null> {
  if (typeof document === "undefined" || !document.body) return null;
  const api = await loadDarkmode();
  if (!api) return null;
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.setAttribute("inert", "");
  host.style.cssText = `${HOST_STYLE}width:${DARK_WIDTH}px;`;
  const wrapper = createArticle(html, bodyStyle);
  host.append(wrapper);
  document.body.append(host);
  const root = document.documentElement;
  const body = document.body;
  const rootAttributes = snapshotAttributes(root);
  const bodyAttributes = snapshotAttributes(body);
  const previousStyles = new Set(document.querySelectorAll("style"));
  const nodes = [...host.querySelectorAll<HTMLElement>("*")];
  try {
    api.run(nodes, {
      mode: "dark",
      needJudgeFirstPage: false,
      defaultDarkTextColor: "#989898",
      container: host,
    }, host);
    const css = [...document.querySelectorAll("style")]
      .filter((style) => !previousStyles.has(style) && style.id.startsWith("js_darkmode_style__"))
      .map((style) => style.textContent ?? "")
      .join("\n");
    return { html: wrapper.innerHTML, css };
  } catch {
    return null;
  } finally {
    try { api.reset?.(nodes); } catch { /* cleanup must not mask a result */ }
    for (const style of document.querySelectorAll("style")) {
      if (!previousStyles.has(style) && style.id.startsWith("js_darkmode_style__")) style.remove();
    }
    restoreAttributes(root, rootAttributes);
    restoreAttributes(body, bodyAttributes);
    host.remove();
  }
}

function loadDarkmode(): Promise<DarkmodeApi | null> {
  darkmodePromise ??= import("mp-darkmode").then((module) => {
    const api = (module.default ?? module) as unknown as DarkmodeApi;
    return typeof api.run === "function" ? api : null;
  }).catch(() => null);
  return darkmodePromise;
}
