# TinyClaw

TinyClaw is a resident Telegram bot runtime with heartbeat, role/soul, Codex CLI core inference, image analysis, long-term memory, and task auto-replies.

English | [简体中文](README.zh-CN.md)

## Features

- **Resident Process**: Supervisor auto-restart with `node src/supervisor.js`
- **Heartbeat Loop**: Regular health checks with optional admin push notifications
- **Session Continuity**: Per-chat session persistence via `codex exec resume`
- **Request Queue**: Serial queue per chat (new requests wait for previous reply to complete)
- **Long Tasks**: Background execution with immediate ack and proactive completion notification
- **Task Heartbeat**: Real-time status updates (running / possibly blocked / retrying / completed)
- **YOLO Mode**: Default Codex execution with `-a never` and `-s danger-full-access`
- **History Compression**: Automatic thread rotation with local summary context
- **Image Support**: Telegram photo → Codex image input
- **Long-term Memory**: Manual and auto capture with persistence
- **Task Scheduler**: Automatic reminder replies at scheduled times
- **Proactive AI**: Periodically decides whether to send useful proactive messages
- **Typing Indicator**: Keeps Telegram `typing...` active during long operations
- **Structured Logging**: JSON format, daily + size rotation, retention cleanup
- **Cross-domain Commands**: `/calc`, `/translate`, memory/task command set

## Requirements

- Node.js >= 20
- [Codex CLI](https://github.com/openai/codex) installed and configured

## Quick Start

1. Clone the repository:

```bash
git clone https://github.com/YooHoeh/TinyClaw.git
cd tinyClaw
```

2. Install dependencies:

```bash
npm install
```

3. Copy environment file:

```bash
cp .env.example .env
```

4. Configure `.env`:

- `TELEGRAM_BOT_TOKEN` - Your Telegram bot token from [@BotFather](https://t.me/BotFather)
- `TELEGRAM_PROXY_URL` - (Optional) Proxy URL if Telegram is blocked in your network

5. Login to Codex CLI:

```bash
npx -y @openai/codex login
```

6. Run:

```bash
npm start
```

**Note**: `npm start` runs the supervisor. To run the bot process directly (without restart):

```bash
npm run start:bot
```

View real-time logs:

```bash
npm run logs
```

## Telegram Commands

| Command | Description |
|---------|-------------|
| `/start` | Online check |
| `/help` | Command shortcuts |
| `/health` | Runtime metrics |
| `/role` | Soul/persona summary |
| `/reset` | Reset dialog context |
| `/calc <expr>` | Arithmetic calculation |
| `/translate <lang> <text>` | Translation |
| `/remember <text>` | Add long-term memory |
| `/memory` | List long-term memory |
| `/forget` | Clear long-term memory |
| `/task <10m\|2h\|1d> <text>` | Create scheduled task |
| `/tasks` | List pending tasks |
| `/taskdone <id>` | Mark task as done |

## Configuration

### Telegram Settings

| Variable | Description | Default |
|----------|-------------|---------|
| `TELEGRAM_BOT_TOKEN` | Bot token from BotFather | *required* |
| `TELEGRAM_ADMIN_CHAT_ID` | Admin chat ID for heartbeat notifications | *optional* |
| `TELEGRAM_API_ROOT` | Custom API endpoint | *optional* |
| `TELEGRAM_PROXY_URL` | Proxy URL for Telegram API | *optional* |

### Codex CLI Settings

| Variable | Description | Default |
|----------|-------------|---------|
| `CODEX_CLI_MODEL` | Model override | CLI default |
| `CODEX_CLI_BIN` | Custom codex executable path | `npx -y @openai/codex` |
| `CODEX_CLI_APPROVAL_POLICY` | Approval policy (`never`/`on-failure`/`on-request`/`untrusted`) | `never` |
| `CODEX_CLI_SANDBOX_MODE` | Sandbox mode (`danger-full-access`/`workspace-write`/`read-only`) | `danger-full-access` |
| `CODEX_CLI_WORKDIR` | Working directory for Codex | User home |
| `CODEX_CLI_TIMEOUT_SECONDS` | Timeout (0 = no timeout) | `0` |
| `CODEX_CLI_RETRY_ON_TIMEOUT` | Retry count on timeout | `1` |
| `CODEX_CLI_RETRY_ON_BLOCKED` | Retry count on blocked state | `2` |

### Runtime Settings

| Variable | Description | Default |
|----------|-------------|---------|
| `LOG_LEVEL` | Log level (`debug`/`info`/`warn`/`error`) | `info` |
| `LOG_DIR` | Log directory | `./data/logs` |
| `LOG_TO_CONSOLE` | Enable console output | `true` |
| `LOG_MAX_FILE_MB` | Max log file size (MB) | `32` |
| `LOG_RETENTION_DAYS` | Log retention days | `7` |
| `MAX_HISTORY_MESSAGES` | Max messages per session | `12` |
| `THREAD_ROTATE_TURNS` | Thread rotation threshold | `18` |
| `SOUL_FILE` | Soul/persona configuration file | `./data/soul.default.json` |

### Proactive Messaging

| Variable | Description | Default |
|----------|-------------|---------|
| `PROACTIVE_ENABLED` | Enable proactive messaging | `true` |
| `PROACTIVE_CHECK_INTERVAL_SECONDS` | Check interval | `900` |
| `PROACTIVE_MIN_IDLE_MINUTES` | Min idle time before proactive | `45` |
| `PROACTIVE_MIN_GAP_MINUTES` | Min gap between proactive messages | `240` |

## Project Structure

```
tinyClaw/
├── src/
│   ├── index.js           # Main entry point
│   ├── supervisor.js      # Process supervisor
│   ├── telegramBridge.js  # Telegram bot interface
│   ├── codexCliClient.js  # Codex CLI wrapper
│   ├── sessionStore.js    # Session persistence
│   ├── memoryStore.js     # Long-term memory
│   ├── taskStore.js       # Task storage
│   ├── taskScheduler.js   # Task reminder scheduler
│   ├── proactiveScheduler.js # Proactive messaging
│   ├── historyCompression.js # Thread rotation
│   ├── heartbeat.js       # Health monitoring
│   ├── logger.js          # Structured logging
│   └── ...
├── data/
│   ├── soul.default.json  # Default persona
│   ├── sessions/          # Session data
│   ├── memory/            # Long-term memory
│   ├── tasks/             # Scheduled tasks
│   └── logs/              # Log files
├── test/                  # Test files
├── .env.example           # Environment template
└── package.json
```

## Development

Run in development mode with auto-reload:

```bash
npm run dev
```

Run tests:

```bash
npm test
```

## Notes

- **Image Flow**: Send a photo or `image/*` document (optional caption). TinyClaw downloads and sends to Codex CLI via `--image`.
- **Memory Storage**: Long-term memory files stored in `data/memory`.
- **Task Storage**: Task files stored in `data/tasks`. Scheduler checks every `TASK_CHECK_INTERVAL_SECONDS`.
- **Session Storage**: Session files stored in `data/sessions`.
- **Compression**: Tunable via `THREAD_ROTATE_TURNS`, `SUMMARY_RECENT_MESSAGES`, `SUMMARY_MAX_CHARS`.
- **Logging**: Stored in `data/logs/` with `LOG_LEVEL`, `LOG_MAX_FILE_MB`, `LOG_RETENTION_DAYS`, `LOG_TO_CONSOLE`.

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/AmazingFeature`)
3. Commit your changes (`git commit -m 'Add some AmazingFeature'`)
4. Push to the branch (`git push origin feature/AmazingFeature`)
5. Open a Pull Request

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Acknowledgments

- [Codex CLI](https://github.com/openai/codex) - AI code assistant
- [Telegraf](https://telegraf.js.org/) - Telegram Bot Framework
- [OpenClaw](https://openclaw.ai/) - Inspiration for architecture design
