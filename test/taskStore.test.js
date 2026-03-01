import test from "node:test";
import assert from "node:assert/strict";
import { parseDurationToMs } from "../src/taskStore.js";

test("parseDurationToMs supports common units", () => {
  assert.equal(parseDurationToMs("10"), 10 * 60 * 1000);
  assert.equal(parseDurationToMs("5m"), 5 * 60 * 1000);
  assert.equal(parseDurationToMs("2h"), 2 * 60 * 60 * 1000);
  assert.equal(parseDurationToMs("1d"), 24 * 60 * 60 * 1000);
  assert.equal(parseDurationToMs("30s"), 30 * 1000);
  assert.equal(parseDurationToMs("bad"), 0);
});
