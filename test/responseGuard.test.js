import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeAssistantOutput, sanitizeSummaryText } from "../src/responseGuard.js";

test("sanitizeAssistantOutput removes unverified policy block claims", () => {
  const input = [
    "功能已完成。",
    "",
    "说明：我做了语法级检查；`npm test` 在当前策略下被拦截，未能执行。",
    "你现在可以重启服务。"
  ].join("\n");

  const output = sanitizeAssistantOutput(input, "给我加一个主动消息能力");

  assert.ok(!output.includes("被拦截"));
  assert.ok(output.includes("功能已完成"));
  assert.ok(output.includes("已省略未证实"));
});

test("sanitizeAssistantOutput keeps restriction lines when user asks about policy", () => {
  const input = "是的，任务被策略拦截，错误来自沙箱权限限制。";
  const output = sanitizeAssistantOutput(input, "为什么会被策略拦截？");

  assert.equal(output, input);
});

test("sanitizeSummaryText removes unstable restriction statements", () => {
  const input = [
    "- 用户希望机器人主动发消息。",
    "- npm test 因策略拦截未执行。",
    "- 已新增调度器。"
  ].join("\n");

  const output = sanitizeSummaryText(input);

  assert.ok(output.includes("用户希望机器人主动发消息"));
  assert.ok(output.includes("已新增调度器"));
  assert.ok(!output.includes("策略拦截"));
});

test("sanitizeAssistantOutput removes blocked by policy english phrase", () => {
  const input = [
    "我已经执行重启。",
    "系统返回 rejected: blocked by policy。"
  ].join("\n");

  const output = sanitizeAssistantOutput(input, "你自己完成修改环境变量和重启");

  assert.ok(output.includes("我已经执行重启"));
  assert.ok(!output.toLowerCase().includes("blocked by policy"));
});
