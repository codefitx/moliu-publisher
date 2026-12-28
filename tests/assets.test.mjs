import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

// Exercise the real image pipeline against a host adapter. Cover rendering is
// stubbed because these cases only need raster data URLs, not canvas output.
const result = await build({
  entryPoints: ["src/core/assets.ts"], bundle: true, write: false,
  format: "esm", platform: "node",
  plugins: [{ name: "host-adapter", setup(build) {
    build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "test" }));
    build.onResolve({ filter: /^\.\/cover$/ }, () => ({ path: "cover-stub", namespace: "test" }));
    build.onLoad({ filter: /.*/, namespace: "test" }, args => {
      if (args.path === "obsidian") return { contents: `
        export class TFile {}
        globalThis.__MoliuTestFile = TFile;
        export async function loadMermaid() {
          if (globalThis.__moliuLoadMermaid) return globalThis.__moliuLoadMermaid();
          return {
            initialize(config) { globalThis.__moliuMermaidInitialize?.(config); },
            mermaidAPI: { reset() { globalThis.__moliuMermaidResets = (globalThis.__moliuMermaidResets || 0) + 1; } },
            async render(id, code, container) {
              globalThis.__moliuMermaidRenders?.push({ id, code, container });
              if (globalThis.__moliuMermaidRender) return globalThis.__moliuMermaidRender(id, code, container);
              return { svg: '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>' };
            },
          };
        }
      ` };
      return { contents: `
        export const contentHash = value => "test-hash";
        export const slugify = value => "test-slug";
        export const svgToPng = async (svg, width, height) => {
          globalThis.__moliuSvgDimensions?.push({ width, height });
          if (globalThis.__moliuSvgToPng) return globalThis.__moliuSvgToPng(svg, width, height);
          return new Uint8Array([1, 2, 3]).buffer;
        };
      ` };
    });
  }}],
});
const { prepareAssets } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);

const note = { path: "notes/article.md", basename: "article", extension: "md" };
const shot = { path: "assets/shot.png", extension: "png" };
const code = { path: "assets/code.png", extension: "png" };
const inline = { path: "assets/inline.png", extension: "png" };
const other = { path: "notes/other.md", extension: "md" };
const avif = { path: "assets/pic.avif", extension: "avif" };
const svg = { path: "assets/icon.svg", extension: "svg" };
const links = { "shot.png": shot, "assets/shot.png": shot, "code.png": code, "inline.png": inline, "other.md": other, "pic.avif": avif, "icon.svg": svg };
const reads = [];

function app() {
  return {
    vault: {
      readBinary: async file => { reads.push(file.path); return new Uint8Array([1, 2, 3]); },
      cachedRead: async file => file.path.endsWith(".svg") ? "<svg/>" : "",
      getFileByPath: () => null,
      createBinary: async () => {},
    },
    fileManager: {},
    metadataCache: { getFirstLinkpathDest: link => links[link] ?? null },
  };
}

test("images inside fences and inline code are not inlined", async () => {
  reads.length = 0;
  const content = [
    "![[shot.png]]",
    "",
    "```md",
    "![[code.png]]",
    "```",
    "",
    "`![[inline.png]]`",
    "",
    "![[other.md]]",
    "",
    "![[pic.avif]]",
  ].join("\n");
  const prepared = await prepareAssets(app(), note, content);
  assert.equal(prepared.images.filter(image => image.dataUrl).length, 1);
  assert.equal(prepared.content.includes("![[code.png]]"), true);
  assert.equal(prepared.content.includes("![[inline.png]]"), true);
  assert.equal(prepared.content.includes("![[other.md]]"), true);
  assert.equal(prepared.content.includes("![[pic.avif]]"), true);
  assert.deepEqual(reads, ["assets/shot.png"]);
  assert.equal(prepared.images.length, 2);
  assert.match(prepared.images[1].issue, /格式/);
});

test("inline and reference images point at the same raster data URL", async () => {
  const content = "[shot]: assets/shot.png\n\n![图][shot]\n\n![](shot.png)\n";
  const prepared = await prepareAssets(app(), note, content);
  assert.equal(prepared.images.filter(image => image.dataUrl === "data:image/png;base64,AQID").length, 2);
  assert.equal(prepared.images[0].label, "图");
});

test("angle-wrapped destinations with spaces can be resolved", async () => {
  const spaced = { path: "assets/my shot.png", extension: "png" };
  const localLinks = { ...links, "assets/my shot.png": spaced };
  const localApp = app();
  localApp.metadataCache.getFirstLinkpathDest = link => localLinks[link] ?? null;
  const prepared = await prepareAssets(localApp, note, "![](<assets/my shot.png>)\n");
  assert.equal(prepared.images[0].dataUrl, "data:image/png;base64,AQID");
});

test("local SVG images are rasterized before inlining", async () => {
  const previous = globalThis.DOMParser;
  globalThis.DOMParser = class {
    parseFromString() {
      return { documentElement: { getAttribute: name => name === "viewBox" ? "0,0,12,12" : null } };
    }
  };
  try {
    const prepared = await prepareAssets(app(), note, "![[icon.svg]]\n");
    assert.equal(prepared.images[0].dataUrl, "data:image/png;base64,AQID");
    assert.equal(prepared.images[0].dataUrl.includes("data:image/svg+xml"), false);
  } finally {
    if (previous === undefined) delete globalThis.DOMParser;
    else globalThis.DOMParser = previous;
  }
});

test('encoded spaces, parentheses and escaped examples use Markdown image tokens', async () => {
  const localApp = app();
  localApp.metadataCache.getFirstLinkpathDest = link => link === 'assets/my chart(v1).png' ? { path: link } : null;
  const source = '![图](assets/my%20chart(v1).png)\n\n    ![代码](missing.png)\n\n\\![转义](missing.png)';
  const result = await prepareAssets(localApp, note, source);
  assert.equal(result.images.length, 1);
  assert.equal(result.images[0].dataUrl, 'data:image/png;base64,AQID');
  assert.equal(result.content, source);
});

test('missing and unreadable files remain actionable without losing valid images', async () => {
  const localApp = app();
  localApp.vault.readBinary = async file => { if (file.path === code.path) throw Error('读取失败'); return new Uint8Array([1,2,3]); };
  const result = await prepareAssets(localApp, note, '![[shot.png]]\n![[missing.png]]\n![](code.png)\n![临时](blob:opaque)');
  assert.equal(result.images.length, 4);
  assert.equal(result.images[0].dataUrl, 'data:image/png;base64,AQID');
  assert.match(result.images[1].issue, /找不到/);
  assert.match(result.images[2].issue, /读取失败/);
  assert.match(result.images[3].issue, /临时/);
  assert.equal(result.imageSources['missing.png'], '');
});

test('duplicate local images share one read, remote images do not trigger reads', async () => {
  reads.length = 0;
  const result = await prepareAssets(app(), note, '![[shot.png]]\n![](shot.png)\n![](https://example.com/a.png)\n![](https://mmbiz.qpic.cn/a.png)');
  assert.deepEqual(reads, ['assets/shot.png']);
  assert.equal(result.images.length, 4);
  assert.deepEqual(result.images.map(image => image.kind), ['local','local','remote','wechat']);
  assert.equal(result.images[2].dataUrl, undefined);
});

test('unchanged images are read and encoded once per vault, and again after the file changes', async () => {
  // Re-preparing an article after every edit must not re-read stable attachments.
  const host = app();
  shot.stat = { mtime: 1000, size: 3 }; svg.stat = { mtime: 1000, size: 20 };
  let svgReads = 0;
  host.vault.cachedRead = async file => { svgReads += 1; return '<svg/>'; };
  const previous = globalThis.DOMParser;
  globalThis.DOMParser = class { parseFromString() { return { documentElement: { getAttribute: name => name === 'viewBox' ? '0,0,12,12' : null } }; } };
  const content = '![[shot.png]]\n![[icon.svg]]\n';
  try {
    reads.length = 0;
    const first = await prepareAssets(host, note, content);
    await prepareAssets(host, note, content);
    assert.deepEqual(reads, ['assets/shot.png']);
    assert.equal(svgReads, 1);
    // A changed image is read again and the new content reaches the article.
    shot.stat = { mtime: 2000, size: 3 };
    host.vault.readBinary = async file => { reads.push(file.path); return new Uint8Array([9, 9]); };
    const third = await prepareAssets(host, note, content);
    assert.deepEqual(reads, ['assets/shot.png', 'assets/shot.png']);
    assert.notEqual(third.images[0].dataUrl, first.images[0].dataUrl);
    assert.equal(third.images[1].dataUrl, first.images[1].dataUrl);
    // Entries never leak between vaults or apps.
    reads.length = 0;
    await prepareAssets(app(), note, content);
    assert.deepEqual(reads, ['assets/shot.png']);
  } finally {
    delete shot.stat; delete svg.stat;
    if (previous === undefined) delete globalThis.DOMParser; else globalThis.DOMParser = previous;
  }
});

test('extensionless wiki images resolve while note embeds stay out of the image list', async () => {
  const localApp = app();
  localApp.metadataCache.getFirstLinkpathDest = link => link === 'shot' ? shot : link === 'other' ? other : null;
  const result = await prepareAssets(localApp, note, '![[shot]]\n![[other]]\n![[unknown note]]');
  assert.equal(result.images.length, 1);
  assert.equal(result.images[0].dataUrl, 'data:image/png;base64,AQID');
  assert.equal(result.content.includes('![[other]]'), true);
});

test('Obsidian pasted image names with spaces are read next to paragraph text', async () => {
  const localApp = app(), pasted = { path: '99 System/Attachments/Pasted image 20261029151539.png' };
  localApp.metadataCache.getFirstLinkpathDest = link => link === 'Pasted image 20261029151539.png' ? pasted : links[link] ?? null;
  const result = await prepareAssets(localApp, note, '下面的横图应完整显示。\n![[Pasted image 20261029151539.png]]\n\n![横图](shot.png)');
  assert.equal(result.images.length, 2);
  assert.equal(result.images[0].source, pasted.path);
  assert.equal(result.images[0].dataUrl, 'data:image/png;base64,AQID');
  assert.equal(result.images[0].issue, undefined);
});

test('Mermaid initialization failures are retryable and rendering errors are actionable', async () => {
  const localApp = app();
  let createCalls = 0;
  localApp.vault.createBinary = async () => { createCalls += 1; };
  const previousParser = globalThis.DOMParser;
  const previousLoad = globalThis.__moliuLoadMermaid;
  const previousInitialize = globalThis.__moliuMermaidInitialize;
  const previousRender = globalThis.__moliuMermaidRender;
  const previousRenders = globalThis.__moliuMermaidRenders;
  const previousResets = globalThis.__moliuMermaidResets;
  let loads = 0;
  let initializations = 0;
  const renders = [];
  globalThis.__moliuMermaidRenders = renders;
  globalThis.__moliuMermaidResets = 0;
  globalThis.__moliuMermaidInitialize = () => { initializations += 1; };
  globalThis.__moliuLoadMermaid = async () => {
    loads += 1;
    if (loads === 1) throw Error('temporary init failure');
    return {
      initialize: () => { initializations += 1; },
      mermaidAPI: { reset() { globalThis.__moliuMermaidResets += 1; } },
      async render(id, code, container) {
        globalThis.__moliuMermaidRenders?.push({ id, code, container });
        if (globalThis.__moliuMermaidRender) return globalThis.__moliuMermaidRender(id, code, container);
        return { svg: '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>' };
      },
    };
  };
  globalThis.DOMParser = class {
    parseFromString() {
      return { documentElement: { getAttribute: name => name === 'viewBox' ? '0 0 10 10' : null } };
    }
  };
  const source = '```mermaid\nflowchart LR\nA-->B\n```';
  const source2 = '```mermaid\nflowchart LR\nC-->D\n```';
  try {
    await assert.rejects(prepareAssets(localApp, note, source), /Mermaid 初始化失败：temporary init failure/);
    const prepared = await prepareAssets(localApp, note, source);
    assert.equal(loads, 2);
    assert.equal(initializations, 0);
    assert.equal(createCalls, 0);
    assert.deepEqual(prepared.assets, []);
    assert.match(renders[0].code, /^%%\{init: \{"theme":"neutral"/);
    assert.match(renders[0].code, /"fontFamily":"'PingFang SC','Hiragino Sans GB','Microsoft YaHei',system-ui,sans-serif"/);
    assert.equal(globalThis.__moliuMermaidResets, 1);
    assert.equal(prepared.images[0].dataUrl, 'data:image/png;base64,AQID');
    globalThis.__moliuMermaidRender = async () => { throw Error('parse detail'); };
    await assert.rejects(prepareAssets(localApp, note, source2), /Mermaid 图表渲染失败：parse detail/);
    assert.equal(globalThis.__moliuMermaidResets, 2);
    const rendersBeforeEmpty = renders.length;
    await assert.rejects(prepareAssets(localApp, note, '```mermaid\n   \n```'), /Mermaid 图表内容为空/);
    assert.equal(renders.length, rendersBeforeEmpty);
  } finally {
    if (previousParser === undefined) delete globalThis.DOMParser;
    else globalThis.DOMParser = previousParser;
    if (previousLoad === undefined) delete globalThis.__moliuLoadMermaid;
    else globalThis.__moliuLoadMermaid = previousLoad;
    if (previousInitialize === undefined) delete globalThis.__moliuMermaidInitialize;
    else globalThis.__moliuMermaidInitialize = previousInitialize;
    if (previousRender === undefined) delete globalThis.__moliuMermaidRender;
    else globalThis.__moliuMermaidRender = previousRender;
    if (previousRenders === undefined) delete globalThis.__moliuMermaidRenders;
    else globalThis.__moliuMermaidRenders = previousRenders;
    if (previousResets === undefined) delete globalThis.__moliuMermaidResets;
    else globalThis.__moliuMermaidResets = previousResets;
  }
});

test('percentage SVG dimensions without viewBox fall back to 800x600', async () => {
  const recorded = [];
  const previousParser = globalThis.DOMParser;
  const previousDims = globalThis.__moliuSvgDimensions;
  globalThis.__moliuSvgDimensions = recorded;
  globalThis.DOMParser = class {
    parseFromString() {
      return {
        documentElement: {
          getAttribute: name => name === 'width' || name === 'height' ? '100%' : null,
        },
      };
    }
  };
  try {
    const prepared = await prepareAssets(app(), note, '![[icon.svg]]\n');
    assert.equal(prepared.images[0].dataUrl, 'data:image/png;base64,AQID');
    assert.deepEqual(recorded, [{ width: 800, height: 600 }]);
  } finally {
    if (previousParser === undefined) delete globalThis.DOMParser;
    else globalThis.DOMParser = previousParser;
    if (previousDims === undefined) delete globalThis.__moliuSvgDimensions;
    else globalThis.__moliuSvgDimensions = previousDims;
  }
});

test('Mermaid diagrams are cached in memory per vault without writing PNG files to attachments', async () => {
  let createCalls = 0;
  const renders = [];
  const localApp = app();
  localApp.vault.createBinary = async () => { createCalls += 1; };
  const previousParser = globalThis.DOMParser;
  const previousRenders = globalThis.__moliuMermaidRenders;
  globalThis.__moliuMermaidRenders = renders;
  globalThis.DOMParser = class {
    parseFromString() {
      return { documentElement: { getAttribute: name => name === 'viewBox' ? '0 0 10 10' : null } };
    }
  };
  const source = '```mermaid\nflowchart LR\nX-->Y\n```';
  try {
    const first = await prepareAssets(localApp, note, source);
    const second = await prepareAssets(localApp, note, source);
    assert.equal(createCalls, 0);
    assert.equal(renders.length, 1);
    assert.deepEqual(first.assets, []);
    assert.equal(first.content.includes('data:image/png;base64,'), false);
    assert.equal(first.images[0].kind, 'embedded');
    assert.equal(first.images[0].dataUrl, 'data:image/png;base64,AQID');
    assert.equal(first.imageSources['moliu-mermaid:0'], 'data:image/png;base64,AQID');
    assert.equal(second.images[0].dataUrl, first.images[0].dataUrl);
  } finally {
    if (previousParser === undefined) delete globalThis.DOMParser;
    else globalThis.DOMParser = previousParser;
    if (previousRenders === undefined) delete globalThis.__moliuMermaidRenders;
    else globalThis.__moliuMermaidRenders = previousRenders;
  }
});

test('local image filenames with literal percent signs do not throw URI malformed', async () => {
  const localApp = app();
  const percentFile = { path: 'assets/100%af.png' };
  localApp.metadataCache.getFirstLinkpathDest = link => link === '100%af.png' ? percentFile : links[link] ?? null;
  const result = await prepareAssets(localApp, note, '![[100%af.png]]');
  assert.equal(result.images.length, 1);
  assert.equal(result.images[0].issue, undefined);
  assert.equal(result.images[0].source, 'assets/100%af.png');
  assert.equal(result.images[0].dataUrl, 'data:image/png;base64,AQID');
});

test('embedded data URLs report decoded byte size and PNG dimensions', async () => {
  const png = new Uint8Array(26);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(png.buffer);
  view.setUint32(8, 13, false);
  png.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, 640, false);
  view.setUint32(20, 480, false);
  const dataUrl = `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
  const prepared = await prepareAssets(app(), note, `![内嵌](${dataUrl})`);
  assert.equal(prepared.images.length, 1);
  assert.equal(prepared.images[0].originalBytes, 26);
  assert.equal(prepared.images[0].optimizedBytes, 26);
  assert.equal(prepared.images[0].width, 640);
  assert.equal(prepared.images[0].height, 480);
});

test('Mermaid and SVG assets honor imageOptimization preset instead of hardcoding off', async () => {
  const prevBitmap = globalThis.createImageBitmap;
  const prevCreateEl = globalThis.createEl;
  const prevParser = globalThis.DOMParser;
  const prevSvgToPng = globalThis.__moliuSvgToPng;
  const localApp = app();
  globalThis.__moliuSvgToPng = async () => {
    const big = new Uint8Array(400 * 1024);
    big.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const v = new DataView(big.buffer);
    v.setUint32(8, 13, false);
    big.set([0x49, 0x48, 0x44, 0x52], 12);
    v.setUint32(16, 2200, false);
    v.setUint32(20, 800, false);
    big[25] = 6;
    return big.buffer;
  };
  let decodeCalls = 0;
  globalThis.createImageBitmap = async () => { decodeCalls += 1; return { width: 2200, height: 800, close() {} }; };
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      drawImage() {},
      clearRect() {},
      fillRect() {},
      fillStyle: '',
    }),
    toBlob(resolve, mime) {
      resolve(new Blob([new Uint8Array(80 * 1024)], { type: mime }));
    },
  });
  globalThis.DOMParser = class {
    parseFromString() {
      return { documentElement: { getAttribute: name => name === 'viewBox' ? '0 0 2200 800' : null } };
    }
  };
  try {
    const prepared = await prepareAssets(localApp, note, '```mermaid\nflowchart LR\nOPT-->B\n```', { imageOptimization: 'wechat-hd' });
    assert.equal(decodeCalls, 1);
    assert.equal(prepared.images[0].optimized, true);
    assert.equal(prepared.images[0].width, 1440);
  } finally {
    globalThis.createImageBitmap = prevBitmap;
    globalThis.createEl = prevCreateEl;
    globalThis.__moliuSvgToPng = prevSvgToPng;
    if (prevParser === undefined) delete globalThis.DOMParser;
    else globalThis.DOMParser = prevParser;
  }
});

test("local SVG with imageOptimization off reports actual raster PNG dimensions", async () => {
  const prevSvgToPng = globalThis.__moliuSvgToPng;
  const prevParser = globalThis.DOMParser;
  globalThis.__moliuSvgToPng = async () => {
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const v = new DataView(png.buffer);
    v.setUint32(8, 13, false);
    png.set([0x49, 0x48, 0x44, 0x52], 12);
    v.setUint32(16, 1600, false);
    v.setUint32(20, 1200, false);
    return png.buffer;
  };
  globalThis.DOMParser = class {
    parseFromString() {
      return { documentElement: { getAttribute: (name) => (name === "viewBox" ? "0 0 800 600" : null) } };
    }
  };
  try {
    const prepared = await prepareAssets(app(), note, "![[icon.svg]]\n", { imageOptimization: "off" });
    assert.equal(prepared.images[0].width, 1600);
    assert.equal(prepared.images[0].height, 1200);
    assert.equal(prepared.images[0].originalWidth, 1600);
    assert.equal(prepared.images[0].originalHeight, 1200);
  } finally {
    globalThis.__moliuSvgToPng = prevSvgToPng;
    if (prevParser === undefined) delete globalThis.DOMParser;
    else globalThis.DOMParser = prevParser;
  }
});
