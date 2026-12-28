if (typeof globalThis.window === "undefined") globalThis.window = globalThis;

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { compareDraftReadback, draftDigest, draftDigestFromBody, prepareDraft, remoteImageHosts, remoteImageProblem, savePreparedDraft } from "../src/core/wechat-draft.ts";
import { renderDocumentOutput } from "../src/core/markdown.ts";
import { WechatApiError } from "../src/core/wechat-api.ts";

const dom = new JSDOM();
const previousParser = globalThis.DOMParser;
globalThis.DOMParser = dom.window.DOMParser;
after(() => { globalThis.DOMParser = previousParser; dom.window.close(); });

const png = "data:image/png;base64,AAEC";
const local = { number: 1, label: "图", source: png, kind: "local", dataUrl: png };

function client() {
  const calls = { body: [], cover: 0 };
  return {
    calls,
    async uploadContentImage(bytes, mime) {
      calls.body.push({ bytes: [...bytes], mime });
      return `https://mmbiz.qpic.cn/body-${calls.body.length}.png`;
    },
    async uploadCover(bytes, mime) {
      calls.cover += 1;
      return "COVER_ID";
    },
  };
}

test("local images are uploaded once, WeChat URLs are kept, and the cover becomes thumb_media_id", async () => {
  const fake = client();
  const html = '<section><p><span leaf="">正文</span></p><img src="' + png + '"><img src="' + png + '"><img src="https://mmbiz.qpic.cn/a.png"></section>';
  const prepared = await prepareDraft({
    title: "标题",
    author: "作者",
    html,
    plainText: "栏目 / 01\n标题\n作者\n第一段正文。",
    images: [local, { ...local, number: 2 }],
    coverBytes: new Uint8Array([9, 8, 7]).buffer,
    coverMime: "image/png",
    client: fake,
  });
  assert.equal(prepared.uploadedImages, 1);
  assert.equal(fake.calls.cover, 1);
  assert.equal(fake.calls.body.length, 1);
  assert.equal(prepared.article.thumb_media_id, "COVER_ID");
  assert.equal(prepared.article.title, "标题");
  assert.equal(prepared.article.digest, "第一段正文。");
  assert.equal((prepared.article.content.match(/mmbiz\.qpic\.cn\/body-1\.png/g) || []).length, 2);
  assert.equal(prepared.article.content.includes("data:image"), false);
  assert.match(prepared.article.content, /mmbiz\.qpic\.cn\/a\.png/);
});

test("external images, missing images and invalid titles stop before uploads", async () => {
  const fake = client();
  const base = { title: "标题", author: "", plainText: "正文", coverBytes: new Uint8Array([1]).buffer, coverMime: "image/png", client: fake };
  await assert.rejects(prepareDraft({ ...base, html: '<section><img src="https://example.com/a.png"></section>', images: [{ number: 1, label: "外链", source: "https://example.com/a.png", kind: "remote" }] }), /不能直接上传/);
  await assert.rejects(prepareDraft({ ...base, html: "<section>正文</section>", images: [{ number: 1, label: "缺图", source: "a.png", kind: "local", issue: "找不到文件" }] }), /不能直接上传/);
  await assert.rejects(prepareDraft({ ...base, title: "长".repeat(33), html: "<section>正文</section>", images: [] }), /32 字/);
  assert.equal(fake.calls.body.length, 0);
  assert.equal(fake.calls.cover, 0);
});

test("remote image address problems are reported before any download or upload", async () => {
  const fake = client();
  const images = [
    { number: 1, label: "甲", source: "https://example.com/a.png", kind: "remote" },
    { number: 2, label: "乙", source: "https://cdn.example.org/b.png", kind: "remote" },
    { number: 3, label: "丙", source: "http://example.com/c.png", kind: "remote" },
    { number: 4, label: "丁", source: "https://192.168.1.8/d.png", kind: "remote" },
  ];
  assert.equal(remoteImageProblem(images.slice(0, 2)), null);
  const problem = remoteImageProblem(images);
  assert.match(problem, /2 张外链图片无法转存/);
  assert.match(problem, /图片 3（丙）：.*HTTPS/);
  // Unparsable addresses are caught as well instead of failing mid-upload.
  assert.match(remoteImageProblem([{ number: 7, label: "戊", source: "https://", kind: "remote" }]), /地址无效/);
  // The same gate guards the core path, so nothing is downloaded or uploaded.
  let downloads = 0;
  await assert.rejects(prepareDraft({
    title: "标题", author: "", html: "<section>正文</section>", plainText: "正文", images,
    coverBytes: new Uint8Array([1]).buffer, coverMime: "image/png", client: fake,
    fetchRemoteImage: async () => { downloads += 1; return { bytes: new Uint8Array([1]).buffer, mime: "image/png" }; },
  }), /外链图片无法转存/);
  assert.equal(downloads, 0);
  assert.equal(fake.calls.body.length, 0);
  assert.equal(fake.calls.cover, 0);
  assert.deepEqual(remoteImageHosts(images), ["example.com", "cdn.example.org"]);
  assert.deepEqual(remoteImageHosts([{ number: 1, label: "协议相对", source: "//images.example.net/a.png", kind: "remote" }]), ["images.example.net"]);
});

test("HTTPS remote images are downloaded, uploaded to WeChat and replaced in the draft", async () => {
  const fake = client();
  let downloads = 0;
  const prepared = await prepareDraft({
    title: "标题",
    author: "",
    html: '<section><img src="https://example.com/a.png"><img src="https://example.com/a.png"></section>',
    plainText: "正文",
    images: [{ number: 1, label: "外链", source: "https://example.com/a.png", kind: "remote" }, { number: 2, label: "外链", source: "https://example.com/a.png", kind: "remote" }],
    coverBytes: new Uint8Array([1]).buffer,
    coverMime: "image/png",
    client: fake,
    fetchRemoteImage: async () => { downloads += 1; return { bytes: new Uint8Array([1, 2, 3]).buffer, mime: "image/png" }; },
  });
  assert.equal(downloads, 1);
  assert.equal(fake.calls.body.length, 1);
  assert.equal(prepared.remoteImages, 1);
  assert.equal((prepared.article.content.match(/mmbiz\.qpic\.cn\/body-1\.png/g) || []).length, 2);
  assert.equal(prepared.article.content.includes("example.com"), false);
});

test("an image failure identifies the source and reports partial upload progress", async () => {
  const secondPng = "data:image/png;base64,AAED";
  const second = { number: 2, label: "第二张示意图", source: "b.png", kind: "local", dataUrl: secondPng };
  let uploads = 0, covers = 0;
  const fake = {
    async uploadContentImage() {
      uploads += 1;
      if (uploads === 2) throw new Error("upload quota");
      return "https://mmbiz.qpic.cn/body-1.png";
    },
    async uploadCover() { covers += 1; return "COVER_ID"; },
  };
  await assert.rejects(prepareDraft({
    title: "标题",
    author: "",
    html: `<section><img src="${png}"><img src="${secondPng}"></section>`,
    plainText: "正文",
    images: [local, second],
    coverBytes: new Uint8Array([1]).buffer,
    coverMime: "image/png",
    client: fake,
  }), (error) => {
    assert.match(error.message, /图片 2（第二张示意图）/);
    assert.match(error.message, /已上传 1\/2 张/);
    assert.match(error.message, /upload quota/);
    return true;
  });
  assert.equal(covers, 0);
});

test("oversized content is rejected before the permanent cover upload", async () => {
  const fake = client();
  await assert.rejects(prepareDraft({
    title: "标题",
    author: "",
    html: `<section>${"长".repeat(20000)}</section>`,
    plainText: "正文",
    images: [],
    coverBytes: new Uint8Array([1]).buffer,
    coverMime: "image/png",
    client: fake,
  }), /2 万字/);
  assert.equal(fake.calls.cover, 0);
});

test("heavy inline-styled HTML under 20k visible chars and 1 MB is allowed", async () => {
  const fake = client();
  const styled = `<section>${`<p style="font-size:16px;color:#35465b;line-height:1.85">字</p>`.repeat(500)}</section>`;
  assert.ok(styled.length > 25000);
  const prepared = await prepareDraft({
    title: "标题",
    author: "",
    html: styled,
    plainText: "字".repeat(500),
    images: [],
    coverBytes: new Uint8Array([1]).buffer,
    coverMime: "image/png",
    client: fake,
  });
  assert.ok(prepared.article.content.length > 25000);
  assert.equal(fake.calls.cover, 1);
});

test("digest skips the header and is capped at 120 characters", () => {
  assert.equal(draftDigest("栏目 / 01\n标题\n作者\n第一段正文。\n第二段。", "标题", "作者"), "第一段正文。 第二段。");
  assert.equal([...draftDigest("正文".repeat(100), "标题")].length, 120);
});

test("a matching cached cover is reused without another permanent upload", async () => {
  const fake = client();
  const prepared = await prepareDraft({
    title: "标题",
    author: "",
    html: `<section><img src="${png}"></section>`,
    plainText: "正文",
    images: [local],
    coverBytes: new Uint8Array([9, 8, 7]).buffer,
    coverMime: "image/png",
    client: fake,
    cachedCoverMediaId: (hash) => {
      assert.match(hash, /^[a-f0-9]{64}$/);
      return "CACHED_COVER";
    },
  });
  assert.equal(fake.calls.cover, 0);
  assert.equal(fake.calls.body.length, 1);
  assert.equal(prepared.coverMediaId, "CACHED_COVER");
  assert.equal(prepared.coverReused, true);
  assert.equal(prepared.article.thumb_media_id, "CACHED_COVER");
});

test("an invalid cached cover is refreshed once without recreating the draft", async () => {
  const prepared = {
    article: { title: "标题", content: "<p>正文</p>", thumb_media_id: "CACHED" },
    uploadedImages: 0,
    coverMediaId: "CACHED",
    coverHash: "hash",
    coverReused: true,
  };
  let updates = 0, creates = 0, refreshes = 0;
  const fake = {
    async updateDraft() { updates += 1; if (updates === 1) throw new WechatApiError("invalid media", 40007); },
    async createDraft() { creates += 1; return "NEW"; },
  };
  const saved = await savePreparedDraft({
    client: fake,
    mediaId: "DRAFT",
    createNew: false,
    prepared,
    refreshCover: async () => { refreshes += 1; return { mediaId: "FRESH", hash: "hash" }; },
  });
  assert.equal(saved.created, false);
  assert.equal(saved.mediaId, "DRAFT");
  assert.equal(saved.prepared.article.thumb_media_id, "FRESH");
  assert.equal(updates, 2);
  assert.equal(creates, 0);
  assert.equal(refreshes, 1);
});

test("a missing remote draft is recreated after the update reports 40007", async () => {
  const prepared = {
    article: { title: "标题", content: "<p>正文</p>", thumb_media_id: "FRESH" },
    uploadedImages: 0,
    coverMediaId: "FRESH",
    coverHash: "hash",
    coverReused: false,
  };
  let creates = 0;
  const saved = await savePreparedDraft({
    client: {
      async updateDraft() { throw new WechatApiError("missing", 40007); },
      async createDraft() { creates += 1; return "NEW_DRAFT"; },
    },
    mediaId: "OLD_DRAFT",
    createNew: false,
    prepared,
    refreshCover: async () => { throw new Error("fresh cover must not be uploaded again"); },
  });
  assert.equal(saved.created, true);
  assert.equal(saved.mediaId, "NEW_DRAFT");
  assert.equal(creates, 1);
});

test("author length error reports the trimmed length", async () => {
  const fake = client();
  await assert.rejects(prepareDraft({
    title: "标题",
    author: `  ${"作".repeat(17)}  `,
    html: "<section><p>正文</p></section>",
    plainText: "正文",
    images: [],
    coverBytes: new Uint8Array([1]).buffer,
    coverMime: "image/png",
    client: fake,
  }), /作者 17 字/);
});

test("uppercase DATA:image/ URLs are uploaded as body images", async () => {
  const fake = client();
  const dataUrl = "DATA:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const prepared = await prepareDraft({
    title: "标题",
    author: "",
    html: `<section><p><img src="${dataUrl}"></p></section>`,
    plainText: "正文",
    images: [{ number: 1, label: "图", source: dataUrl, kind: "embedded", dataUrl }],
    coverBytes: new Uint8Array([1]).buffer,
    coverMime: "image/png",
    client: fake,
  });
  assert.equal(fake.calls.body.length, 1);
  assert.equal(prepared.uploadedImages, 1);
  assert.match(prepared.article.content, /mmbiz\.qpic\.cn/);
});

test("oversized draft HTML stops before uploading body images, while large data URLs are not miscounted", async () => {
  const fake = client();
  await assert.rejects(prepareDraft({
    title: "标题",
    author: "",
    html: `<section><img src="${png}">${"长".repeat(20000)}</section>`,
    plainText: "正文",
    images: [local],
    coverBytes: new Uint8Array([1]).buffer,
    coverMime: "image/png",
    client: fake,
  }), /2 万字/);
  assert.equal(fake.calls.body.length, 0);
  assert.equal(fake.calls.cover, 0);

  const hugeDataUrl = `data:image/png;base64,${"A".repeat(25000)}`;
  const okFake = client();
  await prepareDraft({
    title: "标题",
    author: "",
    html: `<section><p>短正文</p><img src="${hugeDataUrl}"></section>`,
    plainText: "短正文",
    images: [{ number: 1, label: "图", source: hugeDataUrl, kind: "embedded", dataUrl: hugeDataUrl }],
    coverBytes: new Uint8Array([1]).buffer,
    coverMime: "image/png",
    client: okFake,
  });
  assert.equal(okFake.calls.body.length, 1);
  assert.equal(okFake.calls.cover, 1);
});

test("already-optimized embedded Mermaid images are not double-optimized during prepareDraft", async () => {
  const fake = client();
  const base64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const dataUrl = `data:image/png;base64,${base64}`;
  const validCover = Uint8Array.from(Buffer.from(base64, "base64"));
  const origBitmap = globalThis.createImageBitmap;
  let bitmapCalls = 0;
  globalThis.createImageBitmap = async () => {
    bitmapCalls += 1;
    throw new Error("should not re-decode already-optimized embedded image");
  };
  try {
    const prepared = await prepareDraft({
      title: "标题",
      author: "",
      html: `<section><p><img src="${dataUrl}"></p></section>`,
      plainText: "正文",
      images: [{ number: 1, label: "Mermaid 图表", source: dataUrl, kind: "embedded", dataUrl, optimized: true }],
      coverBytes: validCover.buffer,
      coverMime: "image/png",
      imageOptimization: "wechat-hd",
      client: fake,
    });
    assert.equal(bitmapCalls, 0);
    assert.equal(prepared.uploadedImages, 1);
    assert.equal(prepared.transformedImages, 0);
  } finally {
    globalThis.createImageBitmap = origBitmap;
  }
});

test("already-prepared local images under 1 MB are not double-compressed when uploading draft", async () => {
  const prevBitmap = globalThis.createImageBitmap;
  let decodeCalls = 0;
  globalThis.createImageBitmap = async () => {
    decodeCalls += 1;
    return { width: 1200, height: 800, close() {} };
  };
  try {
    // 800 KB payload (>= wechat-hd 750 KB threshold, < 1 MB WeChat limit)
    const raw = new Uint8Array(800 * 1024);
    raw.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x20, 0x04, 0xb0], 0);
    const dataUrl = `data:image/jpeg;base64,${Buffer.from(raw).toString("base64")}`;
    const fake = client();
    const cover = new Uint8Array(64);
    cover.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x04, 0xb0], 0);
    const prepared = await prepareDraft({
      title: "标题",
      author: "",
      html: `<section><img src="${dataUrl}"></section>`,
      plainText: "正文",
      images: [{ number: 1, label: "已预处理图", source: "assets/photo.jpg", kind: "local", dataUrl }],
      coverBytes: cover.buffer,
      coverMime: "image/jpeg",
      imageOptimization: "wechat-hd",
      client: fake,
    });
    assert.equal(decodeCalls, 0);
    assert.equal(prepared.transformedImages, 0);
    assert.equal(fake.calls.body.length, 1);
  } finally {
    globalThis.createImageBitmap = prevBitmap;
  }
});

test("draftDigest only matches the title in the top header lines", () => {
  const plain = "第一段。\n第二段。\n第三段。\n小结标题\n第四段正文。";
  assert.equal(draftDigest(plain, "小结标题"), "第一段。 第二段。 第三段。 小结标题 第四段正文。");
  assert.equal(draftDigest("栏目\n小结标题\n作者\n正文。", "小结标题", "作者"), "正文。");
});

test("prepareDraft prefers bodyPlainText so header decorations and footer never leak into digest", async () => {
  const rendered = renderDocumentOutput(
    "第一段正文。\n\n第二段正文。",
    "文章标题",
    "老卫工坊",
    "老卫",
    "技术随笔",
    "03",
    undefined,
    { showTitle: false, showAccount: true, bodySignature: "文 / 老卫", footerEnabled: true, footerText: "底部签名", legacyDecorations: false },
  );
  assert.match(rendered.plainText, /技术随笔/);
  assert.match(rendered.plainText, /底部签名/);
  assert.equal(rendered.bodyPlainText.includes("技术随笔"), false);
  assert.equal(rendered.bodyPlainText.includes("老卫工坊"), false);
  assert.equal(rendered.bodyPlainText.includes("底部签名"), false);

  const fake = client();
  const prepared = await prepareDraft({
    title: "文章标题",
    author: "老卫",
    html: rendered.html,
    plainText: rendered.plainText,
    bodyPlainText: rendered.bodyPlainText,
    images: [],
    coverBytes: new Uint8Array([1]).buffer,
    coverMime: "image/png",
    client: fake,
  });
  assert.equal(prepared.article.digest, "第一段正文。 第二段正文。");
  assert.equal(draftDigestFromBody("   \n ", "纯图文章标题"), "纯图文章标题");
});

test("prepareDraft updates data-w for resized local images and transferred remote images", async () => {
  const prevBitmap = globalThis.createImageBitmap;
  const prevCreateEl = globalThis.createEl;
  globalThis.createImageBitmap = async () => ({ width: 2400, height: 1200, close() {} });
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
      resolve(new Blob([new Uint8Array(64 * 1024)], { type: mime }));
    },
  });
  try {
    const big = new Uint8Array(1100 * 1024);
    big.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x04, 0xb0, 0x09, 0x60], 0);
    const localUrl = `data:image/jpeg;base64,${Buffer.from(big).toString("base64")}`;
    const remoteUrl = "https://img.example.com/photo.jpg";
    const remoteBytes = new Uint8Array(800 * 1024);
    remoteBytes.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x04, 0xb0, 0x09, 0x60], 0);
    const fake = client();
    const cover = new Uint8Array(64);
    cover.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x04, 0xb0], 0);
    const prepared = await prepareDraft({
      title: "标题",
      author: "",
      html: `<section><img src="${localUrl}" data-w="2400"><img src="${remoteUrl}"><img src="${remoteUrl}"></section>`,
      plainText: "正文",
      images: [
        { number: 1, label: "本地大图", source: "a.jpg", kind: "local", dataUrl: localUrl },
        { number: 2, label: "外链图", source: remoteUrl, kind: "remote" },
        { number: 3, label: "外链图重复", source: remoteUrl, kind: "remote" },
      ],
      coverBytes: cover.buffer,
      coverMime: "image/jpeg",
      imageOptimization: "wechat-hd",
      fetchRemoteImage: async () => ({ bytes: remoteBytes.buffer, mime: "image/jpeg" }),
      client: fake,
    });
    const doc = new dom.window.DOMParser().parseFromString(prepared.article.content, "text/html");
    const imgs = [...doc.querySelectorAll("img")];
    assert.equal(imgs.length, 3);
    assert.equal(imgs[0].getAttribute("data-w"), "1440");
    assert.equal(imgs[1].getAttribute("data-w"), "1440");
    assert.equal(imgs[2].getAttribute("data-w"), "1440");
  } finally {
    globalThis.createImageBitmap = prevBitmap;
    globalThis.createEl = prevCreateEl;
  }
});

test("compareDraftReadback passes when data-moliu-* attrs are stripped, and flags real mutations", () => {
  const sent = [
    '<section style="color:#333;padding:0">',
    '<p style="font-size:16px">正文 <a href="https://example.com" style="color:#653428">链接</a></p>',
    '<img src="https://mmbiz.qpic.cn/1.png" data-w="800" style="width:100%">',
    '<table style="width:100%"><tr><td style="padding:8px">A</td></tr></table>',
    '<section data-moliu-code="" style="font-family:monospace;background:#20252a;color:#eee">',
    '<p data-moliu-code-line="" style="margin:0"><span leaf="" style="color:inherit">def f():</span></p>',
    '<p data-moliu-code-line="" style="margin:0;padding-left:2.4em;text-indent:-2.4em"><span leaf="" style="color:inherit">\u00a0\u00a0\u00a0\u00a0return 1</span></p>',
    '</section>',
    '</section>',
  ].join("");

  // Equivalent HTML after WeChat strips data-moliu-* attributes.
  const equivalent = sent.replace(/\sdata-moliu-[a-z-]+=""/g, "");
  assert.deepEqual(compareDraftReadback(sent, equivalent).issues, []);

  // Stripped negative text-indent on code lines.
  const noNegIndent = equivalent.replace("text-indent:-2.4em", "text-indent:0");
  assert.ok(compareDraftReadback(sent, noNegIndent).issues.some((s) => /负 text-indent/.test(s)));

  // Collapsed NBSP indent, missing image, missing table, stripped link.
  const mutated = [
    '<section style="color:#333">',
    '<p>正文 <a>链接</a></p>',
    '<section style="font-family:monospace"><p style="margin:0">def f():</p><p style="margin:0;text-indent:-2.4em">return 1</p></section>',
    '</section>',
  ].join("");
  const issues = compareDraftReadback(sent, mutated).issues;
  assert.ok(issues.some((s) => /图片/.test(s)));
  assert.ok(issues.some((s) => /表格/.test(s)));
  assert.ok(issues.some((s) => /代码缩进/.test(s)));
  assert.ok(issues.some((s) => /外链/.test(s)));

  // WeChat lazy-load data-src should pass; missing both src and data-src should fail.
  const lazySent = '<section><img src="https://mmbiz.qpic.cn/1.png"></section>';
  assert.deepEqual(compareDraftReadback(lazySent, '<section><img data-src="https://mmbiz.qpic.cn/1.png"></section>').issues, []);
  assert.ok(compareDraftReadback(lazySent, "<section><img></section>").issues.some((s) => /图片/.test(s)));
});

test("compareDraftReadback ignores inter-tag whitespace changes between block tags and avoids nested code double counting", () => {
  const rendered = renderDocumentOutput(
    "第一段文字。\n\n第二段文字。\n\n```python\nx = 1\ny = 2\n```",
    "标题",
    "号",
    "",
    "",
    "",
  );
  const minified = rendered.html.replace(/>\s+</g, "><");
  const prettified = rendered.html.replace(/<\/p><p/g, "</p>\n<p");
  assert.deepEqual(compareDraftReadback(rendered.html, minified).issues, []);
  assert.deepEqual(compareDraftReadback(rendered.html, prettified).issues, []);
  assert.ok(compareDraftReadback(rendered.html, rendered.html.replace("第二段文字", "被修改文字")).issues.some((s) => /正文文字/.test(s)));

  // Nested <pre> inside a monospace <section> must not double-count code lines/indent.
  const sent = '<section><section data-moliu-code="" style="font-family:monospace"><p data-moliu-code-line="">a</p><p data-moliu-code-line="">\u00a0\u00a0b</p></section></section>';
  const wrapped = '<section><section style="font-family:monospace"><pre><p>a</p><p>\u00a0\u00a0b</p></pre></section></section>';
  assert.deepEqual(compareDraftReadback(sent, wrapped).issues, []);
});
