import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const LEVELS = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40
};

let consoleHealthy = true;
let consoleErrorHooksInstalled = false;

function normalizeLevel(input = "info") {
  const level = String(input || "info").toLowerCase();
  return LEVELS[level] ? level : "info";
}

function nowDateKey() {
  return new Date().toISOString().slice(0, 10);
}

function serializeError(error) {
  if (!error) {
    return null;
  }

  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
      code: error.code,
      errno: error.errno
    };
  }

  return error;
}

function sanitizeValue(value) {
  if (value instanceof Error) {
    return serializeError(value);
  }

  if (value && typeof value === "object") {
    const output = Array.isArray(value) ? [] : {};
    for (const [key, child] of Object.entries(value)) {
      if (/token|api[_-]?key|password|secret/i.test(key)) {
        output[key] = "[REDACTED]";
      } else {
        output[key] = sanitizeValue(child);
      }
    }
    return output;
  }

  return value;
}

function stringifyMeta(meta) {
  try {
    return JSON.stringify(meta);
  } catch {
    return JSON.stringify({ meta: "[Unserializable]" });
  }
}

function installConsoleErrorHooks() {
  if (consoleErrorHooksInstalled) {
    return;
  }

  consoleErrorHooksInstalled = true;
  const onConsolePipeError = (error) => {
    if (error?.code === "EPIPE") {
      consoleHealthy = false;
    }
  };

  process.stdout?.on?.("error", onConsolePipeError);
  process.stderr?.on?.("error", onConsolePipeError);
}

function readInt(input, defaultValue) {
  const value = Number.parseInt(String(input ?? ""), 10);
  return Number.isFinite(value) ? value : defaultValue;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function fileName(kind, dateKey, index) {
  if (index <= 0) {
    return `${kind}-${dateKey}.log`;
  }

  return `${kind}-${dateKey}.${String(index).padStart(3, "0")}.log`;
}

class LogWriter {
  constructor({ dir, enableConsole, maxFileMb, retentionDays }) {
    this.dir = dir;
    this.enableConsole = enableConsole;
    this.maxFileBytes = clamp(readInt(maxFileMb, 32), 1, 1024) * 1024 * 1024;
    this.retentionDays = clamp(readInt(retentionDays, 7), 1, 365);
    this.currentDate = "";
    this.currentIndex = 0;
    this.appStream = null;
    this.errorStream = null;
    this.appBytes = 0;
    this.errorBytes = 0;
    this.fileWritingHealthy = true;
    this.lastCleanupDate = "";

    fs.mkdirSync(this.dir, { recursive: true });
    installConsoleErrorHooks();
  }

  cleanupStreams() {
    if (this.appStream) {
      this.appStream.end();
    }
    if (this.errorStream) {
      this.errorStream.end();
    }

    this.appStream = null;
    this.errorStream = null;
    this.appBytes = 0;
    this.errorBytes = 0;
  }

  cleanupExpiredLogs(dateKey) {
    if (this.lastCleanupDate === dateKey) {
      return;
    }

    this.lastCleanupDate = dateKey;
    const cutoffMs = Date.now() - this.retentionDays * 24 * 60 * 60 * 1000;

    try {
      const entries = fs.readdirSync(this.dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".log")) {
          continue;
        }

        const filePath = path.join(this.dir, entry.name);
        const stat = fs.statSync(filePath);
        if (stat.mtimeMs < cutoffMs) {
          fs.unlinkSync(filePath);
        }
      }
    } catch {
      // Logging cleanup should never break runtime behavior.
    }
  }

  openStreams(dateKey, index) {
    this.currentDate = dateKey;
    this.currentIndex = index;

    const appPath = path.join(this.dir, fileName("app", dateKey, index));
    const errorPath = path.join(this.dir, fileName("error", dateKey, index));

    this.appStream = fs.createWriteStream(appPath, { flags: "a", encoding: "utf8" });
    this.errorStream = fs.createWriteStream(errorPath, { flags: "a", encoding: "utf8" });
    this.appBytes = fs.existsSync(appPath) ? fs.statSync(appPath).size : 0;
    this.errorBytes = fs.existsSync(errorPath) ? fs.statSync(errorPath).size : 0;

    const onStreamError = () => {
      this.fileWritingHealthy = false;
    };
    this.appStream.on("error", onStreamError);
    this.errorStream.on("error", onStreamError);
  }

  getStreams() {
    const dateKey = nowDateKey();
    this.cleanupExpiredLogs(dateKey);

    if (this.currentDate === dateKey && this.appStream && this.errorStream) {
      return { appStream: this.appStream, errorStream: this.errorStream };
    }

    this.cleanupStreams();
    this.openStreams(dateKey, 0);

    return { appStream: this.appStream, errorStream: this.errorStream };
  }

  shouldRotate(bytes, includeErrorLog) {
    if (this.maxFileBytes <= 0) {
      return false;
    }

    if (this.appBytes + bytes > this.maxFileBytes) {
      return true;
    }

    if (includeErrorLog && this.errorBytes + bytes > this.maxFileBytes) {
      return true;
    }

    return false;
  }

  rotateIfNeeded(bytes, includeErrorLog) {
    this.getStreams();
    if (!this.shouldRotate(bytes, includeErrorLog)) {
      return;
    }

    const nextIndex = this.currentIndex + 1;
    const dateKey = this.currentDate || nowDateKey();
    this.cleanupStreams();
    this.openStreams(dateKey, nextIndex);
  }

  writeToFiles(line, includeErrorLog, bytes) {
    if (!this.fileWritingHealthy) {
      return;
    }

    const { appStream, errorStream } = this.getStreams();
    try {
      appStream.write(line);
      this.appBytes += bytes;
      if (includeErrorLog) {
        errorStream.write(line);
        this.errorBytes += bytes;
      }
    } catch {
      this.fileWritingHealthy = false;
    }
  }

  writeToConsole(entry) {
    if (!this.enableConsole || !consoleHealthy) {
      return;
    }

    const base = `[${entry.time}] [${entry.level.toUpperCase()}]`;
    const scope = entry.scope ? ` [${entry.scope}]` : "";
    const msg = entry.message || "";
    const meta = entry.meta ? ` ${stringifyMeta(entry.meta)}` : "";
    const consoleLine = `${base}${scope} ${msg}${meta}`;

    try {
      if (entry.level === "error") {
        console.error(consoleLine);
      } else if (entry.level === "warn") {
        console.warn(consoleLine);
      } else {
        console.log(consoleLine);
      }
    } catch {
      consoleHealthy = false;
    }
  }

  write(entry) {
    try {
      const line = `${JSON.stringify(entry)}\n`;
      const bytes = Buffer.byteLength(line, "utf8");
      const includeErrorLog = entry.level === "error";

      this.rotateIfNeeded(bytes, includeErrorLog);
      this.writeToFiles(line, includeErrorLog, bytes);
      this.writeToConsole(entry);
    } catch {
      // Logging should never throw back to the business flow.
    }
  }
}

class Logger {
  constructor({ writer, level, scope = "", bindings = {} }) {
    this.writer = writer;
    this.level = normalizeLevel(level);
    this.scope = scope;
    this.bindings = bindings;
  }

  child(scopeOrBindings, maybeBindings = {}) {
    if (typeof scopeOrBindings === "string") {
      const scope = this.scope ? `${this.scope}.${scopeOrBindings}` : scopeOrBindings;
      return new Logger({
        writer: this.writer,
        level: this.level,
        scope,
        bindings: { ...this.bindings, ...maybeBindings }
      });
    }

    return new Logger({
      writer: this.writer,
      level: this.level,
      scope: this.scope,
      bindings: { ...this.bindings, ...(scopeOrBindings || {}) }
    });
  }

  shouldLog(level) {
    return LEVELS[level] >= LEVELS[this.level];
  }

  emit(level, message, meta = {}) {
    const normalized = normalizeLevel(level);
    if (!this.shouldLog(normalized)) {
      return;
    }

    const payload = {
      time: new Date().toISOString(),
      level: normalized,
      message: String(message || ""),
      scope: this.scope,
      pid: process.pid,
      meta: sanitizeValue({ ...this.bindings, ...meta })
    };

    this.writer.write(payload);
  }

  debug(message, meta) {
    this.emit("debug", message, meta);
  }

  info(message, meta) {
    this.emit("info", message, meta);
  }

  warn(message, meta) {
    this.emit("warn", message, meta);
  }

  error(message, meta) {
    this.emit("error", message, meta);
  }
}

function readBool(input, defaultValue) {
  if (input == null || input === "") {
    return defaultValue;
  }

  return ["1", "true", "yes", "on"].includes(String(input).toLowerCase());
}

export function createLogger({
  level = "info",
  dir = "./data/logs",
  enableConsole = true,
  maxFileMb = 32,
  retentionDays = 7
} = {}) {
  const writer = new LogWriter({
    dir: path.resolve(process.cwd(), dir),
    enableConsole: readBool(enableConsole, true),
    maxFileMb,
    retentionDays
  });

  return new Logger({ writer, level });
}