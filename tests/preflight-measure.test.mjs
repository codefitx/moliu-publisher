import test from "node:test";
import assert from "node:assert/strict";
import { measurePreflight } from "../src/core/preflight-measure.ts";

test("measurement is inert without a DOM", async () => {
  assert.deepEqual(await measurePreflight("<section><p>正文</p></section>", ""), []);
});
