import assert from "node:assert/strict";
import process from "node:process";
import test from "node:test";
import { CodexCliClient } from "../src/codexCliClient.js";

class StubCodexCliClient extends CodexCliClient {
  constructor() {
    super({
      cwd: process.cwd(),
      timeoutMs: 1000
    });
    this.calls = [];
  }

  async run(execArgs, prompt) {
    this.calls.push({ execArgs, prompt });

    if (execArgs[1] === "resume") {
      throw new Error("codex cli call timed out after 420000ms");
    }

    return [
      JSON.stringify({ type: "thread.started", thread_id: "new-thread-id" }),
      JSON.stringify({
        type: "item.completed",
        item: { type: "agent_message", text: "fallback-ok" }
      })
    ].join("\n");
  }
}

class HeartbeatStubCodexCliClient extends CodexCliClient {
  constructor() {
    super({
      cwd: process.cwd(),
      timeoutMs: 0
    });
  }

  async run(execArgs, prompt, runOptions = {}) {
    runOptions.onHeartbeat?.({ status: "running", event: "heartbeat", silenceMs: 123 });

    return [
      JSON.stringify({ type: "thread.started", thread_id: "thread-1" }),
      JSON.stringify({
        type: "item.completed",
        item: { type: "agent_message", text: "ok" }
      })
    ].join("\n");
  }
}

class BlockedRetryStubCodexCliClient extends CodexCliClient {
  constructor() {
    super({
      cwd: process.cwd(),
      timeoutMs: 0,
      retryOnTimeout: 0,
      retryOnBlocked: 1,
      retryDelayMs: 1
    });
    this.attempts = 0;
  }

  async runPosix(commandParts, prompt, runOptions = {}) {
    return this.runImpl(commandParts, prompt, runOptions);
  }

  async runWindows(commandParts, prompt, runOptions = {}) {
    return this.runImpl(commandParts, prompt, runOptions);
  }

  async runImpl(_commandParts, _prompt, runOptions = {}) {
    this.attempts += 1;
    runOptions.onHeartbeat?.({ status: "running", event: "started" });

    if (this.attempts === 1) {
      const error = new Error("codex cli appears blocked after 600000ms without output (threshold=600000ms)");
      error.code = "CODEX_CLI_BLOCKED";
      throw error;
    }

    return [
      JSON.stringify({ type: "thread.started", thread_id: "thread-recovered" }),
      JSON.stringify({
        type: "item.completed",
        item: { type: "agent_message", text: "blocked-recovered" }
      })
    ].join("\n");
  }
}

test("generate falls back to fresh thread when resume times out", async () => {
  const client = new StubCodexCliClient();
  const result = await client.generate({
    systemPrompt: "system prompt",
    userInput: "hello",
    threadId: "old-thread-id"
  });

  assert.equal(result.text, "fallback-ok");
  assert.equal(result.threadId, "new-thread-id");
  assert.equal(client.calls.length, 2);
  assert.equal(client.calls[0].execArgs[1], "resume");
  assert.equal(client.calls[1].execArgs[0], "exec");
  assert.ok(client.calls[1].prompt.includes("用户消息："));
});

test("constructor supports disabling timeout with zero", () => {
  const client = new CodexCliClient({
    cwd: process.cwd(),
    timeoutMs: 0
  });

  assert.equal(client.timeoutMs, 0);
});

test("generate forwards heartbeat events to caller", async () => {
  const client = new HeartbeatStubCodexCliClient();
  const heartbeats = [];

  const result = await client.generate({
    systemPrompt: "system",
    userInput: "ping",
    onHeartbeat: (event) => {
      heartbeats.push(event);
    }
  });

  assert.equal(result.text, "ok");
  assert.ok(heartbeats.length > 0);
  assert.ok(heartbeats.some((event) => event.phase === "fresh"));
  assert.ok(heartbeats.some((event) => event.status === "running"));
});

test("generate retries when codex run is detected as blocked", async () => {
  const client = new BlockedRetryStubCodexCliClient();
  const heartbeats = [];

  const result = await client.generate({
    systemPrompt: "system",
    userInput: "hello",
    onHeartbeat: (event) => {
      heartbeats.push(event);
    }
  });

  assert.equal(result.text, "blocked-recovered");
  assert.equal(client.attempts, 2);
  assert.ok(heartbeats.some((event) => event.status === "blocked"));
  assert.ok(heartbeats.some((event) => event.status === "retrying" && event.retryReason === "blocked"));
});
