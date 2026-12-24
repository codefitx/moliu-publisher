const status = document.getElementById("status"),
  version = document.getElementById("version"),
  theme = document.getElementById("theme"),
  width = document.getElementById("width"),
  frames = document.getElementById("frames");
const modes = ["light", "host-dark", "converted-dark"],
  names = ["浅色", "仅外层背景变暗", "官方算法完整转换"];
const save = (name, rows) =>
  fetch("/report", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, rows }),
  });
let config;
fetch("/config.json")
  .then((r) => r.json())
  .then((c) => {
    config = c;
    status.textContent = JSON.stringify(c, null, 2);
    if (!c.baseline) version.querySelector("[value=before]").disabled = true;
    if (!c.checker) document.getElementById("official").disabled = true;
    else {
      const script = document.createElement("script");
      script.src = "/checker.js";
      document.head.append(script);
    }
  });
document.getElementById("preview").onclick = () => {
  frames.replaceChildren();
  for (let i = 0; i < modes.length; i++) {
    const box = document.createElement("div"),
      h = document.createElement("h2"),
      frame = document.createElement("iframe");
    h.textContent = names[i];
    frame.title = names[i];
    frame.style.width = width.value + "px";
    frame.src =
      "/preview.html?" +
      new URLSearchParams({
        version: version.value,
        theme: theme.value,
        mode: modes[i],
        focus: document.getElementById("focus").value,
      });
    box.append(h, frame);
    frames.append(box);
  }
};
document.getElementById("matrix").onclick = async () => {
  try {
    const v = version.value,
      rows = [];
    const scales = v === "before" ? [1] : [1, 1.3],
      platforms = v === "before" ? ["ios"] : ["ios", "android"];
    for (const t of ["editorial", "classic-green", "tutorial-blue"])
      for (const w of [320, 393, 427, 677])
        for (const m of modes)
          for (const platform of platforms)
            for (const scale of scales) {
              const f = document.createElement("iframe");
              f.style.cssText =
                "position:absolute;left:-9999px;width:" + w + "px;height:700px";
              document.body.append(f);
              const row = await new Promise((resolve, reject) => {
                const done = (e) => {
                  if (
                    e.source !== f.contentWindow ||
                    e.origin !== location.origin
                  )
                    return;
                  window.clearTimeout(timer);
                  removeEventListener("message", done);
                  resolve(e.data);
                };
                const timer = window.setTimeout(() => {
                  removeEventListener("message", done);
                  reject(new Error("Frame timeout"));
                }, 20000);
                addEventListener("message", done);
                f.src =
                  "/preview.html?" +
                  new URLSearchParams({
                    version: v,
                    theme: t,
                    mode: m,
                    platform,
                    scale,
                    measure: 1,
                  });
              });
              rows.push(row);
              f.remove();
              status.textContent = `${v}：已完成 ${rows.length} 项，失败 ${rows.filter((r) => !r.pass).length}`;
            }
    await save(v + "-matrix", rows);
    status.textContent = JSON.stringify(
      {
        version: v,
        total: rows.length,
        passed: rows.filter((r) => r.pass).length,
        failed: rows
          .filter((r) => !r.pass)
          .map((r) => ({
            theme: r.theme,
            mode: r.mode,
            width: r.viewport,
            platform: r.platform,
            scale: r.scale,
            badContrast: r.badContrast,
            overflow: r.overflowText,
            errors: r.errors,
          })),
      },
      null,
      2,
    );
  } catch (e) {
    status.textContent = e.stack;
  }
};
document.getElementById("official").onclick = async () => {
  try {
    status.textContent = "官方校验中…";
    const rows = [];
    for (const v of config.baseline ? ["before", "after"] : ["after"])
      for (const item of await (await fetch("/" + v + ".json")).json()) {
        const root = document.createElement("div");
        root.innerHTML = item.html;
        const r = await VerifyArticleStructure.verifyArticleStructure(root);
        rows.push({
          version: v,
          theme: item.theme,
          isValid: r.isValid,
          issues: JSON.parse(
            JSON.stringify(r.inValidInfo, (k, v) =>
              k === "outerHTML"
                ? v?.replace(/src="[^"]*"/g, 'src="[image]"')
                : v,
            ),
          ),
        });
      }
    await save("official", rows);
    status.textContent = JSON.stringify(rows, null, 2);
  } catch (e) {
    status.textContent = e.stack;
  }
};
document.getElementById("raster").onclick = async () => {
  try {
    status.textContent = "通过生产代码渲染 Mermaid / SVG…";
    window.createEl = (tag) => document.createElement(tag);
    const { prepareAssets, TFile } = RasterPipeline,
      files = new Map(),
      bytes = new Map(),
      svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="100"><text x="10" y="60" font-size="30" fill="black">BLACK SVG</text></svg>';
    const file = new TFile("audit.md"),
      vector = new TFile("transparent.svg");
    files.set(vector.path, vector);
    const app = {
      vault: {
        getFileByPath: (p) => files.get(p),
        readBinary: (f) => bytes.get(f.path),
        cachedRead: async () => svg,
        createBinary: async (p, b) => {
          files.set(p, new TFile(p));
          bytes.set(p, b);
        },
      },
      fileManager: { getAvailablePathForAttachment: async (n) => n },
      metadataCache: { getFirstLinkpathDest: (p) => files.get(p) },
    };
    const source =
      "```mermaid\nflowchart TD\n A[接收用户任务] --> B[判断任务类型]\n B --> C[选择合适的工具]\n C --> D[执行工具]\n D --> E[整理并返回结果]\n```\n\n![透明 SVG](transparent.svg)";
    const result = await prepareAssets(app, file, source),
      rows = [];
    document.getElementById("raster-images").replaceChildren();
    for (const item of result.images) {
      const image = new Image();
      image.src = item.dataUrl;
      await image.decode();
      document.getElementById("raster-images").append(image);
      const c = document.createElement("canvas");
      c.width = image.naturalWidth;
      c.height = image.naturalHeight;
      const ctx = c.getContext("2d");
      ctx.drawImage(image, 0, 0);
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let transparent = 0,
        darkPixels = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] !== 255) transparent++;
        if (data[i] < 100 && data[i + 1] < 100 && data[i + 2] < 100)
          darkPixels++;
      }
      rows.push({
        label: item.label,
        width: c.width,
        height: c.height,
        transparent,
        darkPixels,
        whiteCorner: [...data.slice(0, 4)],
        pass: transparent === 0 && darkPixels > 100,
      });
    }
    await save("raster", rows);
    status.textContent = JSON.stringify(rows, null, 2);
  } catch (e) {
    status.textContent = e.stack;
  }
};
