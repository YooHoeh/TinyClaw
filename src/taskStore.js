import fs from "node:fs/promises";
import path from "node:path";

function nowIso() {
  return new Date().toISOString();
}

function makeTaskId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function parseDurationToMs(input) {
  const raw = String(input || "").trim().toLowerCase();
  const match = raw.match(/^(\d+)([smhd]?)$/);
  if (!match) {
    return 0;
  }

  const value = Number.parseInt(match[1], 10);
  const unit = match[2] || "m";
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }

  const multipliers = {
    s: 1000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000
  };

  return value * multipliers[unit];
}

export class TaskStore {
  constructor({ tasksDir, maxTasksPerChat = 500 }) {
    this.tasksDir = tasksDir;
    this.maxTasksPerChat = maxTasksPerChat;
  }

  async init() {
    await fs.mkdir(this.tasksDir, { recursive: true });
  }

  filePath(chatId) {
    return path.join(this.tasksDir, `${chatId}.json`);
  }

  async read(chatId) {
    try {
      const raw = await fs.readFile(this.filePath(chatId), "utf8");
      const parsed = JSON.parse(raw);
      return {
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks : []
      };
    } catch (error) {
      if (error?.code === "ENOENT") {
        return { tasks: [] };
      }
      throw error;
    }
  }

  async write(chatId, payload) {
    await fs.writeFile(this.filePath(chatId), JSON.stringify(payload, null, 2), "utf8");
  }

  async addTask(chatId, content, dueAtIso) {
    const clean = String(content || "").trim();
    if (!clean) {
      throw new Error("Task content cannot be empty");
    }

    const payload = await this.read(chatId);
    const task = {
      id: makeTaskId(),
      content: clean,
      dueAt: dueAtIso,
      status: "pending",
      createdAt: nowIso(),
      sentAt: ""
    };

    payload.tasks.push(task);
    if (payload.tasks.length > this.maxTasksPerChat) {
      payload.tasks = payload.tasks.slice(payload.tasks.length - this.maxTasksPerChat);
    }

    await this.write(chatId, payload);
    return task;
  }

  async listPending(chatId) {
    const payload = await this.read(chatId);
    return payload.tasks.filter((task) => task.status === "pending");
  }

  async markDone(chatId, taskId) {
    const payload = await this.read(chatId);
    let updated = null;

    for (const task of payload.tasks) {
      if (task.id === taskId && task.status !== "done") {
        task.status = "done";
        updated = task;
        break;
      }
    }

    await this.write(chatId, payload);
    return updated;
  }

  async markSent(chatId, taskId) {
    const payload = await this.read(chatId);

    for (const task of payload.tasks) {
      if (task.id === taskId && task.status === "pending") {
        task.status = "sent";
        task.sentAt = nowIso();
      }
    }

    await this.write(chatId, payload);
  }

  async listDueTasks(now = Date.now()) {
    const files = await fs.readdir(this.tasksDir).catch((error) => {
      if (error?.code === "ENOENT") {
        return [];
      }
      throw error;
    });

    const due = [];

    for (const fileName of files) {
      if (!fileName.endsWith(".json")) {
        continue;
      }

      const chatId = fileName.slice(0, -5);
      const payload = await this.read(chatId);
      for (const task of payload.tasks) {
        if (task.status !== "pending") {
          continue;
        }

        const dueAt = Date.parse(task.dueAt);
        if (Number.isNaN(dueAt)) {
          continue;
        }

        if (dueAt <= now) {
          due.push({ chatId, task });
        }
      }
    }

    return due;
  }
}
