import fs from "node:fs/promises";
import path from "node:path";

function nowIso() {
  return new Date().toISOString();
}

function toMsMinutes(value) {
  return Math.max(0, Number(value) || 0) * 60_000;
}

function clipText(text, maxLen = 180) {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  if (value.length <= maxLen) {
    return value;
  }

  return `${value.slice(0, maxLen - 3).trim()}...`;
}

function safeJsonParse(text) {
  const raw = String(text || "").trim();
  if (!raw) {
    return null;
  }

  const candidates = [raw];
  const fenced = raw.match(/\`\`\`(?:json)?\s*([\s\S]*?)\`\`\`/i);
  if (fenced?.[1]) {
    candidates.push(fenced[1].trim());
  }

  const objectMatch = raw.match(/\{[\s\S]*\}/);
  if (objectMatch?.[0]) {
    candidates.push(objectMatch[0]);
  }

  for (const item of candidates) {
    try {
      return JSON.parse(item);
    } catch {
      // continue
    }
  }

  return null;
}

function normalizeDecision(rawDecision) {
  if (!rawDecision || typeof rawDecision !== "object") {
    return { shouldSend: false, message: "", reason: "invalid_decision", priority: "low" };
  }

  const shouldSend = Boolean(rawDecision.should_send ?? rawDecision.shouldSend);
  const message = clipText(rawDecision.message || "", 260);
  const reason = clipText(rawDecision.reason || "", 120) || "n/a";
  const priorityRaw = String(rawDecision.priority || "low").toLowerCase();
  const priority = ["low", "normal", "high"].includes(priorityRaw) ? priorityRaw : "low";

  if (shouldSend && !message) {
    return { shouldSend: false, message: "", reason: "empty_message", priority };
  }

  return { shouldSend, message, reason, priority };
}

function getLatestMessageAt(messages = []) {
  let latest = 0;
  for (const item of messages) {
    const ts = Date.parse(item?.at || "");
    if (!Number.isNaN(ts) && ts > latest) {
      latest = ts;
    }
  }
  return latest;
}

function formatRecentMessages(messages = [], limit = 6) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return "(none)";
  }

  const picked = messages.slice(-limit);
  return picked
    .map((item, index) => {
      const role = item?.role || "unknown";
      const content = clipText(item?.content || "", 120) || "(empty)";
      return `${index + 1}. [${role}] ${content}`;
    })
    .join("\n");
}

function summarizePendingTasks(tasks = [], nowTs = Date.now()) {
  if (!Array.isArray(tasks) || tasks.length === 0) {
    return "(none)";
  }

  return tasks
    .slice(0, 5)
    .map((task, index) => {
      const dueAtTs = Date.parse(task?.dueAt || "");
      const inMinutes = Number.isNaN(dueAtTs) ? "unknown" : Math.round((dueAtTs - nowTs) / 60_000);
      return `${index + 1}. #${task.id} due_in_min=${inMinutes} content=${clipText(task.content || "", 80)}`;
    })
    .join("\n");
}

function buildDecisionPrompt({ nowIsoTime, idleMinutes, pendingTasks, recentMessages, memoryContext, status }) {
  return [
    "You are a proactive-message policy engine for a Telegram assistant.",
    "Decide whether the bot should proactively send a message to the user now.",
    "Return STRICT JSON only, without markdown or extra text.",
    "Schema:",
    '{"should_send": boolean, "message": string, "reason": string, "priority": "low"|"normal"|"high"}',
    "",
    "Rules:",
    "1) Do not fabricate facts.",
    "2) If there is no clear value right now, set should_send=false.",
    "3) Prefer concise, practical message within 120 Chinese chars (or short equivalent in user language).",
    "4) If tasks are close to due or user has been inactive for long, a short useful check-in is allowed.",
    "5) Respect user context from recent messages and memory.",
    "",
    "Context:",
    `now=${nowIsoTime}`,
    `user_idle_minutes=${idleMinutes}`,
    `runtime_status=${JSON.stringify(status)}`,
    "pending_tasks:",
    pendingTasks,
    "recent_messages:",
    recentMessages,
    "memory_context:",
    memoryContext || "(none)"
  ].join("\n");
}

export class ProactiveScheduler {
  constructor({
    intervalMs,
    minIdleMs,
    minGapMs,
    maxChatsPerTick = 8,
    stateFile,
    sessions,
    tasks,
    memories,
    getStatus,
    askDecision,
    askAi,
    sendMessage,
    logger = null
  }) {
    this.intervalMs = intervalMs;
    this.minIdleMs = minIdleMs;
    this.minGapMs = minGapMs;
    this.maxChatsPerTick = maxChatsPerTick;
    this.stateFile = stateFile;
    this.sessions = sessions;
    this.tasks = tasks;
    this.memories = memories;
    this.getStatus = getStatus;
    this.askDecision = askDecision || askAi;
    this.sendMessage = sendMessage;
    this.logger = logger;
    this.timer = null;
    this.running = false;
    this.state = { chats: {} };
    this.loaded = false;
  }

  async init() {
    await fs.mkdir(path.dirname(this.stateFile), { recursive: true });
    await this.loadState();
  }

  async loadState() {
    try {
      const raw = await fs.readFile(this.stateFile, "utf8");
      const parsed = JSON.parse(raw);
      this.state = {
        chats: typeof parsed?.chats === "object" && parsed.chats ? parsed.chats : {}
      };
    } catch (error) {
      if (error?.code !== "ENOENT") {
        this.logger?.warn("proactive state read failed", { error });
      }
      this.state = { chats: {} };
    }
    this.loaded = true;
  }

  async saveState() {
    await fs.mkdir(path.dirname(this.stateFile), { recursive: true });
    const payload = JSON.stringify(this.state, null, 2);
    await fs.writeFile(this.stateFile, payload, "utf8");
  }

  start() {
    if (this.timer) {
      return;
    }

    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);

    void this.tick();
  }

  stop() {
    if (!this.timer) {
      return;
    }

    clearInterval(this.timer);
    this.timer = null;
  }

  async tick() {
    if (this.running) {
      return;
    }

    this.running = true;

    try {
      if (!this.loaded) {
        await this.loadState();
      }

      if (typeof this.askDecision !== "function") {
        this.logger?.warn("proactive scheduler missing askDecision callback");
        return;
      }

      const chatIds = await this.sessions.listChatIds();
      if (chatIds.length === 0) {
        return;
      }

      let sentCount = 0;
      const nowTs = Date.now();

      for (const chatId of chatIds.slice(0, this.maxChatsPerTick)) {
        const chatState = this.state.chats[chatId] || {};
        const lastSentAtTs = Date.parse(chatState.lastSentAt || "");
        if (!Number.isNaN(lastSentAtTs) && nowTs - lastSentAtTs < this.minGapMs) {
          continue;
        }

        const session = await this.sessions.getSession(chatId);
        const lastMessageAtTs = getLatestMessageAt(session.messages);
        const idleMs = lastMessageAtTs > 0 ? nowTs - lastMessageAtTs : Number.MAX_SAFE_INTEGER;
        if (idleMs < this.minIdleMs) {
          continue;
        }

        const pendingTasks = await this.tasks.listPending(chatId);
        const recentMessages = formatRecentMessages(session.messages, 6);
        const memoryContext = await this.memories.buildPromptContext(chatId, 8);

        const prompt = buildDecisionPrompt({
          nowIsoTime: nowIso(),
          idleMinutes: Math.round(idleMs / 60_000),
          pendingTasks: summarizePendingTasks(pendingTasks, nowTs),
          recentMessages,
          memoryContext,
          status: this.getStatus()
        });

        let decision;
        try {
          const raw = await this.askDecision(chatId, prompt);
          const parsed = safeJsonParse(raw);
          decision = normalizeDecision(parsed);
        } catch (error) {
          this.logger?.warn("proactive decision generation failed", { chatId, error });
          continue;
        }

        chatState.lastDecisionAt = nowIso();
        chatState.lastDecisionReason = decision.reason;
        chatState.lastDecisionPriority = decision.priority;
        this.state.chats[chatId] = chatState;

        if (!decision.shouldSend) {
          continue;
        }

        try {
          await this.sendMessage(chatId, decision.message);
          chatState.lastSentAt = nowIso();
          chatState.lastSentReason = decision.reason;
          sentCount += 1;
        } catch (error) {
          this.logger?.warn("proactive message send failed", { chatId, error });
        }
      }

      if (sentCount > 0) {
        this.logger?.info("proactive messages sent", { count: sentCount });
      }

      await this.saveState();
    } finally {
      this.running = false;
    }
  }
}

export function buildProactiveConfig(config) {
  return {
    intervalMs: Math.max(30_000, Number(config.proactiveCheckIntervalSeconds || 0) * 1000),
    minIdleMs: toMsMinutes(config.proactiveMinIdleMinutes || 0),
    minGapMs: toMsMinutes(config.proactiveMinGapMinutes || 0),
    maxChatsPerTick: Math.max(1, Number(config.proactiveMaxChatsPerTick || 1))
  };
}
