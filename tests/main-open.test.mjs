import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

globalThis.__moliuNotices = [];

// The real plugin entry decides where the workbench opens. Obsidian is replaced
// by a workspace with two roots, so the place of each leaf is all a test sees.
const result = await build({
  stdin: {
    contents: `
      export { default as MoliuPlugin } from "./src/main.ts";
      export { EditorialWorkspaceView, WORKSPACE_VIEW_TYPE } from "./src/ui/workspace-view.ts";
    `,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts",
  },
  bundle: true, write: false,
  loader: { ".png": "dataurl", ".svg": "dataurl", ".webp": "dataurl", ".woff2": "dataurl" },
  format: "esm", platform: "node", external: ["electron"],
  plugins: [{ name: "host-adapter", setup(build) {
    build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "test" }));
    build.onLoad({ filter: /.*/, namespace: "test" }, () => ({ contents: `
      export class Component {
        constructor() { this._cleanups = []; }
        register(callback) { if (typeof callback === "function") this._cleanups.push(callback); }
        registerEvent() {}
        unload() { for (const callback of this._cleanups.splice(0)) callback(); }
      }
      export class Plugin extends Component {
        constructor(app, manifest) { super(); this.app = app; this.manifest = manifest; this.ribbon = []; this.commands = []; }
        addRibbonIcon(icon, title, callback) { this.ribbon.push({ icon, title, callback }); return {}; }
        addCommand(command) { this.commands.push(command); }
        registerView() {}
        addSettingTab(tab) { this.settingTab = tab; }
        async loadData() { return null; }
      }
      export class PluginSettingTab {
        constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = { isConnected: false }; this.updates = 0; }
        update() { this.updates += 1; }
      }
      export class ItemView {
        constructor(leaf) { this.leaf = leaf; this.app = leaf.app; this.contentEl = { empty() {}, querySelectorAll() { return []; } }; }
        async setState() {}
      }
      export class Notice { constructor(message) { globalThis.__moliuNotices.push(message); } }
      export class Modal {}
      export class Setting {
        setName() { return this; } setDesc() { return this; } addText() { return this; }
        addButton() { return this; } addToggle() { return this; }
      }
      export class FuzzySuggestModal {}
      export class MarkdownView {}
      export class TFile {}
      export function setIcon() {}
      export function addIcon() {}
      export function removeIcon() {}
      export function normalizePath(path) { return path; }
      export async function loadMermaid() { throw new Error("loadMermaid is not available in tests"); }
      export async function requestUrl() { throw new Error("requestUrl is not available in tests"); }
    ` }));
  } }],
});
const { MoliuPlugin, EditorialWorkspaceView, WORKSPACE_VIEW_TYPE } =
  await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);

// The ribbon callback is fire-and-forget; a macrotask tick lets its promise chain finish.
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function host({ data = { sidebarInitialized: true }, layoutReady = true, initialLeaves = [], getRightLeaf } = {}) {
  const activeFile = { path: "note.md", basename: "note", extension: "md" };
  const roots = { right: {}, main: {}, other: {} };
  const calls = { revealed: [], rightLeaves: 0, tabs: 0, saves: 0, savedData: [] };
  const vaultHandlers = new Map();
  const readyCallbacks = [];
  let plugin;
  const workspace = {
    rightSplit: roots.right, rootSplit: roots.main, leaves: [],
    getLeavesOfType: (type) => workspace.leaves.filter((leaf) => leaf.type === type),
    getActiveFile: () => activeFile,
    on: () => ({}),
    onLayoutReady(callback) {
      if (layoutReady) callback();
      else readyCallbacks.push(callback);
    },
    requestSaveLayout() {},
    async revealLeaf(leaf) { calls.revealed.push(leaf); },
    // Leaves are created on demand the way the sidedock and "tab" do it.
    getRightLeaf(split) {
      assert.equal(split, false);
      calls.rightLeaves += 1;
      if (getRightLeaf) return getRightLeaf();
      return addLeaf("right");
    },
    getLeaf(mode) { assert.equal(mode, "tab"); calls.tabs += 1; return addLeaf("main"); },
  };
  function addLeaf(side) {
    const leaf = {
      side, type: undefined, view: null, isDeferred: false, detached: false, loads: 0, setViewStates: [],
      app: { workspace },
      getRoot: () => roots[side],
      async loadIfDeferred() { leaf.loads += 1; leaf.isDeferred = false; leaf.view = workbench(leaf, { file: "old.md" }); },
      async setViewState(state) {
        leaf.setViewStates.push(state);
        leaf.type = state.type;
        // A fresh view loads the active note; a moved one keeps the note it was showing.
        leaf.view = workbench(leaf, state.state.file ? state.state : { file: activeFile.path });
      },
      detach() { leaf.detached = true; workspace.leaves = workspace.leaves.filter((other) => other !== leaf); },
    };
    workspace.leaves.push(leaf);
    return leaf;
  }
  function workbench(leaf, state) {
    const view = new EditorialWorkspaceView(leaf, plugin);
    view.state = state; view.follows = []; view.refreshes = 0;
    view.getState = () => view.state;
    view.shouldFollow = () => true;
    view.setArticleFile = (file) => { view.follows.push(file.path); view.state = { file: file.path }; };
    view.refresh = async () => { view.refreshes += 1; };
    return view;
  }
  const vault = {
    on(name, handler) {
      if (!vaultHandlers.has(name)) vaultHandlers.set(name, []);
      vaultHandlers.get(name).push(handler);
      return {};
    },
    trigger(name, ...args) { for (const handler of vaultHandlers.get(name) || []) handler(...args); },
  };
  plugin = new MoliuPlugin({ workspace, vault }, { id: "moliu-publisher" });
  plugin.loadData = async () => data;
  plugin.saveData = async (snapshot) => { calls.saves += 1; calls.savedData.push(snapshot); };
  for (const side of initialLeaves) {
    const leaf = addLeaf(side);
    leaf.type = WORKSPACE_VIEW_TYPE;
    leaf.view = workbench(leaf, { file: "old.md" });
  }
  await plugin.onload();
  return {
    plugin, workspace, vault, calls, activeFile,
    flushLayoutReady: async () => {
      for (const callback of readyCallbacks.splice(0)) callback();
      await settle();
    },
    ribbon: plugin.ribbon[0],
    command: (id) => plugin.commands.find((entry) => entry.id === id),
    opened: (side) => { const leaf = addLeaf(side); leaf.type = WORKSPACE_VIEW_TYPE; leaf.view = workbench(leaf, { file: "old.md" }); return leaf; },
    deferred: (side) => { const leaf = addLeaf(side); leaf.type = WORKSPACE_VIEW_TYPE; leaf.isDeferred = true; leaf.view = {}; return leaf; },
  };
}

test("the ribbon button and 打开墨流排版 open the workbench in the right sidebar", async () => {
  for (const run of [async (h) => { h.ribbon.callback(); await settle(); }, async (h) => { h.command("open-sidebar").callback(); await settle(); }]) {
    const h = await host();
    assert.equal(h.ribbon.title, "打开墨流排版");
    assert.equal(h.command("open-sidebar").name, "打开墨流排版");
    await run(h);
    const [leaf] = h.workspace.leaves;
    assert.equal(leaf.side, "right");
    assert.equal(leaf.setViewStates[0].type, WORKSPACE_VIEW_TYPE);
    assert.deepEqual(h.calls.revealed, [leaf]);
    assert.equal(h.calls.tabs, 0);
    // The fresh view has already loaded the active note, so nothing is refreshed again.
    assert.equal(leaf.view.refreshes, 0);
    assert.deepEqual(leaf.view.follows, []);
  }
});

test("a workbench already in the right sidebar stays where it is", async () => {
  const h = await host();
  const leaf = h.opened("right");
  h.ribbon.callback(); await settle();
  assert.equal(h.calls.rightLeaves, 0);
  assert.equal(h.workspace.leaves.length, 1);
  assert.equal(leaf.detached, false);
  assert.deepEqual(h.calls.revealed, [leaf]);
  // It still follows the note that is active now.
  assert.deepEqual(leaf.view.follows, ["note.md"]);
  assert.equal(leaf.view.refreshes, 1);
});

test("a restored workbench is loaded before it is shown", async () => {
  const h = await host();
  const leaf = h.deferred("right");
  h.ribbon.callback(); await settle();
  assert.equal(leaf.loads, 1);
  assert.equal(h.calls.rightLeaves, 0);
  assert.equal(leaf.detached, false);
  assert.deepEqual(h.calls.revealed, [leaf]);
  assert.equal(leaf.view.refreshes, 1);
});

test("a workbench opened in the main area moves to the right sidebar with its note", async () => {
  const h = await host();
  const old = h.opened("main");
  h.ribbon.callback(); await settle();
  const [leaf] = h.workspace.leaves;
  assert.equal(h.calls.rightLeaves, 1);
  assert.equal(leaf.side, "right");
  assert.equal(old.detached, true);
  assert.deepEqual(leaf.setViewStates[0], { type: WORKSPACE_VIEW_TYPE, state: { file: "old.md" }, active: true });
  assert.deepEqual(h.calls.revealed, [leaf]);
  assert.equal(leaf.view.refreshes, 1);
});

test("在主编辑区打开墨流排版 moves a workbench out of the right sidebar", async () => {
  const h = await host();
  const old = h.opened("right");
  h.command("open-workspace").callback(); await settle();
  assert.equal(h.command("open-workspace").name, "在主编辑区打开墨流排版");
  assert.equal(h.calls.tabs, 1);
  assert.equal(h.calls.rightLeaves, 0);
  const [leaf] = h.workspace.leaves;
  assert.equal(leaf.side, "main");
  assert.equal(old.detached, true);
  assert.deepEqual(leaf.setViewStates[0].state, { file: "old.md" });
  assert.deepEqual(h.calls.revealed, [leaf]);
});

test("在主编辑区打开墨流排版 opens there when no workbench exists", async () => {
  const h = await host();
  h.command("open-workspace").callback(); await settle();
  assert.equal(h.calls.tabs, 1);
  assert.equal(h.calls.rightLeaves, 0);
  const [leaf] = h.workspace.leaves;
  assert.equal(leaf.side, "main");
  assert.deepEqual(leaf.setViewStates[0], { type: WORKSPACE_VIEW_TYPE, state: {}, active: true });
});

test("actions use the workbench where it is and open it on the right when closed", async () => {
  const h = await host();
  const leaf = h.opened("main");
  assert.equal(await h.plugin.activateView(), leaf.view);
  assert.equal(h.calls.rightLeaves, 0);
  assert.equal(h.calls.tabs, 0);
  assert.equal(leaf.detached, false);
  assert.deepEqual(h.calls.revealed, [leaf]);

  const closed = await host();
  const view = await closed.plugin.activateView();
  assert.equal(closed.calls.rightLeaves, 1);
  assert.equal(closed.calls.tabs, 0);
  assert.equal(view, closed.workspace.leaves[0].view);
});

test("a missing right sidebar is reported and leaves nothing behind", async () => {
  globalThis.__moliuNotices = [];
  const h = await host();
  h.workspace.getRightLeaf = () => null;
  h.ribbon.callback(); await settle();
  assert.deepEqual(globalThis.__moliuNotices, ["墨流操作失败：无法打开右侧栏。"]);
  assert.equal(h.workspace.leaves.length, 0);
});

test("a workbench in another root (left sidebar or popout) moves to main or right", async () => {
  const h = await host();
  const old = h.opened("other");
  h.command("open-workspace").callback(); await settle();
  assert.equal(h.calls.tabs, 1);
  assert.equal(old.detached, true);
  assert.equal(h.workspace.leaves[0].side, "main");

  const h2 = await host();
  const old2 = h2.opened("other");
  h2.command("open-sidebar").callback(); await settle();
  assert.equal(h2.calls.rightLeaves, 1);
  assert.equal(old2.detached, true);
  assert.equal(h2.workspace.leaves[0].side, "right");
});

test("vault rename persists only when a tracked draft or cover is renamed", async () => {
  const h = await host();
  h.plugin.drafts["tracked.md"] = { ...h.plugin.getDraft("tracked.md"), coverPath: "covers/hero.png" };
  h.vault.trigger("rename", { path: "unrelated-new.md" }, "unrelated.md");
  await settle();
  assert.equal(h.calls.saves, 0);

  h.vault.trigger("rename", { path: "tracked-new.md" }, "tracked.md");
  await settle();
  assert.equal(h.calls.saves, 1);
  assert.ok(h.plugin.drafts["tracked-new.md"]);
  assert.equal(h.plugin.drafts["tracked.md"], undefined);

  h.vault.trigger("rename", { path: "covers/hero-v2.png" }, "covers/hero.png");
  await settle();
  assert.equal(h.calls.saves, 2);
  assert.equal(h.plugin.drafts["tracked-new.md"].coverPath, "covers/hero-v2.png");
});

test("vault delete removes deleted draft, clears matching coverPath, notifies views, and skips untracked files", async () => {
  const h = await host();
  const deletedViews = [];
  const leaf = h.opened("right");
  leaf.view.handleDelete = (path) => deletedViews.push(path);
  h.plugin.drafts["tracked.md"] = { ...h.plugin.getDraft("tracked.md"), coverPath: "covers/hero.png" };
  h.plugin.drafts["other.md"] = { ...h.plugin.getDraft("other.md"), coverPath: "covers/hero.png" };

  h.vault.trigger("delete", { path: "unrelated.md" });
  await settle();
  assert.equal(h.calls.saves, 0);
  assert.deepEqual(deletedViews, ["unrelated.md"]);

  h.vault.trigger("delete", { path: "tracked.md" });
  await settle();
  assert.equal(h.calls.saves, 1);
  assert.equal(h.plugin.drafts["tracked.md"], undefined);

  h.vault.trigger("delete", { path: "covers/hero.png" });
  await settle();
  assert.equal(h.calls.saves, 2);
  assert.equal(h.plugin.drafts["other.md"].coverPath, null);
});

test("copy and send-draft commands skip openWorkbench refresh so actions refresh only once", async () => {
  const h = await host();
  const leaf = h.opened("right");
  let copied = 0, sent = 0;
  leaf.view.copyArticle = async () => { copied += 1; };
  leaf.view.sendDraft = async () => { sent += 1; };

  await h.plugin.activateView({ refresh: false });
  assert.deepEqual(leaf.view.follows, ["note.md"]);
  assert.equal(leaf.view.refreshes, 0);

  h.command("copy-current-wechat-html").checkCallback(false);
  await settle();
  h.command("send-draft").checkCallback(false);
  await settle();
  assert.equal(copied, 1);
  assert.equal(sent, 1);
  assert.equal(leaf.view.refreshes, 0);
});

test("first enable docks an inactive workbench tab in the right sidebar and persists sidebarInitialized", async () => {
  const h = await host({ data: null, layoutReady: false });
  assert.equal(h.calls.rightLeaves, 0);
  await h.flushLayoutReady();
  assert.equal(h.calls.rightLeaves, 1);
  assert.equal(h.workspace.leaves.length, 1);
  const [leaf] = h.workspace.leaves;
  assert.equal(leaf.side, "right");
  assert.deepEqual(leaf.setViewStates[0], { type: WORKSPACE_VIEW_TYPE, state: {}, active: false });
  assert.deepEqual(h.calls.revealed, []);
  assert.equal(h.calls.saves, 1);
  assert.equal(h.calls.savedData[0].sidebarInitialized, true);
});

test("subsequent startup does not reopen the right sidebar after the user closed it", async () => {
  const h = await host({ data: { sidebarInitialized: true } });
  await settle();
  assert.equal(h.calls.rightLeaves, 0);
  assert.equal(h.workspace.leaves.length, 0);
  assert.equal(h.calls.saves, 0);
});

test("first enable with an existing workbench leaf marks sidebarInitialized without creating a duplicate", async () => {
  const h = await host({ data: null, initialLeaves: ["right"] });
  await settle();
  assert.equal(h.calls.rightLeaves, 0);
  assert.equal(h.workspace.leaves.length, 1);
  assert.equal(h.calls.saves, 1);
  assert.equal(h.calls.savedData[0].sidebarInitialized, true);
});

test("unloading before onLayoutReady prevents first-enable docking and persistence", async () => {
  const h = await host({ data: null, layoutReady: false });
  h.plugin.unload();
  await h.flushLayoutReady();
  assert.equal(h.calls.rightLeaves, 0);
  assert.equal(h.workspace.leaves.length, 0);
  assert.equal(h.calls.saves, 0);
});

test("missing right sidebar on first enable fails quietly without marking sidebarInitialized", async () => {
  globalThis.__moliuNotices = [];
  const h = await host({ data: null, getRightLeaf: () => null });
  await settle();
  assert.equal(h.calls.rightLeaves, 1);
  assert.equal(h.workspace.leaves.length, 0);
  assert.equal(h.calls.saves, 0);
  assert.deepEqual(globalThis.__moliuNotices, []);
});

test("first enable detaches empty right-sidebar leaf if setViewState fails", async () => {
  globalThis.__moliuNotices = [];
  const h = await host({ data: null, layoutReady: false });
  const originalGetRightLeaf = h.workspace.getRightLeaf;
  h.workspace.getRightLeaf = (split) => {
    const leaf = originalGetRightLeaf(split);
    leaf.setViewState = async () => { throw new Error("view init failed"); };
    return leaf;
  };
  await h.flushLayoutReady();
  assert.equal(h.calls.rightLeaves, 1);
  assert.equal(h.workspace.leaves.length, 0);
  assert.equal(h.calls.saves, 0);
  assert.deepEqual(globalThis.__moliuNotices, ["墨流操作失败：view init failed"]);
});

test("unloading closes tracked modals and blocks stale writes to data.json and SecretStorage", async () => {
  const h = await host();
  let secretWrites = 0;
  h.plugin.app.secretStorage = {
    getSecret: () => "",
    setSecret: () => { secretWrites += 1; },
  };
  let openClosed = 0;
  let alreadyClosed = 0;
  h.plugin.trackModal({ close: () => { openClosed += 1; } });
  const untrack = h.plugin.trackModal({ close: () => { alreadyClosed += 1; } });
  untrack();

  h.plugin.unload();
  assert.equal(openClosed, 1);
  assert.equal(alreadyClosed, 0);

  await h.plugin.persist();
  assert.equal(h.calls.saves, 0);

  await assert.rejects(
    h.plugin.persist({ throwOnUnloaded: true }),
    /插件已重新加载/,
  );
  await assert.rejects(
    h.plugin.saveArticleDraft("note.md", h.plugin.getDraft("note.md")),
    /插件已重新加载/,
  );
  assert.equal(h.plugin.drafts["note.md"], undefined);
  assert.equal(h.calls.saves, 0);

  await assert.rejects(
    h.plugin.saveWechatSettings("wx-stale", "gh_stale", "sec-stale", { apiBaseUrl: "https://proxy.example.com/wx", proxyToken: "tok-stale" }),
    /插件已重新加载/,
  );
  assert.equal(h.calls.saves, 0);
  assert.equal(secretWrites, 0);
});

test("onExternalSettingsChange reloads settings atomically, drops deleted drafts, clears WeChat client, updates open views/tab, and serializes after writes", async () => {
  let remoteData = {
    sidebarInitialized: true,
    theme: "editorial",
    imageOptimization: "wechat-hd",
    wechatAppId: "wx-old",
    drafts: {
      "keep.md": { title: "旧标题", titleEdited: true, theme: "editorial" },
      "removed.md": { title: "待删", titleEdited: true },
    },
  };
  const h = await host({ data: remoteData });
  const leaf = h.opened("right");
  const syncCalls = [];
  leaf.view.handleExternalSettingsChange = (imageOptChanged) => { syncCalls.push(imageOptChanged); };
  h.plugin.editorialSettingTab.containerEl.isConnected = true;

  const oldClient = h.plugin.getWechatClient("wx-old", "sec-1");
  assert.equal(h.plugin.getWechatClient("wx-old", "sec-1"), oldClient);

  // Simulate an external sync update (e.g., iCloud / Obsidian Sync)
  remoteData = {
    sidebarInitialized: true,
    theme: "tutorial-blue",
    imageOptimization: "compact",
    wechatAppId: "wx-new",
    wechatApiBaseUrl: "https://proxy.example.com/wx",
    drafts: {
      "keep.md": { title: "同步标题", titleEdited: true, draftMediaId: "M123", draftAppId: "wx-new" },
      "added.md": { title: "新文章", titleEdited: true },
    },
  };
  h.plugin.loadData = async () => remoteData;

  await h.plugin.onExternalSettingsChange();
  // Simulate Obsidian's unconditional host settingTab.update() right after onExternalSettingsChange().
  h.plugin.settingTab?.update();
  assert.equal(h.plugin.settings.theme, "tutorial-blue");
  assert.equal(h.plugin.settings.imageOptimization, "compact");
  assert.equal(h.plugin.settings.wechatAppId, "wx-new");
  assert.equal(h.plugin.settings.wechatApiBaseUrl, "https://proxy.example.com/wx");
  assert.equal(h.plugin.drafts["removed.md"], undefined);
  assert.equal(h.plugin.drafts["keep.md"].title, "同步标题");
  assert.equal(h.plugin.drafts["keep.md"].draftMediaId, "M123");
  assert.equal(h.plugin.drafts["added.md"].title, "新文章");
  assert.notEqual(h.plugin.getWechatClient("wx-old", "sec-1"), oldClient);
  assert.deepEqual(syncCalls, [true]);
  assert.equal(h.plugin.editorialSettingTab.updates, 1);

  // Subsequent persist must NOT resurrect externally deleted drafts
  await h.plugin.persist();
  assert.equal(h.calls.savedData.at(-1).drafts["removed.md"], undefined);

  // Same imageOptimization passes false to view
  h.plugin.loadData = async () => ({ ...remoteData, theme: "classic-green" });
  await h.plugin.onExternalSettingsChange();
  assert.deepEqual(syncCalls, [true, false]);

  // Failed loadData preserves previous valid in-memory state and suppresses host update()
  h.plugin.editorialSettingTab.updates = 0;
  h.plugin.loadData = async () => { throw new Error("sync conflict"); };
  await h.plugin.onExternalSettingsChange();
  h.plugin.settingTab?.update();
  assert.equal(h.plugin.editorialSettingTab.updates, 0);
  assert.equal(h.plugin.settings.theme, "classic-green");
  assert.equal(h.plugin.drafts["keep.md"].draftMediaId, "M123");

  // Serializes behind an in-flight persist
  const order = [];
  let releaseWrite;
  h.plugin.saveData = async () => {
    order.push("write-start");
    await new Promise((resolve) => { releaseWrite = resolve; });
    order.push("write-end");
  };
  h.plugin.loadData = async () => {
    order.push("reload");
    return remoteData;
  };
  const writePromise = h.plugin.persist();
  const reloadPromise = h.plugin.onExternalSettingsChange();
  await settle();
  assert.deepEqual(order, ["write-start"]);
  releaseWrite();
  await Promise.all([writePromise, reloadPromise]);
  assert.deepEqual(order, ["write-start", "write-end", "reload"]);

  // Ignored when unloaded
  h.plugin.unload();
  let readsAfterUnload = 0;
  h.plugin.loadData = async () => { readsAfterUnload += 1; return remoteData; };
  await h.plugin.onExternalSettingsChange();
  assert.equal(readsAfterUnload, 0);
});

test("onExternalSettingsChange respects writeSeq race, unsaved SettingTab state, active focus, and saveWechatSettings notifies views", async () => {
  const h = await host({
    data: { sidebarInitialized: true, theme: "editorial", imageOptimization: "wechat-hd", wechatAppId: "wx-1" },
  });
  const leaf = h.opened("right");
  const syncCalls = [];
  leaf.view.handleExternalSettingsChange = (imageOptChanged) => { syncCalls.push(imageOptChanged); };

  // 1. Overlapping persist() during in-flight loadData() causes stale reload to abort and suppresses host update()
  h.plugin.editorialSettingTab.updates = 0;
  let resolveLoad;
  h.plugin.loadData = () => new Promise((resolve) => { resolveLoad = resolve; });
  h.plugin.saveData = async () => {};
  const reloadTask = h.plugin.onExternalSettingsChange();
  await settle();
  h.plugin.settings = { ...h.plugin.settings, theme: "classic-green" };
  const writeTask = h.plugin.persist();
  resolveLoad({ sidebarInitialized: true, theme: "tutorial-blue", imageOptimization: "compact" });
  await Promise.all([reloadTask, writeTask]);
  h.plugin.settingTab?.update();
  assert.equal(h.plugin.editorialSettingTab.updates, 0);
  assert.equal(h.plugin.settings.theme, "classic-green");
  assert.equal(h.plugin.settings.imageOptimization, "wechat-hd");
  assert.deepEqual(syncCalls, []);

  // 2. SettingTab with unsaved changes blocks external overwrite and suppresses host update()
  h.plugin.editorialSettingTab.saved = false;
  h.plugin.editorialSettingTab.updates = 0;
  let readsWhenUnsaved = 0;
  h.plugin.loadData = async () => { readsWhenUnsaved += 1; return { sidebarInitialized: true, theme: "tutorial-blue" }; };
  await h.plugin.onExternalSettingsChange();
  h.plugin.settingTab?.update();
  assert.equal(readsWhenUnsaved, 0);
  assert.equal(h.plugin.editorialSettingTab.updates, 0);
  assert.equal(h.plugin.settings.theme, "classic-green");

  // 3. refreshIfOpen defers update() when focus is inside settingTab.containerEl and flushes once focus leaves
  h.plugin.editorialSettingTab.saved = true;
  const focusedEl = {};
  const otherInnerEl = {};
  const outsideEl = {};
  const listeners = new Map();
  const timers = [];
  const doc = {
    activeElement: focusedEl,
    defaultView: { setTimeout: (fn) => { timers.push(fn); return timers.length; } },
  };
  const drainTimers = () => { while (timers.length) timers.shift()(); };
  h.plugin.editorialSettingTab.containerEl = {
    isConnected: true,
    ownerDocument: doc,
    contains: (el) => el === focusedEl || el === otherInnerEl,
    addEventListener: (event, fn) => { listeners.set(event, fn); },
    removeEventListener: (event, fn) => { if (listeners.get(event) === fn) listeners.delete(event); },
  };
  h.plugin.editorialSettingTab.updates = 0;
  h.plugin.loadData = async () => ({ sidebarInitialized: true, theme: "tutorial-blue", imageOptimization: "wechat-hd" });
  await h.plugin.onExternalSettingsChange();
  h.plugin.settingTab?.update();
  assert.equal(h.plugin.editorialSettingTab.updates, 0);
  assert.equal(h.plugin.settings.theme, "tutorial-blue");
  assert.deepEqual(syncCalls, [false]);

  // Moving focus to another control inside containerEl must NOT flush yet
  doc.activeElement = otherInnerEl;
  listeners.get("focusout")?.();
  drainTimers();
  assert.equal(h.plugin.editorialSettingTab.updates, 0);

  // Moving focus outside containerEl flushes the deferred update exactly once
  doc.activeElement = outsideEl;
  listeners.get("focusout")?.();
  drainTimers();
  assert.equal(h.plugin.editorialSettingTab.updates, 1);

  // Subsequent focusout after flush does NOT trigger duplicate updates
  listeners.get("focusout")?.();
  drainTimers();
  assert.equal(h.plugin.editorialSettingTab.updates, 1);

  // Normal update() clears pendingRefresh so a later focusout does NOT trigger an extra update
  doc.activeElement = focusedEl;
  await h.plugin.onExternalSettingsChange();
  h.plugin.settingTab?.update();
  assert.equal(h.plugin.editorialSettingTab.updates, 1);
  // Simulate closing and reopening settings tab -> focus is outside and normal update() runs
  doc.activeElement = outsideEl;
  h.plugin.editorialSettingTab.update();
  assert.equal(h.plugin.editorialSettingTab.updates, 2);
  listeners.get("focusout")?.();
  drainTimers();
  assert.equal(h.plugin.editorialSettingTab.updates, 2);

  // Direct host update() without markExternalUpdateHandled() still respects unsaved state and active focus
  h.plugin.editorialSettingTab.saved = false;
  h.plugin.editorialSettingTab.update();
  assert.equal(h.plugin.editorialSettingTab.updates, 2);
  h.plugin.editorialSettingTab.saved = true;
  doc.activeElement = focusedEl;
  h.plugin.editorialSettingTab.update();
  assert.equal(h.plugin.editorialSettingTab.updates, 2);

  // Disconnecting containerEl during focusout clears pendingRefresh so reconnecting later does not flush spuriously
  h.plugin.editorialSettingTab.containerEl.isConnected = false;
  doc.activeElement = outsideEl;
  listeners.get("focusout")?.();
  drainTimers();
  assert.equal(h.plugin.editorialSettingTab.updates, 2);
  h.plugin.editorialSettingTab.containerEl.isConnected = true;
  listeners.get("focusout")?.();
  drainTimers();
  assert.equal(h.plugin.editorialSettingTab.updates, 2);

  // 4. saveWechatSettings refreshes open Settings tab and notifies open views immediately
  doc.activeElement = outsideEl;
  const updatesBeforeSave = h.plugin.editorialSettingTab.updates;
  await h.plugin.saveWechatSettings("wx-2", "gh_2");
  assert.equal(h.plugin.settings.wechatAppId, "wx-2");
  assert.equal(h.plugin.editorialSettingTab.updates, updatesBeforeSave + 1);
  assert.deepEqual(syncCalls, [false, false, false]);

  // 5. Unloading removes the focusout listener and cancels/blocks any pending timer
  doc.activeElement = focusedEl;
  await h.plugin.onExternalSettingsChange();
  listeners.get("focusout")?.();
  h.plugin.unload();
  assert.equal(listeners.size, 0);
  drainTimers();
  assert.equal(h.plugin.editorialSettingTab, null);
});

test("EditorialSettingTab.hide clears pendingRefresh and cancels pending focusout timer", async () => {
  const h = await host({
    data: { sidebarInitialized: true, theme: "editorial", imageOptimization: "wechat-hd" },
  });
  const focusedEl = {};
  const outsideEl = {};
  const listeners = new Map();
  const timers = new Map();
  let timerId = 0;
  const doc = {
    activeElement: focusedEl,
    defaultView: {
      setTimeout: (fn) => { const id = ++timerId; timers.set(id, fn); return id; },
      clearTimeout: (id) => { timers.delete(id); },
    },
  };
  h.plugin.editorialSettingTab.containerEl = {
    isConnected: true,
    ownerDocument: doc,
    contains: (el) => el === focusedEl,
    addEventListener: (event, fn) => { listeners.set(event, fn); },
    removeEventListener: (event, fn) => { if (listeners.get(event) === fn) listeners.delete(event); },
  };
  h.plugin.editorialSettingTab.updates = 0;
  h.plugin.loadData = async () => ({ sidebarInitialized: true, theme: "tutorial-blue", imageOptimization: "wechat-hd" });
  await h.plugin.onExternalSettingsChange();
  listeners.get("focusout")?.();
  assert.equal(timers.size, 1);

  // Switching tabs / closing settings calls hide() without firing focusout
  h.plugin.editorialSettingTab.hide();
  assert.equal(timers.size, 0);
  doc.activeElement = outsideEl;
  listeners.get("focusout")?.();
  for (const fn of [...timers.values()]) fn();
  assert.equal(h.plugin.editorialSettingTab.updates, 0);
});

test("openWorkbench refreshes a newly opened leaf when hasPendingRefresh is true", async () => {
  const h = await host();
  const origRight = h.workspace.getRightLeaf.bind(h.workspace);
  h.workspace.getRightLeaf = (split) => {
    const leaf = origRight(split);
    const origSetViewState = leaf.setViewState.bind(leaf);
    leaf.setViewState = async (state) => {
      await origSetViewState(state);
      leaf.view.needsRefresh = true;
    };
    return leaf;
  };
  await h.command("open-sidebar").callback();
  await settle();
  const [leaf] = h.workspace.leaves;
  assert.equal(leaf.view.refreshes, 1);
});

test("vault delete event preserves draft and coverPath when the same path already exists (delayed FSEvents delete)", async () => {
  const h = await host({
    data: {
      sidebarInitialized: true,
      drafts: { "post.md": { title: "文章", coverPath: "assets/cover.png" } },
    },
  });
  h.vault.getFileByPath = (path) => (path === "assets/cover.png" || path === "post.md" ? { path } : null);
  h.vault.trigger("delete", { path: "assets/cover.png" });
  assert.equal(h.plugin.drafts["post.md"].coverPath, "assets/cover.png");
  h.vault.trigger("delete", { path: "post.md" });
  assert.equal(h.plugin.drafts["post.md"].title, "文章");
  assert.equal(h.calls.saves, 0);

  h.vault.getFileByPath = () => null;
  h.vault.trigger("delete", { path: "assets/cover.png" });
  await settle();
  assert.equal(h.plugin.drafts["post.md"].coverPath, null);
  assert.equal(h.calls.saves, 1);

  h.vault.trigger("delete", { path: "post.md" });
  await settle();
  assert.equal(h.plugin.drafts["post.md"], undefined);
  assert.equal(h.calls.saves, 2);
});

test("saveWechatSettings resets EditorialSettingTab.saved, does not suppress next update, and rolls back settings on persist failure", async () => {
  const h = await host({
    data: { sidebarInitialized: true, theme: "editorial", imageOptimization: "wechat-hd", wechatAppId: "wx-1" },
  });
  h.plugin.editorialSettingTab.saved = false;
  h.plugin.editorialSettingTab.containerEl = { isConnected: true, ownerDocument: { activeElement: null } };
  h.plugin.editorialSettingTab.updates = 0;

  await h.plugin.saveWechatSettings("wx-2", "gh_2");
  assert.equal(h.plugin.editorialSettingTab.saved, true);
  assert.equal(h.plugin.editorialSettingTab.updates, 1);
  // Subsequent normal update() must NOT be swallowed by the 200ms external-sync suppression window.
  h.plugin.editorialSettingTab.update();
  assert.equal(h.plugin.editorialSettingTab.updates, 2);

  // Persist failure rolls back in-memory settings so memory matches data.json.
  h.plugin.saveData = async () => { throw new Error("disk full"); };
  await assert.rejects(
    () => h.plugin.saveWechatSettings("wx-bad", "gh_bad", undefined, { apiBaseUrl: "https://bad.example.com/wx" }),
    /disk full/,
  );
  assert.equal(h.plugin.settings.wechatAppId, "wx-2");
  assert.equal(h.plugin.settings.wechatAccountId, "gh_2");
  assert.equal(h.plugin.settings.wechatApiBaseUrl, "");

  // Persist failure while saving or clearing secrets leaves SecretStorage untouched.
  const secrets = new Map([
    ["moliu-wechat-app-secret", "sec-old"],
    ["moliu-wechat-proxy-token", "tok-old"],
  ]);
  h.plugin.app.secretStorage = {
    getSecret: (id) => secrets.get(id) ?? null,
    setSecret: (id, value) => { secrets.set(id, value); },
  };
  await assert.rejects(
    () => h.plugin.saveWechatSettings("wx-new", "gh_new", "sec-new", { apiBaseUrl: "https://new.example.com/wx", proxyToken: "tok-new" }),
    /disk full/,
  );
  assert.equal(secrets.get("moliu-wechat-app-secret"), "sec-old");
  assert.equal(secrets.get("moliu-wechat-proxy-token"), "tok-old");
  assert.equal(h.plugin.settings.wechatAppId, "wx-2");
  await assert.rejects(
    () => h.plugin.saveWechatSettings("wx-2", "gh_2", "", { proxyToken: "" }),
    /disk full/,
  );
  assert.equal(secrets.get("moliu-wechat-app-secret"), "sec-old");
  assert.equal(secrets.get("moliu-wechat-proxy-token"), "tok-old");

  // setSecret failure on proxyToken restores previous appSecret and rolls back WeChat settings.
  h.plugin.saveData = async () => {};
  h.plugin.app.secretStorage = {
    getSecret: (id) => secrets.get(id) ?? null,
    setSecret: (id, value) => {
      if (id === "moliu-wechat-proxy-token" && value === "tok-fail") throw new Error("keychain locked");
      secrets.set(id, value);
    },
  };
  await assert.rejects(
    () => h.plugin.saveWechatSettings("wx-3", "gh_3", "sec-3", { apiBaseUrl: "https://three.example.com/wx", proxyToken: "tok-fail" }),
    /keychain locked/,
  );
  assert.equal(secrets.get("moliu-wechat-app-secret"), "sec-old");
  assert.equal(secrets.get("moliu-wechat-proxy-token"), "tok-old");
  assert.equal(h.plugin.settings.wechatAppId, "wx-2");
  assert.equal(h.plugin.settings.wechatAccountId, "gh_2");
  assert.equal(h.plugin.settings.wechatApiBaseUrl, "");
});

test("openWorkbench detaches newly created leaf when setViewState fails", async () => {
  const h = await host();
  let createdLeaf = null;
  const origRight = h.workspace.getRightLeaf.bind(h.workspace);
  h.workspace.getRightLeaf = (split) => {
    const leaf = origRight(split);
    createdLeaf = leaf;
    leaf.setViewState = async () => { throw new Error("view init boom"); };
    return leaf;
  };
  await h.command("open-sidebar").callback();
  await settle();
  assert.ok(createdLeaf);
  assert.equal(createdLeaf.detached, true);
  assert.equal(h.workspace.leaves.length, 0);
});

test("saveArticleDraft notifies sibling Moliu views without self-notifying sourceView", async () => {
  const h = await host();
  const makeLeaf = () => {
    const view = Object.create(EditorialWorkspaceView.prototype);
    view.calls = 0;
    view.handleExternalSettingsChange = () => { view.calls += 1; };
    return { type: WORKSPACE_VIEW_TYPE, view };
  };
  const leafA = makeLeaf();
  const leafB = makeLeaf();
  h.workspace.leaves.push(leafA, leafB);
  await h.plugin.saveArticleDraft("note.md", h.plugin.getDraft("note.md"), leafA.view);
  assert.equal(leafA.view.calls, 0);
  assert.equal(leafB.view.calls, 1);
});

test("EditorialSettingTab.setControlValue notifies open views for all setting keys and flushes deferred imageOptimization on retry", async () => {
  const h = await host({
    data: { sidebarInitialized: true, theme: "editorial", imageOptimization: "wechat-hd", accountName: "旧号" },
  });
  const leaf = h.opened("right");
  const syncCalls = [];
  leaf.view.handleExternalSettingsChange = (imageOptChanged) => { syncCalls.push(imageOptChanged); };

  await h.plugin.editorialSettingTab.setControlValue("accountName", "新号");
  await h.plugin.editorialSettingTab.setControlValue("theme", "tutorial-blue");
  await h.plugin.editorialSettingTab.setControlValue("imageOptimization", "compact");
  assert.deepEqual(syncCalls, [false, false, true]);

  // If imageOptimization fails to persist, retry action flushes imageOptChanged=true.
  syncCalls.length = 0;
  h.plugin.saveData = async () => { throw new Error("disk full"); };
  await assert.rejects(
    () => h.plugin.editorialSettingTab.setControlValue("imageOptimization", "off"),
    /disk full/,
  );
  assert.equal(h.plugin.editorialSettingTab.saved, false);
  assert.deepEqual(syncCalls, []);

  h.plugin.saveData = async () => {};
  const retryDef = h.plugin.editorialSettingTab.getSettingDefinitions().find((item) => typeof item.action === "function");
  retryDef.action();
  await settle();
  assert.equal(h.plugin.editorialSettingTab.saved, true);
  assert.deepEqual(syncCalls, [true]);
});
