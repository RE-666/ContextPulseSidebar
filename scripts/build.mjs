import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");
const distDir = join(rootDir, "dist");

mkdirSync(distDir, { recursive: true });

// 1. Bundle MCP Server (ESM, standalone except node:* builtins)
await esbuild.build({
  entryPoints: [join(rootDir, "src", "server.ts")],
  outfile: join(distDir, "server.mjs"),
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
  minify: false,
  sourcemap: false,
});

// 2. Bundle Hook CLI (ESM, zero deps)
await esbuild.build({
  entryPoints: [join(rootDir, "src", "hook.ts")],
  outfile: join(distDir, "hook.mjs"),
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  minify: true,
  sourcemap: false,
});

// 3. Bundle UI JS (Browser IIFE) & inline CSS + JS into single-file dist/app.html
const uiResult = await esbuild.build({
  entryPoints: [join(rootDir, "src", "ui", "main.ts")],
  bundle: true,
  platform: "browser",
  target: ["es2022"],
  format: "iife",
  write: false,
  minify: true,
});

const jsBundle = uiResult.outputFiles[0].text;
const cssRaw = readFileSync(join(rootDir, "src", "ui", "styles.css"), "utf-8");
const htmlTemplate = readFileSync(join(rootDir, "src", "ui", "app.html"), "utf-8");

const singleFileHtml = htmlTemplate
  .replace("/*__INLINE_CSS__*/", () => cssRaw)
  .replace("/*__INLINE_JS__*/", () => jsBundle);

writeFileSync(join(distDir, "app.html"), singleFileHtml, "utf-8");

console.log("[build] Built dist/server.mjs, dist/hook.mjs, dist/app.html");
