export class Heartbeat {
  constructor({ intervalMs, getStatus, notify, logger = null }) {
    this.intervalMs = intervalMs;
    this.getStatus = getStatus;
    this.notify = notify;
    this.logger = logger;
    this.timer = null;
  }

  start() {
    if (this.timer) {
      return;
    }

    this.timer = setInterval(async () => {
      const status = this.getStatus();
      const line = `uptime=${status.uptimeSec}s messages=${status.messages} errors=${status.errors} rssMB=${status.rssMb}`;
      this.logger?.info("heartbeat", {
        status
      });

      if (this.notify) {
        try {
          await this.notify(`[heartbeat] ${line}`);
        } catch (error) {
          this.logger?.warn("heartbeat notify failed", { error });
        }
      }
    }, this.intervalMs);
  }

  stop() {
    if (!this.timer) {
      return;
    }

    clearInterval(this.timer);
    this.timer = null;
  }
}
