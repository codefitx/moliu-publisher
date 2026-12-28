import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { execFileSync } from "node:child_process";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { renderDocument, stripTitle } from "../../src/core/markdown.ts";
import { publisherThemes } from "../../src/themes/index.ts";

const root = resolve(import.meta.dirname, "../.."),
  out = join(root, "dist/compat");
const arg = (name) => {
  const n = process.argv.indexOf(name);
  return n < 0 ? null : process.argv[n + 1];
};
const source = arg("--wechat-source"),
  baseline = arg("--baseline-source");
const revision = "bd110f9070c61f0fdf83fbf8b516e24bf455dfda";
await mkdir(out, { recursive: true });
const dom = new JSDOM();
globalThis.DOMParser = dom.window.DOMParser;
const md = await readFile(
    join(root, "tests/fixtures/wechat-export.md"),
    "utf8",
  ),
  images = {};
for (const name of [
  "mp-qa-wide-20261029.png",
  "mp-qa-diagram-20261029.png",
  "transparent-diagram.png",
])
  images[name] =
    "data:image/png;base64," +
    (await readFile(join(root, "tests/fixtures", name))).toString("base64");
const generate = (render, strip, themes) =>
  themes.map((t) => ({
    theme: t.id,
    html: render(
      strip(md),
      "墨流排版验收（请勿发布）",
      "墨流验收",
      "验收作者",
      "兼容性检查",
      "01",
      t.styles,
      {
        showTitle: true,
        footerEnabled: true,
        footerText: "第一行页脚\n第二行页脚",
        legacyDecorations: false,
      },
      images,
    ),
  }));
await writeFile(
  join(out, "after.json"),
  JSON.stringify(generate(renderDocument, stripTitle, publisherThemes)),
);
if (baseline) {
  const bundle = await build({
    stdin: {
      contents: `export {renderDocument,stripTitle} from ${JSON.stringify(join(baseline, "src/core/markdown.ts"))};export {publisherThemes} from ${JSON.stringify(join(baseline, "src/themes/index.ts"))};`,
      resolveDir: root,
    },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    nodePaths: [join(root, "node_modules")],
  });
  const old = await import(
    "data:text/javascript;base64," +
      Buffer.from(bundle.outputFiles[0].contents).toString("base64")
  );
  await writeFile(
    join(out, "before.json"),
    JSON.stringify(
      generate(old.renderDocument, old.stripTitle, old.publisherThemes),
    ),
  );
}
if (source) {
  const head = execFileSync("git", ["-C", source, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  if (head !== revision)
    throw new Error(`Official checker revision differs: ${head}`);
  await build({
    entryPoints: [join(source, "cli/engine/index.ts")],
    bundle: true,
    format: "iife",
    globalName: "VerifyArticleStructure",
    outfile: join(out, "checker.js"),
    nodePaths: [join(root, "node_modules")],
  });
}
await build({
  stdin: {
    contents: `export {prepareAssets} from './src/core/assets.ts';export {TFile} from 'obsidian';`,
    resolveDir: root,
  },
  bundle: true,
  format: "iife",
  globalName: "RasterPipeline",
  outfile: join(out, "raster.js"),
  plugins: [
    {
      name: "test-host",
      setup(b) {
        b.onResolve({ filter: /^obsidian$/ }, () => ({
          path: "obsidian",
          namespace: "test",
        }));
        b.onLoad({ filter: /.*/, namespace: "test" }, () => ({
          contents: `export class TFile {constructor(path){this.path=path;this.basename=path.replace(/\\.[^.]+$/,'');this.extension=path.split('.').pop()}};export const normalizePath = p=>p.replace(/^\\/+/,'');export async function loadMermaid(){return (await import('mermaid')).default;}`,
        }));
      },
    },
  ],
});
await writeFile(
  join(out, "config.json"),
  JSON.stringify({
    baseline: !!baseline,
    checker: !!source,
    checkerRevision: source ? revision : null,
    darkmode: "1.2.3-alpha.6",
  }),
);
const routes = new Map([
  ["/", [join(import.meta.dirname, "index.html"), "text/html"]],
  ["/preview.html", [join(import.meta.dirname, "preview.html"), "text/html"]],
  ["/app.js", [join(import.meta.dirname, "app.js"), "text/javascript"]],
  ["/measure.js", [join(import.meta.dirname, "measure.js"), "text/javascript"]],
  [
    "/darkmode.js",
    [
      join(root, "node_modules/mp-darkmode/dist/darkmode.js"),
      "text/javascript",
    ],
  ],
  [
    "/roboto.woff2",
    [join(root, "src/ui/assets/roboto-latin.woff2"), "font/woff2"],
  ],
  ...[
    "after.json",
    "before.json",
    "config.json",
    "checker.js",
    "raster.js",
  ].map((n) => [
    "/" + n,
    [
      join(out, n),
      n.endsWith(".json") ? "application/json" : "text/javascript",
    ],
  ]),
]);
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method === "POST" && url.pathname === "/report") {
      if (req.headers.origin !== "http://127.0.0.1:4176") {
        res.writeHead(403);
        res.end();
        return;
      }
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 8e6) throw new Error("Report too large");
      }
      const data = JSON.parse(body);
      if (
        !["before-matrix", "after-matrix", "official", "raster"].includes(
          data.name,
        )
      )
        throw new Error("Invalid report");
      await writeFile(
        join(out, data.name + ".json"),
        JSON.stringify(data, null, 2),
      );
      res.end("saved");
      return;
    }
    const route = routes.get(url.pathname);
    if (!route) {
      res.writeHead(404);
      res.end();
      return;
    }
    const content = await readFile(route[0]);
    res.writeHead(200, {
      "Content-Type": route[1],
      "Cache-Control": "no-store",
    });
    res.end(content);
  } catch (e) {
    res.writeHead(500);
    res.end(String(e));
  }
});
server.listen(4176, "127.0.0.1", () =>
  process.stdout.write(
    "Local audit: http://127.0.0.1:4176/ — reports: dist/compat/\n",
  ),
);
