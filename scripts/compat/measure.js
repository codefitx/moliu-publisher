(async () => {
  const p = new URLSearchParams(location.search),
    version = p.get("version"),
    theme = p.get("theme"),
    mode = p.get("mode"),
    platform = p.get("platform") || "ios",
    scale = Number(p.get("scale") || 1);
  const rows = await (await fetch("/" + version + ".json")).json(),
    host = document.getElementById("content");
  host.innerHTML = rows.find((r) => r.theme === theme).html;
  // A serialization round trip exercises the same standalone payload again.
  const serialized = host.innerHTML;
  host.innerHTML = serialized;
  const codeText = (block) => {
    const lines = [...block.querySelectorAll("[data-moliu-code-line]")];
    return lines.length ? lines.map((line) => line.textContent).join("\n") : block.textContent;
  };
  const codeBefore = [...host.querySelectorAll("[data-moliu-code]")].map(codeText);
  document.documentElement.className =
    (mode === "light" ? "" : "dark") + " " + platform;
  if (scale !== 1)
    for (const el of host.querySelectorAll("*"))
      if (el.style.fontSize.endsWith("px"))
        el.style.fontSize = parseFloat(el.style.fontSize) * scale + "px";
  const errors = [];
  if (mode === "converted-dark")
    Darkmode.run(host.querySelectorAll("*"), {
      mode: "dark",
      defaultDarkTextColor: "#989898",
      whitelist: { attribute: ["data-no-dark"] },
      needJudgeFirstPage: false,
      error: (e) => errors.push(String(e)),
    });
  await Promise.all(
    [...host.querySelectorAll("img")].map((i) =>
      i.decode().catch((e) => errors.push(String(e))),
    ),
  );
  await document.fonts.ready;
  const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number),
    lum = (c) =>
      c
        .slice(0, 3)
        .map((v) => {
          v /= 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        })
        .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const background = (el) => {
    const chain = [];
    for (let n = el; n; n = n.parentElement) chain.unshift(n);
    let c = [255, 255, 255];
    for (const n of chain) {
      const b = rgb(getComputedStyle(n).backgroundColor);
      const a = b[3] ?? 1;
      if (b.length >= 3) c = c.map((v, i) => b[i] * a + v * (1 - a));
    }
    return c;
  };
  const badContrast = [],
    overflowText = [];
  let minimum = 21,
    checked = 0;
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode())
    if (n.textContent.trim()) {
      const el = n.parentElement,
        style = getComputedStyle(el),
        bg = background(el),
        fg = rgb(style.color);
      if (fg.length < 3) continue;
      const a = fg[3] ?? 1,
        color = fg.slice(0, 3).map((v, i) => v * a + bg[i] * (1 - a));
      const l1 = lum(color),
        l2 = lum(bg),
        ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      const large =
        parseFloat(style.fontSize) >= 24 ||
        (parseFloat(style.fontSize) >= 18.66 &&
          parseFloat(style.fontWeight) >= 700);
      const required = large ? 3 : 4.5;
      minimum = Math.min(minimum, ratio);
      checked++;
      if (ratio + 0.01 < required)
        badContrast.push({
          text: n.textContent.trim().slice(0, 45),
          tag: el.tagName,
          color: style.color,
          bg,
          ratio: +ratio.toFixed(2),
          required,
        });
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const rect of range.getClientRects())
        if (
          rect.width > 0 &&
          (rect.left < -0.5 || rect.right > innerWidth + 0.5)
        ) {
          overflowText.push(n.textContent.trim().slice(0, 45));
          break;
        }
    }
  const root = host.firstElementChild,
    st = getComputedStyle(root),
    contentWidth =
      root.clientWidth -
      parseFloat(st.paddingLeft) -
      parseFloat(st.paddingRight);
  const row = {
    version,
    theme,
    mode,
    platform,
    scale,
    viewport: innerWidth,
    bodyFits: document.documentElement.scrollWidth <= innerWidth,
    checkedTextNodes: checked,
    minimumContrast: +minimum.toFixed(2),
    badContrast,
    overflowText,
    codeUnchanged:
      JSON.stringify(codeBefore) ===
      JSON.stringify(
        [...host.querySelectorAll("[data-moliu-code]")].map(codeText),
      ),
    codeFits: [...host.querySelectorAll("[data-moliu-code]")].every(
      (n) => n.scrollWidth <= n.clientWidth + 1,
    ),
    codeBlockLines: [...host.querySelectorAll("[data-moliu-code]")].every((block) => {
      const lines = [...block.querySelectorAll("[data-moliu-code-line]")];
      return lines.every((line, index) => index === 0 || line.getBoundingClientRect().top >= lines[index - 1].getBoundingClientRect().bottom - 1);
    }),
    tables: [...host.querySelectorAll("table")].map((t) => ({
      fits: t.getBoundingClientRect().right <= innerWidth + 0.5,
      columns: [...t.querySelectorAll("th")].map(
        (c) => +c.getBoundingClientRect().width.toFixed(2),
      ),
    })),
    images: [...host.querySelectorAll("img")].map((i) => ({
      loaded: i.naturalWidth > 0,
      ratio: +(i.getBoundingClientRect().width / contentWidth).toFixed(3),
      background: background(i),
      naturalWidth: i.naturalWidth,
      dataW: i.getAttribute("data-w"),
      darkInkContrast: +((lum(background(i)) + 0.05) / 0.05).toFixed(2),
    })),
    rootBackground: background(root),
    errors,
  };
  row.pass =
    row.bodyFits &&
    row.codeUnchanged &&
    row.codeFits &&
    row.codeBlockLines &&
    !badContrast.length &&
    !overflowText.length &&
    !errors.length &&
    row.tables.every((t) => t.fits) &&
    row.images.every(
      (i) => i.loaded && i.ratio === 1 && i.darkInkContrast >= 4.5,
    );
  if (p.has("measure")) parent.postMessage(row, location.origin);
  const selector = p.get("focus");
  if (selector && selector !== "top")
    host.querySelector(selector)?.scrollIntoView();
})().catch((e) =>
  parent.postMessage({ error: String(e), pass: false }, location.origin),
);
