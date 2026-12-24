import test from "node:test";
import assert from "node:assert/strict";
import { chooseFollowFile } from "../src/core/follow.ts";

const a = { extension: "md", path: "a.md" };
const b = { extension: "md", path: "b.md" };
const png = { extension: "png", path: "shot.png" };

test("the active markdown note wins after a deferred load", () => {
  assert.equal(chooseFollowFile(b, a), b);
});

test("the opened note is used while no active file exists", () => {
  assert.equal(chooseFollowFile(null, a), a);
});

test("a non-markdown active file keeps the current article", () => {
  assert.equal(chooseFollowFile(png, a), null);
});
