# OpenClaw Research Plan

Main question:
How OpenClaw implements resident runtime, heartbeat/monitoring, role/soul/persona, Telegram integration, and provider abstraction; and how to replicate these capabilities with Codex only.

Subtopics:
1) Architecture and runtime model
- Expected: process model, long-running worker loop, job/state handling.

2) Persona and memory model
- Expected: where role/soul/persona is defined, how prompt assembly and memory work.

3) Telegram integration and command handling
- Expected: bot adapter structure, session routing, message lifecycle.

4) LLM provider abstraction and self-host options
- Expected: provider interfaces, supported providers, fallback strategy.

5) Minimal Codex-only replacement strategy
- Expected: what parts are essential vs optional, migration map for tiny project.

Synthesis:
Use primary sources (official repo/docs/code) to extract implementation principles, then produce a concrete design for a lightweight Codex-only clone without installing OpenClaw.
