import assert from "node:assert/strict";
import { test } from "node:test";
import { defineWomp } from "./index.ts";

test("defineWomp keeps the name", () => {
  assert.equal(defineWomp("blog-womp").name, "blog-womp");
});
