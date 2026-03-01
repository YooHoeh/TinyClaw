import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";

function parsePid(raw) {
  if (!raw) {
    return 0;
  }

  const firstLine = String(raw).split(/\r?\n/)[0]?.trim();
  const pid = Number.parseInt(firstLine, 10);
  return Number.isFinite(pid) ? pid : 0;
}

function isProcessAlive(pid) {
  if (!pid || pid <= 0) {
    return false;
  }

  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

export class ProcessLock {
  constructor({ lockFile }) {
    this.lockFile = lockFile;
    this.locked = false;
  }

  async acquire() {
    await fs.mkdir(path.dirname(this.lockFile), { recursive: true });

    const payload = `${process.pid}\n${new Date().toISOString()}\n`;

    try {
      await fs.writeFile(this.lockFile, payload, { encoding: "utf8", flag: "wx" });
      this.locked = true;
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") {
        throw error;
      }
    }

    const existing = await fs.readFile(this.lockFile, "utf8").catch(() => "");
    const existingPid = parsePid(existing);

    if (isProcessAlive(existingPid)) {
      throw new Error(`Another tinyclaw instance is running (pid=${existingPid}).`);
    }

    await fs.unlink(this.lockFile).catch(() => {});
    await fs.writeFile(this.lockFile, payload, { encoding: "utf8", flag: "wx" });
    this.locked = true;
  }

  async release() {
    if (!this.locked) {
      return;
    }

    this.locked = false;
    await fs.unlink(this.lockFile).catch(() => {});
  }
}
