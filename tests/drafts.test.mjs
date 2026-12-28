import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../src/types.ts';
import { draftMediaIdForAccount, newDraft, pruneCoverMedia, readDraft, readSettings, refreshTitle, restoreDefaults, SaveQueue } from '../src/core/drafts.ts';

test('new defaults hide optional metadata and footer', () => {
  const draft = newDraft(DEFAULT_SETTINGS, '标题');
  assert.equal(draft.account, ''); assert.equal(draft.author, ''); assert.equal(draft.label, '');
  assert.equal(draft.footerEnabled, false); assert.equal(draft.showTitle, false);
  assert.equal(draft.showAccount, false); assert.equal(draft.bodySignature, '');
});
test('old layout explicitly preserves generated text and customized fields', () => {
  const draft = readDraft({ title: '手工旧标题', author: '', number: '03', coverPath: 'a.png' }, DEFAULT_SETTINGS, true);
  assert.equal(draft.titleEdited, true); assert.equal(draft.legacyDecorations, true);
  assert.equal(draft.showTitle, true);
  assert.equal(draft.account, '老卫工坊'); assert.equal(draft.coverPath, 'a.png');
});
test('global default changes do not mutate existing draft', () => {
  const draft = newDraft(DEFAULT_SETTINGS, 'A');
  const settings = { ...DEFAULT_SETTINGS, authorName: '作者B', theme: 'tutorial-blue' };
  const next = newDraft(settings, 'B'); assert.equal(draft.author, ''); assert.equal(next.author, '作者B');
});
test('source-title refresh follows only non-overridden titles and covers', () => {
  const draft = newDraft(DEFAULT_SETTINGS, '旧标题');
  assert.equal(refreshTitle(draft, '新标题').coverTitle, '新标题');
  const custom = { ...draft, title: '自定义', titleEdited: true, coverTitle: '封面|断行', coverEdited: true };
  const refreshed = refreshTitle(custom, '新标题'); assert.equal(refreshed.title, '自定义'); assert.equal(refreshed.coverTitle, '封面|断行');
});
test('reset preserves custom title, cover and number while adopting empty defaults', () => {
  const legacy = readDraft({ title: '旧标题', coverPath: 'old.png', number: '09' }, DEFAULT_SETTINGS, true);
  const next = restoreDefaults(legacy, DEFAULT_SETTINGS);
  assert.equal(next.title, '旧标题'); assert.equal(next.coverPath, 'old.png'); assert.equal(next.number, '09');
  assert.equal(next.legacyDecorations, false); assert.equal(next.account, ''); assert.equal(legacy.legacyDecorations, true);
});
test('invalid stored field types do not reach rendering', () => {
  const settings = readSettings({ accountName: 12, theme: 'unknown', showTitle: 'false', footerText: {} });
  assert.deepEqual(settings, DEFAULT_SETTINGS);
  const draft = readDraft({ coverPath: 5, title: [], theme: 'bad' }, settings);
  assert.equal(draft.title, ''); assert.equal(draft.coverPath, null); assert.equal(draft.theme, 'editorial');
});
test('save queue preserves write order and recovers after a failed write', async () => {
  const queue = new SaveQueue(); const order = []; let release;
  const pending = new Promise(resolve => { release = resolve; });
  const first = queue.write(async () => { await pending; order.push(1); });
  const failed = queue.write(async () => { order.push(2); throw Error('disk full'); });
  const failure = assert.rejects(failed, /disk full/);
  const last = queue.write(async () => { order.push(3); });
  release(); await Promise.all([first, failure, last]); assert.deepEqual(order, [1,2,3]);
});

test("cover media cache keeps valid records and discards malformed values", () => {
  const settings = readSettings({
    wechatCoverMedia: {
      "wx-one:hash": { mediaId: "COVER", uploadedAt: 123 },
      "wx-two:bad": { mediaId: 42, uploadedAt: 123 },
      "wx-three:bad": { mediaId: "MISSING_TIME" },
    },
  });
  assert.deepEqual(settings.wechatCoverMedia, {
    // A record saved before 0.9.0 has no last-use time and falls back to its upload time.
    "wx-one:hash": { mediaId: "COVER", uploadedAt: 123, usedAt: 123 },
    "wx-three:bad": { mediaId: "MISSING_TIME", uploadedAt: 0, usedAt: 0 },
  });
  const recent = readSettings({ wechatCoverMedia: { "wx-one:hash": { mediaId: "COVER", uploadedAt: 123, usedAt: 999 } } });
  assert.equal(recent.wechatCoverMedia["wx-one:hash"].usedAt, 999);
});

test("cover media cache drops the least recently used records past its limit", () => {
  const records = {
    "wx:old-favourite": { mediaId: "A", uploadedAt: 1, usedAt: 900 },
    "wx:old-unused": { mediaId: "B", uploadedAt: 2, usedAt: 3 },
    "wx:new": { mediaId: "C", uploadedAt: 500, usedAt: 500 },
    "wx:older-unused": { mediaId: "D", uploadedAt: 1, usedAt: 3 },
  };
  assert.deepEqual(pruneCoverMedia(records, 10), records);
  assert.deepEqual(Object.keys(pruneCoverMedia(records, 2)), ["wx:old-favourite", "wx:new"]);
  // Ties on last use fall back to the newer upload.
  assert.deepEqual(Object.keys(pruneCoverMedia(records, 3)), ["wx:old-favourite", "wx:new", "wx:old-unused"]);
});

test("a draft saved before account binding stays linked to the only account it could use", () => {
  const settings = { ...DEFAULT_SETTINGS, wechatAppId: " wx-one " };
  // 0.8.0 recorded the remote draft but not which account created it.
  const draft = readDraft({ title: "T", draftMediaId: "MEDIA", draftUpdatedAt: 1 }, settings);
  assert.equal(draft.draftAppId, "wx-one");
  assert.equal(draftMediaIdForAccount(draft, "wx-one"), "MEDIA");
  assert.equal(draftMediaIdForAccount(draft, "wx-two"), "");
  assert.equal(restoreDefaults(draft, settings).draftAppId, "wx-one");
  // An explicit binding is never overwritten.
  assert.equal(readDraft({ title: "T", draftMediaId: "MEDIA", draftAppId: "wx-two" }, settings).draftAppId, "wx-two");
  // Nothing to link without a remote draft or without a configured account.
  assert.equal(readDraft({ title: "T" }, settings).draftAppId, "");
  assert.equal(readDraft({ title: "T", draftMediaId: "MEDIA" }, DEFAULT_SETTINGS).draftAppId, "");
});

test("remote draft media id survives reload and layout reset only with its account binding", () => {
  const settings = { ...DEFAULT_SETTINGS };
  const draft = readDraft({ title: "T", draftMediaId: "MEDIA", draftAppId: "wx-one", draftUpdatedAt: 123 }, settings);
  assert.equal(draft.draftMediaId, "MEDIA");
  assert.equal(draft.draftAppId, "wx-one");
  assert.equal(draft.draftUpdatedAt, 123);
  assert.equal(draftMediaIdForAccount(draft, "wx-one"), "MEDIA");
  assert.equal(draftMediaIdForAccount(draft, "wx-two"), "");
  assert.equal(draftMediaIdForAccount({ ...draft, draftAppId: "" }, "wx-one"), "");
  const reset = restoreDefaults(draft, settings);
  assert.equal(reset.draftMediaId, "MEDIA");
  assert.equal(reset.draftAppId, "wx-one");
  assert.equal(reset.draftUpdatedAt, 123);
  assert.equal(newDraft(settings).draftMediaId, "");
});

test("imageOptimization validates allowed presets and defaults invalid values to wechat-hd", () => {
  assert.equal(readSettings({}).imageOptimization, "wechat-hd");
  assert.equal(readSettings({ imageOptimization: "compact" }).imageOptimization, "compact");
  assert.equal(readSettings({ imageOptimization: "off" }).imageOptimization, "off");
  assert.equal(readSettings({ imageOptimization: "ultra-bad" }).imageOptimization, "wechat-hd");
  assert.equal(readSettings({ imageOptimization: 123 }).imageOptimization, "wechat-hd");
});

test("wechatApiBaseUrl trims valid strings and falls back to empty for invalid types", () => {
  assert.equal(readSettings({}).wechatApiBaseUrl, "");
  assert.equal(readSettings({ wechatApiBaseUrl: "  https://proxy.example.com/moliu-wx  " }).wechatApiBaseUrl, "https://proxy.example.com/moliu-wx");
  assert.equal(readSettings({ wechatApiBaseUrl: 123 }).wechatApiBaseUrl, "");
});

test("workbenchTheme validates allowed studio themes and defaults invalid values to ink", () => {
  assert.equal(readSettings({}).workbenchTheme, "ink");
  assert.equal(readSettings({ workbenchTheme: "graphite" }).workbenchTheme, "graphite");
  assert.equal(readSettings({ workbenchTheme: "unknown" }).workbenchTheme, "ink");
  assert.equal(readSettings({ workbenchTheme: 123 }).workbenchTheme, "ink");
});
