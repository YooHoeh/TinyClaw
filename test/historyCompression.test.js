import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  buildSummaryInstruction,
  clipSummary,
  formatConversationSlice
} from "../src/historyCompression.js";
import { FileSessionStore } from "../src/sessionStore.js";

test("history compression helpers build compact text", () => {
  const slice = formatConversationSlice([
    { role: "user", messageType: "photo", content: "[Image] cat on desk" },
    { role: "assistant", content: "A cat sits on a desk." }
  ]);

  assert.match(slice, /user \(photo\): \[Image\] cat on desk/);
  assert.match(slice, /assistant: A cat sits on a desk\./);

  const prompt = buildSummaryInstruction("old", slice);
  assert.match(prompt, /Existing summary:/);
  assert.match(prompt, /Recent conversation:/);

  const clipped = clipSummary("x".repeat(2000), 100);
  assert.ok(clipped.length <= 100);
  assert.match(clipped, /\[clipped\]$/);
});

test("session store tracks summary and thread turns", async () => {
  const dir = path.join(os.tmpdir(), `tinyclaw-session-${Date.now()}`);
  const store = new FileSessionStore({ sessionsDir: dir, maxHistoryMessages: 5 });
  await store.init();

  await store.appendUserMessage("chat", "hello", { messageType: "text" });
  await store.appendAssistantMessage("chat", "hi", { messageType: "text" });
  await store.setThreadId("chat", "thread-1");
  await store.setSummary("chat", "summary");
  const turns = await store.incrementThreadTurns("chat");

  assert.equal(turns, 1);
  assert.equal(await store.getThreadId("chat"), "thread-1");
  assert.equal(await store.getSummary("chat"), "summary");

  await store.resetThread("chat");
  const session = await store.getSession("chat");
  assert.equal(session.threadId, "");
  assert.equal(session.threadTurns, 0);
  assert.equal(session.summary, "summary");

  await fs.rm(dir, { recursive: true, force: true });
});
