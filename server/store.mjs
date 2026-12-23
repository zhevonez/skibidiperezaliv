import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, "..");
export const PUBLIC_DIR = path.join(ROOT_DIR, "public");
export const PRIVATE_DATA_DIR = path.join(ROOT_DIR, "data");
export const MUSIC_JSON_PATH = path.join(PUBLIC_DIR, "data", "music.json");
export const COVERS_DIR = path.join(PUBLIC_DIR, "covers");

export const USERS_PATH = path.join(PRIVATE_DATA_DIR, "users.json");
export const SESSIONS_PATH = path.join(PRIVATE_DATA_DIR, "sessions.json");
export const COMMENTS_PATH = path.join(PRIVATE_DATA_DIR, "comments.json");
export const CHAT_MESSAGES_PATH = path.join(PRIVATE_DATA_DIR, "chat-messages.json");
export const MODERATION_PATH = path.join(PRIVATE_DATA_DIR, "moderation.json");

function parseEnvKey32(rawValue) {
  if (!rawValue || typeof rawValue !== "string") return null;
  const trimmed = rawValue.trim();
  if (!trimmed) return null;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  try {
    const b64 = Buffer.from(trimmed, "base64");
    if (b64.length === 32) return b64;
  } catch {
    // ignore
  }
  return crypto.createHash("sha256").update(trimmed, "utf8").digest();
}

const envChatKey = parseEnvKey32(process.env.CHAT_ENCRYPTION_KEY);
const CHAT_KEY = envChatKey || crypto.randomBytes(32);
export const CHAT_KEY_PERSISTENT = Boolean(envChatKey);

if (!envChatKey) {
  console.warn(
    "[WSFLP] CHAT_ENCRYPTION_KEY is not set — using an ephemeral in-memory AES-256-GCM key. " +
      "Set a 64-hex-char CHAT_ENCRYPTION_KEY in your environment so encrypted chat history persists across restarts."
  );
}

const envIpSecret = parseEnvKey32(process.env.IP_HASH_SECRET);
export const IP_HASH_SECRET = envIpSecret || crypto.randomBytes(32);

export function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

export function describeWriteError(err, targetLabel = "файла") {
  const code = err && typeof err.code === "string" ? err.code : "UNKNOWN";
  switch (code) {
    case "EACCES":
    case "EPERM":
      return `Нет прав на запись ${targetLabel} (${code}). Проверь владельца папки на сервере (chown -R <user>:<user> public/data public/covers data).`;
    case "EROFS":
      return `Файловая система доступна только для чтения (${code}). Проверь ReadWritePaths в systemd или права монтирования.`;
    case "ENOSPC":
      return `Недостаточно места на диске для записи ${targetLabel} (${code}).`;
    case "ENOENT":
      return `Не найдена папка для записи ${targetLabel} (${code}).`;
    case "EBUSY":
    case "EXDEV":
      return `Файл занят или смонтирован с другого раздела (${code}).`;
    default:
      return `Не удалось записать ${targetLabel} (${code}).`;
  }
}

export function checkPathWritable(targetPath) {
  try {
    const dir = path.dirname(targetPath);
    if (fs.existsSync(targetPath)) {
      fs.accessSync(targetPath, fs.constants.W_OK);
    }
    if (fs.existsSync(dir)) {
      fs.accessSync(dir, fs.constants.W_OK);
    } else {
      const parent = path.dirname(dir);
      fs.accessSync(parent, fs.constants.W_OK);
    }
    return { writable: true, error: null };
  } catch (err) {
    return { writable: false, error: describeWriteError(err) };
  }
}

export function writeFileAtomic(targetPath, content) {
  const dir = path.dirname(targetPath);
  ensureDir(dir);
  const tmpPath = `${targetPath}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content);
    try {
      fs.chmodSync(tmpPath, 0o640);
    } catch {
      // ignore chmod failures on filesystems that don't support POSIX modes
    }
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup errors
    }
    if (err && (err.code === "EXDEV" || err.code === "EBUSY")) {
      fs.writeFileSync(targetPath, content);
      return;
    }
    throw err;
  }
}

export function readJsonSafe(filePath, fallbackValue) {
  try {
    if (!fs.existsSync(filePath)) return fallbackValue;
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed ?? fallbackValue;
  } catch (err) {
    console.error(`[WSFLP] Failed to read JSON ${path.basename(filePath)}:`, err?.message || err);
    return fallbackValue;
  }
}

export function writeJsonSafe(filePath, value) {
  writeFileAtomic(filePath, JSON.stringify(value, null, 2) + "\n");
}

export function encryptText(plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", CHAT_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    alg: "aes-256-gcm",
    iv: iv.toString("base64"),
    ct: encrypted.toString("base64"),
    tag: tag.toString("base64"),
  };
}

export function decryptText(envelope) {
  if (!envelope || typeof envelope !== "object") return null;
  if (envelope.alg !== "aes-256-gcm" || !envelope.iv || !envelope.ct || !envelope.tag) return null;
  try {
    const iv = Buffer.from(envelope.iv, "base64");
    const ct = Buffer.from(envelope.ct, "base64");
    const tag = Buffer.from(envelope.tag, "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", CHAT_KEY, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ct), decipher.final()]);
    return decrypted.toString("utf8");
  } catch {
    return null;
  }
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hashHex = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex");
  return { salt, hashHex };
}

export function verifyPassword(password, salt, hashHex) {
  if (typeof password !== "string" || typeof salt !== "string" || typeof hashHex !== "string") {
    return false;
  }
  try {
    const candidate = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
    const stored = Buffer.from(hashHex, "hex");
    if (candidate.length !== stored.length) return false;
    return crypto.timingSafeEqual(candidate, stored);
  } catch {
    return false;
  }
}

export function sha256Hex(value) {
  return crypto.createHash("sha256").update(String(value), "utf8").digest("hex");
}
