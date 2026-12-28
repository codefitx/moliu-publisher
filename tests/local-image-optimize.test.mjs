import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

const result = await build({
  entryPoints: ["src/core/local-image-optimize.ts"],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  plugins: [{
    name: "host-adapter",
    setup(b) {
      b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "test" }));
      b.onLoad({ filter: /.*/, namespace: "test" }, () => ({
        contents: `
          export class TFile {
            constructor(path) {
              this.path = path;
              this.name = path.split("/").pop() ?? path;
            }
          }
          globalThis.__MoliuLocalOptFile = TFile;
          export function normalizePath(value) {
            return value.replace(/\\\\/g, "/").replace(/^\\/+|\\/+$/g, "").replace(/\\/{2,}/g, "/");
          }
        `,
      }));
    },
  }],
});

const {
  applyLocalImageOptimization,
  formatBytes,
  formatMimeTransition,
  planLocalImageOptimization,
  rewriteImageReference,
} = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`
);

const TFile = globalThis.__MoliuLocalOptFile;
const previousBitmap = globalThis.createImageBitmap;
const previousCreateEl = globalThis.createEl;

afterEach(() => {
  globalThis.createImageBitmap = previousBitmap;
  globalThis.createEl = previousCreateEl;
});

function makePngHeader(width, height, totalSize) {
  const bytes = new Uint8Array(Math.max(totalSize, 24));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function makeAnimatedGif() {
  return new Uint8Array([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 10, 0, 10, 0, 0, 0, 0,
    0x2c, 0, 0, 0, 0, 10, 0, 10, 0, 0, 2, 1, 0, 0,
    0x2c, 0, 0, 0, 0, 10, 0, 10, 0, 0, 2, 1, 0, 0,
    0x3b,
  ]);
}

function stubCanvasForSize(outputSize, widthMap) {
  globalThis.createImageBitmap = async (blob) => {
    const buf = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const w = view.getUint32(16, false);
    const h = view.getUint32(20, false);
    widthMap?.push(w);
    return { width: w, height: h, close() {} };
  };
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      drawImage() {},
      clearRect() {},
      fillRect() {},
      fillStyle: "",
    }),
    toBlob(resolve, mime) {
      resolve(new Blob([new Uint8Array(outputSize)], { type: mime }));
    },
  });
}

test("formatBytes and formatMimeTransition format cleanly", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(45 * 1024), "45 KB");
  assert.equal(formatBytes(1.5 * 1024 * 1024), "1.50 MB");
  assert.equal(formatMimeTransition("image/png", "image/png"), "PNG");
  assert.equal(formatMimeTransition("image/png", "image/jpeg"), "PNG → JPG");
});

test("rewriteImageReference updates relative markdown links, encoded spaces, and wiki embeds while sparing code blocks", () => {
  const src = [
    "---",
    "cover: assets/shot.png",
    "---",
    "",
    "![截图](assets/shot.png)",
    "![相对](./assets/shot.png)",
    "![带空格](<assets/my shot.png>)",
    "![编码](assets/my%20shot.png)",
    "![[shot.png|说明文字]]",
    "",
    "```md",
    "![示例](assets/shot.png)",
    "```",
    "",
    "`![行内](assets/shot.png)`",
  ].join("\n");

  const step1 = rewriteImageReference(src, "输出/单篇/assets/shot.png", "输出/单篇/assets/shot.jpg");
  assert.ok(step1.includes("cover: assets/shot.png")); // frontmatter untouched
  assert.ok(step1.includes("![截图](assets/shot.jpg)"));
  assert.ok(step1.includes("![相对](./assets/shot.jpg)"));
  assert.ok(step1.includes("![[shot.jpg|说明文字]]"));
  assert.ok(step1.includes("![示例](assets/shot.png)")); // code fence untouched
  assert.ok(step1.includes("`![行内](assets/shot.png)`")); // inline code untouched

  const step2 = rewriteImageReference(step1, "输出/单篇/assets/my shot.png", "输出/单篇/assets/my shot.jpg");
  assert.ok(step2.includes("![带空格](<assets/my shot.jpg>)"));
  assert.ok(step2.includes("![编码](assets/my%20shot.jpg)"));
});

test("planLocalImageOptimization skips SVG, animated GIF, and optimal images, keeps cover width >= 1800, and selects optimizable images", async () => {
  const decodedWidths = [];
  stubCanvasForSize(60 * 1024, decodedWidths);

  const note = new TFile("posts/demo.md");
  const svg = new TFile("posts/assets/icon.svg");
  const gif = new TFile("posts/assets/anim.gif");
  const optimal = new TFile("posts/assets/small.png");
  const cover = new TFile("posts/assets/cover.png");
  const big = new TFile("posts/assets/big.png");

  const files = new Map([
    [svg.path, { file: svg, bytes: new Uint8Array([1, 2, 3]) }],
    [gif.path, { file: gif, bytes: makeAnimatedGif() }],
    [optimal.path, { file: optimal, bytes: makePngHeader(1200, 600, 100 * 1024) }],
    [cover.path, { file: cover, bytes: makePngHeader(1800, 766, 900 * 1024) }],
    [big.path, { file: big, bytes: makePngHeader(3200, 1600, 1200 * 1024) }],
  ]);

  const byLink = {
    "assets/icon.svg": svg,
    "assets/anim.gif": gif,
    "assets/small.png": optimal,
    "assets/big.png": big,
  };

  const app = {
    vault: {
      readBinary: async (f) => files.get(f.path).bytes.buffer,
      getFileByPath: (p) => files.get(p)?.file ?? null,
    },
    metadataCache: {
      getFirstLinkpathDest: (link) => byLink[link] ?? null,
    },
  };

  const content = "![](assets/icon.svg)\n![](assets/anim.gif)\n![](assets/small.png)\n![](assets/big.png)\n";
  const plan = await planLocalImageOptimization(app, note, content, { coverPath: cover.path }, "wechat-hd");

  assert.equal(plan.skippedUnsupportedCount, 2); // svg + animated gif
  assert.equal(plan.skippedOptimalCount, 1); // small.png
  assert.equal(plan.items.length, 2);
  const coverItem = plan.items.find((i) => i.oldPath === cover.path);
  const bigItem = plan.items.find((i) => i.oldPath === big.path);
  assert.ok(coverItem?.isCover);
  assert.equal(coverItem.targetWidth, 1800); // cover keeps >= 1800px maxWidth
  assert.equal(bigItem.isCover, false);
  assert.equal(bigItem.targetWidth, 1440); // body image capped at 1440px
  assert.ok(bigItem.savedBytes > 10 * 1024);
});

test("applyLocalImageOptimization same-extension with trash re-binds cover and rolls back on create failure", async () => {
  const note = new TFile("posts/demo.md");
  const cover = new TFile("posts/assets/cover.png");
  const events = [];
  const store = new Map([[cover.path, new Uint8Array([1, 2, 3])]]);
  const coverChanges = [];

  const app = {
    fileManager: {
      trashFile: async (f) => { events.push(`trash:${f.path}`); store.delete(f.path); },
    },
    vault: {
      createBinary: async (p, buf) => { events.push(`create:${p}`); store.set(p, new Uint8Array(buf)); },
      modifyBinary: async (f, buf) => { events.push(`modify:${f.path}`); store.set(f.path, new Uint8Array(buf)); },
      getFileByPath: (p) => (store.has(p) ? cover : null),
      process: async () => {},
    },
  };

  const item = {
    file: cover,
    oldPath: cover.path,
    targetPath: cover.path,
    isCover: true,
    originalMime: "image/png",
    targetMime: "image/png",
    originalBytes: 100,
    optimizedBytes: 40,
    originalData: new Uint8Array([1, 2, 3]),
    optimizedData: new Uint8Array([9, 9]),
    savedBytes: 60,
    savedPercent: 60,
  };

  const ok = await applyLocalImageOptimization(app, note, [item], {
    moveOriginalToTrash: true,
    onCoverPathChange: async (oldP, newP) => {
      events.push(`cover:${oldP}->${newP}`);
      coverChanges.push([oldP, newP]);
    },
  });

  assert.equal(ok.applied, 1);
  assert.deepEqual(events, [`trash:${cover.path}`, `create:${cover.path}`, `cover:${cover.path}->${cover.path}`]);
  assert.deepEqual(coverChanges, [[cover.path, cover.path]]);
  assert.deepEqual([...store.get(cover.path)], [9, 9]);

  // Rollback when createBinary fails on first attempt
  let failOnce = true;
  app.vault.createBinary = async (p, buf) => {
    if (failOnce) {
      failOnce = false;
      throw new Error("disk error");
    }
    events.push(`rollback:${p}`);
    store.set(p, new Uint8Array(buf));
  };
  const failed = await applyLocalImageOptimization(app, note, [item], { moveOriginalToTrash: true });
  assert.equal(failed.applied, 0);
  assert.equal(failed.failed, 1);
  assert.deepEqual([...store.get(cover.path)], [1, 2, 3]);
});

test("applyLocalImageOptimization same-extension without trash uses modifyBinary directly", async () => {
  const note = new TFile("posts/demo.md");
  const img = new TFile("posts/assets/a.png");
  const events = [];
  const store = new Map([[img.path, new Uint8Array([1, 2, 3])]]);

  const app = {
    fileManager: { trashFile: async () => { events.push("trash"); } },
    vault: {
      modifyBinary: async (f, buf) => { events.push(`modify:${f.path}`); store.set(f.path, new Uint8Array(buf)); },
      createBinary: async () => { events.push("create"); },
    },
  };

  const res = await applyLocalImageOptimization(app, note, [{
    file: img,
    oldPath: img.path,
    targetPath: img.path,
    isCover: false,
    originalMime: "image/png",
    targetMime: "image/png",
    originalBytes: 100,
    optimizedBytes: 40,
    originalData: new Uint8Array([1, 2, 3]),
    optimizedData: new Uint8Array([7, 7]),
    savedBytes: 60,
    savedPercent: 60,
  }], { moveOriginalToTrash: false });

  assert.equal(res.applied, 1);
  assert.deepEqual(events, [`modify:${img.path}`]);
  assert.deepEqual([...store.get(img.path)], [7, 7]);
});

test("applyLocalImageOptimization cross-extension creates target first, rewrites links, re-binds cover, trashes old last, and rolls back on link error", async () => {
  const note = new TFile("posts/demo.md");
  const oldFile = new TFile("posts/assets/hero.png");
  const newPath = "posts/assets/hero.jpg";
  let noteText = "![封面](assets/hero.png)\n";
  const events = [];
  const store = new Map([[oldFile.path, new Uint8Array([1, 2, 3])]]);

  const app = {
    fileManager: {
      trashFile: async (f) => { events.push(`trash:${f.path}`); store.delete(f.path); },
    },
    vault: {
      createBinary: async (p, buf) => { events.push(`create:${p}`); store.set(p, new Uint8Array(buf)); },
      getFileByPath: (p) => (store.has(p) ? new TFile(p) : null),
      process: async (_f, fn) => { events.push("process"); noteText = fn(noteText); },
    },
  };

  const item = {
    file: oldFile,
    oldPath: oldFile.path,
    targetPath: newPath,
    isCover: true,
    originalMime: "image/png",
    targetMime: "image/jpeg",
    originalBytes: 200,
    optimizedBytes: 50,
    originalData: new Uint8Array([1, 2, 3]),
    optimizedData: new Uint8Array([4, 5]),
    savedBytes: 150,
    savedPercent: 75,
  };

  const ok = await applyLocalImageOptimization(app, note, [item], {
    moveOriginalToTrash: true,
    onCoverPathChange: async (o, n) => { events.push(`cover:${o}->${n}`); },
  });

  assert.equal(ok.applied, 1);
  assert.deepEqual(events, [
    `create:${newPath}`,
    "process",
    `cover:${oldFile.path}->${newPath}`,
    `trash:${oldFile.path}`,
  ]);
  assert.equal(noteText, "![封面](assets/hero.jpg)\n");
  assert.equal(store.has(oldFile.path), false);
  assert.deepEqual([...store.get(newPath)], [4, 5]);

  // Rollback newly created target file when vault.process throws
  events.length = 0;
  store.clear();
  store.set(oldFile.path, new Uint8Array([1, 2, 3]));
  app.vault.process = async () => { throw new Error("write lock"); };
  const failed = await applyLocalImageOptimization(app, note, [item], { moveOriginalToTrash: true });
  assert.equal(failed.applied, 0);
  assert.equal(failed.failed, 1);
  assert.equal(store.has(oldFile.path), true);
  assert.equal(store.has(newPath), false);
  assert.deepEqual(events, [`create:${newPath}`, `trash:${newPath}`]);
});

test("rewriteImageReference preserves alt text, supports balanced parens, reference defs, extensionless wiki renames, and resolveLink scoping", () => {
  const src = [
    "![photo.png](photo.png)",
    "![assets/photo.png](assets/photo.png)",
    "![图表](assets/chart(1).png)",
    "![别处同名](../other/photo.png)",
    "![引用图][fig1]",
    "![[photo]]",
    "",
    "[fig1]: assets/photo.png",
  ].join("\n");

  const resolved = rewriteImageReference(
    src,
    "posts/assets/photo.png",
    "posts/assets/photo-opt.jpg",
    {
      resolveLink: (link) => {
        if (link === "../other/photo.png") return "other/photo.png";
        if (link === "photo.png" || link === "assets/photo.png" || link === "photo") return "posts/assets/photo.png";
        return null;
      },
    },
  );
  assert.ok(resolved.includes("![photo.png](photo-opt.jpg)"));
  assert.ok(resolved.includes("![assets/photo.png](assets/photo-opt.jpg)"));
  assert.ok(resolved.includes("![别处同名](../other/photo.png)"));
  assert.ok(resolved.includes("[fig1]: assets/photo-opt.jpg"));
  assert.ok(resolved.includes("![[photo-opt.jpg]]"));

  const withParen = rewriteImageReference(resolved, "posts/assets/chart(1).png", "posts/assets/chart(1).jpg");
  assert.ok(withParen.includes("![图表](assets/chart(1).jpg)"));

  const edgeSrc = [
    "![[图1] 架构示意图](assets/arch.png)",
    "![大写](assets/Hero.PNG)",
    "![[Hero]]",
  ].join("\n");
  const archDone = rewriteImageReference(edgeSrc, "posts/assets/arch.png", "posts/assets/arch.jpg");
  assert.ok(archDone.includes("![[图1] 架构示意图](assets/arch.jpg)"));

  const caseDone = rewriteImageReference(archDone, "posts/assets/hero.png", "posts/assets/hero-opt.jpg", {
    resolveLink: (link) => (link.toLowerCase() === "assets/hero.png" || link.toLowerCase() === "hero" ? "posts/assets/hero.png" : null),
  });
  assert.ok(caseDone.includes("![大写](assets/hero-opt.jpg)"));
  assert.ok(caseDone.includes("![[hero-opt.jpg]]"));
});

test("planLocalImageOptimization avoids intra-batch collisions, collects shared notes/covers, and survives corrupt images", async () => {
  stubCanvasForSize(60 * 1024);
  const note = new TFile("posts/demo.md");
  const otherNote = new TFile("posts/other.md");
  const pngA = new TFile("posts/assets/dup.png");
  const webpA = new TFile("posts/assets/dup.webp");
  const corrupt = new TFile("posts/assets/corrupt.png");

  const files = new Map([
    [note.path, note],
    [otherNote.path, otherNote],
    [pngA.path, pngA],
    [webpA.path, webpA],
    [corrupt.path, corrupt],
  ]);

  const bytesMap = new Map([
    [pngA.path, makePngHeader(2400, 1200, 1200 * 1024)],
    [webpA.path, (() => {
      const b = new Uint8Array(1200 * 1024);
      b.set([0x52, 0x49, 0x46, 0x46], 0);
      b.set([0x57, 0x45, 0x42, 0x50], 8);
      return b;
    })()],
  ]);

  const prevBitmap = globalThis.createImageBitmap;
  globalThis.createImageBitmap = async (blob) => {
    const arr = new Uint8Array(await blob.arrayBuffer());
    if (arr.byteLength === 4) throw new Error("decode boom");
    return { width: 2400, height: 1200, close() {} };
  };

  const app = {
    vault: {
      readBinary: async (f) => (f === corrupt ? new Uint8Array([1, 2, 3, 4]).buffer : bytesMap.get(f.path).buffer),
      getFileByPath: (p) => files.get(p) ?? null,
      getAbstractFileByPath: (p) => files.get(p) ?? null,
    },
    metadataCache: {
      getFirstLinkpathDest: (link) => {
        if (link === "assets/dup.png") return pngA;
        if (link === "assets/dup.webp") return webpA;
        if (link === "assets/corrupt.png") return corrupt;
        return null;
      },
      resolvedLinks: {
        [note.path]: { [pngA.path]: 1 },
        [otherNote.path]: { [pngA.path]: 1 },
      },
    },
  };

  try {
    const content = "![](assets/dup.png)\n![](assets/dup.webp)\n![](assets/corrupt.png)\n";
    const plan = await planLocalImageOptimization(
      app,
      note,
      content,
      { coverPath: null },
      "wechat-hd",
      { [otherNote.path]: { coverPath: pngA.path } },
    );
    assert.equal(plan.failedFiles.length, 1);
    assert.equal(plan.failedFiles[0].name, "corrupt.png");
    assert.equal(plan.items.length, 2);
    const pngItem = plan.items.find((i) => i.oldPath === pngA.path);
    const webpItem = plan.items.find((i) => i.oldPath === webpA.path);
    assert.notEqual(pngItem.targetPath, webpItem.targetPath); // collision avoided
    assert.deepEqual(pngItem.sharedNotePaths, [otherNote.path]);
    assert.deepEqual(pngItem.otherCoverNotePaths, [otherNote.path]);
  } finally {
    globalThis.createImageBitmap = prevBitmap;
  }
});

test("applyLocalImageOptimization rewrites shared notes, aborts if no reference matched, and rolls back rewritten notes on error", async () => {
  const note = new TFile("posts/a.md");
  const shared = new TFile("posts/b.md");
  const oldImg = new TFile("posts/assets/shared.png");
  const newPath = "posts/assets/shared.jpg";
  const texts = new Map([
    [note.path, "![图](assets/shared.png)"],
    [shared.path, "![另一处](assets/shared.png)"],
  ]);
  const store = new Map([[oldImg.path, new Uint8Array([1, 2])]]);
  const coverCalls = [];

  const app = {
    fileManager: {
      trashFile: async (f) => { store.delete(f.path); },
    },
    vault: {
      createBinary: async (p, buf) => { store.set(p, new Uint8Array(buf)); },
      getFileByPath: (p) => (p === note.path ? note : p === shared.path ? shared : store.has(p) ? new TFile(p) : null),
      modify: async (f, text) => { texts.set(f.path, text); },
      process: async (f, fn) => { texts.set(f.path, fn(texts.get(f.path))); },
    },
    metadataCache: {
      getFirstLinkpathDest: (link) => (link === "assets/shared.png" ? oldImg : null),
    },
  };

  const item = {
    file: oldImg,
    oldPath: oldImg.path,
    targetPath: newPath,
    isCover: false,
    inBody: true,
    sharedNotePaths: [shared.path],
    otherCoverNotePaths: [shared.path],
    originalMime: "image/png",
    targetMime: "image/jpeg",
    originalBytes: 200,
    optimizedBytes: 50,
    originalData: new Uint8Array([1, 2]),
    optimizedData: new Uint8Array([3, 4]),
    savedBytes: 150,
    savedPercent: 75,
  };

  // Case 1: cover callback throws -> rollback both rewritten notes, rollback cover path, & trash new file, keep original
  const rollbackCoverCalls = [];
  const rolledBack = await applyLocalImageOptimization(app, note, [item], {
    moveOriginalToTrash: true,
    onCoverPathChange: async (o, n, others) => {
      rollbackCoverCalls.push([o, n, others]);
      if (o === oldImg.path) throw new Error("cover save failed");
    },
  });
  assert.equal(rolledBack.failed, 1);
  assert.equal(texts.get(note.path), "![图](assets/shared.png)");
  assert.equal(texts.get(shared.path), "![另一处](assets/shared.png)");
  assert.deepEqual(rollbackCoverCalls, [
    [oldImg.path, newPath, [shared.path]],
    [newPath, oldImg.path, [shared.path]],
  ]);
  assert.equal(store.has(oldImg.path), true);
  assert.equal(store.has(newPath), false);

  // Case 2: unrewritten reference aborts and never deletes original
  texts.set(note.path, "正文里没有引用图片");
  const aborted = await applyLocalImageOptimization(app, note, [item], { moveOriginalToTrash: true });
  assert.equal(aborted.failed, 1);
  assert.equal(store.has(oldImg.path), true);
  assert.equal(store.has(newPath), false);

  // Case 3: happy path updates both notes, notifies shared cover path, and trashes original
  texts.set(note.path, "![图](assets/shared.png)");
  const ok = await applyLocalImageOptimization(app, note, [item], {
    moveOriginalToTrash: true,
    onCoverPathChange: async (o, n, others) => { coverCalls.push([o, n, others]); },
  });
  assert.equal(ok.applied, 1);
  assert.equal(texts.get(note.path), "![图](assets/shared.jpg)");
  assert.equal(texts.get(shared.path), "![另一处](assets/shared.jpg)");
  assert.deepEqual(coverCalls, [[oldImg.path, newPath, [shared.path]]]);
  assert.equal(store.has(oldImg.path), false);
  assert.equal(store.has(newPath), true);
});

test("same-extension trash rollback rebinds cover path only when original file restoration succeeds", async () => {
  const note = new TFile("posts/a.md");
  const coverImg = new TFile("posts/assets/cover.png");
  const makeItem = () => ({
    file: coverImg,
    oldPath: coverImg.path,
    targetPath: coverImg.path,
    isCover: true,
    inBody: false,
    otherCoverNotePaths: ["posts/b.md"],
    originalMime: "image/png",
    targetMime: "image/png",
    originalBytes: 200,
    optimizedBytes: 100,
    originalData: new Uint8Array([1, 2]),
    optimizedData: new Uint8Array([3, 4]),
    savedBytes: 100,
    savedPercent: 50,
  });

  // Case 1: newBuf fails, origBuf succeeds -> onCoverPathChange(..., true) is called
  const calls1 = [];
  let attempt1 = 0;
  const app1 = {
    fileManager: { trashFile: async () => {} },
    vault: {
      createBinary: async () => {
        attempt1 += 1;
        if (attempt1 === 1) throw new Error("write new failed");
      },
    },
  };
  const res1 = await applyLocalImageOptimization(app1, note, [makeItem()], {
    moveOriginalToTrash: true,
    onCoverPathChange: async (o, n, others, rollback) => { calls1.push([o, n, others, rollback]); },
  });
  assert.equal(res1.failed, 1);
  assert.deepEqual(calls1, [[coverImg.path, coverImg.path, ["posts/b.md"], true]]);

  // Case 2: both newBuf and origBuf fail -> do NOT rebind cover
  const calls2 = [];
  const app2 = {
    fileManager: { trashFile: async () => {} },
    vault: {
      createBinary: async () => { throw new Error("disk full"); },
    },
  };
  const res2 = await applyLocalImageOptimization(app2, note, [makeItem()], {
    moveOriginalToTrash: true,
    onCoverPathChange: async (o, n, others, rollback) => { calls2.push([o, n, others, rollback]); },
  });
  assert.equal(res2.failed, 1);
  assert.deepEqual(calls2, []);
});

test("planLocalImageOptimization avoids case-insensitive target path collisions", async () => {
  const note = new TFile("posts/a.md");
  const photoUpper = new TFile("posts/assets/Photo.png");
  const photoLower = new TFile("posts/assets/photo.webp");
  const existingJpg = new TFile("posts/assets/photo.JPG");
  const files = new Map([
    [photoUpper.path, photoUpper],
    [photoLower.path, photoLower],
    [existingJpg.path, existingJpg],
  ]);
  const bigBuf = new Uint8Array(600 * 1024);
  const app = {
    vault: {
      getFileByPath: (p) => files.get(p) ?? null,
      getAbstractFileByPath: (p) => files.get(p) ?? null,
      getFiles: () => [...files.values()],
      readBinary: async () => bigBuf.buffer,
    },
    metadataCache: {
      getFirstLinkpathDest: (link) => {
        if (link === "assets/Photo.png") return photoUpper;
        if (link === "assets/photo.webp") return photoLower;
        return null;
      },
    },
  };
  const prevBitmap = globalThis.createImageBitmap;
  const prevCreateEl = globalThis.createEl;
  globalThis.createImageBitmap = async () => ({ width: 1600, height: 1000, close() {} });
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      drawImage() {},
      clearRect() {},
      fillRect() {},
      fillStyle: "",
    }),
    toBlob(resolve, mime) {
      resolve(new Blob([new Uint8Array(80 * 1024)], { type: mime }));
    },
  });
  try {
    const plan = await planLocalImageOptimization(
      app,
      note,
      "![](assets/Photo.png)\n![](assets/photo.webp)\n",
      { coverPath: null },
      "wechat-hd",
    );
    assert.equal(plan.items.length, 2);
    const targetsLower = plan.items.map((item) => item.targetPath.toLowerCase());
    assert.equal(targetsLower.includes("posts/assets/photo.jpg"), false);
    assert.equal(new Set(targetsLower).size, 2);
  } finally {
    globalThis.createImageBitmap = prevBitmap;
    globalThis.createEl = prevCreateEl;
  }
});

test("rewriteImageReference updates non-embed image links and nested image-in-link while sparing plain note stems", () => {
  const input = [
    "[[photo.png]]",
    "[原图](assets/photo.png)",
    "[![alt](assets/photo.png)](assets/photo.png)",
    "[[photo]]",
  ].join("\n");
  const withoutResolver = rewriteImageReference(input, "assets/photo.png", "assets/photo.jpg");
  assert.equal(withoutResolver, [
    "[[photo.jpg]]",
    "[原图](assets/photo.jpg)",
    "[![alt](assets/photo.jpg)](assets/photo.jpg)",
    "[[photo]]",
  ].join("\n"));

  const withResolver = rewriteImageReference(input, "assets/photo.png", "assets/photo.jpg", {
    resolveLink: (link) => (link === "photo.png" || link === "assets/photo.png" || link === "photo" ? "assets/photo.png" : null),
  });
  assert.equal(withResolver, [
    "[[photo.jpg]]",
    "[原图](assets/photo.jpg)",
    "[![alt](assets/photo.jpg)](assets/photo.jpg)",
    "[[photo]]",
  ].join("\n"));

  const withRenamedStem = rewriteImageReference(input, "assets/photo.png", "assets/photo-opt.jpg", {
    resolveLink: (link) => (link === "photo.png" || link === "assets/photo.png" || link === "photo" ? "assets/photo.png" : null),
  });
  assert.equal(withRenamedStem, [
    "[[photo-opt.jpg]]",
    "[原图](assets/photo-opt.jpg)",
    "[![alt](assets/photo-opt.jpg)](assets/photo-opt.jpg)",
    "[[photo-opt.jpg]]",
  ].join("\n"));
});

test("rewriteImageReference skips quoted link/image titles while keeping nested image-in-link rewrites", () => {
  const input = [
    '![图](assets/other.png "参考 [旧图](assets/photo.png)")',
    '[![alt](assets/photo.png)](https://example.com)',
  ].join("\n");
  const out = rewriteImageReference(input, "assets/photo.png", "assets/photo.jpg");
  assert.equal(out, [
    '![图](assets/other.png "参考 [旧图](assets/photo.png)")',
    '[![alt](assets/photo.jpg)](https://example.com)',
  ].join("\n"));
});

test("applyLocalImageOptimization does not trash original when same-stem wikilink resolves to a markdown note", async () => {
  const note = new TFile("posts/demo.md");
  const oldFile = new TFile("posts/assets/photo.png");
  const newPath = "posts/assets/photo.jpg";
  const store = new Map([[oldFile.path, new Uint8Array([1, 2, 3])]]);
  const noteText = '<img src="assets/photo.png">\n[[photo]]\n';

  const app = {
    fileManager: {
      trashFile: async (f) => { store.delete(f.path); },
    },
    vault: {
      createBinary: async (p, buf) => { store.set(p, new Uint8Array(buf)); },
      getFileByPath: (p) => (store.has(p) ? new TFile(p) : null),
      process: async (_f, fn) => fn(noteText),
    },
    metadataCache: {
      getFirstLinkpathDest: (link) => (link === "photo" ? new TFile("posts/photo.md") : null),
    },
  };

  const result = await applyLocalImageOptimization(app, note, [{
    file: oldFile,
    oldPath: oldFile.path,
    targetPath: newPath,
    isCover: false,
    inBody: true,
    originalMime: "image/png",
    targetMime: "image/jpeg",
    originalBytes: 200,
    optimizedBytes: 80,
    originalData: new Uint8Array([1, 2, 3]),
    optimizedData: new Uint8Array([4, 5]),
    savedBytes: 120,
    savedPercent: 60,
  }], { moveOriginalToTrash: true });

  assert.equal(result.applied, 0);
  assert.equal(result.failed, 1);
  assert.equal(store.has(oldFile.path), true);
  assert.equal(store.has(newPath), false);
});

test("rewriteImageReference updates images in loose nested lists and tab sub-lists while protecting quoted fences", () => {
  const input = [
    "![top](diagram.png)",
    "",
    "- Step 1",
    "",
    "    ![nested](diagram.png)",
    "",
    "- Step 2",
    "",
    "\t- Sub ![tabbed](diagram.png)",
    "",
    "> ```md",
    "> ![quoted-example](diagram.png)",
    "> ```",
  ].join("\n");
  const expected = [
    "![top](diagram.jpg)",
    "",
    "- Step 1",
    "",
    "    ![nested](diagram.jpg)",
    "",
    "- Step 2",
    "",
    "\t- Sub ![tabbed](diagram.jpg)",
    "",
    "> ```md",
    "> ![quoted-example](diagram.png)",
    "> ```",
  ].join("\n");
  assert.equal(rewriteImageReference(input, "diagram.png", "diagram.jpg"), expected);
});

test("planLocalImageOptimization omits originalData and applyLocalImageOptimization skips stale modified files", async () => {
  const note = new TFile("posts/a.md");
  const img = new TFile("posts/assets/photo.png");
  img.stat = { mtime: 1000, size: 600 * 1024 };
  const raw = makePngHeader(1600, 1000, 600 * 1024);
  const files = new Map([[img.path, img]]);
  let writes = 0;
  const app = {
    fileManager: { trashFile: async () => { writes += 1; } },
    vault: {
      getFileByPath: (p) => files.get(p) ?? null,
      getAbstractFileByPath: (p) => files.get(p) ?? null,
      getFiles: () => [img],
      readBinary: async () => raw.buffer,
      createBinary: async () => { writes += 1; },
      modifyBinary: async () => { writes += 1; },
    },
    metadataCache: {
      getFirstLinkpathDest: (link) => (link === "assets/photo.png" ? img : null),
    },
  };
  const prevBitmap = globalThis.createImageBitmap;
  const prevCreateEl = globalThis.createEl;
  globalThis.createImageBitmap = async () => ({ width: 1600, height: 1000, close() {} });
  globalThis.createEl = () => ({
    width: 0,
    height: 0,
    getContext: () => ({ imageSmoothingEnabled: true, imageSmoothingQuality: "high", drawImage() {}, clearRect() {}, fillRect() {}, fillStyle: "" }),
    toBlob(resolve, mime) { resolve(new Blob([new Uint8Array(80 * 1024)], { type: mime })); },
  });
  try {
    const plan = await planLocalImageOptimization(app, note, "![](assets/photo.png)", { coverPath: null }, "wechat-hd");
    assert.equal(plan.items.length, 1);
    assert.equal(plan.items[0].originalData, undefined);
    assert.equal(plan.items[0].sourceMtime, 1000);
    assert.equal(plan.items[0].sourceSize, 600 * 1024);

    // Simulate file replaced on disk while modal was open
    img.stat = { mtime: 2000, size: 650 * 1024 };
    const result = await applyLocalImageOptimization(app, note, plan.items, { moveOriginalToTrash: true });
    assert.equal(result.applied, 0);
    assert.equal(result.failed, 1);
    assert.match(result.errors[0], /已被修改/);
    assert.equal(writes, 0);
  } finally {
    globalThis.createImageBitmap = prevBitmap;
    globalThis.createEl = prevCreateEl;
  }
});
