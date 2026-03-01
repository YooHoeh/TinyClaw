import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import dotenv from "dotenv";

const POLL_MS = 800;

dotenv.config();

function isLogFile(name) {
  return /^app-\d{4}-\d{2}-\d{2}(\.\d{3})?\.log$/i.test(name) ||
    /^error-\d{4}-\d{2}-\d{2}(\.\d{3})?\.log$/i.test(name);
}

async function listLogFiles(dir) {
  let entries = [];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const files = [];
  for (const entry of entries) {
    if (!entry.isFile() || !isLogFile(entry.name)) {
      continue;
    }

    const fullPath = path.join(dir, entry.name);
    const stat = await fs.stat(fullPath).catch(() => null);
    if (stat) {
      files.push({
        name: entry.name,
        fullPath,
        size: stat.size,
        mtimeMs: stat.mtimeMs
      });
    }
  }

  files.sort((a, b) => a.mtimeMs - b.mtimeMs);
  return files;
}

async function readAppend(filePath, fromPos, toPos) {
  if (toPos <= fromPos) {
    return "";
  }

  const handle = await fs.open(filePath, "r");
  try {
    const size = toPos - fromPos;
    const buffer = Buffer.alloc(size);
    await handle.read(buffer, 0, size, fromPos);
    return buffer.toString("utf8");
  } finally {
    await handle.close();
  }
}

async function main() {
  const logDir = path.resolve(process.cwd(), process.env.LOG_DIR || "./data/logs");
  const offsets = new Map();

  console.log(`[log-tail] watching ${logDir}`);

  while (true) {
    const files = await listLogFiles(logDir);
    const activePaths = new Set(files.map((item) => item.fullPath));

    for (const file of files) {
      const prev = offsets.get(file.fullPath);
      const fromPos = prev == null ? Math.max(0, file.size - 16 * 1024) : Math.min(prev, file.size);
      const chunk = await readAppend(file.fullPath, fromPos, file.size).catch(() => "");
      offsets.set(file.fullPath, file.size);

      if (chunk) {
        const lines = chunk.split(/\r?\n/).filter(Boolean);
        for (const line of lines) {
          process.stdout.write(`[${file.name}] ${line}\n`);
        }
      }
    }

    for (const key of offsets.keys()) {
      if (!activePaths.has(key)) {
        offsets.delete(key);
      }
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

main().catch((error) => {
  console.error("[log-tail] failed", error);
  process.exit(1);
});
