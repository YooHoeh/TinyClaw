import { spawn } from "node:child_process";
import process from "node:process";

const DEFAULT_HEARTBEAT_INTERVAL_MS = 15000;
const DEFAULT_BLOCKED_SILENCE_MS = 120000;
const DEFAULT_BLOCKED_RECOVERY_MS = 600000;

function parseJsonLines(raw) {
  const events = [];
  const lines = raw.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }

    try {
      events.push(JSON.parse(trimmed));
    } catch {
      // Ignore non-JSON diagnostic lines.
    }
  }

  return events;
}

function safeInvoke(handler, payload) {
  if (typeof handler !== "function") {
    return;
  }

  try {
    const pending = handler(payload);
    if (pending && typeof pending.catch === "function") {
      pending.catch(() => {});
    }
  } catch {
    // Heartbeat callbacks should never break runtime behavior.
  }
}

function isTimeoutError(error) {
  const message = String(error?.message || "").toLowerCase();
  return message.includes("timed out") || error?.name === "TimeoutError";
}

function createBlockedError(blockedRecoveryMs, silenceMs) {
  const error = new Error(
    `codex cli appears blocked after ${silenceMs}ms without output (threshold=${blockedRecoveryMs}ms)`
  );
  error.code = "CODEX_CLI_BLOCKED";
  error.silenceMs = silenceMs;
  error.blockedRecoveryMs = blockedRecoveryMs;
  return error;
}

function isBlockedError(error) {
  if (error?.code === "CODEX_CLI_BLOCKED") {
    return true;
  }

  const message = String(error?.message || "").toLowerCase();
  return message.includes("appears blocked");
}

function isResumeRecoverableError(error) {
  if (isTimeoutError(error)) {
    return true;
  }

  if (isBlockedError(error)) {
    return true;
  }

  const message = String(error?.message || "").toLowerCase();
  return message.includes("empty output on resume");
}

function sleep(ms) {
  if (!ms || ms <= 0) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function extractAgentMessage(events) {
  let text = "";

  for (const event of events) {
    if (event.type !== "item.completed") {
      continue;
    }

    const item = event.item;
    if (item?.type === "agent_message" && typeof item.text === "string") {
      text = item.text;
    }
  }

  return text.trim();
}

function extractThreadId(events) {
  for (const event of events) {
    if (event.type === "thread.started" && typeof event.thread_id === "string") {
      return event.thread_id;
    }
  }

  return "";
}

function normalizePositiveInt(value, defaultValue) {
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return defaultValue;
  }

  return parsed;
}

function collectUtf8Output(
  child,
  {
    timeoutMs = 0,
    onHeartbeat = null,
    heartbeatIntervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS,
    blockedSilenceMs = DEFAULT_BLOCKED_SILENCE_MS,
    blockedRecoveryMs = DEFAULT_BLOCKED_RECOVERY_MS
  } = {}
) {
  return new Promise((resolve, reject) => {
    const stdoutChunks = [];
    const stderrChunks = [];
    const startedAt = Date.now();
    let lastActivityAt = startedAt;
    let finished = false;
    let timeoutTimer = null;
    let heartbeatTimer = null;

    const emitHeartbeat = (status, event, meta = {}) => {
      safeInvoke(onHeartbeat, {
        status,
        event,
        pid: child.pid ?? null,
        elapsedMs: Date.now() - startedAt,
        silenceMs: Date.now() - lastActivityAt,
        ...meta
      });
    };

    const finishOnce = (fn) => {
      if (finished) {
        return;
      }

      finished = true;
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
      }
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
      }
      fn();
    };

    emitHeartbeat("running", "started");

    if (onHeartbeat && heartbeatIntervalMs > 0) {
      heartbeatTimer = setInterval(() => {
        const silenceMs = Date.now() - lastActivityAt;
        const status = silenceMs >= blockedSilenceMs ? "possibly_blocked" : "running";
        emitHeartbeat(status, "heartbeat");

        if (blockedRecoveryMs > 0 && silenceMs >= blockedRecoveryMs) {
          finishOnce(() => {
            emitHeartbeat("blocked", "blocked_recovery", {
              blockedRecoveryMs,
              blockedSilenceMs: silenceMs
            });
            try {
              child.kill("SIGKILL");
            } catch {
              // ignore
            }
            reject(createBlockedError(blockedRecoveryMs, silenceMs));
          });
        }
      }, heartbeatIntervalMs);
      heartbeatTimer.unref?.();
    }

    if (timeoutMs > 0) {
      timeoutTimer = setTimeout(() => {
        finishOnce(() => {
          emitHeartbeat("timeout", "timeout");
          try {
            child.kill("SIGKILL");
          } catch {
            // ignore
          }
          reject(new Error(`codex cli call timed out after ${timeoutMs}ms`));
        });
      }, timeoutMs);
      timeoutTimer.unref?.();
    }

    const markActivity = () => {
      lastActivityAt = Date.now();
    };

    child.stdout.on("data", (chunk) => {
      stdoutChunks.push(Buffer.from(chunk));
      markActivity();
    });

    child.stderr.on("data", (chunk) => {
      stderrChunks.push(Buffer.from(chunk));
      markActivity();
    });

    child.on("error", (error) => {
      finishOnce(() => {
        emitHeartbeat("failed", "spawn_error", {
          errorMessage: String(error?.message || error)
        });
        reject(error);
      });
    });

    child.on("close", (code) => {
      finishOnce(() => {
        const stdout = Buffer.concat(stdoutChunks).toString("utf8");
        const stderr = Buffer.concat(stderrChunks).toString("utf8");

        if (code !== 0) {
          emitHeartbeat("failed", "exit", {
            exitCode: code,
            stderrChars: stderr.length,
            stdoutChars: stdout.length
          });
          reject(new Error(`codex cli exited with code=${code}: ${stderr || stdout}`));
          return;
        }

        emitHeartbeat("completed", "completed", {
          stdoutChars: stdout.length
        });
        resolve(stdout);
      });
    });
  });
}

function quoteForCmd(arg) {
  const raw = String(arg);
  if (/^[A-Za-z0-9_@%+=:,./\\-]+$/.test(raw)) {
    return raw;
  }

  return `"${raw.replaceAll('"', '""')}"`;
}

function buildExecLine(commandParts) {
  const [command, ...args] = commandParts;
  if (/\s/.test(command)) {
    throw new Error("CODEX_CLI_BIN with spaces is not supported on Windows");
  }

  return [command, ...args].map(quoteForCmd).join(" ");
}

function toImageArgs(imagePaths = []) {
  return imagePaths.flatMap((imagePath) => ["--image", imagePath]);
}

export class CodexCliClient {
  constructor({
    model,
    cwd,
    bin = "",
    approvalPolicy = "never",
    sandboxMode = "danger-full-access",
    logger = null,
    timeoutMs = 0,
    retryOnTimeout = 1,
    retryOnBlocked = 2,
    retryDelayMs = 1200,
    heartbeatIntervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS,
    blockedSilenceMs = DEFAULT_BLOCKED_SILENCE_MS,
    blockedRecoveryMs = DEFAULT_BLOCKED_RECOVERY_MS
  }) {
    this.model = model;
    this.cwd = cwd;
    this.bin = bin;
    this.approvalPolicy = approvalPolicy;
    this.sandboxMode = sandboxMode;
    this.logger = logger;
    const parsedTimeout = Number.parseInt(String(timeoutMs), 10);
    this.timeoutMs = Number.isFinite(parsedTimeout) ? Math.max(0, parsedTimeout) : 0;
    this.retryOnTimeout = Math.max(0, Number.parseInt(String(retryOnTimeout), 10) || 0);
    this.retryOnBlocked = Math.max(0, Number.parseInt(String(retryOnBlocked), 10) || 0);
    this.retryDelayMs = Math.max(0, Number.parseInt(String(retryDelayMs), 10) || 0);
    this.heartbeatIntervalMs = normalizePositiveInt(heartbeatIntervalMs, DEFAULT_HEARTBEAT_INTERVAL_MS);
    this.blockedSilenceMs = normalizePositiveInt(blockedSilenceMs, DEFAULT_BLOCKED_SILENCE_MS);
    const parsedBlockedRecovery = Number.parseInt(String(blockedRecoveryMs), 10);
    this.blockedRecoveryMs = Number.isFinite(parsedBlockedRecovery) ? Math.max(0, parsedBlockedRecovery) : 0;
  }

  buildCommandParts(execArgs) {
    const command = this.bin || "npx";
    return [
      command,
      ...(this.bin ? [] : ["-y", "@openai/codex"]),
      "-a",
      this.approvalPolicy,
      "-s",
      this.sandboxMode,
      ...execArgs,
      "-"
    ];
  }

  async runPosix(commandParts, prompt, runOptions = {}) {
    const [command, ...args] = commandParts;
    const child = spawn(command, args, {
      cwd: this.cwd,
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
      shell: false
    });

    child.stdin.write(prompt, "utf8");
    child.stdin.end();

    return collectUtf8Output(child, {
      timeoutMs: this.timeoutMs,
      onHeartbeat: runOptions.onHeartbeat,
      heartbeatIntervalMs: this.heartbeatIntervalMs,
      blockedSilenceMs: this.blockedSilenceMs,
      blockedRecoveryMs: this.blockedRecoveryMs
    });
  }

  async runWindows(commandParts, prompt, runOptions = {}) {
    const line = buildExecLine(commandParts);
    const child = spawn(line, {
      cwd: this.cwd,
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
      shell: true,
      windowsHide: true
    });

    child.stdin.write(prompt, "utf8");
    child.stdin.end();

    return collectUtf8Output(child, {
      timeoutMs: this.timeoutMs,
      onHeartbeat: runOptions.onHeartbeat,
      heartbeatIntervalMs: this.heartbeatIntervalMs,
      blockedSilenceMs: this.blockedSilenceMs,
      blockedRecoveryMs: this.blockedRecoveryMs
    });
  }

  async run(execArgs, prompt, runOptions = {}) {
    const commandParts = this.buildCommandParts(execArgs);
    const timeoutAttempts = 1 + this.retryOnTimeout;
    const blockedAttempts = 1 + this.retryOnBlocked;
    const maxAttempts = Math.max(timeoutAttempts, blockedAttempts);
    let lastError = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const startedAt = Date.now();
      const emitRunEvent = (event) => {
        safeInvoke(runOptions.onHeartbeat, {
          ...event,
          attempt,
          maxAttempts,
          args: [...execArgs]
        });
      };

      try {
        const raw =
          process.platform === "win32"
            ? await this.runWindows(commandParts, prompt, { onHeartbeat: emitRunEvent })
            : await this.runPosix(commandParts, prompt, { onHeartbeat: emitRunEvent });

        this.logger?.debug("codex cli run success", {
          durationMs: Date.now() - startedAt,
          args: execArgs,
          promptChars: String(prompt).length,
          attempt,
          maxAttempts
        });

        return raw;
      } catch (error) {
        lastError = error;
        const timedOut = isTimeoutError(error);
        const blocked = isBlockedError(error);
        const failureKind = timedOut ? "timeout" : blocked ? "blocked" : "failed";
        const canRetry = timedOut
          ? attempt < timeoutAttempts
          : blocked
            ? attempt < blockedAttempts
            : false;
        const retryReason = canRetry ? (blocked ? "blocked" : timedOut ? "timeout" : "") : "";

        emitRunEvent({
          status: failureKind,
          event: "attempt_failed",
          errorMessage: String(error?.message || error),
          durationMs: Date.now() - startedAt,
          willRetry: canRetry,
          retryReason
        });

        this.logger?.error("codex cli run failed", {
          durationMs: Date.now() - startedAt,
          args: execArgs,
          promptChars: String(prompt).length,
          error,
          attempt,
          maxAttempts,
          willRetry: canRetry,
          failureKind
        });

        if (!canRetry) {
          throw error;
        }

        const delayMs = this.retryDelayMs * attempt;
        emitRunEvent({
          status: "retrying",
          event: "retry_scheduled",
          delayMs,
          nextAttempt: attempt + 1,
          retryReason
        });

        this.logger?.warn("codex cli retry scheduled", {
          args: execArgs,
          attempt,
          nextAttempt: attempt + 1,
          delayMs,
          retryReason
        });
        await sleep(delayMs);
      }
    }

    throw lastError || new Error("codex cli run failed");
  }

  async generate({
    systemPrompt,
    userInput,
    threadId = "",
    imagePaths = [],
    ephemeral = false,
    onHeartbeat = null
  }) {
    const modelArgs = this.model ? ["--model", this.model] : [];
    const imageArgs = toImageArgs(imagePaths);
    const startedAt = Date.now();
    const emit = (phase, event) => {
      safeInvoke(onHeartbeat, {
        phase,
        ...event
      });
    };

    this.logger?.info("codex generate start", {
      resume: Boolean(threadId && !ephemeral),
      ephemeral,
      imageCount: imagePaths.length,
      userChars: String(userInput || "").length
    });

    try {
      if (threadId && !ephemeral) {
        try {
          const raw = await this.run(
            ["exec", "resume", threadId, "--json", "--skip-git-repo-check", ...imageArgs, ...modelArgs],
            userInput,
            {
              onHeartbeat: (event) => emit("resume", event)
            }
          );
          const events = parseJsonLines(raw);
          const text = extractAgentMessage(events);
          if (!text) {
            throw new Error("Codex CLI returned empty output on resume");
          }

          this.logger?.info("codex generate success", {
            durationMs: Date.now() - startedAt,
            responseChars: text.length,
            resumedThread: true
          });
          return { text, threadId };
        } catch (error) {
          if (!isResumeRecoverableError(error)) {
            throw error;
          }

          emit("resume", {
            status: "fallback",
            event: "resume_fallback",
            reason: String(error?.message || error)
          });

          this.logger?.warn("resume failed, fallback to fresh thread", {
            durationMs: Date.now() - startedAt,
            threadId,
            error
          });
        }
      }

      const initialPrompt = [
        "你正在回复一位 Telegram 用户。",
        "请严格遵循下面的系统指令。",
        systemPrompt,
        "用户消息：",
        userInput
      ].join("\n\n");

      const raw = await this.run(
        [
          "exec",
          "--json",
          "--skip-git-repo-check",
          ...(ephemeral ? ["--ephemeral"] : []),
          ...imageArgs,
          ...modelArgs
        ],
        initialPrompt,
        {
          onHeartbeat: (event) => emit("fresh", event)
        }
      );
      const events = parseJsonLines(raw);
      const text = extractAgentMessage(events);
      const newThreadId = extractThreadId(events);

      if (!text) {
        throw new Error("Codex CLI returned empty output");
      }

      this.logger?.info("codex generate success", {
        durationMs: Date.now() - startedAt,
        responseChars: text.length,
        resumedThread: false,
        newThreadId: Boolean(newThreadId)
      });

      return { text, threadId: newThreadId || threadId };
    } catch (error) {
      this.logger?.error("codex generate failed", {
        durationMs: Date.now() - startedAt,
        error,
        resume: Boolean(threadId && !ephemeral),
        ephemeral,
        imageCount: imagePaths.length
      });
      throw error;
    }
  }
}
