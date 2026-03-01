import fs from "node:fs/promises";
import path from "node:path";

function compactText(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim();
}

function nowIso() {
  return new Date().toISOString();
}

function extractMemoriesFromText(text) {
  const out = [];
  const normalized = compactText(text);
  if (!normalized) {
    return out;
  }

  const patterns = [
    /^(?:记住|请记住)[:：]?\s*(.+)$/i,
    /^(?:我是|我叫)\s*(.+)$/,
    /^我喜欢\s*(.+)$/,
    /^my name is\s+(.+)$/i,
    /^i am\s+(.+)$/i,
    /^i like\s+(.+)$/i
  ];

  for (const pattern of patterns) {
    const match = normalized.match(pattern);
    if (match?.[1]) {
      out.push(compactText(match[1]));
    }
  }

  return out.filter(Boolean);
}

export class MemoryStore {
  constructor({ memoryDir, maxNotes = 200 }) {
    this.memoryDir = memoryDir;
    this.maxNotes = maxNotes;
  }

  async init() {
    await fs.mkdir(this.memoryDir, { recursive: true });
  }

  filePath(chatId) {
    return path.join(this.memoryDir, `${chatId}.json`);
  }

  async read(chatId) {
    try {
      const raw = await fs.readFile(this.filePath(chatId), "utf8");
      const parsed = JSON.parse(raw);
      return {
        notes: Array.isArray(parsed.notes) ? parsed.notes : []
      };
    } catch (error) {
      if (error?.code === "ENOENT") {
        return { notes: [] };
      }
      throw error;
    }
  }

  async write(chatId, memory) {
    await fs.writeFile(this.filePath(chatId), JSON.stringify(memory, null, 2), "utf8");
  }

  async addNote(chatId, content, source = "manual") {
    const text = compactText(content);
    if (!text) {
      return null;
    }

    const memory = await this.read(chatId);
    if (memory.notes.some((item) => item.content === text)) {
      return null;
    }

    const note = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      content: text,
      source,
      at: nowIso()
    };

    memory.notes.push(note);
    if (memory.notes.length > this.maxNotes) {
      memory.notes = memory.notes.slice(memory.notes.length - this.maxNotes);
    }

    await this.write(chatId, memory);
    return note;
  }

  async autoCapture(chatId, userInput) {
    const extracted = extractMemoriesFromText(userInput);
    const added = [];

    for (const item of extracted) {
      const note = await this.addNote(chatId, item, "auto");
      if (note) {
        added.push(note);
      }
    }

    return added;
  }

  async list(chatId, limit = 20) {
    const memory = await this.read(chatId);
    if (memory.notes.length <= limit) {
      return memory.notes;
    }

    return memory.notes.slice(memory.notes.length - limit);
  }

  async clear(chatId) {
    await this.write(chatId, { notes: [] });
  }

  async buildPromptContext(chatId, limit = 20) {
    const notes = await this.list(chatId, limit);
    if (notes.length === 0) {
      return "";
    }

    return notes
      .map((note, index) => `${index + 1}. ${note.content} (${note.source})`)
      .join("\n");
  }
}
