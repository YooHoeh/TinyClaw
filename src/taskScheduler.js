export class TaskScheduler {
  constructor({ intervalMs, taskStore, onDueTask, logger = null }) {
    this.intervalMs = intervalMs;
    this.taskStore = taskStore;
    this.onDueTask = onDueTask;
    this.logger = logger;
    this.timer = null;
    this.running = false;
  }

  start() {
    if (this.timer) {
      return;
    }

    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);

    void this.tick();
  }

  stop() {
    if (!this.timer) {
      return;
    }

    clearInterval(this.timer);
    this.timer = null;
  }

  async tick() {
    if (this.running) {
      return;
    }

    this.running = true;

    try {
      const dueTasks = await this.taskStore.listDueTasks(Date.now());
      if (dueTasks.length > 0) {
        this.logger?.info("due tasks found", { count: dueTasks.length });
      }

      for (const item of dueTasks) {
        try {
          await this.onDueTask(item.chatId, item.task);
          await this.taskStore.markSent(item.chatId, item.task.id);
        } catch (error) {
          this.logger?.error("due task notify failed", {
            chatId: item.chatId,
            taskId: item.task?.id,
            error
          });
        }
      }
    } finally {
      this.running = false;
    }
  }
}
