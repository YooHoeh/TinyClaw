import { spawn } from "node:child_process";
import process from "node:process";
import { loadConfig } from "./config.js";
import { createLogger } from "./logger.js";

function clampPositiveInt(value, fallback) {
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return parsed;
}

const config = loadConfig();
const logger = createLogger({
  level: config.logLevel,
  dir: config.logDir,
  enableConsole: config.logToConsole,
  maxFileMb: config.logMaxFileMb,
  retentionDays: config.logRetentionDays
}).child("tinyclaw.supervisor");

const restartBaseSeconds = clampPositiveInt(config.supervisorRestartBaseSeconds, 3);
const restartMaxSeconds = Math.max(
  restartBaseSeconds,
  clampPositiveInt(config.supervisorRestartMaxSeconds, 60)
);
const stableSeconds = clampPositiveInt(config.supervisorStableSeconds, 60);

let child = null;
let stopping = false;
let restartCount = 0;
let startedAt = 0;

function scheduleRestart(reason) {
  if (stopping) {
    return;
  }

  const delaySeconds = Math.min(
    restartMaxSeconds,
    restartBaseSeconds * Math.pow(2, Math.max(0, restartCount - 1))
  );

  logger.warn("child restart scheduled", {
    reason,
    restartCount,
    delaySeconds
  });

  setTimeout(() => {
    if (!stopping) {
      startChild();
    }
  }, delaySeconds * 1000);
}

function handleChildExit(code, signal) {
  const uptimeSec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  child = null;

  if (stopping) {
    logger.info("child exited during shutdown", {
      code,
      signal,
      uptimeSec
    });
    process.exit(code ?? 0);
    return;
  }

  if (!config.supervisorEnabled) {
    logger.warn("child exited and supervisor restart is disabled", {
      code,
      signal,
      uptimeSec
    });
    process.exit(code ?? 1);
    return;
  }

  if (uptimeSec >= stableSeconds) {
    restartCount = 1;
  } else {
    restartCount += 1;
  }

  scheduleRestart({ code, signal, uptimeSec });
}

function startChild() {
  startedAt = Date.now();
  child = spawn(process.execPath, ["src/index.js"], {
    cwd: process.cwd(),
    env: process.env,
    stdio: "inherit",
    windowsHide: true
  });

  logger.info("child started", {
    pid: child.pid,
    restartCount,
    supervisorEnabled: config.supervisorEnabled
  });

  child.once("error", (error) => {
    logger.error("child process spawn error", { error });
  });

  child.once("exit", (code, signal) => {
    handleChildExit(code, signal);
  });
}

function shutdown(signal) {
  if (stopping) {
    return;
  }

  stopping = true;
  logger.info("supervisor shutdown signal", { signal, childPid: child?.pid ?? null });

  if (!child) {
    process.exit(0);
    return;
  }

  try {
    child.kill(signal);
  } catch (error) {
    logger.warn("failed to forward shutdown signal to child", { signal, error });
    process.exit(1);
    return;
  }

  setTimeout(() => {
    if (child) {
      logger.warn("child did not exit in time, forcing kill", { childPid: child.pid });
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
    }
  }, 10000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

process.on("uncaughtException", (error) => {
  logger.error("supervisor uncaught exception", { error });
  shutdown("SIGTERM");
});

process.on("unhandledRejection", (reason) => {
  logger.error("supervisor unhandled rejection", { reason });
});

logger.info("supervisor boot", {
  supervisorEnabled: config.supervisorEnabled,
  restartBaseSeconds,
  restartMaxSeconds,
  stableSeconds
});

startChild();
