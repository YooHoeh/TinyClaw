import process from "node:process";
import { loadConfig } from "./config.js";
import { loadSoul, buildSystemPrompt } from "./soul.js";
import { FileSessionStore } from "./sessionStore.js";
import { CodexCliClient } from "./codexCliClient.js";
import { TelegramBridge } from "./telegramBridge.js";
import { Heartbeat } from "./heartbeat.js";
import { MemoryStore } from "./memoryStore.js";
import { TaskStore } from "./taskStore.js";
import { TaskScheduler } from "./taskScheduler.js";
import { ProactiveScheduler } from "./proactiveScheduler.js";
import { ProcessLock } from "./processLock.js";
import {
  buildSummaryInstruction,
  clipSummary,
  formatConversationSlice
} from "./historyCompression.js";
import { createLogger } from "./logger.js";
import { sanitizeAssistantOutput, sanitizeSummaryText } from "./responseGuard.js";

const startedAt = Date.now();
const metrics = {
  messages: 0,
  errors: 0,
  taskNotifications: 0,
  threadCompressions: 0,
  proactiveNotifications: 0
};

function getStatus() {
  const uptimeSec = Math.floor((Date.now() - startedAt) / 1000);
  const rssMb = Math.round((process.memoryUsage().rss / 1024 / 1024) * 10) / 10;
  return {
    uptimeSec,
    rssMb,
    messages: metrics.messages,
    errors: metrics.errors,
    taskNotifications: metrics.taskNotifications,
    threadCompressions: metrics.threadCompressions,
    proactiveNotifications: metrics.proactiveNotifications
  };
}

function buildRuntimeSystemPrompt(basePrompt, memoryContext, summaryContext) {
  const sections = [basePrompt];

  sections.push(
    "",
    "执行权限说明：当前为高权限执行模式（等价 yolo），可在用户明确要求时访问和操作项目目录之外的本机文件。",
    "事实约束：除非你在本次任务中明确拿到了错误信息，否则不得声称“被策略拦截/被安全策略阻止/无法执行测试”。",
    "事实约束：不得把历史对话里的猜测当成已验证事实；不确定就明确说“未验证”。"
  );

  if (memoryContext) {
    sections.push("", "长期记忆（仅在相关时使用）：", memoryContext);
  }

  if (summaryContext) {
    sections.push("", "会话压缩上下文：", summaryContext);
  }

  return sections.join("\n");
}

function truncateMessage(text, maxLen = 3500) {
  const value = String(text || "").trim();
  if (value.length <= maxLen) {
    return value;
  }

  return `${value.slice(0, maxLen - 20)}\n\n[truncated]`;
}

async function main() {
  const config = loadConfig();
  const logger = createLogger({
    level: config.logLevel,
    dir: config.logDir,
    enableConsole: config.logToConsole,
    maxFileMb: config.logMaxFileMb,
    retentionDays: config.logRetentionDays
  }).child("tinyclaw");

  const processLock = new ProcessLock({
    lockFile: `${config.runtimeDir}/tinyclaw.lock`
  });
  await processLock.acquire();

  let lockReleased = false;
  let fatalHandling = false;

  const releaseLock = async () => {
    if (lockReleased) {
      return;
    }

    lockReleased = true;
    await processLock.release();
  };

  const panicExit = async (label, payload = {}) => {
    if (fatalHandling) {
      return;
    }

    fatalHandling = true;
    try {
      logger.error(label, payload);
    } catch {
      // ignore
    }

    await releaseLock().catch(() => {});
    process.exit(1);
  };

  process.on("unhandledRejection", (reason) => {
    logger.error("unhandled rejection", { reason });
  });
  process.on("uncaughtException", (error) => {
    void panicExit("uncaught exception", { error });
  });

  try {
    logger.info("startup config loaded", {
      model: config.codexCliModel || "default",
      codexCliApprovalPolicy: config.codexCliApprovalPolicy,
      codexCliSandboxMode: config.codexCliSandboxMode,
      codexCliWorkdir: config.codexCliWorkdir,
      codexCliTimeoutSeconds: config.codexCliTimeoutSeconds,
      codexCliRetryOnTimeout: config.codexCliRetryOnTimeout,
      codexCliRetryOnBlocked: config.codexCliRetryOnBlocked,
      codexCliHeartbeatSeconds: config.codexCliHeartbeatSeconds,
      codexCliBlockedSeconds: config.codexCliBlockedSeconds,
      codexCliBlockedRecoverySeconds: config.codexCliBlockedRecoverySeconds,
      heartbeatIntervalSeconds: config.heartbeatIntervalSeconds,
      taskHeartbeatSeconds: config.taskHeartbeatSeconds,
      taskCheckIntervalSeconds: config.taskCheckIntervalSeconds,
      threadRotateTurns: config.threadRotateTurns,
      proactiveEnabled: config.proactiveEnabled,
      proactiveCheckIntervalSeconds: config.proactiveCheckIntervalSeconds,
      proactiveMinIdleMinutes: config.proactiveMinIdleMinutes,
      proactiveMinGapMinutes: config.proactiveMinGapMinutes
    });

    const soul = await loadSoul(config.soulFile);
    const baseSystemPrompt = buildSystemPrompt(soul);

    const sessions = new FileSessionStore({
      sessionsDir: config.sessionsDir,
      maxHistoryMessages: config.maxHistoryMessages
    });
    await sessions.init();

    const memories = new MemoryStore({
      memoryDir: config.memoryDir,
      maxNotes: config.maxMemoryNotes
    });
    await memories.init();

    const tasks = new TaskStore({
      tasksDir: config.tasksDir
    });
    await tasks.init();

    const codexCliClient = new CodexCliClient({
      model: config.codexCliModel,
      cwd: config.codexCliWorkdir,
      bin: config.codexCliBin,
      approvalPolicy: config.codexCliApprovalPolicy,
      sandboxMode: config.codexCliSandboxMode,
      timeoutMs: Math.max(0, config.codexCliTimeoutSeconds * 1000),
      retryOnTimeout: config.codexCliRetryOnTimeout,
      retryOnBlocked: config.codexCliRetryOnBlocked,
      retryDelayMs: config.codexCliRetryDelayMs,
      heartbeatIntervalMs: config.codexCliHeartbeatSeconds * 1000,
      blockedSilenceMs: config.codexCliBlockedSeconds * 1000,
      blockedRecoveryMs: config.codexCliBlockedRecoverySeconds * 1000,
      logger: logger.child("codex")
    });

    async function replyByCodex(chatId, userInput, options = {}) {
      const session = options.ephemeral
        ? { threadId: "", summary: await sessions.getSummary(chatId) }
        : await sessions.getSession(chatId);
      const cleanedSummary = sanitizeSummaryText(session.summary);
      if (!options.ephemeral && cleanedSummary !== session.summary) {
        await sessions.setSummary(chatId, cleanedSummary);
      }
      const memoryContext = await memories.buildPromptContext(chatId, 20);
      const systemPrompt = buildRuntimeSystemPrompt(baseSystemPrompt, memoryContext, cleanedSummary);

      const result = await codexCliClient.generate({
        systemPrompt,
        userInput,
        threadId: options.ephemeral ? "" : session.threadId,
        imagePaths: options.imagePaths ?? [],
        ephemeral: options.ephemeral ?? false,
        onHeartbeat: options.onCodexHeartbeat ?? null
      });

      if (!options.ephemeral && result.threadId && result.threadId !== session.threadId) {
        await sessions.setThreadId(chatId, result.threadId);
      }

      return result.text;
    }

    const compressionInFlight = new Set();

    async function compressThreadIfNeeded(chatId) {
      const session = await sessions.getSession(chatId);
      if (!session.threadId || session.threadTurns < config.threadRotateTurns) {
        return;
      }

      const slice = formatConversationSlice(session.messages, config.summaryRecentMessages);
      const summaryInput = buildSummaryInstruction(session.summary, slice);

      const result = await codexCliClient.generate({
        systemPrompt: "你负责为后续对话生成紧凑且事实准确的上下文摘要。",
        userInput: summaryInput,
        ephemeral: true
      });

      const compact = clipSummary(sanitizeSummaryText(result.text), config.summaryMaxChars);
      if (!compact) {
        return;
      }

      await sessions.setSummary(chatId, compact);
      await sessions.resetThread(chatId);
      metrics.threadCompressions += 1;

      logger.info("thread compressed", {
        chatId,
        previousTurns: session.threadTurns,
        summaryChars: compact.length,
        totalCompressions: metrics.threadCompressions
      });
    }

    function scheduleCompression(chatId) {
      if (compressionInFlight.has(chatId)) {
        return;
      }

      compressionInFlight.add(chatId);
      void compressThreadIfNeeded(chatId)
        .catch((error) => {
          logger.error("thread compression failed", { chatId, error });
        })
        .finally(() => {
          compressionInFlight.delete(chatId);
        });
    }

    const telegram = new TelegramBridge({
      token: config.telegramBotToken,
      apiRoot: config.telegramApiRoot,
      proxyUrl: config.telegramProxyUrl,
      soul,
      taskHeartbeatMs: config.taskHeartbeatSeconds * 1000,
      logger: logger.child("telegram"),
      onStatus: () => ({
        ...getStatus(),
        provider: "codex_cli",
        model: config.codexCliModel || "default"
      }),
      onReset: async (chatId) => {
        await sessions.clear(chatId);
        logger.info("session reset", { chatId });
      },
      onAddMemory: async (chatId, content) => {
        const added = await memories.addNote(chatId, content, "manual");
        logger.info("memory add", { chatId, added: Boolean(added) });
        return added;
      },
      onListMemory: async (chatId) => {
        return memories.list(chatId, 20);
      },
      onClearMemory: async (chatId) => {
        await memories.clear(chatId);
        logger.info("memory cleared", { chatId });
      },
      onAddTask: async (chatId, delayMs, content) => {
        const dueAt = new Date(Date.now() + delayMs).toISOString();
        const task = await tasks.addTask(chatId, content, dueAt);
        logger.info("task created", { chatId, taskId: task.id, dueAt });
        return task;
      },
      onListTasks: async (chatId) => {
        return tasks.listPending(chatId);
      },
      onDoneTask: async (chatId, taskId) => {
        const doneTask = await tasks.markDone(chatId, taskId);
        logger.info("task done", { chatId, taskId, found: Boolean(doneTask) });
        return doneTask;
      },
      onRestartService: async (chatId, requestText) => {
        logger.warn("restart requested", { chatId, requestText });
        setTimeout(() => {
          logger.warn("restarting process by user request", { chatId });
          try {
            process.kill(process.pid, "SIGTERM");
          } catch (error) {
            logger.error("restart signal failed", { chatId, error });
          }
        }, 1200).unref?.();
      },
      onTranslate: async (chatId, targetLang, text, options = {}) => {
        const raw = await replyByCodex(
          chatId,
          `请把下面文本翻译为${targetLang}，仅返回翻译结果，不要附加说明。\n\n${text}`,
          {
            ephemeral: true,
            onCodexHeartbeat: options.onCodexHeartbeat ?? null
          }
        );
        return sanitizeAssistantOutput(raw, text);
      },
      onUserMessage: async (chatId, text, options = {}) => {
        metrics.messages += 1;
        const messageType = options.messageType || "text";
        const storedUserText = messageType === "photo" ? `[图片] ${text}` : text;
        await sessions.appendUserMessage(chatId, storedUserText, { messageType });

        try {
          const startedAtMs = Date.now();
          const rawOutput = await replyByCodex(chatId, text, {
            imagePaths: options.imagePaths ?? [],
            onCodexHeartbeat: options.onCodexHeartbeat ?? null
          });
          const output = sanitizeAssistantOutput(rawOutput, text);
          if (output !== rawOutput) {
            logger.warn("assistant output sanitized", {
              chatId,
              messageType,
              rawChars: rawOutput.length,
              outputChars: output.length
            });
          }

          await sessions.appendAssistantMessage(chatId, output, {
            messageType: messageType === "photo" ? "image_reply" : "text"
          });

          const turns = await sessions.incrementThreadTurns(chatId);
          scheduleCompression(chatId);

          void memories.autoCapture(chatId, text).catch((error) => {
            logger.warn("auto memory capture failed", { chatId, error });
          });

          logger.info("message handled", {
            chatId,
            messageType,
            durationMs: Date.now() - startedAtMs,
            threadTurns: turns,
            responseChars: output.length
          });

          return output;
        } catch (error) {
          metrics.errors += 1;
          logger.error("message handling failed", { chatId, messageType, error });
          throw error;
        }
      }
    });

    telegram.registerHandlers();

    try {
      const botInfo = await telegram.bot.telegram.getMe();
      logger.info("telegram getMe success", { username: botInfo.username, id: botInfo.id });
    } catch (error) {
      const code = error?.code || error?.errno || "UNKNOWN";
      logger.error("telegram getMe failed", { code, error });
      throw new Error(
        `Telegram 启动失败（${code}）。如果当前网络受限，请在 .env 设置 TELEGRAM_PROXY_URL（例如：http://127.0.0.1:7890）。`
      );
    }

    void telegram.launch().then(() => {
      logger.info("telegram polling started");
    }).catch((error) => {
      void panicExit("telegram polling failed", { error });
    });

    const heartbeat = new Heartbeat({
      intervalMs: config.heartbeatIntervalSeconds * 1000,
      getStatus: () => getStatus(),
      logger: logger.child("heartbeat"),
      notify: config.telegramAdminChatId
        ? async (message) => {
            await telegram.bot.telegram.sendMessage(config.telegramAdminChatId, message);
          }
        : null
    });
    heartbeat.start();

    const taskScheduler = new TaskScheduler({
      intervalMs: config.taskCheckIntervalSeconds * 1000,
      taskStore: tasks,
      logger: logger.child("tasks"),
      onDueTask: async (chatId, task) => {
        metrics.taskNotifications += 1;

        let text = `任务提醒 #${task.id}\n${task.content}`;
        try {
          const aiText = await replyByCodex(
            chatId,
            `有一条定时任务已到期，任务内容：${task.content}。请使用用户当前语言给出简洁提醒。`,
            { ephemeral: true }
          );
          if (aiText) {
            text = sanitizeAssistantOutput(aiText, task.content);
          }
        } catch (error) {
          logger.warn("task ai reminder generation failed", { chatId, taskId: task.id, error });
        }

        await telegram.bot.telegram.sendMessage(chatId, truncateMessage(text));
        logger.info("task reminder sent", { chatId, taskId: task.id });
      }
    });
    taskScheduler.start();

    let proactiveScheduler = null;
    if (config.proactiveEnabled) {
      proactiveScheduler = new ProactiveScheduler({
        intervalMs: config.proactiveCheckIntervalSeconds * 1000,
        minIdleMs: config.proactiveMinIdleMinutes * 60 * 1000,
        minGapMs: config.proactiveMinGapMinutes * 60 * 1000,
        maxChatsPerTick: config.proactiveMaxChatsPerTick,
        stateFile: config.proactiveStateFile,
        sessions,
        tasks,
        memories,
        getStatus: () => getStatus(),
        askDecision: async (chatId, prompt) => {
          return replyByCodex(chatId, prompt, { ephemeral: true });
        },
        sendMessage: async (chatId, text) => {
          const safeText = sanitizeAssistantOutput(text, "主动消息");
          await telegram.sendProactiveMessage(chatId, safeText);
          await sessions.appendAssistantMessage(chatId, safeText, { messageType: "proactive" });
          metrics.proactiveNotifications += 1;
          logger.info("proactive message sent", {
            chatId,
            chars: String(safeText || "").length,
            totalSent: metrics.proactiveNotifications
          });
        },
        logger: logger.child("proactive")
      });

      await proactiveScheduler.init();
      proactiveScheduler.start();

      logger.info("proactive scheduler started", {
        intervalSeconds: config.proactiveCheckIntervalSeconds,
        minIdleMinutes: config.proactiveMinIdleMinutes,
        minGapMinutes: config.proactiveMinGapMinutes,
        maxChatsPerTick: config.proactiveMaxChatsPerTick
      });
    } else {
      logger.info("proactive scheduler disabled");
    }

    logger.info("startup complete", {
      soulName: soul.name ?? "assistant",
      provider: "codex_cli",
      model: config.codexCliModel || "default"
    });

    const shutdown = async (signal) => {
      logger.info("shutdown signal", { signal });
      heartbeat.stop();
      taskScheduler.stop();
      proactiveScheduler?.stop();
      await telegram.stop(signal).catch((error) => {
        logger.warn("telegram stop failed", { error });
      });
      await releaseLock();
      process.exit(0);
    };

    process.once("SIGINT", () => {
      void shutdown("SIGINT");
    });
    process.once("SIGTERM", () => {
      void shutdown("SIGTERM");
    });
  } catch (error) {
    await releaseLock().catch(() => {});
    throw error;
  }
}

main().catch((error) => {
  const fallbackLogger = createLogger().child("tinyclaw.fatal");
  fallbackLogger.error("fatal startup error", { error });
  process.exit(1);
});
