# OpenClaw Findings (2026-02-28)

## 1) Runtime architecture
- OpenClaw uses a single long-lived Gateway daemon as control plane.
- Messaging channels (including Telegram via grammY) are owned by gateway.
- Clients connect through WebSocket requests/events.

Sources:
- https://docs.openclaw.ai/concepts/architecture
- https://docs.openclaw.ai/concepts/agent-loop

## 2) Agent loop and concurrency
- One agent loop run is serialized per session key.
- Flow: intake -> context/prompt assembly -> model inference -> tools -> stream -> persistence.

Sources:
- https://docs.openclaw.ai/concepts/agent-loop

## 3) Soul/persona and prompt assembly
- System prompt is OpenClaw-owned and assembled each run.
- Bootstrap files are injected every turn: AGENTS.md, SOUL.md, TOOLS.md, IDENTITY.md, USER.md, HEARTBEAT.md, etc.
- Bootstrapping writes SOUL.md during first-run ritual.

Sources:
- https://docs.openclaw.ai/concepts/system-prompt
- https://docs.openclaw.ai/start/bootstrapping
- https://docs.openclaw.ai/reference/templates/SOUL

## 4) Heartbeat semantics
- Heartbeat triggers periodic turns in main session.
- Default interval is 30m.
- HEARTBEAT_OK can suppress no-op delivery.
- Active-hours and target channel are configurable.

Sources:
- https://docs.openclaw.ai/gateway/heartbeat
- https://docs.openclaw.ai/cron-vs-heartbeat

## 5) Telegram channel model
- Telegram uses Bot API via grammY.
- Long polling default, webhook optional.
- DM policy has pairing/allowlist/open/disabled.
- Group sessions and topic sessions are isolated by key.

Sources:
- https://docs.openclaw.ai/channels/telegram
- https://docs.openclaw.ai/channels/channel-routing

## 6) Provider abstraction and failover
- Model ref format is provider/model.
- OpenAI and OpenAI Code (Codex) are both supported in official docs.
- Failover is two-stage: auth profile rotation then model fallback.

Sources:
- https://docs.openclaw.ai/concepts/model-providers
- https://docs.openclaw.ai/concepts/model-failover

## 7) Official repository signal
- Official repository: https://github.com/openclaw/openclaw
- README states local-first gateway with multi-channel and always-on assistant model.

Source:
- https://raw.githubusercontent.com/openclaw/openclaw/main/README.md
