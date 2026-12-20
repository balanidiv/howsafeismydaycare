import assert from "node:assert/strict";
import { test } from "node:test";
import { MARK_REMOVED_MIN_RATIO } from "../src/config.js";
import { pullLooksComplete } from "../src/refresh.js";

test("pullLooksComplete requires 80% of active operations before markMissing", () => {
  assert.equal(MARK_REMOVED_MIN_RATIO, 0.8);
  assert.equal(pullLooksComplete(0, 0), true);
  assert.equal(pullLooksComplete(2, 0), true);
  assert.equal(pullLooksComplete(80, 100), true);
  assert.equal(pullLooksComplete(79, 100), false);
  assert.equal(pullLooksComplete(2, 10), false);
});
