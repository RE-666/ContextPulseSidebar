import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");
const distDir = join(rootDir, "dist");
const templateDir = join(rootDir, "plugin-template");
const releaseDir = join(rootDir, "release");

const requiredDist = ["server.mjs", "hook.mjs", "app.html"];
for (const file of requiredDist) {
  if (!existsSync(join(distDir, file))) {
    throw new Error(`Missing dist/${file}. Run "npm run build" before packaging.`);
  }
}
if (!existsSync(join(templateDir, "plugin.json"))) {
  throw new Error("Missing plugin-template/plugin.json.");
}

const pkg = JSON.parse(readFileSync(join(rootDir, "package.json"), "utf-8"));
const version = typeof pkg.version === "string" && pkg.version.trim() ? pkg.version.trim() : "2.2.1";
const tag = `v${version}`;
const zipName = `context-pulse-${tag}.zip`;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Build a deterministic cross-platform ZIP buffer using POSIX '/' paths and Unix permissions.
 */
function buildZip(entries) {
  const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name));
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of sorted) {
    const nameBuf = Buffer.from(entry.name, "utf-8");
    const raw = entry.data;
    const deflated = deflateRawSync(raw, { level: 9 });
    const useDeflate = deflated.length < raw.length;
    const compressed = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);
    const { dosTime, dosDate } = toDosTimeDate(entry.mtime);
    const unixMode = entry.executable ? 0o100755 : 0o100644;
    const externalAttr = (unixMode << 16) >>> 0;

    // Local File Header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed: 2.0
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    // Central Directory Header (46 bytes + name)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(0x0314, 4); // Unix (3) + spec 2.0 (20)
    centralHeader.writeUInt16LE(20, 6); // version needed: 2.0
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(externalAttr, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(sorted.length, 8);
  eocd.writeUInt16LE(sorted.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function collectDirEntries(fsDir, zipPrefix, out) {
  const items = readdirSync(fsDir, { withFileTypes: true });
  for (const item of items) {
    const abs = join(fsDir, item.name);
    const rel = posix.join(zipPrefix, item.name);
    if (item.isDirectory()) {
      collectDirEntries(abs, rel, out);
    } else if (item.isFile()) {
      const st = statSync(abs);
      out.push({
        name: rel,
        data: readFileSync(abs),
        mtime: st.mtime,
        executable: item.name.endsWith(".sh"),
      });
    }
  }
}

const entries = [];
collectDirEntries(templateDir, "context-pulse", entries);

for (const file of requiredDist) {
  const abs = join(distDir, file);
  const st = statSync(abs);
  entries.push({
    name: posix.join("context-pulse", "dist", file),
    data: readFileSync(abs),
    mtime: st.mtime,
    executable: false,
  });
}

const licensePath = join(rootDir, "LICENSE");
if (existsSync(licensePath)) {
  const st = statSync(licensePath);
  entries.push({
    name: "context-pulse/LICENSE",
    data: readFileSync(licensePath),
    mtime: st.mtime,
    executable: false,
  });
}

const helperScripts = ["install.ps1", "install.sh", "uninstall.ps1", "uninstall.sh"];
for (const script of helperScripts) {
  const abs = join(rootDir, "scripts", script);
  if (!existsSync(abs)) {
    throw new Error(`Missing scripts/${script} required for release archive.`);
  }
  const st = statSync(abs);
  entries.push({
    name: script,
    data: readFileSync(abs),
    mtime: st.mtime,
    executable: script.endsWith(".sh"),
  });
}

mkdirSync(releaseDir, { recursive: true });
const zipBuffer = buildZip(entries);
const zipPath = join(releaseDir, zipName);
writeFileSync(zipPath, zipBuffer);

const sha256 = createHash("sha256").update(zipBuffer).digest("hex");
const sumsPath = join(releaseDir, "SHA256SUMS.txt");
writeFileSync(sumsPath, `${sha256}  ${zipName}\n`, "utf-8");

console.log(`[package] Created ${zipPath} (${zipBuffer.length} bytes, ${entries.length} files)`);
console.log(`[package] SHA256: ${sha256} -> ${sumsPath}`);
