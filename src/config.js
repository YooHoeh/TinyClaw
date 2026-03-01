import os from "node:os";
import path from "node:path";
import process from "node:process";
import dotenv from "dotenv";

dotenv.config();

function readInt(name, defaultValue) {
  const raw = process.env[name];
  if (!raw) {
    return defaultValue;
  }

  const value = Number.parseInt(raw, 10);
  return Number.isNaN(value) ? defaultValue : value;
}

function readBool(name, defaultValue) {
  const raw = process.env[name];
  if (raw == null || raw === "") {
    return defaultValue;
  }

  return ["1", "true", "yes", "on"].includes(String(raw).toLowerCase());
}

export function loadConfig() {
  const homeDir = os.homedir();
  const configuredWorkdir = process.env.CODEX_CLI_WORKDIR ?? homeDir;
  const codexCliWorkdir = path.isAbsolute(configuredWorkdir)
    ? configuredWorkdir
    : path.resolve(process.cwd(), configuredWorkdir);
  const config = {
    telegramBotToken: process.env.TELEGRAM_BOT_TOKEN ?? "",
    telegramAdminChatId: process.env.TELEGRAM_ADMIN_CHAT_ID ?? "",
    telegramApiRoot: process.env.TELEGRAM_API_ROOT ?? "",
    telegramProxyUrl: process.env.TELEGRAM_PROXY_URL ?? "",
    codexCliModel: process.env.CODEX_CLI_MODEL ?? "",
    codexCliBin: process.env.CODEX_CLI_BIN ?? "",
    codexCliApprovalPolicy: process.env.CODEX_CLI_APPROVAL_POLICY ?? "never",
    codexCliSandboxMode: process.env.CODEX_CLI_SANDBOX_MODE ?? "danger-full-access",
    codexCliWorkdir,
    logLevel: process.env.LOG_LEVEL ?? "info",
    logDir: process.env.LOG_DIR ?? "./data/logs",
    logToConsole: process.env.LOG_TO_CONSOLE ?? "true",
    logMaxFileMb: readInt("LOG_MAX_FILE_MB", 32),
    logRetentionDays: readInt("LOG_RETENTION_DAYS", 7),
    supervisorEnabled: readBool("SUPERVISOR_ENABLED", true),
    supervisorRestartBaseSeconds: readInt("SUPERVISOR_RESTART_BASE_SECONDS", 3),
    supervisorRestartMaxSeconds: readInt("SUPERVISOR_RESTART_MAX_SECONDS", 60),
    supervisorStableSeconds: readInt("SUPERVISOR_STABLE_SECONDS", 60),
    codexCliTimeoutSeconds: readInt("CODEX_CLI_TIMEOUT_SECONDS", 0),
    codexCliRetryOnTimeout: readInt("CODEX_CLI_RETRY_ON_TIMEOUT", 1),
    codexCliRetryOnBlocked: readInt("CODEX_CLI_RETRY_ON_BLOCKED", 2),
    codexCliRetryDelayMs: readInt("CODEX_CLI_RETRY_DELAY_MS", 1200),
    codexCliHeartbeatSeconds: readInt("CODEX_CLI_HEARTBEAT_SECONDS", 15),
    codexCliBlockedSeconds: readInt("CODEX_CLI_BLOCKED_SECONDS", 120),
    codexCliBlockedRecoverySeconds: readInt("CODEX_CLI_BLOCKED_RECOVERY_SECONDS", 600),
    heartbeatIntervalSeconds: readInt("HEARTBEAT_INTERVAL_SECONDS", 30),
    taskHeartbeatSeconds: readInt("TASK_HEARTBEAT_SECONDS", 30),
    taskCheckIntervalSeconds: readInt("TASK_CHECK_INTERVAL_SECONDS", 15),
    maxHistoryMessages: readInt("MAX_HISTORY_MESSAGES", 12),
    threadRotateTurns: readInt("THREAD_ROTATE_TURNS", 18),
    summaryRecentMessages: readInt("SUMMARY_RECENT_MESSAGES", 14),
    summaryMaxChars: readInt("SUMMARY_MAX_CHARS", 1600),
    maxMemoryNotes: readInt("MAX_MEMORY_NOTES", 200),
    soulFile: path.resolve(process.cwd(), process.env.SOUL_FILE ?? "./data/soul.default.json"),
    sessionsDir: path.resolve(process.cwd(), "./data/sessions"),
    memoryDir: path.resolve(process.cwd(), "./data/memory"),
    tasksDir: path.resolve(process.cwd(), "./data/tasks"),
    runtimeDir: path.resolve(process.cwd(), "./data/runtime"),
    proactiveEnabled: readBool("PROACTIVE_ENABLED", true),
    proactiveCheckIntervalSeconds: readInt("PROACTIVE_CHECK_INTERVAL_SECONDS", 900),
    proactiveMinIdleMinutes: readInt("PROACTIVE_MIN_IDLE_MINUTES", 45),
    proactiveMinGapMinutes: readInt("PROACTIVE_MIN_GAP_MINUTES", 240),
    proactiveMaxChatsPerTick: readInt("PROACTIVE_MAX_CHATS_PER_TICK", 8),
    proactiveStateFile: path.resolve(process.cwd(), "./data/runtime/proactive-state.json")
  };

  if (!config.telegramBotToken) {
    throw new Error("Missing TELEGRAM_BOT_TOKEN");
  }

  return config;
}
