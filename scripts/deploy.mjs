import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");
const targetDir = join(homedir(), ".gemini", "config", "plugins", "context-pulse");
const backupsDir = join(homedir(), ".gemini", "config", "plugin_data", "context-pulse", "backups");

if (!existsSync(join(rootDir, "dist", "server.mjs"))) {
  throw new Error("dist/server.mjs missing. Run npm run build first.");
}

if (existsSync(join(targetDir, "dist", "server.mjs"))) {
  mkdirSync(backupsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = join(backupsDir, `plugin-${stamp}`);
  cpSync(targetDir, backupPath, { recursive: true, force: true });
  console.log(`[deploy] Backed up previous plugin installation to ${backupPath}`);

  const pluginBackups = readdirSync(backupsDir)
    .filter((name) => name.startsWith("plugin-"))
    .sort()
    .reverse();
  for (const stale of pluginBackups.slice(3)) {
    rmSync(join(backupsDir, stale), { recursive: true, force: true });
  }
}

mkdirSync(targetDir, { recursive: true });
cpSync(join(rootDir, "plugin-template"), targetDir, { recursive: true, force: true });
mkdirSync(join(targetDir, "dist"), { recursive: true });
cpSync(join(rootDir, "dist"), join(targetDir, "dist"), { recursive: true, force: true });

console.log(`[deploy] Installed Context Pulse plugin to ${targetDir}`);
