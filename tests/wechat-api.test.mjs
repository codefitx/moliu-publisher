if (typeof globalThis.window === "undefined") globalThis.window = globalThis;

import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_WECHAT_API_BASE,
  estimateDraftHtmlSize,
  normalizeWechatApiBaseUrl,
  WECHAT_PROXY_TOKEN_HEADER,
  WechatApiError,
  WechatClient,
  wechatApiHostLabel,
  validateArticleForDraft,
} from "../src/core/wechat-api.ts";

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
  assert.throws(() => validateArticleForDraft(article({ content: "字".repeat(20000) })), /2 万字/);
  // Heavy inline-styled HTML with short visible text (< 20,000) and < 1 MB passes.
  const styled = `<section>${`<p style="font-size:16px;color:#35465b;line-height:1.85">字</p>`.repeat(500)}</section>`;
  assert.ok(styled.length > 25000);
  assert.doesNotThrow(() => validateArticleForDraft(article({ content: styled })));
  // Payloads >= 1 MB are still rejected even when visible text is short.
  const hugeHtml = `<section data-pad="${"a".repeat(1024 * 1024)}"><p>短文</p></section>`;
  assert.throws(() => validateArticleForDraft(article({ content: hugeHtml })), /1 MB/);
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
    { content: { news_item: [{ title: "含正文", thumb_media_id: "COVER_2", content: "<section><p>hi</p></section>" }] }, update_time: 123457 },
  ]);
  const client = new WechatClient({ appId: "wx-test", secret: "secret", transport: fake.transport });
  assert.deepEqual(await client.getDraft("DRAFT"), { title: "远端标题", thumbMediaId: "REMOTE_COVER", updateTime: 123456 });
  assert.match(fake.calls[1].url, /\/draft\/get\?access_token=T/);
  assert.deepEqual(JSON.parse(fake.calls[1].body), { media_id: "DRAFT" });
  assert.deepEqual(await client.getDraft("DRAFT_2"), {
    title: "含正文",
    thumbMediaId: "COVER_2",
    updateTime: 123457,
    content: "<section><p>hi</p></section>",
  });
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
      if (request.url.includes("/cgi-bin/stable_token")) return response({ access_token: "T", expires_in: 7200 });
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
      if (request.url.includes("/cgi-bin/stable_token")) return response({ access_token: "T", expires_in: 7200 });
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
      if (request.url.includes("/cgi-bin/stable_token")) {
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
  assert.equal(result.textCharacters, [..."src='https://example.com/" + "x".repeat(120) + "'"].length);
  assert.equal(result.bytes, new TextEncoder().encode(expected).length);

  const entities = estimateDraftHtmlSize(`<section><style>.x{color:red}</style><p>a&nbsp;&amp;&lt;&#39;b</p></section>`, 80);
  assert.equal(entities.textCharacters, 6);
});

test("public IP detection accepts real public addresses next to RFC 5737/6890 /24 ranges", async () => {
  for (const answer of ["203.0.1.5", "198.51.1.5", "192.0.78.24"]) {
    const fake = transportWith([{ access_token: "T", expires_in: 7200 }, { ip: answer }]);
    const client = new WechatClient({ appId: "wx-test", secret: "secret", transport: fake.transport });
    assert.equal(await client.detectPublicIp(), answer);
  }
});

test("normalizeWechatApiBaseUrl validates, normalizes and rejects unsafe proxy URLs", () => {
  assert.equal(normalizeWechatApiBaseUrl(""), "");
  assert.equal(normalizeWechatApiBaseUrl("   "), "");
  assert.equal(normalizeWechatApiBaseUrl(DEFAULT_WECHAT_API_BASE), "");
  assert.equal(normalizeWechatApiBaseUrl("https://api.weixin.qq.com/cgi-bin/"), "");
  assert.equal(normalizeWechatApiBaseUrl("https://proxy.example.com/moliu-wx/"), "https://proxy.example.com/moliu-wx");
  assert.equal(normalizeWechatApiBaseUrl("https://proxy.example.com/moliu-wx/cgi-bin/"), "https://proxy.example.com/moliu-wx");
  assert.equal(normalizeWechatApiBaseUrl("http://localhost:8080/wx/"), "http://localhost:8080/wx");
  assert.equal(normalizeWechatApiBaseUrl("http://127.0.0.1:8080/wx"), "http://127.0.0.1:8080/wx");
  assert.equal(normalizeWechatApiBaseUrl("http://[::1]:8080/wx"), "http://[::1]:8080/wx");

  assert.throws(() => normalizeWechatApiBaseUrl("not-a-url"), /格式无效/);
  assert.throws(() => normalizeWechatApiBaseUrl("http://proxy.example.com/wx"), /https:\/\//);
  assert.throws(() => normalizeWechatApiBaseUrl("https://user:pass@proxy.example.com/wx"), /用户名或密码/);
  assert.throws(() => normalizeWechatApiBaseUrl("https://proxy.example.com/wx?foo=bar"), /查询参数或锚点/);
  assert.throws(() => normalizeWechatApiBaseUrl("https://proxy.example.com/wx#hash"), /查询参数或锚点/);

  assert.equal(wechatApiHostLabel(""), "api.weixin.qq.com");
  assert.equal(wechatApiHostLabel("https://proxy.example.com/moliu-wx"), "proxy.example.com");
});

test("custom API base sends proxy token header only to the custom proxy and not in direct mode", async () => {
  const proxied = transportWith([
    { access_token: "PROXY_TOKEN", expires_in: 7200 },
    { media_id: "DRAFT_ID" },
  ]);
  const proxyClient = new WechatClient({
    appId: "wx-test",
    secret: "secret",
    apiBaseUrl: "https://proxy.example.com/moliu-wx/",
    proxyToken: "my-proxy-secret",
    transport: proxied.transport,
  });
  assert.equal(await proxyClient.createDraft(article()), "DRAFT_ID");
  assert.match(proxied.calls[0].url, /^https:\/\/proxy\.example\.com\/moliu-wx\/cgi-bin\/stable_token$/);
  assert.equal(proxied.calls[0].method, "POST");
  assert.deepEqual(JSON.parse(proxied.calls[0].body), {
    grant_type: "client_credential",
    appid: "wx-test",
    secret: "secret",
    force_refresh: false,
  });
  assert.equal(proxied.calls[0].headers[WECHAT_PROXY_TOKEN_HEADER], "my-proxy-secret");
  assert.match(proxied.calls[1].url, /^https:\/\/proxy\.example\.com\/moliu-wx\/cgi-bin\/draft\/add\?access_token=PROXY_TOKEN/);
  assert.equal(proxied.calls[1].headers[WECHAT_PROXY_TOKEN_HEADER], "my-proxy-secret");

  const direct = transportWith([{ access_token: "DIRECT_TOKEN", expires_in: 7200 }]);
  const directClient = new WechatClient({
    appId: "wx-test",
    secret: "secret",
    apiBaseUrl: "",
    proxyToken: "should-not-be-sent",
    transport: direct.transport,
  });
  await directClient.getAccessToken();
  assert.match(direct.calls[0].url, /^https:\/\/api\.weixin\.qq\.com\/cgi-bin\/stable_token$/);
  assert.equal(direct.calls[0].headers, undefined);
});

test("proxy HTTP 401/403/404 responses surface clear proxy errors", async () => {
  for (const status of [401, 403]) {
    const client = new WechatClient({
      appId: "wx-test",
      secret: "secret",
      apiBaseUrl: "https://proxy.example.com/moliu-wx",
      proxyToken: "wrong",
      transport: async () => response({ error: "proxy_unauthorized" }, status),
    });
    await assert.rejects(client.getAccessToken(), (error) => {
      assert.ok(error instanceof WechatApiError);
      assert.match(error.message, /中转服务鉴权失败/);
      assert.match(error.message, new RegExp(`HTTP ${status}`));
      return true;
    });
  }
  const notFound = new WechatClient({
    appId: "wx-test",
    secret: "secret",
    apiBaseUrl: "https://proxy.example.com/moliu-wx",
    proxyToken: "ok",
    transport: async () => response({ error: "proxy_path_not_allowed" }, 404),
  });
  await assert.rejects(notFound.getAccessToken(), (error) => {
    assert.ok(error instanceof WechatApiError);
    assert.match(error.message, /中转地址路径无效/);
    assert.match(error.message, /HTTP 404/);
    return true;
  });
});

test("custom proxy lacking stable_token falls back once to legacy /cgi-bin/token and caches preference", async () => {
  const calls = [];
  const client = new WechatClient({
    appId: "wx-test",
    secret: "secret",
    apiBaseUrl: "https://proxy.example.com/moliu-wx",
    proxyToken: "tok",
    transport: async (request) => {
      calls.push(request);
      if (request.url.endsWith("/stable_token")) return response({ error: "not_found" }, 404);
      return response({ access_token: "LEGACY_TOKEN", expires_in: 7200 });
    },
  });
  assert.equal(await client.getAccessToken(true), "LEGACY_TOKEN");
  assert.equal(await client.getAccessToken(true), "LEGACY_TOKEN");
  assert.equal(calls.length, 3);
  assert.match(calls[0].url, /\/stable_token$/);
  assert.match(calls[1].url, /\/token\?/);
  assert.match(calls[2].url, /\/token\?/);
});

test("custom proxy returning 405 for stable_token falls back to /token, while 401 and 403 do not", async () => {
  const allowlistCalls = [];
  const allowlistClient = new WechatClient({
    appId: "wx-test",
    secret: "secret",
    apiBaseUrl: "https://proxy.example.com/moliu-wx",
    proxyToken: "tok",
    transport: async (request) => {
      allowlistCalls.push(request);
      if (request.url.endsWith("/stable_token")) return response({ error: "method_not_allowed" }, 405);
      return response({ access_token: "FALLBACK_405", expires_in: 7200 });
    },
  });
  assert.equal(await allowlistClient.getAccessToken(true), "FALLBACK_405");
  assert.equal(allowlistCalls.length, 2);
  assert.match(allowlistCalls[0].url, /\/stable_token$/);
  assert.match(allowlistCalls[1].url, /\/token\?/);

  for (const status of [401, 403]) {
    const authCalls = [];
    const authClient = new WechatClient({
      appId: "wx-test",
      secret: "secret",
      apiBaseUrl: "https://proxy.example.com/moliu-wx",
      proxyToken: "bad-tok",
      transport: async (request) => {
        authCalls.push(request);
        return response({ error: "unauthorized" }, status);
      },
    });
    await assert.rejects(authClient.getAccessToken(true), new RegExp(`中转服务鉴权失败（HTTP ${status}）`));
    assert.equal(authCalls.length, 1);
  }
});

test("40001 token retry passes force_refresh:true to stable_token while testConnection sends false", async () => {
  const bodies = [];
  let tokenCount = 0;
  const client = new WechatClient({
    appId: "wx-test",
    secret: "secret",
    transport: async (request) => {
      if (request.url.endsWith("/stable_token")) {
        bodies.push(JSON.parse(request.body));
        tokenCount += 1;
        return response({ access_token: `T_${tokenCount}`, expires_in: 7200 });
      }
      if (request.url.includes("access_token=T_1")) return response({ errcode: 40001, errmsg: "expired" });
      return response({ url: "https://mmbiz.qpic.cn/ok.png" });
    },
  });
  await client.testConnection();
  assert.equal(bodies[0].force_refresh, false);
  await client.uploadContentImage(new Uint8Array([1]), "image/png");
  assert.equal(bodies[1].force_refresh, true);
});

test("JSON errcode errmsg redacts secret and proxy token", async () => {
  const client = new WechatClient({
    appId: "wx-test",
    secret: "json-secret-val",
    apiBaseUrl: "https://proxy.example.com/moliu-wx",
    proxyToken: "json-proxy-tok",
    transport: async () => response({ errcode: 40099, errmsg: "echo json-secret-val and json-proxy-tok" }),
  });
  await assert.rejects(client.getAccessToken(), (error) => {
    assert.ok(error instanceof WechatApiError);
    assert.equal(error.message.includes("json-secret-val"), false);
    assert.equal(error.message.includes("json-proxy-tok"), false);
    assert.match(error.message, /\[secret\]/);
    assert.match(error.message, /\[proxy-token\]/);
    return true;
  });
});

test("transport errors redact the proxy token", async () => {
  const client = new WechatClient({
    appId: "wx-test",
    secret: "super-secret",
    apiBaseUrl: "https://proxy.example.com/moliu-wx",
    proxyToken: "proxy-secret-value",
    transport: async () => { throw new Error("failed header proxy-secret-value and super-secret"); },
  });
  await assert.rejects(client.getAccessToken(), (error) => {
    assert.equal(error.message.includes("proxy-secret-value"), false);
    assert.equal(error.message.includes("super-secret"), false);
    assert.match(error.message, /\[proxy-token\]/);
    assert.match(error.message, /\[secret\]/);
    return true;
  });
});

test("transport errors redact trimmed secret and proxy token values when padded with whitespace", async () => {
  const client = new WechatClient({
    appId: "wx-test",
    secret: "  padded-secret  ",
    apiBaseUrl: "https://proxy.example.com/moliu-wx",
    proxyToken: "\tpadded-proxy-token\n",
    transport: async () => { throw new Error("leaked padded-proxy-token and padded-secret"); },
  });
  await assert.rejects(client.getAccessToken(), (error) => {
    assert.equal(error.message.includes("padded-proxy-token"), false);
    assert.equal(error.message.includes("padded-secret"), false);
    assert.match(error.message, /\[proxy-token\]/);
    assert.match(error.message, /\[secret\]/);
    return true;
  });
});

test("checkEgressIp handles proxy mode without querying local public IP services", async () => {
  const rejected = transportWith([{ errcode: 40164, errmsg: "invalid ip 198.51.1.5, not in whitelist" }]);
  const rejectedClient = new WechatClient({
    appId: "wx-test",
    secret: "secret",
    apiBaseUrl: "https://proxy.example.com/moliu-wx",
    proxyToken: "tok",
    transport: rejected.transport,
  });
  assert.deepEqual(await rejectedClient.checkEgressIp(), {
    ip: "198.51.1.5",
    alreadyWhitelisted: false,
    viaProxy: true,
  });
  assert.equal(rejected.calls.length, 1);

  const allowed = transportWith([
    { access_token: "T", expires_in: 7200 },
    { access_token: "T", expires_in: 7200 },
  ]);
  const allowedClient = new WechatClient({
    appId: "wx-test",
    secret: "secret",
    apiBaseUrl: "https://proxy.example.com/moliu-wx",
    proxyToken: "tok",
    transport: allowed.transport,
  });
  assert.deepEqual(await allowedClient.checkEgressIp(), {
    ip: "",
    alreadyWhitelisted: true,
    viaProxy: true,
  });
  assert.equal(allowed.calls.length, 1);
  await assert.rejects(allowedClient.detectPublicIp(), /中转服务器出口 IP 已在白名单中/);
  assert.equal(allowed.calls.length, 2);
});
