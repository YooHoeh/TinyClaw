function clip(text, maxChars) {
  const value = String(text || "").trim();
  if (!value) {
    return "";
  }

  if (value.length <= maxChars) {
    return value;
  }

  return `${value.slice(0, maxChars - 20)}\n\n[clipped]`;
}

export function formatConversationSlice(messages, limit = 14) {
  const recent = Array.isArray(messages) ? messages.slice(-limit) : [];
  if (recent.length === 0) {
    return "";
  }

  return recent
    .map((item, index) => {
      const role = item.role || "unknown";
      const type = item.messageType ? ` (${item.messageType})` : "";
      const content = String(item.content || "").replace(/\s+/g, " ").trim();
      return `${index + 1}. ${role}${type}: ${content}`;
    })
    .join("\n");
}

export function buildSummaryInstruction(existingSummary, conversationSlice) {
  return [
    "You are summarizing chat history for future context compression.",
    "Produce concise factual memory in Chinese.",
    "Keep only durable facts, user preferences, unresolved questions, and image-derived conclusions.",
    "Do not invent tool runs, policy blocks, or command failures.",
    "Only include execution restrictions when explicitly supported by verified error text.",
    "Do not include transient chatter.",
    "Output plain text bullet list (max 10 bullets).",
    "",
    "Existing summary:",
    existingSummary || "(empty)",
    "",
    "Recent conversation:",
    conversationSlice || "(empty)"
  ].join("\n");
}

export function clipSummary(summary, maxChars = 1600) {
  return clip(summary, maxChars);
}
