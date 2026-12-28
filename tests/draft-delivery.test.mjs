import test, { after } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>");
const prev = {
  DOMParser: globalThis.DOMParser,
  window: globalThis.window,
};
globalThis.DOMParser = dom.window.DOMParser;
globalThis.window = dom.window;
globalThis.__moliuDraftNotices = [];

after(() => {
  if (prev.DOMParser === undefined) delete globalThis.DOMParser;
  else globalThis.DOMParser = prev.DOMParser;
  if (prev.window === undefined) delete globalThis.window;
  else globalThis.window = prev.window;
  dom.window.close();
});

const result = await build({
  entryPoints: ["src/ui/draft-delivery.ts"],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  plugins: [{
    name: "obsidian-stub",
    setup(build) {
      build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
      build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
        contents: `
          export class Notice {
            constructor(message) { this.message = message; globalThis.__moliuDraftNotices.push(message); }
            setMessage(message) { this.message = message; }
            hide() {}
          }
          export async function requestUrl() { throw new Error("requestUrl is not available in tests"); }
        `,
      }));
    },
  }],
});

const { executeDraftSave } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);

test("executeDraftSave does not revive a deleted note's draft record when upload finishes after deletion", async () => {
  globalThis.__moliuDraftNotices = [];
  const file = { path: "notes/deleted.md", basename: "deleted" };
  const coverFile = { path: "covers/hero.png", basename: "hero" };
  const draft = {
    title: "测试标题", titleEdited: false, author: "", account: "", label: "", number: "",
    theme: "editorial", showTitle: false, showAccount: false, bodySignature: "",
    footerEnabled: false, footerText: "", coverTitle: "测试标题", coverEdited: false,
    coverPath: coverFile.path, legacyDecorations: false, draftMediaId: "", draftAppId: "", draftUpdatedAt: 0,
  };
  let savedDrafts = 0, persists = 0, updatedCurrent = 0;
  const cachedCovers = [];
  const plugin = {
    drafts: {},
    getWechatClient: () => ({
      async uploadCover() { return "COVER_MEDIA_ID"; },
      async createDraft() { return "DRAFT_MEDIA_ID"; },
      async getDraft() { return { title: "测试标题", thumbMediaId: "COVER_MEDIA_ID", updateTime: 1 }; },
    }),
    getWechatCoverMediaId: () => "",
    cacheWechatCoverMedia: (appId, hash, mediaId) => { cachedCovers.push({ appId, hash, mediaId }); },
    async persist() { persists += 1; },
    async saveArticleDraft(path, value) { savedDrafts += 1; plugin.drafts[path] = value; },
  };
  const app = {
    vault: {
      readBinary: async () => new Uint8Array([1, 2, 3]).buffer,
      getFileByPath: (path) => (path === file.path ? null : coverFile),
    },
  };
  await executeDraftSave({
    app,
    plugin,
    job: {
      article: {
        title: "测试标题", hasSourceTitle: true, markdown: "正文",
        html: "<section><p>正文</p></section>", plainText: "正文",
        assets: [], images: [], imageSources: {},
      },
      file,
      draft,
      coverFile,
      appId: "wx-demo",
      secret: "sec-demo",
    },
    createNew: true,
    isCurrentFile: () => false,
    getCurrentDraft: () => draft,
    onUpdateCurrentDraft: () => { updatedCurrent += 1; },
  });

  assert.equal(savedDrafts, 0);
  assert.equal(plugin.drafts[file.path], undefined);
  assert.equal(updatedCurrent, 0);
  assert.ok(persists >= 1, "expected cover cache to be persisted");
  assert.ok(cachedCovers.some((item) => item.mediaId === "COVER_MEDIA_ID"));
  assert.ok(globalThis.__moliuDraftNotices.some((msg) => /本地笔记已删除/.test(msg)));
});

test("executeDraftSave forwards snapshotted apiBaseUrl/proxyToken and reports local persist result", async () => {
  globalThis.__moliuDraftNotices = [];
  const file = { path: "notes/live.md", basename: "live" };
  const coverFile = { path: "covers/hero.png", basename: "hero" };
  const draft = {
    title: "测试标题", titleEdited: false, author: "", account: "", label: "", number: "",
    theme: "editorial", showTitle: false, showAccount: false, bodySignature: "",
    footerEnabled: false, footerText: "", coverTitle: "测试标题", coverEdited: false,
    coverPath: coverFile.path, legacyDecorations: false, draftMediaId: "", draftAppId: "", draftUpdatedAt: 0,
  };
  const clientArgs = [];
  const persistResults = [];
  const plugin = {
    drafts: {},
    getWechatClient: (...args) => {
      clientArgs.push(args);
      return {
        async uploadCover() { return "COVER_MEDIA_ID"; },
        async createDraft() { return "DRAFT_MEDIA_ID"; },
        async getDraft() { return { title: "测试标题", thumbMediaId: "COVER_MEDIA_ID", updateTime: 1 }; },
      };
    },
    getWechatCoverMediaId: () => "",
    cacheWechatCoverMedia: () => {},
    async persist() {},
    async saveArticleDraft(path, value) { plugin.drafts[path] = value; },
  };
  const app = {
    vault: {
      readBinary: async () => new Uint8Array([1, 2, 3]).buffer,
      getFileByPath: (path) => (path === file.path ? file : coverFile),
    },
  };
  const baseOptions = {
    app,
    plugin,
    job: {
      article: {
        title: "测试标题", hasSourceTitle: true, markdown: "正文",
        html: "<section><p>正文</p></section>", plainText: "正文",
        assets: [], images: [], imageSources: {},
      },
      file,
      draft,
      coverFile,
      appId: "wx-demo",
      secret: "sec-demo",
      apiBaseUrl: "https://proxy.example.com/wx",
      proxyToken: "tok-demo",
    },
    createNew: true,
    isCurrentFile: () => true,
    getCurrentDraft: () => draft,
    onUpdateCurrentDraft: () => {},
    onDraftPersistResult: (saved) => { persistResults.push(saved); },
  };

  await executeDraftSave(baseOptions);
  assert.deepEqual(clientArgs, [["wx-demo", "sec-demo", "https://proxy.example.com/wx", "tok-demo"]]);
  assert.deepEqual(persistResults, [true]);

  plugin.saveArticleDraft = async () => { throw new Error("disk full"); };
  await executeDraftSave(baseOptions);
  assert.deepEqual(persistResults, [true, false]);

  let pluginCalls = 0;
  const overrideCalls = [];
  plugin.saveArticleDraft = async () => { pluginCalls += 1; };
  await executeDraftSave({
    ...baseOptions,
    saveArticleDraft: async (path, value) => { overrideCalls.push({ path, mediaId: value.draftMediaId }); },
  });
  assert.equal(pluginCalls, 0);
  assert.deepEqual(overrideCalls, [{ path: file.path, mediaId: "DRAFT_MEDIA_ID" }]);
  assert.deepEqual(persistResults, [true, false, true]);
});

test("executeDraftSave compares draft/get content and warns when WeChat modifies structure", async () => {
  globalThis.__moliuDraftNotices = [];
  const file = { path: "notes/readback.md", basename: "readback" };
  const coverFile = { path: "covers/hero.png", basename: "hero" };
  const draft = {
    title: "测试标题", titleEdited: false, author: "", account: "", label: "", number: "",
    theme: "editorial", showTitle: false, showAccount: false, bodySignature: "",
    footerEnabled: false, footerText: "", coverTitle: "测试标题", coverEdited: false,
    coverPath: coverFile.path, legacyDecorations: false, draftMediaId: "", draftAppId: "", draftUpdatedAt: 0,
  };
  let remoteContent = '<section><p>正文</p><a href="https://example.com">链接</a></section>';
  const plugin = {
    drafts: {},
    getWechatClient: () => ({
      async uploadCover() { return "COVER_MEDIA_ID"; },
      async createDraft() { return "DRAFT_MEDIA_ID"; },
      async getDraft() { return { title: "测试标题", thumbMediaId: "COVER_MEDIA_ID", updateTime: 1, content: remoteContent }; },
    }),
    getWechatCoverMediaId: () => "",
    cacheWechatCoverMedia: () => {},
    async persist() {},
    async saveArticleDraft(path, value) { plugin.drafts[path] = value; },
  };
  const app = {
    vault: {
      readBinary: async () => new Uint8Array([1, 2, 3]).buffer,
      getFileByPath: (path) => (path === file.path ? file : coverFile),
    },
  };
  const opts = {
    app,
    plugin,
    job: {
      article: {
        title: "测试标题", hasSourceTitle: true, markdown: "正文",
        html: '<section><p>正文</p><a href="https://example.com">链接</a></section>',
        plainText: "正文 链接",
        assets: [], images: [], imageSources: {},
      },
      file,
      draft,
      coverFile,
      appId: "wx-demo",
      secret: "sec-demo",
    },
    createNew: true,
    isCurrentFile: () => true,
    getCurrentDraft: () => draft,
    onUpdateCurrentDraft: () => {},
  };

  await executeDraftSave(opts);
  assert.ok(globalThis.__moliuDraftNotices.some((msg) => /已核对标题、封面与正文结构一致/.test(msg)));

  globalThis.__moliuDraftNotices = [];
  remoteContent = "<section><p>正文</p><a>链接</a></section>";
  await executeDraftSave(opts);
  assert.ok(globalThis.__moliuDraftNotices.some((msg) => /部分外链被微信移除或降级/.test(msg)));
});
