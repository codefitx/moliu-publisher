// WeChat editor spec: public background container, inline-only leaf nodes and
// ordinary flow. Keep this shared by preview and both clipboard paths.
export function finalizeWechatHtml(html: string, imageMatte = "#efede7"): string {
  const document = new DOMParser().parseFromString(html, "text/html");
  for (const element of Array.from(
    document.querySelectorAll("article,header,footer"),
  )) {
    const section = document.createElement("section");
    section.setAttribute("style", element.getAttribute("style") || "");
    section.append(...Array.from(element.childNodes));
    element.replaceWith(section);
  }
  for (const element of Array.from(
    document.body.querySelectorAll<HTMLElement>("*"),
  )) {
    // CSSOM serialization resolves duplicate declarations and normalizes colors
    // before the editor imports styles into its own document model.
    if (element.style.cssText)
      element.setAttribute("style", element.style.cssText);
    else element.removeAttribute("style");
    element.removeAttribute("class");
    if (element.tagName === "IMG") {
      // Pixels are not dark-mode converted. A light neutral matte remains light
      // gray under the official algorithm, so dark transparent drawings remain
      // visible. SVG/Mermaid also get an opaque raster canvas. No skip flags.
      if (!element.style.backgroundColor) element.style.setProperty("background-color", imageMatte);
      const width = embeddedPngWidth(element.getAttribute("src") || "");
      if (width) element.setAttribute("data-w", String(width));
    }
  }
  // Wrap runs of inline children, not entire lists/tables/quotes, in leaves.
  // Native pre/code whitespace is preserved; no spaces or code lines rewritten.
  for (const parent of Array.from(
    document.body.querySelectorAll(
      "section,p,h1,h2,h3,h4,h5,h6,li,td,th,blockquote,pre",
    ),
  )) {
    let leaf: HTMLSpanElement | null = null;
    for (const child of Array.from(parent.childNodes)) {
      if (child.nodeType === 1 && (child as Element).hasAttribute("leaf")) {
        leaf = null;
        continue;
      }
      const inline =
        child.nodeType === 3 ||
        (child.nodeType === 1 &&
          /^(SPAN|STRONG|EM|B|I|A|CODE|S|DEL|BR|IMG)$/.test(
            (child as Element).tagName,
          ));
      if (!inline) {
        leaf = null;
        continue;
      }
      if (!leaf && child.nodeType === 3 && !child.textContent?.trim()) continue;
      if (!leaf) {
        leaf = document.createElement("span");
        leaf.setAttribute("leaf", "");
        // WeChat strips spans without a style attribute; keep the code leaf
        // (and its highlighted tokens) from being unwrapped.
        if (parent.closest("[data-moliu-code]")) leaf.style.color = "inherit";
        parent.insertBefore(leaf, child);
      }
      leaf.append(child);
    }
  }
  return document.body.innerHTML;
}

function embeddedPngWidth(source: string): number | null {
  if (!source.startsWith("data:image/png;base64,")) return null;
  try {
    const header = atob(source.slice(22, 66));
    if (
      header.slice(0, 8) !== "\x89PNG\r\n\x1a\n" ||
      header.slice(12, 16) !== "IHDR" ||
      header.length < 24
    )
      return null;
    const width = Array.from(header.slice(16, 20)).reduce(
      (value, char) => value * 256 + char.charCodeAt(0),
      0,
    );
    return width > 0 && width <= 0x7fffffff ? width : null;
  } catch {
    return null;
  }
}
