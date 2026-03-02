import assert from "node:assert/strict";
import test from "node:test";
import { TelegramBridge } from "../src/telegramBridge.js";

function createBridge(overrides = {}) {
  return new TelegramBridge({
    token: "123456:fake-token",
    soul: { name: "TinyClaw" },
    onUserMessage: async () => "ok",
    onStatus: () => ({ uptimeSec: 1, messages: 0, errors: 0, rssMb: 1 }),
    onReset: async () => {},
    onAddMemory: async () => false,
    onListMemory: async () => [],
    onClearMemory: async () => {},
    onAddTask: async () => ({ id: "1", dueAt: new Date().toISOString() }),
    onListTasks: async () => [],
    onDoneTask: async () => null,
    onTranslate: async () => "ok",
    taskHeartbeatMs: 20,
    ...overrides
  });
}

test("enqueueChatTask runs tasks sequentially for the same chat", async () => {
  const bridge = createBridge();
  const events = [];
  const ctx = {
    reply: async (text) => {
      events.push(`notice:${text}`);
    }
  };

  const task1 = bridge.enqueueChatTask(ctx, "chat-a", "text", async () => {
    events.push("task1:start");
    await new Promise((resolve) => setTimeout(resolve, 40));
    events.push("task1:end");
    return "r1";
  });

  const task2 = bridge.enqueueChatTask(ctx, "chat-a", "text", async () => {
    events.push("task2:start");
    events.push("task2:end");
    return "r2";
  });

  const [r1, r2] = await Promise.all([task1, task2]);
  assert.equal(r1, "r1");
  assert.equal(r2, "r2");

  const t1Start = events.indexOf("task1:start");
  const t1End = events.indexOf("task1:end");
  const t2Start = events.indexOf("task2:start");

  assert.ok(t1Start >= 0);
  assert.ok(t1End > t1Start);
  assert.ok(t2Start > t1End);
  assert.ok(events.some((entry) => entry.startsWith("notice:当前还有 1 条消息在排队")));
});

test("submitBackgroundTask sends ack and proactive completion", async () => {
  const bridge = createBridge();
  const events = [];
  bridge.bot.telegram.sendMessage = async (chatId, text) => {
    events.push(`send:${chatId}:${text}`);
  };
  bridge.bot.telegram.sendChatAction = async (chatId, action) => {
    events.push(`action:${chatId}:${action}`);
  };

  const ctx = {
    reply: async (text) => {
      events.push(`reply:${text}`);
    }
  };

  await bridge.submitBackgroundTask(ctx, "chat-a", {
    taskType: "text",
    acceptedNotice: "已接收",
    startNotice: "开始执行",
    task: async ({ onCodexHeartbeat }) => {
      onCodexHeartbeat({ status: "running", event: "heartbeat", silenceMs: 10 });
      await new Promise((resolve) => setTimeout(resolve, 30));
      onCodexHeartbeat({ status: "possibly_blocked", event: "heartbeat", silenceMs: 130000 });
      return "任务结果";
    },
    onError: () => "失败"
  });

  await new Promise((resolve) => setTimeout(resolve, 180));

  assert.ok(events.some((entry) => entry === "reply:已接收"));
  assert.ok(events.some((entry) => entry.includes("【任务")));
  assert.ok(events.some((entry) => entry.includes("进度：")));
  assert.ok(events.some((entry) => entry.includes("任务结果")));
  assert.ok(events.some((entry) => entry.includes("已完成")));
});
