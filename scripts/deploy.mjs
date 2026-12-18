import { cpSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");
const targetDir = join(homedir(), ".gemini", "config", "plugins", "context-pulse");

if (!existsSync(join(rootDir, "dist", "server.mjs"))) {
  throw new Error("dist/server.mjs missing. Run npm run build first.");
}

mkdirSync(targetDir, { recursive: true });
cpSync(join(rootDir, "plugin-template"), targetDir, { recursive: true, force: true });
mkdirSync(join(targetDir, "dist"), { recursive: true });
cpSync(join(rootDir, "dist"), join(targetDir, "dist"), { recursive: true, force: true });

console.log(`[deploy] Installed Context Pulse plugin to ${targetDir}`);
