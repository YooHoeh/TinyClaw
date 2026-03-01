const EXECUTION_INTENT_PATTERN =
  /(npm|pnpm|yarn|pytest|测试|运行|执行|策略|policy|sandbox|权限|拦截|blocked|forbidden|denied)/i;

const UNVERIFIED_RESTRICTION_PATTERN =
  /((npm|pnpm|yarn)\s+test|pytest|测试).*(策略|拦截|blocked|forbidden|denied|无法执行|未能执行)|((策略|policy).*(拦截|blocked|forbidden|denied|限制|阻止))|((blocked|forbidden|denied).*(policy|策略))|(rejected.*(policy|策略))/i;

function normalize(text) {
  return String(text || "").replace(/\r\n/g, "\n");
}

export function sanitizeAssistantOutput(text, userInput = "") {
  const input = normalize(text).trim();
  if (!input) {
    return "";
  }

  const userMentionsExecutionIntent = EXECUTION_INTENT_PATTERN.test(String(userInput || ""));
  const lines = input.split("\n");
  const kept = [];
  let removed = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      kept.push(line);
      continue;
    }

    if (!userMentionsExecutionIntent && UNVERIFIED_RESTRICTION_PATTERN.test(trimmed)) {
      removed += 1;
      continue;
    }

    kept.push(line);
  }

  let output = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!output) {
    output = "已处理完成。";
  }

  if (removed > 0) {
    output = `${output}\n\n注：已省略未证实的执行受限描述。`;
  }

  return output;
}

export function sanitizeSummaryText(text) {
  const input = normalize(text).trim();
  if (!input) {
    return "";
  }

  const lines = input.split("\n");
  const kept = [];

  for (const line of lines) {
    if (UNVERIFIED_RESTRICTION_PATTERN.test(line.trim())) {
      continue;
    }
    kept.push(line);
  }

  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
