import fs from "node:fs/promises";
import path from "node:path";

function ensureMaxHistory(messages, maxHistoryMessages) {
  if (messages.length <= maxHistoryMessages) {
    return messages;
  }

  return messages.slice(messages.length - maxHistoryMessages);
}

function normalizeSession(parsed) {
  const messages = Array.isArray(parsed?.messages) ? parsed.messages : [];
  const threadId = typeof parsed?.threadId === "string" ? parsed.threadId : "";
  const summary = typeof parsed?.summary === "string" ? parsed.summary : "";
  const threadTurns = Number.isFinite(parsed?.threadTurns) ? parsed.threadTurns : 0;

  return { messages, threadId, summary, threadTurns };
}

export class FileSessionStore {
  constructor({ sessionsDir, maxHistoryMessages }) {
    this.sessionsDir = sessionsDir;
    this.maxHistoryMessages = maxHistoryMessages;
  }

  async init() {
    await fs.mkdir(this.sessionsDir, { recursive: true });
  }

  sessionPath(chatId) {
    return path.join(this.sessionsDir, `${chatId}.json`);
  }

  async readSession(chatId) {
    const sessionFile = this.sessionPath(chatId);

    try {
      const raw = await fs.readFile(sessionFile, "utf8");
      const parsed = JSON.parse(raw);
      return normalizeSession(parsed);
    } catch (error) {
      if (error?.code === "ENOENT") {
        return { messages: [], threadId: "", summary: "", threadTurns: 0 };
      }
      throw error;
    }
  }

  async writeSession(chatId, session) {
    const sessionFile = this.sessionPath(chatId);
    const normalized = normalizeSession(session);
    const payload = JSON.stringify(normalized, null, 2);
    await fs.writeFile(sessionFile, payload, "utf8");
  }

  async getSession(chatId) {
    return this.readSession(chatId);
  }

  async listChatIds() {
    const files = await fs.readdir(this.sessionsDir).catch((error) => {
      if (error?.code === "ENOENT") {
        return [];
      }
      throw error;
    });

    return files
      .filter((fileName) => fileName.endsWith(".json"))
      .map((fileName) => fileName.slice(0, -5));
  }

  async getHistory(chatId) {
    const session = await this.readSession(chatId);
    return session.messages;
  }

  async getThreadId(chatId) {
    const session = await this.readSession(chatId);
    return session.threadId;
  }

  async setThreadId(chatId, threadId) {
    const session = await this.readSession(chatId);
    session.threadId = threadId;
    await this.writeSession(chatId, session);
  }

  async getSummary(chatId) {
    const session = await this.readSession(chatId);
    return session.summary;
  }

  async setSummary(chatId, summary) {
    const session = await this.readSession(chatId);
    session.summary = summary;
    await this.writeSession(chatId, session);
  }

  async getThreadTurns(chatId) {
    const session = await this.readSession(chatId);
    return session.threadTurns;
  }

  async incrementThreadTurns(chatId) {
    const session = await this.readSession(chatId);
    session.threadTurns += 1;
    await this.writeSession(chatId, session);
    return session.threadTurns;
  }

  async resetThread(chatId) {
    const session = await this.readSession(chatId);
    session.threadId = "";
    session.threadTurns = 0;
    await this.writeSession(chatId, session);
  }

  async appendUserMessage(chatId, content, meta = {}) {
    const session = await this.readSession(chatId);
    session.messages.push({
      role: "user",
      content,
      at: new Date().toISOString(),
      ...(meta.messageType ? { messageType: meta.messageType } : {})
    });
    session.messages = ensureMaxHistory(session.messages, this.maxHistoryMessages);
    await this.writeSession(chatId, session);
  }

  async appendAssistantMessage(chatId, content, meta = {}) {
    const session = await this.readSession(chatId);
    session.messages.push({
      role: "assistant",
      content,
      at: new Date().toISOString(),
      ...(meta.messageType ? { messageType: meta.messageType } : {})
    });
    session.messages = ensureMaxHistory(session.messages, this.maxHistoryMessages);
    await this.writeSession(chatId, session);
  }

  async clear(chatId) {
    await this.writeSession(chatId, {
      messages: [],
      threadId: "",
      summary: "",
      threadTurns: 0
    });
  }
}
