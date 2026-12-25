if (typeof globalThis.window === "undefined") globalThis.window = globalThis;

import test from "node:test";
import assert from "node:assert/strict";
import { estimateDraftHtmlSize, WechatApiError, WechatClient, validateArticleForDraft } from "../src/core/wechat-api.ts";

const response = (value, status = 200) => ({ status, json: value, text: JSON.stringify(value), arrayBuffer: new ArrayBuffer(0), headers: {} });
function transportWith(responses) {
  const calls = [];
  return {
    calls,
    transport: async (request) => {
      calls.push(request);
      const next = responses.shift();
      if (!next) throw new Error("unexpected request");
      return response(next);
    },
  };
}
function article(overrides = {}) {
  return {
    article_type: "news",
    title: "标题",
    author: "作者",
    digest: "摘要",
    content: "<section><p>正文</p></section>",
    thumb_media_id: "COVER",
    need_open_comment: 0,
    only_fans_can_comment: 0,
    ...overrides,
  };
}

test("token is cached and multipart uploads carry the file", async () => {
  const fake = transportWith([
    { access_token: "TOKEN", expires_in: 7200 },
    { url: "https://mmbiz.qpic.cn/body.png" },
    { media_id: "COVER_ID" },
    { media_id: "DRAFT_ID" },
  ]);
  const client = new WechatClient({ appId: "wx-test", secret: "secret", transport: fake.transport });
  assert.equal(await client.getAccessToken(), "TOKEN");
  assert.equal(await client.getAccessToken(), "TOKEN");
  assert.equal(fake.calls.length, 1);
  const url = await client.uploadContentImage(new Uint8Array([1, 2, 3]), "image/png");
  assert.equal(url, "https://mmbiz.qpic.cn/body.png");
  const upload = fake.calls[1];
  assert.match(upload.url, /\/media\/uploadimg\?access_token=TOKEN/);
  assert.match(upload.contentType, /^multipart\/form-data; boundary=/);
  const body = Buffer.from(upload.body).toString("latin1");
  assert.match(body, /name="media"; filename="moliu-image.png"/);
  assert.match(body, /Content-Type: image\/png/);
  assert.ok(body.includes("\x01\x02\x03"));
  assert.equal(await client.uploadCover(new Uint8Array([4]), "image/jpeg"), "COVER_ID");
  assert.equal(await client.createDraft(article()), "DRAFT_ID");
  const draftRequest = fake.calls[3];
  assert.equal(JSON.parse(draftRequest.body).articles[0].thumb_media_id, "COVER");
});

test("an expired token is refreshed once and the request retried", async () => {
  const fake = transportWith([
    { access_token: "OLD", expires_in: 7200 },
    { errcode: 40001, errmsg: "invalid credential" },
    { access_token: "NEW", expires_in: 7200 },
    { media_id: "DRAFT" },
  ]);
  const client = new WechatClient({ appId: "wx-test", secret: "secret", transport: fake.transport });
  assert.equal(await client.createDraft(article()), "DRAFT");
  assert.equal(fake.calls.length, 4);
  assert.match(fake.calls[3].url, /access_token=NEW/);
});

test("IP whitelist and permission errors are explained", async () => {
  const ip = transportWith([{ errcode: 40164, errmsg: "invalid ip 203.0.113.7, not in whitelist" }]);
  const ipClient = new WechatClient({ appId: "wx-test", secret: "secret", transport: ip.transport });
  await assert.rejects(ipClient.getAccessToken(), (error) => {
    assert.ok(error instanceof WechatApiError);
    assert.equal(error.code, 40164);
    assert.equal(error.ip, "203.0.113.7");
    assert.match(error.message, /IP 白名单/);
    return true;
  });
  const permission = transportWith([{ access_token: "T", expires_in: 7200 }, { errcode: 48001, errmsg: "api unauthorized" }]);
  const permissionClient = new WechatClient({ appId: "wx-test", secret: "secret", transport: permission.transport });
  await assert.rejects(permissionClient.uploadCover(new Uint8Array([1]), "image/png"), /没有草稿箱接口权限/);
});

test("draft fields are validated before requests", () => {
  assert.throws(() => validateArticleForDraft(article({ title: "长".repeat(33) })), /32 字/);
  assert.throws(() => validateArticleForDraft(article({ author: "长".repeat(17) })), /16 字/);
  assert.throws(() => validateArticleForDraft(article({ thumb_media_id: "" })), /封面/);
  assert.throws(() => validateArticleForDraft(article({ content: "字".repeat(20000) })), /2 万字符/);
});

test("update sends a single article object and the media id", async () => {
  const fake = transportWith([{ access_token: "T", expires_in: 7200 }, {}]);
  const client = new WechatClient({ appId: "wx-test", secret: "secret", transport: fake.transport });
  await client.updateDraft("DRAFT", article());
  const request = fake.calls[1];
  assert.match(request.url, /\/draft\/update\?access_token=T/);
  const body = JSON.parse(request.body);
  assert.equal(body.media_id, "DRAFT");
  assert.equal(body.index, 0);
  assert.equal(body.articles.title, "标题");
  assert.equal(Array.isArray(body.articles), false);
});

test("transport errors redact the AppSecret", async () => {
  const client = new WechatClient({
    appId: "wx-test",
    secret: "super-secret",
    transport: async () => { throw new Error("failed https://api.weixin.qq.com/cgi-bin/token?secret=super-secret"); },
  });
  await assert.rejects(client.getAccessToken(), (error) => {
    assert.equal(error.message.includes("super-secret"), false);
    assert.match(error.message, /\[secret\]/);
    return true;
  });
});

test("public IP detection prefers the address reported by WeChat", async () => {
  const fake = transportWith([{ errcode: 40164, errmsg: "invalid ip 203.0.113.7, not in whitelist" }]);
  const client = new WechatClient({ appId: "wx-test", secret: "secret", transport: fake.transport });
  assert.equal(await client.detectPublicIp(), "203.0.113.7");
  assert.equal(fake.calls.length, 1);
});

test("public IP detection falls back to public providers after a successful token check", async () => {
  const fake = transportWith([
    { access_token: "T", expires_in: 7200 },
    { ip: "not-an-ip" },
    "119.29.29.29\n",
  ]);
  const client = new WechatClient({ appId: "wx-test", secret: "secret", transport: fake.transport });
  assert.equal(await client.detectPublicIp(), "119.29.29.29");
  assert.equal(fake.calls.length, 3);
  assert.match(fake.calls[1].url, /ipify/);
  assert.match(fake.calls[2].url, /4\.ipw\.cn/);
});

test("public IP detection rejects private, reserved and malformed answers", async () => {
  // Whitelisting one of these could never authorize the user's machine.
  const rejected = ["10.0.0.7", "192.168.1.1", "127.0.0.1", "100.64.0.9", "203.0.113.9", "0.0.0.0", "224.0.0.1", "01.2.3.4", "999.1.1.1"];
  for (const answer of rejected) {
    const fake = transportWith([{ access_token: "T", expires_in: 7200 }, { ip: answer }, answer, answer]);
    const client = new WechatClient({ appId: "wx-test", secret: "secret", transport: fake.transport });
    await assert.rejects(client.detectPublicIp(), (error) => error instanceof WechatApiError && !error.code && /无法检测公网 IP/.test(error.message));
    assert.equal(fake.calls.length, 4);
  }
});

test("draft readback returns the remote title, cover and update time", async () => {
  const fake = transportWith([
    { access_token: "T", expires_in: 7200 },
    { content: { news_item: [{ title: "远端标题", thumb_media_id: "REMOTE_COVER" }] }, update_time: 123456 },
  ]);
  const client = new WechatClient({ appId: "wx-test", secret: "secret", transport: fake.transport });
  assert.deepEqual(await client.getDraft("DRAFT"), { title: "远端标题", thumbMediaId: "REMOTE_COVER", updateTime: 123456 });
  assert.match(fake.calls[1].url, /\/draft\/get\?access_token=T/);
  assert.deepEqual(JSON.parse(fake.calls[1].body), { media_id: "DRAFT" });
});

test("draft readback also accepts a JSON-encoded content string", async () => {
  const fake = transportWith([
    { access_token: "T", expires_in: 7200 },
    { content: JSON.stringify({ news_item: [{ title: "字符串标题", thumb_media_id: "STRING_COVER" }] }), update_time: 123457 },
  ]);
  const client = new WechatClient({ appId: "wx-test", secret: "secret", transport: fake.transport });
  assert.deepEqual(await client.getDraft("DRAFT"), { title: "字符串标题", thumbMediaId: "STRING_COVER", updateTime: 123457 });
});

test("an incomplete draft creation response is marked as an unknown result", async () => {
  const fake = transportWith([{ access_token: "T", expires_in: 7200 }, {}]);
  const client = new WechatClient({ appId: "wx-test", secret: "secret", transport: fake.transport });
  await assert.rejects(client.createDraft(article()), (error) => {
    assert.ok(error instanceof WechatApiError);
    assert.equal(error.unknownResult, true);
    assert.match(error.message, /后台确认/);
    return true;
  });
});

test("network interruption during draft creation is marked as an unknown result", async () => {
  const client = new WechatClient({
    appId: "wx-test",
    secret: "secret",
    transport: async (request) => {
      if (request.url.includes("/cgi-bin/token")) return response({ access_token: "T", expires_in: 7200 });
      throw new Error("socket closed");
    },
  });
  await assert.rejects(client.createDraft(article()), (error) => {
    assert.ok(error instanceof WechatApiError);
    assert.equal(error.unknownResult, true);
    assert.match(error.message, /socket closed/);
    return true;
  });
});

test("HTTP 5xx JSON response during draft creation is marked as an unknown result", async () => {
  const client = new WechatClient({
    appId: "wx-test",
    secret: "secret",
    transport: async (request) => {
      if (request.url.includes("/cgi-bin/token")) return response({ access_token: "T", expires_in: 7200 });
      return response({ message: "upstream timeout" }, 502);
    },
  });
  await assert.rejects(client.createDraft(article()), (error) => {
    assert.ok(error instanceof WechatApiError);
    assert.equal(error.unknownResult, true);
    assert.match(error.message, /HTTP 502/);
    return true;
  });
});

test("concurrent 40001 responses refresh the access token only once", async () => {
  let tokenRequests = 0;
  let releaseSecond;
  const secondGate = new Promise((resolve) => { releaseSecond = resolve; });
  let uploadCalls = 0;
  const client = new WechatClient({
    appId: "wx-test",
    secret: "secret",
    transport: async (request) => {
      if (request.url.includes("/cgi-bin/token")) {
        tokenRequests += 1;
        return response({ access_token: `TOKEN_${tokenRequests}`, expires_in: 7200 });
      }
      uploadCalls += 1;
      if (request.url.includes("access_token=TOKEN_1")) {
        if (uploadCalls === 2) {
          releaseSecond();
          await Promise.resolve();
        } else {
          await secondGate;
        }
        return response({ errcode: 40001, errmsg: "invalid credential" });
      }
      return response({ url: "https://mmbiz.qpic.cn/ok.png" });
    },
  });
  const results = await Promise.all([
    client.uploadContentImage(new Uint8Array([1]), "image/png"),
    client.uploadContentImage(new Uint8Array([2]), "image/png"),
  ]);
  assert.deepEqual(results, ["https://mmbiz.qpic.cn/ok.png", "https://mmbiz.qpic.cn/ok.png"]);
  assert.equal(tokenRequests, 2);
});

test("estimateDraftHtmlSize replaces img src URLs without rewriting code snippet text", () => {
  const snippet = `<section><img src="data:image/png;base64,${"A".repeat(2000)}"><p>src='https://example.com/${"x".repeat(120)}'</p></section>`;
  const expected = `<section><img src="https://mmbiz.qpic.cn/${"x".repeat(58)}"><p>src='https://example.com/${"x".repeat(120)}'</p></section>`;
  const result = estimateDraftHtmlSize(snippet, 80);
  assert.equal(result.characters, [...expected].length);
  assert.equal(result.bytes, new TextEncoder().encode(expected).length);
});

test("public IP detection accepts real public addresses next to RFC 5737/6890 /24 ranges", async () => {
  for (const answer of ["203.0.1.5", "198.51.1.5", "192.0.78.24"]) {
    const fake = transportWith([{ access_token: "T", expires_in: 7200 }, { ip: answer }]);
    const client = new WechatClient({ appId: "wx-test", secret: "secret", transport: fake.transport });
    assert.equal(await client.detectPublicIp(), answer);
  }
});
