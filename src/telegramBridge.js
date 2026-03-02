import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import fetch from "node-fetch";
import { HttpsProxyAgent } from "https-proxy-agent";
import { Telegraf } from "telegraf";
import { parseDurationToMs } from "./taskStore.js";

const TYPING_INTERVAL_MS = 4000;
const QUEUE_NOTICE_MIN_INTERVAL_MS = 8000;
const DEFAULT_TASK_HEARTBEAT_MS = 30000;

const BOT_COMMANDS = [
  { command: "start", description: "启动机器人" },
  { command: "help", description: "查看命令帮助" },
  { command: "health", description: "查看运行状态" },
  { command: "restart", description: "重启 tinyClaw 服务" },
  { command: "role", description: "查看角色设定" },
  { command: "reset", description: "重置会话上下文" },
  { command: "calc", description: "计算表达式" },
  { command: "translate", description: "翻译文本" },
  { command: "remember", description: "写入长期记忆" },
  { command: "memory", description: "查看长期记忆" },
  { command: "forget", description: "清空长期记忆" },
  { command: "task", description: "创建提醒任务" },
  { command: "tasks", description: "查看待办任务" },
  { command: "taskdone", description: "完成任务" }
];

function buildHelpText() {
  return [
    "可用命令：",
    "/help - 命令帮助",
    "/health - 运行状态",
    "/restart - 重启 tinyClaw 服务",
    "/role - 当前角色设定",
    "/reset - 重置会话上下文",
    "/calc <表达式> - 计算表达式",
    "/translate <语言> <文本> - 翻译文本（后台执行）",
    "/remember <内容> - 写入长期记忆",
    "/memory - 查看长期记忆",
    "/forget - 清空长期记忆",
    "/task <10m|2h|1d> <内容> - 创建提醒任务",
    "/tasks - 查看待办任务",
    "/taskdone <id> - 标记任务完成",
    "",
    "图片用法：",
    "1. 直接发送图片",
    "2. 可选加 caption 作为分析要求",
    "3. 也支持发送 image/* 类型文档",
    "",
    "长任务说明：",
    "- 文本/图片/翻译会进入后台队列执行",
    "- 执行期间会推送心跳（运行中/疑似阻塞/重试）",
    "- 完成后会主动回推结果"
  ].join("\n");
}

function truncate(text, maxLen = 3500) {
  if (text.length <= maxLen) {
    return text;
  }

  return `${text.slice(0, maxLen - 20)}\n\n[truncated]`;
}

function commandArgs(text = "") {
  return text.replace(/^\/\w+(?:@\w+)?\s*/u, "").trim();
}

function buildBotOptions({ apiRoot, proxyAgent }) {
  const telegram = {};

  if (apiRoot) {
    telegram.apiRoot = apiRoot;
  }

  if (proxyAgent) {
    telegram.agent = proxyAgent;
    telegram.attachmentAgent = proxyAgent;
  }

  const options = {
    handlerTimeout: Number.POSITIVE_INFINITY
  };

  if (Object.keys(telegram).length > 0) {
    options.telegram = telegram;
  }

  return options;
}

function safeCalc(expression) {
  const raw = String(expression || "").trim();
  if (!raw) {
    throw new Error("表达式为空");
  }

  if (!/^[0-9+\-*/().%\s^]+$/.test(raw)) {
    throw new Error("仅允许数字与算术运算符");
  }

  const normalized = raw.replaceAll("^", "**");
  const result = Function(`"use strict"; return (${normalized});`)();
  if (!Number.isFinite(result)) {
    throw new Error("计算结果无效");
  }

  return result;
}

function formatDateTime(iso) {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) {
    return iso;
  }

  return dt.toLocaleString();
}

function extFromContentType(contentType = "") {
  if (contentType.includes("png")) {
    return ".png";
  }
  if (contentType.includes("webp")) {
    return ".webp";
  }
  if (contentType.includes("gif")) {
    return ".gif";
  }

  return ".jpg";
}

function escapeHtml(text = "") {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function stripHtmlTags(text = "") {
  return String(text).replace(/<\/?[^>]+>/g, "");
}

function markdownToTelegramHtml(input = "") {
  let text = String(input).replace(/\r\n/g, "\n");
  const codeBlocks = [];

  text = text.replace(/\`\`\`([\s\S]*?)\`\`\`/g, (_, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre><code>${escapeHtml(code.trim())}</code></pre>`);
    return `@@CODE_BLOCK_${idx}@@`;
  });

  text = escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/\`([^\`\n]+)\`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[\w\-._~:/?#[\]@!$&'()*+,;=%]+)\)/g, '<a href="$2">$1</a>');

  text = text.replace(/@@CODE_BLOCK_(\d+)@@/g, (_, index) => codeBlocks[Number(index)]);
  return text;
}

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return parsed;
}

function formatDurationMs(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hour = Math.floor(totalSec / 3600);
  const minute = Math.floor((totalSec % 3600) / 60);
  const second = totalSec % 60;

  if (hour > 0) {
    return `${hour}小时${minute}分${second}秒`;
  }
  if (minute > 0) {
    return `${minute}分${second}秒`;
  }
  return `${second}秒`;
}

function shortErrorMessage(error, maxLen = 120) {
  const raw = String(error?.message || error || "未知错误").replace(/\s+/g, " ").trim();
  if (raw.length <= maxLen) {
    return raw;
  }
  return `${raw.slice(0, maxLen)}...`;
}

function isRestartIntent(text = "") {
  const raw = String(text || "").trim();
  if (!raw) {
    return false;
  }

  if (/^\/restart(?:@\w+)?(?:\s|$)/i.test(raw)) {
    return true;
  }

  if (!/(重启|restart)/i.test(raw)) {
    return false;
  }

  if (/(为什么|为何|怎么|做不到|不能|无法|失败|报错)/.test(raw)) {
    return false;
  }

  return /(你|帮我|自己|立刻|马上|现在|直接|执行|完成)/.test(raw) || raw.length <= 30;
}

export class TelegramBridge {
  constructor({
    token,
    soul,
    onUserMessage,
    onStatus,
    onReset,
    onAddMemory,
    onListMemory,
    onClearMemory,
    onAddTask,
    onListTasks,
    onDoneTask,
    onTranslate,
    onRestartService = null,
    apiRoot = "",
    proxyUrl = "",
    taskHeartbeatMs = DEFAULT_TASK_HEARTBEAT_MS,
    logger = null
  }) {
    this.proxyAgent = proxyUrl ? new HttpsProxyAgent(proxyUrl) : null;
    this.bot = new Telegraf(token, buildBotOptions({ apiRoot, proxyAgent: this.proxyAgent }));
    this.soul = soul;
    this.onUserMessage = onUserMessage;
    this.onStatus = onStatus;
    this.onReset = onReset;
    this.onAddMemory = onAddMemory;
    this.onListMemory = onListMemory;
    this.onClearMemory = onClearMemory;
    this.onAddTask = onAddTask;
    this.onListTasks = onListTasks;
    this.onDoneTask = onDoneTask;
    this.onTranslate = onTranslate;
    this.onRestartService = onRestartService;
    this.taskHeartbeatMs = parsePositiveInt(taskHeartbeatMs, DEFAULT_TASK_HEARTBEAT_MS);
    this.logger = logger;
    this.chatQueues = new Map();
    this.activeOperations = new Map();
    this.nextOperationSeq = 1;
  }

  getQueueState(chatId) {
    let state = this.chatQueues.get(chatId);
    if (!state) {
      state = {
        tail: Promise.resolve(),
        pending: 0,
        lastQueueNoticeAt: 0
      };
      this.chatQueues.set(chatId, state);
    }

    return state;
  }

  getQueueMetrics() {
    let pending = 0;

    for (const state of this.chatQueues.values()) {
      pending += state.pending;
    }

    return {
      activeOperations: this.activeOperations.size,
      pendingMessages: pending,
      queuedChats: this.chatQueues.size
    };
  }

  async notifyQueuePosition(ctx, chatId, queuedAhead) {
    const state = this.chatQueues.get(chatId);
    if (!state || queuedAhead <= 0) {
      return;
    }

    const now = Date.now();
    if (now - state.lastQueueNoticeAt < QUEUE_NOTICE_MIN_INTERVAL_MS) {
      return;
    }

    state.lastQueueNoticeAt = now;
    const text = `当前还有 ${queuedAhead} 条消息在排队，已为你加入队列。`;
    try {
      await ctx.reply(text);
      this.logger?.info("queue notice sent", { chatId, queuedAhead });
    } catch (error) {
      this.logger?.warn("queue notice failed", { chatId, queuedAhead, error });
    }
  }

  enqueueChatTask(ctx, chatId, taskType, task) {
    const state = this.getQueueState(chatId);
    const queuedAhead = state.pending;
    const enqueuedAt = Date.now();
    state.pending += 1;

    if (queuedAhead > 0) {
      void this.notifyQueuePosition(ctx, chatId, queuedAhead);
    }

    const run = state.tail.catch(() => {}).then(async () => {
      this.logger?.info("chat task started", {
        chatId,
        taskType,
        queuedAhead,
        waitMs: Date.now() - enqueuedAt,
        pending: state.pending
      });
      return task();
    });

    const finalized = run.finally(() => {
      state.pending = Math.max(0, state.pending - 1);
      this.logger?.info("chat task finished", {
        chatId,
        taskType,
        pending: state.pending
      });

      if (state.pending === 0) {
        this.chatQueues.delete(chatId);
      }
    });

    state.tail = finalized.catch(() => {});
    return finalized;
  }

  async replyRich(ctx, text) {
    const chatId = String(ctx?.chat?.id ?? "");
    if (!chatId) {
      return;
    }

    await this.sendRichToChat(chatId, text);
  }

  async sendText(chatId, text) {
    const value = String(text || "").trim();
    if (!value) {
      return;
    }

    await this.bot.telegram.sendMessage(chatId, truncate(value));
  }

  async sendRichToChat(chatId, text) {
    const value = truncate(String(text || ""));
    const html = markdownToTelegramHtml(value);

    try {
      await this.bot.telegram.sendMessage(chatId, html, {
        parse_mode: "HTML",
        disable_web_page_preview: true
      });
    } catch (error) {
      this.logger?.warn("rich send fallback to plain text", { chatId, error });
      await this.bot.telegram.sendMessage(chatId, stripHtmlTags(value));
    }
  }

  async sendProactiveMessage(chatId, text) {
    await this.sendRichToChat(chatId, text);
  }

  createTypingPulse(chatId) {
    const sendTyping = async () => {
      try {
        await this.bot.telegram.sendChatAction(chatId, "typing");
      } catch (error) {
        this.logger?.warn("typing action failed", { chatId, error });
      }
    };

    void sendTyping();
    const timer = setInterval(() => {
      void sendTyping();
    }, TYPING_INTERVAL_MS);
    timer.unref?.();

    return () => {
      clearInterval(timer);
    };
  }

  buildOperationId(taskType) {
    const seq = this.nextOperationSeq;
    this.nextOperationSeq += 1;
    return `${taskType}-${Date.now().toString(36)}-${seq}`;
  }

  createOperationTracker(chatId, taskType) {
    const operationId = this.buildOperationId(taskType);
    const startedAt = Date.now();
    const state = {
      operationId,
      chatId,
      taskType,
      startedAt,
      lastStatusPushAt: 0,
      lastCodexHeartbeatAt: 0,
      codexStatus: "running",
      codexEvent: "started",
      codexPhase: "",
      retryReason: "",
      lastErrorMessage: "",
      lastForcePushAt: 0,
      lastForcePushSignature: "",
      silenceMs: 0,
      attempt: 0,
      maxAttempts: 0,
      finished: false
    };

    this.activeOperations.set(operationId, state);

    const describeStatus = () => {
      if (state.codexStatus === "possibly_blocked") {
        const silenceText = formatDurationMs(Math.max(state.silenceMs, 0));
        return `疑似阻塞（约 ${silenceText} 无活动）`;
      }
      if (state.codexStatus === "retrying") {
        return "正在重试";
      }
      if (state.codexStatus === "blocked") {
        const silenceText = formatDurationMs(Math.max(state.silenceMs, 0));
        return `检测到阻塞（约 ${silenceText} 无活动）`;
      }
      if (state.codexStatus === "timeout") {
        return "超时";
      }
      if (state.codexStatus === "failed") {
        return "执行异常";
      }
      if (state.codexStatus === "completed") {
        return "已完成";
      }
      if (state.codexStatus === "fallback") {
        return "恢复会话失败，已切到新会话继续执行";
      }

      return "运行中";
    };

    const describePhase = () => {
      if (state.codexPhase === "resume") {
        return "续接上下文";
      }
      if (state.codexPhase === "fresh") {
        return "新建上下文";
      }
      return "初始化";
    };

    const describeProgress = () => {
      if (state.codexStatus === "completed") {
        return "4/4 已完成，正在回推结果";
      }
      if (state.codexStatus === "failed" || state.codexStatus === "timeout") {
        return "4/4 执行失败";
      }
      if (state.codexStatus === "retrying") {
        return "3/4 自动恢复并重试";
      }
      if (state.codexStatus === "blocked" || state.codexStatus === "possibly_blocked") {
        return "3/4 已提交 Codex，阻塞监测中";
      }
      if (state.codexEvent === "started") {
        return `2/4 已提交 Codex（${describePhase()}）`;
      }
      return `3/4 Codex 处理中（${describePhase()}）`;
    };

    const pushHeartbeat = async ({ force = false, reason = "" } = {}) => {
      if (state.finished) {
        return;
      }

      const now = Date.now();
      const forceSignature = `${state.codexStatus}|${state.codexEvent}|${state.attempt}|${state.maxAttempts}|${reason}`;
      if (force) {
        if (
          forceSignature === state.lastForcePushSignature &&
          now - state.lastForcePushAt < this.taskHeartbeatMs
        ) {
          return;
        }
        state.lastForcePushAt = now;
        state.lastForcePushSignature = forceSignature;
      }

      if (!force && now - state.lastStatusPushAt < this.taskHeartbeatMs) {
        return;
      }

      state.lastStatusPushAt = now;
      const elapsed = formatDurationMs(now - startedAt);
      const sinceHeartbeat = state.lastCodexHeartbeatAt > 0
        ? `${formatDurationMs(now - state.lastCodexHeartbeatAt)}前`
        : "尚未收到 Codex 活动";

      const parts = [`【任务 ${operationId}】进度：${describeProgress()}。`];
      parts.push(`状态：${describeStatus()}，已运行 ${elapsed}。`);
      parts.push(`最近活动：${sinceHeartbeat}。`);

      if (state.attempt > 0 && state.maxAttempts > 0) {
        parts.push(`执行尝试：${state.attempt}/${state.maxAttempts}。`);
      }

      if (reason) {
        parts.push(`说明：${reason}。`);
      }

      try {
        await this.sendText(chatId, parts.join(" "));
        this.logger?.info("operation heartbeat pushed", {
          chatId,
          operationId,
          taskType,
          codexStatus: state.codexStatus,
          codexEvent: state.codexEvent,
          elapsedMs: now - startedAt,
          silenceMs: state.silenceMs,
          attempt: state.attempt,
          maxAttempts: state.maxAttempts,
          reason
        });
      } catch (error) {
        this.logger?.warn("operation heartbeat push failed", {
          chatId,
          operationId,
          error
        });
      }
    };

    const onCodexHeartbeat = (event = {}) => {
      const prevStatus = state.codexStatus;
      const prevEvent = state.codexEvent;

      if (typeof event.attempt === "number") {
        state.attempt = event.attempt;
      }
      if (typeof event.maxAttempts === "number") {
        state.maxAttempts = event.maxAttempts;
      }
      if (typeof event.silenceMs === "number") {
        state.silenceMs = event.silenceMs;
      }
      if (typeof event.retryReason === "string") {
        state.retryReason = event.retryReason;
      }
      if (typeof event.errorMessage === "string" && event.errorMessage) {
        state.lastErrorMessage = event.errorMessage;
      }
      if (typeof event.phase === "string" && event.phase) {
        state.codexPhase = event.phase;
      }
      if (typeof event.event === "string" && event.event) {
        state.codexEvent = event.event;
      }
      if (typeof event.status === "string" && event.status) {
        state.codexStatus = event.status;
      }

      state.lastCodexHeartbeatAt = Date.now();

      this.logger?.debug("codex heartbeat received", {
        chatId,
        operationId,
        taskType,
        codexStatus: state.codexStatus,
        codexEvent: state.codexEvent,
        silenceMs: state.silenceMs,
        attempt: state.attempt,
        maxAttempts: state.maxAttempts,
        phase: event.phase || ""
      });

      const statusChanged = state.codexStatus !== prevStatus;
      const criticalEvents = new Set(["retry_scheduled", "attempt_failed", "blocked_recovery", "resume_fallback"]);
      const eventChanged = criticalEvents.has(state.codexEvent) && state.codexEvent !== prevEvent;
      if (statusChanged || eventChanged) {
        let reason = "";
        if (state.codexStatus === "possibly_blocked") {
          reason = "检测到长时间无活动，先标记为疑似阻塞，继续等待执行";
        } else if (state.codexStatus === "blocked") {
          reason = "长时间无输出，已判定阻塞并准备恢复";
        } else if (state.codexStatus === "running" && prevStatus === "possibly_blocked") {
          reason = "已恢复活动";
        } else if (state.codexStatus === "running" && prevStatus === "retrying") {
          reason = "重试任务已重新提交，继续执行中";
        } else if (state.codexStatus === "retrying") {
          reason = state.retryReason === "blocked"
            ? "检测到阻塞，已自动重启执行进程并重试"
            : "发生超时，已安排自动重试";
        } else if (state.codexStatus === "failed") {
          reason = state.lastErrorMessage
            ? `执行过程出现错误：${shortErrorMessage(state.lastErrorMessage, 80)}`
            : "执行过程出现错误";
        } else if (state.codexStatus === "fallback") {
          reason = "恢复上下文失败，已自动切换到新会话继续";
        }

        void pushHeartbeat({ force: true, reason });
      }
    };

    const timer = setInterval(() => {
      void pushHeartbeat();
    }, this.taskHeartbeatMs);
    timer.unref?.();

    const start = async (notice) => {
      if (notice) {
        await this.sendText(chatId, `【任务 ${operationId}】${notice}。进度：1/4 已入队，准备提交到 Codex。`);
      }

    };

    const finish = async (status, error = null) => {
      if (state.finished) {
        return;
      }

      state.finished = true;
      clearInterval(timer);
      this.activeOperations.delete(operationId);

      const elapsed = formatDurationMs(Date.now() - startedAt);
      if (status === "completed") {
        await this.sendText(chatId, `【任务 ${operationId}】已完成，用时 ${elapsed}。`);
        return;
      }

      const reason = shortErrorMessage(error);
      await this.sendText(chatId, `【任务 ${operationId}】执行失败，用时 ${elapsed}。原因：${reason}`);
    };

    return {
      operationId,
      start,
      finish,
      onCodexHeartbeat
    };
  }

  async submitBackgroundTask(ctx, chatId, {
    taskType,
    acceptedNotice,
    startNotice,
    task,
    onError
  }) {
    const ack = acceptedNotice || "已收到请求，任务已加入后台队列。完成后会主动推送结果。";
    await ctx.reply(ack);

    const enqueuedAt = Date.now();

    void this.enqueueChatTask(ctx, chatId, taskType, async () => {
      const tracker = this.createOperationTracker(chatId, taskType);
      const stopTyping = this.createTypingPulse(chatId);

      try {
        await tracker.start(startNotice || "开始执行");
        const output = await task({ onCodexHeartbeat: tracker.onCodexHeartbeat, operationId: tracker.operationId });
        await this.sendRichToChat(chatId, output);
        await tracker.finish("completed");

        this.logger?.info("background task succeeded", {
          chatId,
          taskType,
          operationId: tracker.operationId,
          queueWaitMs: Date.now() - enqueuedAt,
          responseChars: String(output || "").length
        });
      } catch (error) {
        const fallbackText = typeof onError === "function"
          ? onError(error)
          : "请求失败，请稍后重试。";

        try {
          await this.sendText(chatId, fallbackText);
        } catch (sendError) {
          this.logger?.warn("send fallback error message failed", {
            chatId,
            taskType,
            operationId: tracker.operationId,
            sendError
          });
        }

        await tracker.finish("failed", error);

        this.logger?.error("background task failed", {
          chatId,
          taskType,
          operationId: tracker.operationId,
          queueWaitMs: Date.now() - enqueuedAt,
          error
        });
      } finally {
        stopTyping();
      }
    }).catch((error) => {
      this.logger?.error("background queue crashed", {
        chatId,
        taskType,
        error
      });
      void this.sendText(chatId, "任务队列执行异常，请稍后重试。").catch(() => {});
    });
  }

  async downloadPhotoToTemp(fileId) {
    const link = await this.bot.telegram.getFileLink(fileId);
    const response = await fetch(link.toString(), this.proxyAgent ? { agent: this.proxyAgent } : undefined);
    if (!response.ok) {
      throw new Error(`下载图片失败，状态码=${response.status}`);
    }

    const ext = extFromContentType(response.headers.get("content-type") || "");
    const tempFile = path.join(os.tmpdir(), `tinyclaw-photo-${Date.now()}-${Math.random().toString(16).slice(2, 8)}${ext}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    await fs.writeFile(tempFile, buffer);
    return tempFile;
  }

  registerHandlers() {
    this.bot.catch((error, ctx) => {
      const chatId = String(ctx?.chat?.id ?? "");
      this.logger?.error("telegraf middleware error", { chatId, error });
    });

    this.bot.start(async (ctx) => {
      this.logger?.info("command /start", { chatId: String(ctx.chat?.id ?? "") });
      await ctx.reply(`${this.soul.name ?? "助手"} 已上线，老板。`);
    });

    this.bot.command("health", async (ctx) => {
      const status = this.onStatus();
      const queueMetrics = this.getQueueMetrics();
      const lines = [
        "服务状态：在线",
        `运行时长(秒)：${status.uptimeSec}`,
        `消息总数：${status.messages}`,
        `错误总数：${status.errors}`,
        `内存占用(MB)：${status.rssMb}`,
        `任务提醒次数：${status.taskNotifications ?? 0}`,
        `线程压缩次数：${status.threadCompressions ?? 0}`,
        `主动消息次数：${status.proactiveNotifications ?? 0}`,
        `运行中任务：${queueMetrics.activeOperations}`,
        `排队消息数：${queueMetrics.pendingMessages}`,
        `排队会话数：${queueMetrics.queuedChats}`
      ];
      if (status.provider) {
        lines.push(`提供方：${status.provider}`);
      }
      if (status.model) {
        lines.push(`模型：${status.model}`);
      }
      await ctx.reply(lines.join("\n"));
    });

    this.bot.command("restart", async (ctx) => {
      const chatId = String(ctx.chat?.id ?? "");
      if (!chatId) {
        return;
      }
      if (typeof this.onRestartService !== "function") {
        await ctx.reply("当前未启用重启能力。");
        return;
      }

      await ctx.reply("已收到重启请求，正在执行服务重启（约 5-15 秒恢复）。");
      try {
        await this.onRestartService(chatId, commandArgs(ctx.message?.text) || "/restart");
      } catch (error) {
        this.logger?.error("restart command failed", { chatId, error });
        await ctx.reply("重启指令执行失败，请稍后重试。");
      }
    });

    this.bot.command("role", async (ctx) => {
      await ctx.reply([
        `名称：${this.soul.name ?? ""}`,
        `身份：${this.soul.identity ?? ""}`,
        `语气：${this.soul.tone ?? ""}`,
        `角色：${this.soul.role ?? ""}`
      ].join("\n"));
    });

    this.bot.command("help", async (ctx) => {
      await ctx.reply(buildHelpText());
    });

    this.bot.command("xhelp", async (ctx) => {
      await ctx.reply(buildHelpText());
    });

    this.bot.command("reset", async (ctx) => {
      const chatId = String(ctx.chat?.id ?? "");
      if (!chatId) {
        return;
      }
      await this.onReset(chatId);
      await ctx.reply("会话上下文已重置。");
    });

    this.bot.command("remember", async (ctx) => {
      const chatId = String(ctx.chat?.id ?? "");
      const content = commandArgs(ctx.message?.text);
      if (!chatId || !content) {
        await ctx.reply("用法：/remember <内容>");
        return;
      }

      const added = await this.onAddMemory(chatId, content);
      await ctx.reply(added ? "记忆已保存。" : "记忆为空或已存在。");
    });

    this.bot.command("memory", async (ctx) => {
      const chatId = String(ctx.chat?.id ?? "");
      if (!chatId) {
        return;
      }

      const notes = await this.onListMemory(chatId);
      if (notes.length === 0) {
        await ctx.reply("长期记忆为空。");
        return;
      }

      const lines = notes.map((note, index) => `${index + 1}. ${note.content}`);
      await ctx.reply(lines.join("\n"));
    });

    this.bot.command("forget", async (ctx) => {
      const chatId = String(ctx.chat?.id ?? "");
      if (!chatId) {
        return;
      }

      await this.onClearMemory(chatId);
      await ctx.reply("长期记忆已清空。");
    });

    this.bot.command("task", async (ctx) => {
      const chatId = String(ctx.chat?.id ?? "");
      const args = commandArgs(ctx.message?.text);
      if (!chatId || !args) {
        await ctx.reply("用法：/task <10m|2h|1d> <内容>");
        return;
      }

      const [durationToken, ...rest] = args.split(/\s+/);
      const content = rest.join(" ").trim();
      const delayMs = parseDurationToMs(durationToken);
      if (!delayMs || !content) {
        await ctx.reply("用法：/task <10m|2h|1d> <内容>");
        return;
      }

      const task = await this.onAddTask(chatId, delayMs, content);
      await ctx.reply(`任务已创建：#${task.id}，提醒时间：${formatDateTime(task.dueAt)}`);
    });

    this.bot.command("tasks", async (ctx) => {
      const chatId = String(ctx.chat?.id ?? "");
      if (!chatId) {
        return;
      }

      const tasks = await this.onListTasks(chatId);
      if (tasks.length === 0) {
        await ctx.reply("暂无待办任务。");
        return;
      }

      const lines = tasks.map((task) => `#${task.id} ${formatDateTime(task.dueAt)} | ${task.content}`);
      await ctx.reply(lines.join("\n"));
    });

    this.bot.command("taskdone", async (ctx) => {
      const chatId = String(ctx.chat?.id ?? "");
      const id = commandArgs(ctx.message?.text);
      if (!chatId || !id) {
        await ctx.reply("用法：/taskdone <id>");
        return;
      }

      const task = await this.onDoneTask(chatId, id);
      await ctx.reply(task ? `任务 #${id} 已完成。` : `未找到任务 #${id}。`);
    });

    this.bot.command("calc", async (ctx) => {
      const expression = commandArgs(ctx.message?.text);
      if (!expression) {
        await ctx.reply("用法：/calc <表达式>");
        return;
      }

      try {
        const result = safeCalc(expression);
        await ctx.reply(String(result));
      } catch (error) {
        await ctx.reply(`计算失败：${error.message}`);
      }
    });

    this.bot.command("translate", async (ctx) => {
      const args = commandArgs(ctx.message?.text);
      const [targetLang, ...rest] = args.split(/\s+/);
      const content = rest.join(" ").trim();
      const chatId = String(ctx.chat?.id ?? "");

      if (!chatId || !targetLang || !content) {
        await ctx.reply("用法：/translate <语言> <文本>");
        return;
      }

      await this.submitBackgroundTask(ctx, chatId, {
        taskType: "translate",
        acceptedNotice: "已收到翻译请求，任务已加入后台队列，完成后会主动推送结果。",
        startNotice: `开始翻译，目标语言：${targetLang}`,
        task: ({ onCodexHeartbeat }) => this.onTranslate(chatId, targetLang, content, { onCodexHeartbeat }),
        onError: () => "翻译失败，请稍后重试。"
      });
    });

    this.bot.on("photo", async (ctx) => {
      const chatId = String(ctx.chat?.id ?? "");
      const photos = ctx.message?.photo ?? [];
      if (!chatId || photos.length === 0) {
        return;
      }

      const largestPhoto = photos[photos.length - 1];
      const caption = (ctx.message?.caption || "").trim() || "请描述这张图片并给出要点。";

      await this.submitBackgroundTask(ctx, chatId, {
        taskType: "photo",
        acceptedNotice: "已收到图片，正在后台处理，完成后会主动推送结果。",
        startNotice: "开始下载并分析图片",
        task: async ({ onCodexHeartbeat }) => {
          let tempImage = "";
          try {
            tempImage = await this.downloadPhotoToTemp(largestPhoto.file_id);
            return await this.onUserMessage(chatId, caption, {
              imagePaths: [tempImage],
              messageType: "photo",
              onCodexHeartbeat
            });
          } finally {
            if (tempImage) {
              await fs.unlink(tempImage).catch(() => {});
            }
          }
        },
        onError: () => "图片分析失败，请稍后重试。"
      });
    });

    this.bot.on("document", async (ctx) => {
      const chatId = String(ctx.chat?.id ?? "");
      const doc = ctx.message?.document;
      if (!chatId || !doc?.file_id) {
        return;
      }

      const mimeType = String(doc.mime_type || "").toLowerCase();
      if (!mimeType.startsWith("image/")) {
        return;
      }

      const caption = (ctx.message?.caption || "").trim() || "请描述这张图片并给出要点。";

      await this.submitBackgroundTask(ctx, chatId, {
        taskType: "image_document",
        acceptedNotice: "已收到图片文档，正在后台处理，完成后会主动推送结果。",
        startNotice: "开始下载并分析图片文档",
        task: async ({ onCodexHeartbeat }) => {
          let tempImage = "";
          try {
            tempImage = await this.downloadPhotoToTemp(doc.file_id);
            return await this.onUserMessage(chatId, caption, {
              imagePaths: [tempImage],
              messageType: "photo",
              onCodexHeartbeat
            });
          } finally {
            if (tempImage) {
              await fs.unlink(tempImage).catch(() => {});
            }
          }
        },
        onError: () => "图片分析失败，请稍后重试。"
      });
    });

    this.bot.on("text", async (ctx) => {
      const chatId = String(ctx.chat?.id ?? "");
      const text = ctx.message?.text?.trim();
      if (!chatId || !text) {
        return;
      }
      if (text.startsWith("/")) {
        return;
      }

      if (isRestartIntent(text) && typeof this.onRestartService === "function") {
        await ctx.reply("已识别为重启请求，正在执行服务重启（约 5-15 秒恢复）。");
        try {
          await this.onRestartService(chatId, text);
        } catch (error) {
          this.logger?.error("restart intent handling failed", { chatId, text, error });
          await ctx.reply("重启指令执行失败，请稍后重试。");
        }
        return;
      }

      this.logger?.info("text message received", {
        chatId,
        chars: text.length
      });

      await this.submitBackgroundTask(ctx, chatId, {
        taskType: "text",
        acceptedNotice: "已收到消息，正在后台处理，完成后会主动推送结果。",
        startNotice: "开始思考并执行你的请求",
        task: ({ onCodexHeartbeat }) => this.onUserMessage(chatId, text, {
          messageType: "text",
          onCodexHeartbeat
        }),
        onError: () => "请求失败，请稍后重试。"
      });
    });
  }

  async launch() {
    try {
      await this.bot.telegram.setMyCommands(BOT_COMMANDS);
    } catch (error) {
      this.logger?.warn("setMyCommands failed", { error });
    }

    await this.bot.launch();
  }

  async stop(reason = "SIGTERM") {
    await this.bot.stop(reason);
  }
}
