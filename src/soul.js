import fs from "node:fs/promises";

function toBulletList(items = []) {
  if (!Array.isArray(items) || items.length === 0) {
    return "(none)";
  }

  return items.map((item, index) => `${index + 1}. ${item}`).join("\n");
}

export async function loadSoul(filePath) {
  const raw = await fs.readFile(filePath, "utf8");
  const normalized = raw.replace(/^\uFEFF/, "");
  return JSON.parse(normalized);
}

export function buildSystemPrompt(soul) {
  return [
    `Name: ${soul.name ?? "Unknown"}`,
    `Identity: ${soul.identity ?? ""}`,
    `Tone: ${soul.tone ?? ""}`,
    `Role: ${soul.role ?? ""}`,
    "Constraints:",
    toBulletList(soul.constraints),
    "Style:",
    toBulletList(soul.style),
    "Memory:",
    toBulletList(soul.memory),
    "Always produce practical and honest responses."
  ].join("\n");
}

export function formatSoulSummary(soul) {
  return [
    `name: ${soul.name ?? "Unknown"}`,
    `identity: ${soul.identity ?? ""}`,
    `tone: ${soul.tone ?? ""}`,
    `role: ${soul.role ?? ""}`
  ].join("\n");
}
