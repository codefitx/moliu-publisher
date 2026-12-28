if (typeof globalThis.window === "undefined") globalThis.window = globalThis;

import test from "node:test";
import assert from "node:assert/strict";
import { fetchRemoteImage, remoteImageIssue } from "../src/core/wechat-remote-image.ts";

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);

function response(overrides = {}) {
  return {
    status: 200,
    json: null,
    text: "",
    arrayBuffer: PNG_BYTES.slice().buffer,
    headers: { "content-type": "image/png" },
    ...overrides,
  };
}

test("a public HTTPS image is downloaded with its real content type", async () => {
  const calls = [];
  const result = await fetchRemoteImage("https://example.com/image.png", async (request) => {
    calls.push(request);
    return response();
  });
  assert.equal(calls.length, 1);
  assert.equal(result.mime, "image/png");
  assert.deepEqual([...new Uint8Array(result.bytes)], [...PNG_BYTES]);
});

test("HTTP, localhost and private network URLs stop before download", async () => {
  let calls = 0;
  const transport = async () => { calls += 1; return response(); };
  await assert.rejects(fetchRemoteImage("http://example.com/a.png", transport), /HTTPS/);
  const blocked = [
    "https://localhost/a.png",
    "https://192.168.1.8/a.png",
    "https://2130706433/a.png",
    "https://[::1]/a.png",
    "https://[::]/a.png",
    "https://[fc00::1]/a.png",
    "https://[fe80::1]/a.png",
    "https://[::ffff:127.0.0.1]/a.png",
    // Documentation (RFC 5737), IETF protocol assignments and relay ranges.
    "https://192.0.0.1/a.png",
    "https://192.0.2.5/a.png",
    "https://198.51.100.5/a.png",
    "https://203.0.113.5/a.png",
    "https://192.88.99.1/a.png",
    // IPv6 documentation, discard, deprecated site-local, SIIT, local-use NAT64, 6to4 and NAT64 wrapping private IPv4.
    "https://[2001:db8::1]/a.png",
    "https://[100::1]/a.png",
    "https://[fec0::1]/a.png",
    "https://[::ffff:0:127.0.0.1]/a.png",
    "https://[64:ff9b:1::127.0.0.1]/a.png",
    "https://[2002:7f00:1::1]/a.png",
    "https://[64:ff9b::127.0.0.1]/a.png",
  ];
  for (const url of blocked) await assert.rejects(fetchRemoteImage(url, transport), /本机或私网/);
  assert.equal(calls, 0);
});

test("address problems are reported without a request and acceptable ones pass", () => {
  assert.equal(remoteImageIssue("https://example.com/a.png"), null);
  assert.equal(remoteImageIssue("https://example.com:443/a.png"), null);
  assert.equal(remoteImageIssue("https://8.8.8.8/a.png"), null);
  assert.equal(remoteImageIssue("https://[2002:0808:0808::1]/a.png"), null);
  // Real public addresses inside the same /16 as RFC 5737/6890 /24 ranges must pass.
  assert.equal(remoteImageIssue("https://203.0.1.5/a.png"), null);
  assert.equal(remoteImageIssue("https://198.51.1.5/a.png"), null);
  assert.equal(remoteImageIssue("https://192.0.78.24/a.png"), null);
  // Protocol-relative images are transferred over HTTPS.
  assert.equal(remoteImageIssue("//images.example.net/a.png"), null);
  assert.match(remoteImageIssue("http://example.com/a.png"), /HTTPS/);
  assert.match(remoteImageIssue("//203.0.113.5/a.png"), /私网/);
  assert.match(remoteImageIssue("https://user:pass@example.com/a.png"), /账号或密码/);
  assert.match(remoteImageIssue("https://example.com:8443/a.png"), /端口/);
  assert.match(remoteImageIssue("https://10.0.0.1/a.png"), /私网/);
  assert.match(remoteImageIssue("https://"), /地址无效/);
});

test("a protocol-relative image is requested over HTTPS", async () => {
  const calls = [];
  await fetchRemoteImage("//images.example.net/a.png", async (request) => { calls.push(request); return response(); });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://images.example.net/a.png");
});

test("non-image and oversized responses are rejected", async () => {
  await assert.rejects(fetchRemoteImage("https://example.com/a", async () => response({ headers: { "content-type": "text/html" } })), /不是可转换的图片/);
  await assert.rejects(fetchRemoteImage("https://example.com/a.png", async () => response({ arrayBuffer: new ArrayBuffer(10 * 1024 * 1024 + 1) })), /10 MB/);
});

test("image/jpg normalizes to image/jpeg and octet-stream falls back to path extension", async () => {
  const jpg = await fetchRemoteImage("https://example.com/photo", async () => response({
    arrayBuffer: JPEG_BYTES.slice().buffer,
    headers: { "content-type": "image/jpg; charset=binary" },
  }));
  assert.equal(jpg.mime, "image/jpeg");

  const oss = await fetchRemoteImage("https://example.com/diagram.png?token=1", async () => response({ headers: { "content-type": "application/octet-stream" } }));
  assert.equal(oss.mime, "image/png");

  await assert.rejects(fetchRemoteImage("https://example.com/blob", async () => response({ headers: { "content-type": "application/octet-stream" } })), /不是可转换的图片/);
});

test("spoofed image content-type and image/tiff are rejected", async () => {
  await assert.rejects(
    fetchRemoteImage("https://example.com/fake.png", async () => response({
      arrayBuffer: new TextEncoder().encode("<html>not an image</html>").buffer,
      headers: { "content-type": "image/png" },
    })),
    /不是有效的图片文件/,
  );
  await assert.rejects(
    fetchRemoteImage("https://example.com/photo.tiff", async () => response({
      arrayBuffer: new Uint8Array([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00]).buffer,
      headers: { "content-type": "image/tiff" },
    })),
    /不是可转换的图片/,
  );
});

test("CDN images with mismatched header MIME return their detected magic-byte MIME", async () => {
  const webpBytes = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00,
    0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
  ]);
  const autoWebp = await fetchRemoteImage("https://cdn.example.com/hero.png", async () => response({
    arrayBuffer: webpBytes.slice().buffer,
    headers: { "content-type": "image/png" },
  }));
  assert.equal(autoWebp.mime, "image/webp");

  const misnamedJpeg = await fetchRemoteImage("https://oss.example.com/shot.png", async () => response({
    arrayBuffer: JPEG_BYTES.slice().buffer,
    headers: { "content-type": "application/octet-stream" },
  }));
  assert.equal(misnamedJpeg.mime, "image/jpeg");
});

test("AVIF accepts mif1/msf1 containers carrying avif/avis compatible brands and rejects HEIC", async () => {
  const makeFtyp = (major, compat = []) => {
    const size = 16 + compat.length * 4;
    const buf = new Uint8Array(size);
    const view = new DataView(buf.buffer);
    view.setUint32(0, size, false);
    const write = (offset, text) => {
      for (let i = 0; i < 4; i += 1) buf[offset + i] = text.charCodeAt(i);
    };
    write(4, "ftyp");
    write(8, major);
    compat.forEach((brand, index) => write(16 + index * 4, brand));
    return buf;
  };

  for (const major of ["mif1", "msf1"]) {
    for (const compat of ["avif", "avis"]) {
      const avif = await fetchRemoteImage("https://cdn.example.com/pic.avif", async () => response({
        arrayBuffer: makeFtyp(major, ["miaf", compat]).buffer,
        headers: { "content-type": "image/avif" },
      }));
      assert.equal(avif.mime, "image/avif");
    }
  }

  await assert.rejects(
    fetchRemoteImage("https://cdn.example.com/photo.avif", async () => response({
      arrayBuffer: makeFtyp("mif1", ["heic", "miaf"]).buffer,
      headers: { "content-type": "image/avif" },
    })),
    /不是有效的图片文件/,
  );
});
