# TinyClaw

TinyClaw 是一个常驻 Telegram 机器人运行时，具备心跳监控、角色/灵魂设定、Codex CLI 核心推理、图像分析、长期记忆和任务自动提醒功能。

[English](README.md) | 简体中文

## 功能特性

- **常驻进程**：通过 `node src/supervisor.js` 实现进程守护和自动重启
- **心跳监控**：定期健康检查，可选推送给管理员
- **会话连续性**：基于 `codex exec resume` 的单聊会话持久化
- **请求队列**：单聊串行队列（新请求等待前一个回复完成）
- **长任务处理**：后台执行，即时确认，完成后主动推送
- **任务心跳**：实时状态更新（运行中 / 疑似阻塞 / 重试中 / 已完成）
- **YOLO 模式**：默认 Codex 执行参数 `-a never` 和 `-s danger-full-access`
- **历史压缩**：自动线程轮转和本地摘要上下文
- **图片支持**：Telegram 图片 → Codex 图片输入
- **长期记忆**：手动和自动捕获，持久化存储
- **任务调度**：定时自动提醒回复
- **主动消息**：AI 定期判断是否发送有用的主动消息
- **输入提示**：长时间操作期间保持 Telegram `typing...` 状态
- **结构化日志**：JSON 格式，按日 + 大小轮转，保留期清理
- **跨域命令**：`/calc`、`/translate`、记忆/任务命令集

## 环境要求

- Node.js >= 20
- 已安装并配置 [Codex CLI](https://github.com/openai/codex)

## 快速开始

1. 克隆仓库：

```bash
git clone https://github.com/YooHoeh/TinyClaw.git
cd tinyClaw
```

2. 安装依赖：

```bash
npm install
```

3. 复制环境配置文件：

```bash
cp .env.example .env
```

4. 配置 `.env`：

- `TELEGRAM_BOT_TOKEN` - 从 [@BotFather](https://t.me/BotFather) 获取的机器人令牌
- `TELEGRAM_PROXY_URL` - （可选）代理地址，如果 Telegram 在你的网络中被封锁

5. 登录 Codex CLI：

```bash
npx -y @openai/codex login
```

6. 运行：

```bash
npm start
```

**注意**：`npm start` 运行的是守护进程。直接运行机器人进程（不自动重启）：

```bash
npm run start:bot
```

查看实时日志：

```bash
npm run logs
```

## Telegram 命令

| 命令 | 描述 |
|------|------|
| `/start` | 上线检查 |
| `/help` | 命令帮助 |
| `/health` | 运行状态 |
| `/role` | 角色/灵魂设定 |
| `/reset` | 重置会话上下文 |
| `/calc <表达式>` | 算术计算 |
| `/translate <语言> <文本>` | 翻译文本 |
| `/remember <文本>` | 写入长期记忆 |
| `/memory` | 列出长期记忆 |
| `/forget` | 清空长期记忆 |
| `/task <10m\|2h\|1d> <文本>` | 创建定时任务 |
| `/tasks` | 列出待办任务 |
| `/taskdone <id>` | 标记任务完成 |

## 配置说明

### Telegram 设置

| 变量 | 描述 | 默认值 |
|------|------|--------|
| `TELEGRAM_BOT_TOKEN` | BotFather 令牌 | *必填* |
| `TELEGRAM_ADMIN_CHAT_ID` | 管理员聊天 ID（心跳通知） | *可选* |
| `TELEGRAM_API_ROOT` | 自定义 API 端点 | *可选* |
| `TELEGRAM_PROXY_URL` | Telegram API 代理地址 | *可选* |

### Codex CLI 设置

| 变量 | 描述 | 默认值 |
|------|------|--------|
| `CODEX_CLI_MODEL` | 模型覆盖 | CLI 默认 |
| `CODEX_CLI_BIN` | 自定义 codex 可执行路径 | `npx -y @openai/codex` |
| `CODEX_CLI_APPROVAL_POLICY` | 审批策略（`never`/`on-failure`/`on-request`/`untrusted`） | `never` |
| `CODEX_CLI_SANDBOX_MODE` | 沙箱模式（`danger-full-access`/`workspace-write`/`read-only`） | `danger-full-access` |
| `CODEX_CLI_WORKDIR` | Codex 工作目录 | 用户主目录 |
| `CODEX_CLI_TIMEOUT_SECONDS` | 超时时间（0 = 无超时） | `0` |
| `CODEX_CLI_RETRY_ON_TIMEOUT` | 超时重试次数 | `1` |
| `CODEX_CLI_RETRY_ON_BLOCKED` | 阻塞重试次数 | `2` |

### 运行时设置

| 变量 | 描述 | 默认值 |
|------|------|--------|
| `LOG_LEVEL` | 日志级别（`debug`/`info`/`warn`/`error`） | `info` |
| `LOG_DIR` | 日志目录 | `./data/logs` |
| `LOG_TO_CONSOLE` | 启用控制台输出 | `true` |
| `LOG_MAX_FILE_MB` | 单日志文件最大大小（MB） | `32` |
| `LOG_RETENTION_DAYS` | 日志保留天数 | `7` |
| `MAX_HISTORY_MESSAGES` | 单会话最大消息数 | `12` |
| `THREAD_ROTATE_TURNS` | 线程轮转阈值 | `18` |
| `SOUL_FILE` | 角色/灵魂配置文件 | `./data/soul.default.json` |

### 主动消息设置

| 变量 | 描述 | 默认值 |
|------|------|--------|
| `PROACTIVE_ENABLED` | 启用主动消息 | `true` |
| `PROACTIVE_CHECK_INTERVAL_SECONDS` | 检查间隔 | `900` |
| `PROACTIVE_MIN_IDLE_MINUTES` | 最小空闲时间 | `45` |
| `PROACTIVE_MIN_GAP_MINUTES` | 主动消息最小间隔 | `240` |

## 项目结构

```
tinyClaw/
├── src/
│   ├── index.js           # 主入口
│   ├── supervisor.js      # 进程守护
│   ├── telegramBridge.js  # Telegram 机器人接口
│   ├── codexCliClient.js  # Codex CLI 封装
│   ├── sessionStore.js    # 会话持久化
│   ├── memoryStore.js     # 长期记忆
│   ├── taskStore.js       # 任务存储
│   ├── taskScheduler.js   # 任务提醒调度
│   ├── proactiveScheduler.js # 主动消息调度
│   ├── historyCompression.js # 线程轮转
│   ├── heartbeat.js       # 健康监控
│   ├── logger.js          # 结构化日志
│   └── ...
├── data/
│   ├── soul.default.json  # 默认角色设定
│   ├── sessions/          # 会话数据
│   ├── memory/            # 长期记忆
│   ├── tasks/             # 定时任务
│   └── logs/              # 日志文件
├── test/                  # 测试文件
├── .env.example           # 环境变量模板
└── package.json
```

## 开发

开发模式运行（自动重载）：

```bash
npm run dev
```

运行测试：

```bash
npm test
```

## 注意事项

- **图片流程**：发送图片或 `image/*` 文档（可选标题）。TinyClaw 下载后通过 `--image` 发送给 Codex CLI。
- **记忆存储**：长期记忆文件存储在 `data/memory`。
- **任务存储**：任务文件存储在 `data/tasks`。调度器每隔 `TASK_CHECK_INTERVAL_SECONDS` 检查一次。
- **会话存储**：会话文件存储在 `data/sessions`。
- **压缩配置**：通过 `THREAD_ROTATE_TURNS`、`SUMMARY_RECENT_MESSAGES`、`SUMMARY_MAX_CHARS` 调整。
- **日志配置**：存储在 `data/logs/`，支持 `LOG_LEVEL`、`LOG_MAX_FILE_MB`、`LOG_RETENTION_DAYS`、`LOG_TO_CONSOLE`。

## 参与贡献

欢迎贡献代码！请随时提交 Pull Request。

1. Fork 本仓库
2. 创建功能分支 (`git checkout -b feature/AmazingFeature`)
3. 提交更改 (`git commit -m 'Add some AmazingFeature'`)
4. 推送到分支 (`git push origin feature/AmazingFeature`)
5. 提交 Pull Request

## 许可证

本项目采用 MIT 许可证 - 详情请查看 [LICENSE](LICENSE) 文件。

## 致谢

- [Codex CLI](https://github.com/openai/codex) - AI 代码助手
- [Telegraf](https://telegraf.js.org/) - Telegram 机器人框架
- [OpenClaw](https://openclaw.ai/) - 架构设计灵感来源
