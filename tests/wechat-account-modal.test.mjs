import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>");
globalThis.document = dom.window.document;
const { HTMLElement } = dom.window;
Object.assign(HTMLElement.prototype, {
  setText(text) { this.textContent = text; },
  empty() { this.replaceChildren(); },
  addClass(name) { this.classList.add(name); },
  toggleClass(name, on) { this.classList.toggle(name, on); },
  createDiv(options) { return this.createEl("div", options); },
  createSpan(options) { return this.createEl("span", options); },
  createEl(tag, { text = "", attr = {}, cls = "" } = {}) {
    const element = document.createElement(tag);
    element.textContent = text;
    element.className = cls;
    for (const [name, value] of Object.entries(attr)) element.setAttribute(name, value);
    this.append(element);
    return element;
  },
});

const result = await build({
  entryPoints: ["src/ui/wechat-account-modal.ts"],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  external: ["electron"],
  plugins: [{
    name: "obsidian-stub",
    setup(build) {
      build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
      build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
        contents: `
          export class Notice { constructor() {} }
          export class Modal {
            constructor(app) {
              this.app = app;
              this.contentEl = document.createElement("div");
              this.titleEl = document.createElement("div");
              this.modalEl = document.createElement("div");
              this.closes = 0;
            }
            open() { this.onOpen?.(); }
            close() { this.closes += 1; this.onClose?.(); }
          }
          export class Setting {
            constructor(parent) { this.el = document.createElement("div"); parent.append(this.el); }
            setName() { return this; }
            setDesc(desc) { this.desc = desc; return this; }
            addText(setup) {
              const inputEl = document.createElement("input");
              setup({ setPlaceholder() { return this; }, setValue() { return this; }, onChange() { return this; }, inputEl });
              return this;
            }
            addButton(setup) {
              const buttonEl = document.createElement("button");
              setup({ buttonEl, setButtonText() { return this; }, setDisabled() { return this; }, setCta() { return this; }, setDestructive() { return this; }, onClick() { return this; } });
              return this;
            }
          }
          export async function requestUrl() { throw new Error("requestUrl is not available in tests"); }
        `,
      }));
    },
  }],
});

const { WechatAccountModal } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);

function makePlugin(saveImpl) {
  return {
    settings: { wechatAppId: "wx-demo", wechatAccountId: "gh_demo", wechatApiBaseUrl: "" },
    getWechatSecret: () => "sec-demo",
    getWechatProxyToken: () => "",
    saveWechatSettings: saveImpl,
    trackModal: () => () => {},
  };
}

test("WechatAccountModal guards concurrent save calls so saveWechatSettings and onSaved run once", async () => {
  let resolveSave;
  let saveCalls = 0;
  const actions = [];
  const plugin = makePlugin(() => {
    saveCalls += 1;
    return new Promise((resolve) => { resolveSave = resolve; });
  });
  const modal = new WechatAccountModal({}, plugin, (action) => { actions.push(action); });
  modal.onOpen();

  const first = modal.save();
  const second = modal.save();
  assert.equal(saveCalls, 1);

  resolveSave();
  await Promise.all([first, second]);
  assert.deepEqual(actions, ["save"]);
  assert.equal(modal.closes, 1);
});

test("WechatAccountModal skips onSaved and close if closed while save is in flight", async () => {
  let resolveSave;
  let onSavedCalls = 0;
  const plugin = makePlugin(() => new Promise((resolve) => { resolveSave = resolve; }));
  const modal = new WechatAccountModal({}, plugin, () => { onSavedCalls += 1; });
  modal.onOpen();

  const pending = modal.save();
  modal.close();
  assert.equal(modal.closes, 1);

  resolveSave();
  await pending;
  assert.equal(onSavedCalls, 0);
  assert.equal(modal.closes, 1);
});

test("WechatAccountModal clear passes 'clear' to onSaved and discards stale detectIp responses", async () => {
  const actions = [];
  const plugin = makePlugin(async () => {});
  plugin.app = {};
  const modal = new WechatAccountModal({}, plugin, (action) => { actions.push(action); });
  modal.onOpen();

  await modal.clear();
  assert.deepEqual(actions, ["clear"]);

  // Simulate stale detectIp() resolving after clear()
  let resolveCheck;
  modal.client = () => ({
    checkEgressIp: () => new Promise((resolve) => { resolveCheck = resolve; }),
  });
  let copyDisabled = null;
  modal.copyIpButton = { setDisabled: (d) => { copyDisabled = d; } };
  const inFlight = modal.detectIp();
  assert.equal(modal.detectingIp, true);

  await modal.clear();
  assert.equal(modal.detectingIp, false);
  assert.equal(copyDisabled, true);

  resolveCheck({ ip: "1.2.3.4", alreadyWhitelisted: false, viaProxy: false });
  await inFlight;
  assert.equal(modal.publicIp, "");
  assert.equal(copyDisabled, true);
  assert.match(modal.statusEl.textContent, /已从 Obsidian SecretStorage 清除/);

  // Fresh detectIp() after stale request is not blocked
  modal.client = () => ({
    checkEgressIp: async () => ({ ip: "5.6.7.8", alreadyWhitelisted: false, viaProxy: false }),
  });
  await modal.detectIp();
  assert.equal(modal.publicIp, "5.6.7.8");
  assert.equal(copyDisabled, false);
  assert.match(modal.ipSetting.desc, /5\.6\.7\.8/);

  // Clearing secrets resets ipSetting description back to the default text
  await modal.clear();
  assert.equal(modal.ipSetting.desc.includes("5.6.7.8"), false);
  assert.match(modal.ipSetting.desc, /IP 加入白名单/);
});

test("WechatAccountModal clear preserves saved AppID and accountId instead of persisting unsaved form edits", async () => {
  const savedArgs = [];
  const plugin = makePlugin(async (appId, accountId, secret, proxy) => {
    savedArgs.push({ appId, accountId, secret, proxy });
  });
  plugin.app = {};
  const modal = new WechatAccountModal({}, plugin);
  modal.onOpen();
  modal.appId = "";
  modal.accountId = "gh_unsaved";
  await modal.clear();
  assert.deepEqual(savedArgs, [
    { appId: "wx-demo", accountId: "gh_demo", secret: "", proxy: { proxyToken: "" } },
  ]);
});
