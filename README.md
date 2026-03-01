# TinyClaw

TinyClaw is a resident Telegram bot runtime with heartbeat, role/soul, Codex CLI core inference, image analysis, long-term memory, and task auto-replies.

## Features

- Resident process with supervisor auto-restart (`node src/supervisor.js`)
- Heartbeat loop (logs + optional admin push)
- Per-chat session continuity (`codex exec resume`)
- Per-chat serial queue (new requests are queued if previous reply is still running)
- Long-task background execution (immediate ack + completion proactive push)
- Task-level Codex heartbeat push (running / possibly blocked / retrying / completed)
- YOLO-equivalent Codex execution by default (`-a never`, `-s danger-full-access`)
- Automatic history compression (thread rotation + local summary context)
- Image message support (Telegram photo -> Codex image input)
- Long-term memory (manual + auto capture)
- Task scheduler with automatic reminder replies
- AI proactive outreach: periodically decides whether to send useful proactive messages
- Progress UX: keeps Telegram `typing...` active during long operations
- Structured logging (JSON, level/scope, daily + size rotation, retention cleanup)
- Cross-domain commands (`/calc`, `/translate`, memory/task command set)

## Quick Start

1. Install dependencies:

```bash
npm install
```

2. Copy environment file:

```bash
copy .env.example .env
```

3. Fill `.env`:

- `TELEGRAM_BOT_TOKEN`
- If Telegram is blocked in your network, set `TELEGRAM_PROXY_URL` (example `http://127.0.0.1:7897`)

4. Login Codex CLI once:

```bash
npx -y @openai/codex login
```

5. Run:

```bash
npm start
```

`npm start` runs the supervisor. To run the bot process directly (without restart), use:

```bash
npm run start:bot
```

Real-time logs in terminal:

```bash
npm run logs
```

## Telegram Commands

- `/start` online check
- `/help` command shortcuts
- `/health` runtime metrics
- `/role` soul summary
- `/reset` reset dialog context
- `/xhelp` show cross-domain command list (alias of `/help`)
- `/calc <expr>` arithmetic calculation
- `/translate <lang> <text>` translation
- `/remember <text>` add long-term memory
- `/memory` list long-term memory
- `/forget` clear long-term memory
- `/task <10m|2h|1d> <text>` create task
- `/tasks` list pending tasks
- `/taskdone <id>` mark task as done

## Notes

- Image flow: send a photo or an `image/*` document (optional caption), TinyClaw downloads image and sends it to Codex CLI via `--image`.
- Long-term memory files are stored in `data/memory`.
- Task files are stored in `data/tasks`; scheduler checks every `TASK_CHECK_INTERVAL_SECONDS`.
- Session files are stored in `data/sessions`.
- Compression knobs: `THREAD_ROTATE_TURNS`, `SUMMARY_RECENT_MESSAGES`, `SUMMARY_MAX_CHARS`.
- Log files are stored in `data/logs/` and support `LOG_LEVEL`, `LOG_MAX_FILE_MB`, `LOG_RETENTION_DAYS`, `LOG_TO_CONSOLE`.
- Proactive AI messaging knobs: `PROACTIVE_ENABLED`, `PROACTIVE_CHECK_INTERVAL_SECONDS`, `PROACTIVE_MIN_IDLE_MINUTES`, `PROACTIVE_MIN_GAP_MINUTES`, `PROACTIVE_MAX_CHATS_PER_TICK`.
- Codex CLI timeout/retry can be tuned with:
  - `CODEX_CLI_TIMEOUT_SECONDS` (`0` means no timeout)
  - `CODEX_CLI_RETRY_ON_TIMEOUT`
  - `CODEX_CLI_RETRY_DELAY_MS`
  - `CODEX_CLI_HEARTBEAT_SECONDS`
  - `CODEX_CLI_BLOCKED_SECONDS`
- Telegram task heartbeat push interval:
  - `TASK_HEARTBEAT_SECONDS`
- Codex execution mode can be tuned with:
  - `CODEX_CLI_APPROVAL_POLICY` (default `never`)
  - `CODEX_CLI_SANDBOX_MODE` (default `danger-full-access`)
  - `CODEX_CLI_WORKDIR` (default user home directory)
- Telegram command menu is auto-published on startup via `setMyCommands`.
- Supervisor controls:
  - `SUPERVISOR_ENABLED` (`true`/`false`)
  - `SUPERVISOR_RESTART_BASE_SECONDS`
  - `SUPERVISOR_RESTART_MAX_SECONDS`
  - `SUPERVISOR_STABLE_SECONDS`
