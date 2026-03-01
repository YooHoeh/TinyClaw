import test from "node:test";
import assert from "node:assert/strict";
import { buildSystemPrompt } from "../src/soul.js";

test("buildSystemPrompt includes key sections", () => {
  const prompt = buildSystemPrompt({
    name: "Tiny",
    identity: "Bot",
    tone: "calm",
    role: "helper",
    constraints: ["Do not hallucinate"],
    style: ["Be concise"],
    memory: ["Long running"]
  });

  assert.match(prompt, /Name: Tiny/);
  assert.match(prompt, /Constraints:/);
  assert.match(prompt, /Style:/);
  assert.match(prompt, /Memory:/);
});
