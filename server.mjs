import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { WebSocketServer } from "ws";
import {
  PUBLIC_DIR,
  MUSIC_JSON_PATH,
  COVERS_DIR,
  USERS_PATH,
  SESSIONS_PATH,
  COMMENTS_PATH,
  CHAT_MESSAGES_PATH,
  MODERATION_PATH,
  CHAT_KEY_PERSISTENT,
  checkPathWritable,
  describeWriteError,
  writeFileAtomic,
  readJsonSafe,
  writeJsonSafe,
  encryptText,
  decryptText,
  hashPassword,
  verifyPassword,
  sha256Hex,
} from "./server/store.mjs";
import {
  DEFAULT_BANNED_WORDS,
  getClientIp,
  hashIp,
  validateUserText,
  sanitizeUsername,
  isIpBanned,
  stripInvisible,
} from "./server/moderation.mjs";

const HOST = "0.0.0.0";
const PORT = Number(process.env.PORT) || 3000;

const MAX_CATALOG_BYTES = 2 * 1024 * 1024;
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const USER_SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const USER_COOKIE_NAME = "wsflp_session";
const MAX_CHAT_HISTORY_PER_ROOM = 400;
const MAX_COMMENTS_PER_RELEASE = 200;

const CHAT_ROOMS = [
  {
    id: "general",
    name: "#общий",
    description: "Общение обо всём, музыка и новости архива.",
    e2ee: false,
  },
  {
    id: "releases",
    name: "#релизы",
    description: "Обсуждение новых перезаливов и треков.",
    e2ee: false,
  },
  {
    id: "search",
    name: "#поиск-треков",
    description: "Ищешь потерянный трек или релиз? Спрашивай здесь.",
    e2ee: false,
  },
  {
    id: "e2ee",
    name: "#приватный",
    description: "Сквозное шифрование (AES-256-GCM) прямо в браузере по общему паролю.",
    e2ee: true,
  },
];
const ROOM_IDS = new Set(CHAT_ROOMS.map((r) => r.id));
const ROOM_MAP = new Map(CHAT_ROOMS.map((r) => [r.id, r]));

const USER_COLORS = [
  "#e59a24",
  "#e86b4a",
  "#5ea8ff",
  "#49b98c",
  "#c68cff",
  "#f0b942",
  "#63c4d4",
  "#ef7999",
];

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
};

const MEDIA_EXTS = new Set([".webp", ".jpg", ".jpeg", ".png", ".gif", ".mp3", ".wav"]);
const IMAGE_EXTS = new Set([".webp", ".jpg", ".jpeg", ".png", ".gif"]);
const STATIC_ASSET_EXTS = new Set([".css", ".js"]);

// Admin auth state (salted one-way scrypt hash; plaintext password is never stored)
const DEFAULT_ADMIN_HASH = {
  salt: "f69cc7129bb4ac0cbaa7c343cf85a46b",
  hashHex:
    "f0507a8262d4fce8683055c55a5bea90dcce78e1d43db800b7a99fd486f8f57961685a76bee283566487e612276886ea746aff85d19522e63341d1ddfe7cc6b2",
};
const LOGIN_WINDOW_MS = 60 * 1000;
const LOGIN_MAX_FAILS = 8;
const loginAttempts = new Map(); // ipHash -> { count, resetAt }
const adminSessions = new Map(); // tokenHash -> expiresAt

// Rate-limit trackers (in memory)
const registerAttempts = new Map(); // ipHash -> number[] timestamps
const commentIpHistory = new Map(); // ipHash -> number[] timestamps
const commentRecentText = new Map(); // `${ipHash}:${releaseKey}` -> { norm, at }
const chatRateTracker = new Map(); // userId/ipHash -> number[] timestamps
const chatLastMessage = new Map(); // userId -> { text, at }

// Load persisted private data (outside public/)
function loadModeration() {
  const saved = readJsonSafe(MODERATION_PATH, null);
  const bannedWords =
    saved && Array.isArray(saved.bannedWords)
      ? saved.bannedWords.map((w) => String(w || "").trim()).filter(Boolean)
      : [...DEFAULT_BANNED_WORDS];
  const bannedIps =
    saved && Array.isArray(saved.bannedIps)
      ? saved.bannedIps.map((ip) => String(ip || "").trim().toLowerCase()).filter(Boolean)
      : [];
  const blockLinks = saved && typeof saved.blockLinks === "boolean" ? saved.blockLinks : true;
  return { bannedWords, bannedIps, blockLinks };
}

let moderationConfig = loadModeration();
let users = Array.isArray(readJsonSafe(USERS_PATH, [])) ? readJsonSafe(USERS_PATH, []) : [];
let userSessions = Array.isArray(readJsonSafe(SESSIONS_PATH, [])) ? readJsonSafe(SESSIONS_PATH, []) : [];
let comments = Array.isArray(readJsonSafe(COMMENTS_PATH, [])) ? readJsonSafe(COMMENTS_PATH, []) : [];
let chatMessages = (() => {
  const data = readJsonSafe(CHAT_MESSAGES_PATH, {});
  const out = {};
  for (const r of CHAT_ROOMS) {
    out[r.id] = data && Array.isArray(data[r.id]) ? data[r.id] : [];
  }
  return out;
})();

function persistUsers() {
  try {
    writeJsonSafe(USERS_PATH, users);
  } catch (err) {
    console.error("[WSFLP] Failed to persist users:", err);
  }
}

function persistSessions() {
  const now = Date.now();
  userSessions = userSessions.filter((s) => s && s.expiresAt > now);
  try {
    writeJsonSafe(SESSIONS_PATH, userSessions);
  } catch (err) {
    console.error("[WSFLP] Failed to persist sessions:", err);
  }
}

function persistComments() {
  try {
    writeJsonSafe(COMMENTS_PATH, comments);
  } catch (err) {
    console.error("[WSFLP] Failed to persist comments:", err);
    throw err;
  }
}

function persistChatMessages() {
  try {
    writeJsonSafe(CHAT_MESSAGES_PATH, chatMessages);
  } catch (err) {
    console.error("[WSFLP] Failed to persist chat messages:", err);
  }
}

function persistModeration() {
  writeJsonSafe(MODERATION_PATH, moderationConfig);
}

/* ---------- Security, Cookies & Origin Checks ---------- */
function parseCookies(req) {
  const raw = req.headers.cookie || "";
  const out = {};
  if (!raw) return out;
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function isSecureRequest(req) {
  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  return proto === "https" || Boolean(req.socket?.encrypted);
}

function buildUserSessionCookie(req, token, maxAgeSec) {
  const parts = [
    `${USER_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    `Max-Age=${maxAgeSec}`,
  ];
  if (isSecureRequest(req)) {
    parts.push("Secure", "SameSite=None", "Partitioned");
  } else {
    parts.push("SameSite=Lax");
  }
  return parts.join("; ");
}

function clearUserSessionCookie(req) {
  return buildUserSessionCookie(req, "", 0);
}

function isSameOriginRequest(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser or same-origin without Origin header
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const fwdHost = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim().toLowerCase();
    const host = String(req.headers.host || "").trim().toLowerCase();
    return originHost === fwdHost || originHost === host;
  } catch {
    return false;
  }
}

function verifyMutationCsrf(req) {
  // Bearer-token requests aren't ambient cookies
  const auth = req.headers.authorization || "";
  if (auth.startsWith("Bearer ")) return true;
  if (req.headers["x-requested-with"]) return isSameOriginRequest(req);
  return isSameOriginRequest(req);
}

function getBearerToken(req) {
  const auth = req.headers.authorization || "";
  if (!auth.startsWith("Bearer ")) return null;
  return auth.slice(7).trim() || null;
}

/* ---------- Rate Limiters ---------- */
function checkSlidingWindow(map, key, maxCount, windowMs) {
  const now = Date.now();
  const arr = (map.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= maxCount) {
    const oldest = arr[0];
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    map.set(key, arr);
    return { allowed: false, retryAfterSec, count: arr.length };
  }
  return { allowed: true, retryAfterSec: 0, count: arr.length, list: arr };
}

function pushSlidingWindow(map, key, windowMs) {
  const now = Date.now();
  const arr = (map.get(key) || []).filter((t) => now - t < windowMs);
  arr.push(now);
  map.set(key, arr);
}

function isLoginRateLimited(key) {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry) return false;
  if (entry.resetAt <= now) {
    loginAttempts.delete(key);
    return false;
  }
  return entry.count >= LOGIN_MAX_FAILS;
}

function recordLoginFailure(key) {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    loginAttempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearLoginFailures(key) {
  loginAttempts.delete(key);
}

/* ---------- Admin Auth ---------- */
function issueAdminSessionToken() {
  const now = Date.now();
  for (const [tokenHash, exp] of adminSessions.entries()) {
    if (exp <= now) adminSessions.delete(tokenHash);
  }
  const token = crypto.randomBytes(32).toString("hex");
  adminSessions.set(sha256Hex(token), now + ADMIN_SESSION_TTL_MS);
  return token;
}

function isAdminAuthenticated(req) {
  const token = getBearerToken(req);
  if (!token) return false;
  const hash = sha256Hex(token);
  const exp = adminSessions.get(hash);
  if (!exp) return false;
  if (exp <= Date.now()) {
    adminSessions.delete(hash);
    return false;
  }
  return true;
}

/* ---------- User Auth ---------- */
function toPublicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    username: u.username,
    color: u.color || USER_COLORS[0],
    role: u.role === "admin" ? "admin" : "user",
    createdAt: u.createdAt,
  };
}

function issueUserSession(userId) {
  const now = Date.now();
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = sha256Hex(token);
  userSessions.push({
    tokenHash,
    userId,
    createdAt: now,
    expiresAt: now + USER_SESSION_TTL_MS,
  });
  persistSessions();
  return token;
}

function getUserFromToken(token) {
  if (!token || typeof token !== "string") return null;
  const hash = sha256Hex(token);
  const now = Date.now();
  const sess = userSessions.find((s) => s.tokenHash === hash && s.expiresAt > now);
  if (!sess) return null;
  const user = users.find((u) => u.id === sess.userId);
  return user || null;
}

function getAuthenticatedUser(req) {
  const bearer = getBearerToken(req);
  if (bearer) {
    const byBearer = getUserFromToken(bearer);
    if (byBearer) return { user: byBearer, token: bearer, viaCookie: false };
  }
  const cookies = parseCookies(req);
  const cookieToken = cookies[USER_COOKIE_NAME];
  if (cookieToken) {
    const byCookie = getUserFromToken(cookieToken);
    if (byCookie) return { user: byCookie, token: cookieToken, viaCookie: true };
  }
  return null;
}

/* ---------- Static & HTTP Helpers ---------- */
function safeResolve(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const rel = decoded.replace(/^\/+/, "");
  const resolved = path.resolve(PUBLIC_DIR, rel);
  if (resolved !== PUBLIC_DIR && !resolved.startsWith(PUBLIC_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function cacheHeaderFor(ext) {
  if (MEDIA_EXTS.has(ext)) return "public, max-age=2592000, immutable";
  if (STATIC_ASSET_EXTS.has(ext)) return "public, max-age=604800";
  if (ext === ".json") return "public, max-age=300";
  return "no-cache";
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  res.end(body);
}

function sendNotFound(res) {
  res.writeHead(404, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end("404 Not Found");
}

function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error("Payload too large");
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch {
        const err = new Error("Invalid JSON");
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function isValidExternalUrlOrEmpty(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed === "") return true;
  try {
    const u = new URL(trimmed);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function isValidCoverOrEmpty(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed === "") return true;
  if (trimmed.startsWith("/covers/")) {
    const rawName = trimmed.slice("/covers/".length);
    if (!rawName || rawName.includes("..") || rawName.includes("\\") || rawName.includes("\0")) {
      return false;
    }
    const resolved = path.resolve(COVERS_DIR, rawName);
    return resolved.startsWith(COVERS_DIR + path.sep);
  }
  return isValidExternalUrlOrEmpty(trimmed);
}

function validateAndSanitizeCatalog(raw) {
  if (!Array.isArray(raw)) {
    return { error: "Корневой формат каталога должен быть массивом артистов." };
  }
  const clean = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== "object") {
      return { error: `Элемент #${i + 1} не является объектом артиста.` };
    }
    const artist = typeof entry.artist === "string" ? entry.artist.trim() : "";
    if (!artist) {
      return { error: `У артиста #${i + 1} не указано имя.` };
    }
    const tracks = Array.isArray(entry.tracks) ? entry.tracks : [];
    const cleanTracks = [];
    for (let j = 0; j < tracks.length; j++) {
      const rel = tracks[j];
      if (!rel || typeof rel !== "object") {
        return { error: `Карточка #${j + 1} у «${artist}» имеет неверный формат.` };
      }
      const title = typeof rel.title === "string" ? rel.title.trim() : "";
      if (!title) {
        return { error: `У одной из карточек артиста «${artist}» пустое название.` };
      }
      const cover = typeof rel.cover === "string" ? rel.cover.trim() : "";
      const yandex = typeof rel.yandex === "string" ? rel.yandex.trim() : "";
      const spotify = typeof rel.spotify === "string" ? rel.spotify.trim() : "";
      if (!isValidCoverOrEmpty(cover)) {
        return { error: `Некорректный путь обложки у «${title}».` };
      }
      if (!isValidExternalUrlOrEmpty(yandex) || !isValidExternalUrlOrEmpty(spotify)) {
        return { error: `Ссылки у «${title}» должны начинаться с http:// или https://.` };
      }

      const relObj = { title, cover, spotify, yandex, songs: [] };
      if (typeof rel.cardTitle === "string" && rel.cardTitle.trim()) {
        relObj.cardTitle = rel.cardTitle.trim();
      }
      if (typeof rel.cardSubtitle === "string" && rel.cardSubtitle.trim()) {
        relObj.cardSubtitle = rel.cardSubtitle.trim();
      }

      const songs = Array.isArray(rel.songs) ? rel.songs : [];
      for (let k = 0; k < songs.length; k++) {
        const s = songs[k];
        if (!s || typeof s !== "object") {
          return { error: `Трек #${k + 1} в «${title}» имеет неверный формат.` };
        }
        const sTitle = typeof s.title === "string" ? s.title.trim() : "";
        if (!sTitle) {
          return { error: `У трека #${k + 1} в релизе «${title}» пустое название.` };
        }
        const sYandex = typeof s.yandex === "string" ? s.yandex.trim() : "";
        const sSpotify = typeof s.spotify === "string" ? s.spotify.trim() : "";
        if (!isValidExternalUrlOrEmpty(sYandex) || !isValidExternalUrlOrEmpty(sSpotify)) {
          return { error: `Ссылки у трека «${sTitle}» должны начинаться с http:// или https://.` };
        }
        relObj.songs.push({ title: sTitle, yandex: sYandex, spotify: sSpotify });
      }

      cleanTracks.push(relObj);
    }
    clean.push({ artist, tracks: cleanTracks });
  }
  return { data: clean };
}

function detectImageExtension(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return ".webp";
  }
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return ".png";
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return ".jpg";
  }
  if (buf.subarray(0, 4).toString("ascii") === "GIF8") {
    return ".gif";
  }
  return null;
}

function sanitizeCoverBasename(filename) {
  const parsed = path.parse(String(filename || "cover"));
  const base = parsed.name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return base || `cover-${Date.now()}`;
}

function serveFile(req, res, filePath, forceNoCache = false) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || "application/octet-stream";

  res.writeHead(200, {
    "Content-Type": contentType,
    "Cache-Control": forceNoCache ? "no-store" : cacheHeaderFor(ext),
    "X-Content-Type-Options": "nosniff",
  });

  if (req.method === "HEAD") {
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on("error", () => {
    if (!res.headersSent) sendNotFound(res);
    else res.destroy();
  });
  stream.pipe(res);
}

/* ---------- Chat Storage & Formatting ---------- */
function decodeStoredChatMessage(record) {
  if (!record || typeof record !== "object") return null;
  if (record.e2ee) {
    return {
      id: record.id,
      room: record.room,
      userId: record.userId,
      username: record.username,
      color: record.color,
      role: record.role || "user",
      e2ee: true,
      payload: record.payload, // { alg, iv, ct }
      replyTo: record.replyTo || null,
      createdAt: record.createdAt,
    };
  }
  const text = decryptText(record.enc);
  if (text === null) {
    return {
      id: record.id,
      room: record.room,
      userId: record.userId,
      username: record.username,
      color: record.color,
      role: record.role || "user",
      e2ee: false,
      text: "[Сообщение зашифровано другим ключом сервера]",
      undecryptable: true,
      replyTo: record.replyTo || null,
      createdAt: record.createdAt,
    };
  }
  return {
    id: record.id,
    room: record.room,
    userId: record.userId,
    username: record.username,
    color: record.color,
    role: record.role || "user",
    e2ee: false,
    text,
    replyTo: record.replyTo || null,
    createdAt: record.createdAt,
  };
}

function getRoomHistory(roomId, beforeTs, limit = 50) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const all = chatMessages[roomId] || [];
  const filtered = beforeTs ? all.filter((m) => m.createdAt < beforeTs) : all;
  const slice = filtered.slice(-safeLimit);
  const messages = slice.map(decodeStoredChatMessage).filter(Boolean);
  const hasMore = filtered.length > safeLimit;
  return { messages, hasMore, total: all.length };
}

function isValidE2eePayload(payload) {
  if (!payload || typeof payload !== "object") return false;
  if (payload.alg !== "e2ee-aes-256-gcm") return false;
  if (typeof payload.iv !== "string" || typeof payload.ct !== "string") return false;
  if (payload.iv.length < 12 || payload.iv.length > 64) return false;
  if (payload.ct.length < 16 || payload.ct.length > 4000) return false;
  if (!/^[A-Za-z0-9+/=_-]+$/.test(payload.iv) || !/^[A-Za-z0-9+/=_-]+$/.test(payload.ct)) return false;
  return true;
}

/* ---------- WebSocket Real-Time Chat ---------- */
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
const wsClients = new Set(); // WebSocket instances with metadata

function sendWs(ws, event) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(event));
  }
}

function getPresenceSnapshot(roomId) {
  const uniqueUsers = new Map();
  let guests = 0;
  for (const client of wsClients) {
    if (client.readyState !== 1) continue;
    if (roomId && client.roomId !== roomId) continue;
    if (client.user) {
      uniqueUsers.set(client.user.id, {
        id: client.user.id,
        username: client.user.username,
        color: client.user.color,
        role: client.user.role || "user",
      });
    } else {
      guests += 1;
    }
  }
  const list = Array.from(uniqueUsers.values()).sort((a, b) => a.username.localeCompare(b.username, "ru"));
  return {
    room: roomId || "all",
    onlineUsers: list,
    guests,
    totalConnections: list.length + guests,
  };
}

function broadcastAllPresence() {
  const global = getPresenceSnapshot(null);
  const byRoom = {};
  for (const r of CHAT_ROOMS) {
    byRoom[r.id] = getPresenceSnapshot(r.id);
  }
  for (const client of wsClients) {
    if (client.readyState !== 1) continue;
    sendWs(client, {
      type: "presence:update",
      global: { totalOnline: global.totalConnections, users: global.onlineUsers },
      room: byRoom[client.roomId] || global,
      roomCounts: Object.fromEntries(CHAT_ROOMS.map((r) => [r.id, byRoom[r.id].totalConnections])),
    });
  }
}

function broadcastToRoom(roomId, payload, excludeWs = null) {
  const encoded = JSON.stringify(payload);
  for (const client of wsClients) {
    if (client === excludeWs) continue;
    if (client.readyState === 1 && client.roomId === roomId) {
      client.send(encoded);
    }
  }
}

wss.on("connection", (ws, req) => {
  ws.isAlive = true;
  ws.clientIp = getClientIp(req);
  ws.ipHash = hashIp(ws.clientIp);
  ws.roomId = "general";
  ws.user = null;
  ws.isAdmin = false;

  const auth = getAuthenticatedUser(req);
  if (auth && auth.user) {
    ws.user = toPublicUser(auth.user);
  }

  wsClients.add(ws);

  sendWs(ws, {
    type: "ready",
    user: ws.user,
    rooms: CHAT_ROOMS,
    encryptedAtRest: true,
    keyPersistent: CHAT_KEY_PERSISTENT,
  });

  const sendInit = (roomId) => {
    const history = getRoomHistory(roomId, null, 60);
    const presence = getPresenceSnapshot(roomId);
    const global = getPresenceSnapshot(null);
    sendWs(ws, {
      type: "init",
      room: roomId,
      messages: history.messages,
      hasMore: history.hasMore,
      presence,
      global: { totalOnline: global.totalConnections, users: global.onlineUsers },
      roomCounts: Object.fromEntries(CHAT_ROOMS.map((r) => [r.id, getPresenceSnapshot(r.id).totalConnections])),
    });
  };

  sendInit(ws.roomId);
  broadcastAllPresence();

  ws.on("pong", () => {
    ws.isAlive = true;
  });

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      sendWs(ws, { type: "error", error: "Некорректный формат сообщения." });
      return;
    }
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "ping") {
      sendWs(ws, { type: "pong", ts: Date.now() });
      return;
    }

    if (msg.type === "auth") {
      if (typeof msg.adminToken === "string") {
        const hash = sha256Hex(msg.adminToken);
        const exp = adminSessions.get(hash);
        ws.isAdmin = Boolean(exp && exp > Date.now());
      }
      if (typeof msg.token === "string") {
        const u = getUserFromToken(msg.token);
        ws.user = u ? toPublicUser(u) : null;
        sendWs(ws, { type: "auth:ok", user: ws.user, isAdmin: ws.isAdmin });
        broadcastAllPresence();
      } else if (msg.token === null) {
        ws.user = null;
        sendWs(ws, { type: "auth:ok", user: null, isAdmin: ws.isAdmin });
        broadcastAllPresence();
      }
      return;
    }

    if (msg.type === "join") {
      const targetRoom = typeof msg.room === "string" ? msg.room : "general";
      if (!ROOM_IDS.has(targetRoom)) {
        sendWs(ws, { type: "error", error: "Комната не найдена." });
        return;
      }
      ws.roomId = targetRoom;
      sendInit(targetRoom);
      broadcastAllPresence();
      return;
    }

    if (msg.type === "typing") {
      if (!ws.user) return;
      broadcastToRoom(
        ws.roomId,
        {
          type: "typing:update",
          room: ws.roomId,
          userId: ws.user.id,
          username: ws.user.username,
          isTyping: Boolean(msg.isTyping),
        },
        ws
      );
      return;
    }

    if (msg.type === "message:delete") {
      const id = typeof msg.id === "string" ? msg.id : "";
      if (!id) return;
      const roomList = chatMessages[ws.roomId] || [];
      const idx = roomList.findIndex((m) => m.id === id);
      if (idx === -1) return;
      const target = roomList[idx];
      const canDelete = ws.isAdmin || (ws.user && target.userId === ws.user.id);
      if (!canDelete) {
        sendWs(ws, { type: "error", error: "Можно удалять только свои сообщения." });
        return;
      }
      roomList.splice(idx, 1);
      persistChatMessages();
      broadcastToRoom(ws.roomId, { type: "message:delete", room: ws.roomId, id });
      return;
    }

    if (msg.type === "message:send") {
      if (!ws.user) {
        sendWs(ws, { type: "error", code: "AUTH_REQUIRED", error: "Войди или зарегистрируйся, чтобы писать в чат." });
        return;
      }
      if (isIpBanned(ws.ipHash, ws.clientIp, moderationConfig.bannedIps)) {
        sendWs(ws, { type: "error", error: "Отправка сообщений с этого IP ограничена." });
        return;
      }

      const roomId = ROOM_IDS.has(msg.room) ? msg.room : ws.roomId;
      const roomMeta = ROOM_MAP.get(roomId);

      // Rate limiting: min 1.2s between messages + max 25 per minute
      const now = Date.now();
      const last = chatLastMessage.get(ws.user.id);
      if (last && now - last.at < 1200) {
        sendWs(ws, { type: "error", error: "Не так быстро — подожди секунду." });
        return;
      }
      const win = checkSlidingWindow(chatRateTracker, ws.user.id, 25, 60 * 1000);
      if (!win.allowed) {
        sendWs(ws, { type: "error", error: `Слишком много сообщений. Подожди ${win.retryAfterSec} сек.` });
        return;
      }

      let replyTo = null;
      if (msg.replyToId && typeof msg.replyToId === "string") {
        const ref = (chatMessages[roomId] || []).find((m) => m.id === msg.replyToId);
        if (ref) {
          const refText = ref.e2ee ? "[Зашифрованное сообщение]" : (decryptText(ref.enc) || "").slice(0, 80);
          replyTo = { id: ref.id, username: ref.username, snippet: refText };
        }
      }

      let storedRecord;
      if (roomMeta.e2ee) {
        if (!isValidE2eePayload(msg.payload)) {
          sendWs(ws, { type: "error", error: "Некорректный зашифрованный пакет E2EE." });
          return;
        }
        storedRecord = {
          id: crypto.randomUUID(),
          room: roomId,
          userId: ws.user.id,
          username: ws.user.username,
          color: ws.user.color,
          role: ws.user.role,
          ipHash: ws.ipHash,
          e2ee: true,
          payload: {
            alg: "e2ee-aes-256-gcm",
            iv: msg.payload.iv,
            ct: msg.payload.ct,
          },
          replyTo,
          createdAt: now,
        };
      } else {
        const check = validateUserText(msg.text, {
          minLen: 1,
          maxLen: 500,
          bannedWords: moderationConfig.bannedWords,
          blockLinks: moderationConfig.blockLinks,
        });
        if (!check.ok) {
          sendWs(ws, { type: "error", error: check.error });
          return;
        }
        const normText = check.text.toLowerCase();
        if (last && last.text === normText && now - last.at < 10000) {
          sendWs(ws, { type: "error", error: "Такое же сообщение уже было только что отправлено." });
          return;
        }
        chatLastMessage.set(ws.user.id, { text: normText, at: now });

        storedRecord = {
          id: crypto.randomUUID(),
          room: roomId,
          userId: ws.user.id,
          username: ws.user.username,
          color: ws.user.color,
          role: ws.user.role,
          ipHash: ws.ipHash,
          e2ee: false,
          enc: encryptText(check.text),
          replyTo,
          createdAt: now,
        };
      }

      if (roomMeta.e2ee) {
        chatLastMessage.set(ws.user.id, { text: "[e2ee]", at: now });
      }
      pushSlidingWindow(chatRateTracker, ws.user.id, 60 * 1000);

      if (!chatMessages[roomId]) chatMessages[roomId] = [];
      chatMessages[roomId].push(storedRecord);
      if (chatMessages[roomId].length > MAX_CHAT_HISTORY_PER_ROOM) {
        chatMessages[roomId] = chatMessages[roomId].slice(-MAX_CHAT_HISTORY_PER_ROOM);
      }
      persistChatMessages();

      const outMsg = decodeStoredChatMessage(storedRecord);
      broadcastToRoom(roomId, { type: "message:new", room: roomId, message: outMsg });
      if (ws.roomId !== roomId) {
        sendWs(ws, { type: "message:new", room: roomId, message: outMsg });
      }
    }
  });

  ws.on("close", () => {
    wsClients.delete(ws);
    broadcastAllPresence();
  });

  ws.on("error", () => {
    wsClients.delete(ws);
  });
});

const heartbeatTimer = setInterval(() => {
  for (const ws of wsClients) {
    if (!ws.isAlive) {
      wsClients.delete(ws);
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);
heartbeatTimer.unref?.();

/* ---------- API Router ---------- */
function toPublicComment(c, currentUser, isAdmin) {
  return {
    id: c.id,
    releaseKey: c.releaseKey,
    author: c.author,
    userId: c.userId || null,
    userColor: c.userColor || null,
    verified: Boolean(c.userId),
    text: c.text,
    createdAt: c.createdAt,
    canDelete: Boolean(isAdmin || (currentUser && c.userId && c.userId === currentUser.id)),
  };
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;
  const clientIp = getClientIp(req);
  const ipHash = hashIp(clientIp);

  // Enforce same-origin check on cookie-authenticated mutations
  if (
    (req.method === "POST" || req.method === "PUT" || req.method === "DELETE" || req.method === "PATCH") &&
    !verifyMutationCsrf(req)
  ) {
    sendJson(res, 403, { error: "Недопустимый источник запроса (Origin)." });
    return true;
  }

  /* ----- User Auth Routes ----- */
  if (pathname === "/api/auth/me" && req.method === "GET") {
    const auth = getAuthenticatedUser(req);
    sendJson(res, 200, {
      user: auth ? toPublicUser(auth.user) : null,
      isAdmin: isAdminAuthenticated(req),
    });
    return true;
  }

  if (pathname === "/api/auth/register" && req.method === "POST") {
    if (isIpBanned(ipHash, clientIp, moderationConfig.bannedIps)) {
      sendJson(res, 403, { error: "Регистрация с этого IP ограничена." });
      return true;
    }
    const regWin = checkSlidingWindow(registerAttempts, ipHash, 5, 60 * 60 * 1000);
    if (!regWin.allowed) {
      sendJson(res, 429, { error: `Слишком много регистраций с этого IP. Попробуй позже.` });
      return true;
    }

    let body;
    try {
      body = await readJsonBody(req, 4096);
    } catch (err) {
      sendJson(res, err.statusCode || 400, { error: "Некорректный запрос." });
      return true;
    }

    const nameCheck = sanitizeUsername(body.username);
    if (!nameCheck.ok) {
      sendJson(res, 400, { error: nameCheck.error });
      return true;
    }
    const textFilter = validateUserText(nameCheck.value, {
      minLen: 3,
      maxLen: 24,
      bannedWords: moderationConfig.bannedWords,
      blockLinks: true,
    });
    if (!textFilter.ok) {
      sendJson(res, 400, { error: "Никнейм не прошёл модерацию." });
      return true;
    }

    const password = typeof body.password === "string" ? body.password : "";
    if (password.length < 8 || password.length > 128) {
      sendJson(res, 400, { error: "Пароль должен быть от 8 до 128 символов." });
      return true;
    }

    let email = "";
    if (typeof body.email === "string" && body.email.trim()) {
      email = body.email.trim().toLowerCase();
      if (email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        sendJson(res, 400, { error: "Укажи корректный email или оставь поле пустым." });
        return true;
      }
      if (users.some((u) => u.email && u.email === email)) {
        sendJson(res, 409, { error: "Пользователь с таким email уже зарегистрирован." });
        return true;
      }
    }

    if (users.some((u) => u.username.toLowerCase() === nameCheck.value.toLowerCase())) {
      sendJson(res, 409, { error: "Этот никнейм уже занят." });
      return true;
    }

    const { salt, hashHex } = hashPassword(password);
    const newUser = {
      id: crypto.randomUUID(),
      username: nameCheck.value,
      email,
      salt,
      hashHex,
      color: USER_COLORS[Math.floor(Math.random() * USER_COLORS.length)],
      role: "user",
      ipHash,
      createdAt: Date.now(),
    };
    users.push(newUser);
    pushSlidingWindow(registerAttempts, ipHash, 60 * 60 * 1000);
    persistUsers();

    const token = issueUserSession(newUser.id);
    sendJson(
      res,
      201,
      { user: toPublicUser(newUser), token },
      { "Set-Cookie": buildUserSessionCookie(req, token, Math.floor(USER_SESSION_TTL_MS / 1000)) }
    );
    return true;
  }

  if (pathname === "/api/auth/login" && req.method === "POST") {
    if (isLoginRateLimited(ipHash)) {
      sendJson(res, 429, { error: "Слишком много попыток входа. Подожди минуту." });
      return true;
    }
    let body;
    try {
      body = await readJsonBody(req, 4096);
    } catch (err) {
      sendJson(res, err.statusCode || 400, { error: "Некорректный запрос." });
      return true;
    }
    const loginId = stripInvisible(String(body.username || body.login || "")).trim().toLowerCase();
    const password = typeof body.password === "string" ? body.password : "";
    if (!loginId || !password) {
      sendJson(res, 400, { error: "Введи никнейм (или email) и пароль." });
      return true;
    }
    const found = users.find(
      (u) => u.username.toLowerCase() === loginId || (u.email && u.email.toLowerCase() === loginId)
    );
    if (!found || !verifyPassword(password, found.salt, found.hashHex)) {
      recordLoginFailure(ipHash);
      sendJson(res, 401, { error: "Неверный никнейм или пароль." });
      return true;
    }
    clearLoginFailures(ipHash);
    const token = issueUserSession(found.id);
    sendJson(
      res,
      200,
      { user: toPublicUser(found), token },
      { "Set-Cookie": buildUserSessionCookie(req, token, Math.floor(USER_SESSION_TTL_MS / 1000)) }
    );
    return true;
  }

  if (pathname === "/api/auth/logout" && req.method === "POST") {
    const auth = getAuthenticatedUser(req);
    if (auth && auth.token) {
      const hash = sha256Hex(auth.token);
      userSessions = userSessions.filter((s) => s.tokenHash !== hash);
      persistSessions();
    }
    sendJson(res, 200, { ok: true }, { "Set-Cookie": clearUserSessionCookie(req) });
    return true;
  }

  /* ----- Release Comments Routes ----- */
  if (pathname === "/api/comments" && req.method === "GET") {
    if (url.searchParams.get("counts") === "1") {
      const counts = {};
      for (const c of comments) {
        counts[c.releaseKey] = (counts[c.releaseKey] || 0) + 1;
      }
      sendJson(res, 200, { counts });
      return true;
    }
    const releaseKey = String(url.searchParams.get("releaseKey") || "").trim();
    if (!releaseKey || releaseKey.length > 200) {
      sendJson(res, 400, { error: "Укажи releaseKey." });
      return true;
    }
    const auth = getAuthenticatedUser(req);
    const isAdmin = isAdminAuthenticated(req);
    const list = comments
      .filter((c) => c.releaseKey === releaseKey)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((c) => toPublicComment(c, auth?.user || null, isAdmin));
    sendJson(res, 200, { comments: list, count: list.length });
    return true;
  }

  if (pathname === "/api/comments" && req.method === "POST") {
    if (isIpBanned(ipHash, clientIp, moderationConfig.bannedIps)) {
      sendJson(res, 403, { error: "Оставлять комментарии с этого IP запрещено." });
      return true;
    }

    let body;
    try {
      body = await readJsonBody(req, 8192);
    } catch (err) {
      sendJson(res, err.statusCode || 400, { error: "Некорректный запрос." });
      return true;
    }

    const releaseKey = stripInvisible(String(body.releaseKey || "")).trim();
    if (!releaseKey || releaseKey.length > 200) {
      sendJson(res, 400, { error: "Некорректный идентификатор карточки." });
      return true;
    }

    // Per-IP anti-spam limits: 15s cooldown, 10/hour, 30/day
    const hourCheck = checkSlidingWindow(commentIpHistory, ipHash, 10, 60 * 60 * 1000);
    if (!hourCheck.allowed) {
      sendJson(res, 429, { error: `Лимит комментариев с твоего IP (10 в час). Подожди ${hourCheck.retryAfterSec} сек.` });
      return true;
    }
    const recentList = commentIpHistory.get(ipHash) || [];
    const lastTs = recentList[recentList.length - 1] || 0;
    if (Date.now() - lastTs < 15 * 1000) {
      const wait = Math.ceil((15 * 1000 - (Date.now() - lastTs)) / 1000);
      sendJson(res, 429, { error: `Подожди ${wait} сек. перед следующим комментарием.` });
      return true;
    }

    const auth = getAuthenticatedUser(req);
    let authorName;
    let userId = null;
    let userColor = null;

    if (auth && auth.user) {
      authorName = auth.user.username;
      userId = auth.user.id;
      userColor = auth.user.color;
    } else {
      const guestCheck = validateUserText(body.author || "", {
        minLen: 2,
        maxLen: 24,
        bannedWords: moderationConfig.bannedWords,
        blockLinks: true,
      });
      if (!guestCheck.ok) {
        sendJson(res, 400, { error: `Имя: ${guestCheck.error}` });
        return true;
      }
      authorName = guestCheck.text;
    }

    const textCheck = validateUserText(body.text || "", {
      minLen: 2,
      maxLen: 400,
      bannedWords: moderationConfig.bannedWords,
      blockLinks: moderationConfig.blockLinks,
    });
    if (!textCheck.ok) {
      sendJson(res, 400, { error: textCheck.error });
      return true;
    }

    const dupKey = `${ipHash}:${releaseKey}`;
    const lastDup = commentRecentText.get(dupKey);
    const norm = textCheck.text.toLowerCase();
    if (lastDup && lastDup.norm === norm && Date.now() - lastDup.at < 10 * 60 * 1000) {
      sendJson(res, 429, { error: "Повтор одного и того же комментария заблокирован." });
      return true;
    }

    const record = {
      id: crypto.randomUUID(),
      releaseKey,
      author: authorName,
      userId,
      userColor,
      text: textCheck.text,
      ipHash,
      createdAt: Date.now(),
    };

    comments.push(record);
    // Keep at most MAX_COMMENTS_PER_RELEASE per release
    const forRelease = comments.filter((c) => c.releaseKey === releaseKey);
    if (forRelease.length > MAX_COMMENTS_PER_RELEASE) {
      const dropIds = new Set(forRelease.slice(0, forRelease.length - MAX_COMMENTS_PER_RELEASE).map((c) => c.id));
      comments = comments.filter((c) => !dropIds.has(c.id));
    }

    try {
      persistComments();
    } catch (err) {
      sendJson(res, 500, { error: describeWriteError(err, "комментариев") });
      return true;
    }

    pushSlidingWindow(commentIpHistory, ipHash, 60 * 60 * 1000);
    commentRecentText.set(dupKey, { norm, at: Date.now() });

    sendJson(res, 201, { comment: toPublicComment(record, auth?.user || null, isAdminAuthenticated(req)) });
    return true;
  }

  if (pathname.startsWith("/api/comments/") && req.method === "DELETE") {
    const id = decodeURIComponent(pathname.slice("/api/comments/".length)).trim();
    const idx = comments.findIndex((c) => c.id === id);
    if (idx === -1) {
      sendJson(res, 404, { error: "Комментарий не найден." });
      return true;
    }
    const auth = getAuthenticatedUser(req);
    const isAdmin = isAdminAuthenticated(req);
    const target = comments[idx];
    if (!isAdmin && !(auth && target.userId && target.userId === auth.user.id)) {
      sendJson(res, 403, { error: "Нет прав на удаление этого комментария." });
      return true;
    }
    comments.splice(idx, 1);
    try {
      persistComments();
    } catch (err) {
      sendJson(res, 500, { error: describeWriteError(err, "комментариев") });
      return true;
    }
    sendJson(res, 200, { ok: true, id });
    return true;
  }

  /* ----- Chat REST Routes ----- */
  if (pathname === "/api/chat/rooms" && req.method === "GET") {
    const rooms = CHAT_ROOMS.map((r) => ({
      ...r,
      onlineCount: getPresenceSnapshot(r.id).totalConnections,
      messageCount: (chatMessages[r.id] || []).length,
    }));
    sendJson(res, 200, {
      rooms,
      totalOnline: getPresenceSnapshot(null).totalConnections,
      encryptedAtRest: true,
      keyPersistent: CHAT_KEY_PERSISTENT,
    });
    return true;
  }

  if (pathname === "/api/chat/history" && req.method === "GET") {
    const roomId = url.searchParams.get("room") || "general";
    if (!ROOM_IDS.has(roomId)) {
      sendJson(res, 404, { error: "Комната не найдена." });
      return true;
    }
    const before = Number(url.searchParams.get("before")) || null;
    const limit = Number(url.searchParams.get("limit")) || 50;
    const result = getRoomHistory(roomId, before, limit);
    sendJson(res, 200, { room: roomId, ...result });
    return true;
  }

  /* ----- Admin Routes ----- */
  if (pathname === "/api/admin/status" && req.method === "GET") {
    const catalogCheck = checkPathWritable(MUSIC_JSON_PATH);
    const coversCheck = checkPathWritable(path.join(COVERS_DIR, ".write-check"));
    sendJson(res, 200, {
      mode: "login",
      authenticated: isAdminAuthenticated(req),
      catalogWritable: catalogCheck.writable,
      catalogError: catalogCheck.error,
      coversWritable: coversCheck.writable,
      coversError: coversCheck.error,
    });
    return true;
  }

  if (pathname === "/api/admin/login" && req.method === "POST") {
    if (isLoginRateLimited(ipHash)) {
      sendJson(res, 429, { error: "Слишком много попыток. Подожди минуту." });
      return true;
    }
    let body;
    try {
      body = await readJsonBody(req, 4096);
    } catch (err) {
      sendJson(res, err.statusCode || 400, { error: "Некорректный запрос." });
      return true;
    }
    const password = typeof body.password === "string" ? body.password : "";
    const ok = verifyPassword(password, DEFAULT_ADMIN_HASH.salt, DEFAULT_ADMIN_HASH.hashHex);
    if (!ok) {
      recordLoginFailure(ipHash);
      sendJson(res, 401, { error: "Неверный пароль." });
      return true;
    }
    clearLoginFailures(ipHash);
    const token = issueAdminSessionToken();
    sendJson(res, 200, { token });
    return true;
  }

  if (pathname === "/api/admin/logout" && req.method === "POST") {
    const token = getBearerToken(req);
    if (token) adminSessions.delete(sha256Hex(token));
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (pathname === "/api/admin/moderation" && req.method === "GET") {
    if (!isAdminAuthenticated(req)) {
      sendJson(res, 401, { error: "Требуется вход." });
      return true;
    }
    sendJson(res, 200, {
      bannedWords: moderationConfig.bannedWords,
      bannedIps: moderationConfig.bannedIps,
      blockLinks: moderationConfig.blockLinks,
      stats: {
        users: users.length,
        comments: comments.length,
        chatMessages: Object.values(chatMessages).reduce((s, arr) => s + arr.length, 0),
        keyPersistent: CHAT_KEY_PERSISTENT,
      },
    });
    return true;
  }

  if (pathname === "/api/admin/moderation" && req.method === "PUT") {
    if (!isAdminAuthenticated(req)) {
      sendJson(res, 401, { error: "Требуется вход." });
      return true;
    }
    let body;
    try {
      body = await readJsonBody(req, 256 * 1024);
    } catch (err) {
      sendJson(res, err.statusCode || 400, { error: "Некорректный JSON." });
      return true;
    }
    const nextWords = Array.isArray(body.bannedWords)
      ? Array.from(new Set(body.bannedWords.map((w) => String(w || "").trim().toLowerCase()).filter(Boolean)))
      : moderationConfig.bannedWords;
    const nextIps = Array.isArray(body.bannedIps)
      ? Array.from(new Set(body.bannedIps.map((ip) => String(ip || "").trim().toLowerCase()).filter(Boolean)))
      : moderationConfig.bannedIps;
    const blockLinks = typeof body.blockLinks === "boolean" ? body.blockLinks : moderationConfig.blockLinks;

    moderationConfig = { bannedWords: nextWords, bannedIps: nextIps, blockLinks };
    try {
      persistModeration();
    } catch (err) {
      sendJson(res, 500, { error: describeWriteError(err, "настроек модерации") });
      return true;
    }
    sendJson(res, 200, { ok: true, ...moderationConfig });
    return true;
  }

  if (pathname === "/api/covers" && req.method === "GET") {
    if (!isAdminAuthenticated(req)) {
      sendJson(res, 401, { error: "Требуется вход." });
      return true;
    }
    try {
      if (!fs.existsSync(COVERS_DIR)) {
        sendJson(res, 200, { files: [] });
        return true;
      }
      const files = fs
        .readdirSync(COVERS_DIR, { withFileTypes: true })
        .filter((d) => d.isFile() && IMAGE_EXTS.has(path.extname(d.name).toLowerCase()))
        .map((d) => `/covers/${d.name}`)
        .sort((a, b) => a.localeCompare(b, "ru", { numeric: true }));
      sendJson(res, 200, { files });
    } catch (err) {
      console.error("[WSFLP] read covers failed:", err);
      sendJson(res, 500, { error: describeWriteError(err, "папки covers") });
    }
    return true;
  }

  if (pathname === "/api/covers" && req.method === "POST") {
    if (!isAdminAuthenticated(req)) {
      sendJson(res, 401, { error: "Требуется вход." });
      return true;
    }
    let body;
    try {
      body = await readJsonBody(req, Math.ceil(MAX_COVER_BYTES * 1.45));
    } catch (err) {
      sendJson(res, err.statusCode || 400, { error: "Файл слишком большой или повреждён (макс. 5 МБ)." });
      return true;
    }
    const dataBase64 = typeof body.dataBase64 === "string" ? body.dataBase64 : "";
    const buf = Buffer.from(dataBase64, "base64");
    if (!buf.length || buf.length > MAX_COVER_BYTES) {
      sendJson(res, 400, { error: "Размер файла должен быть от 1 байта до 5 МБ." });
      return true;
    }
    const detectedExt = detectImageExtension(buf);
    if (!detectedExt) {
      sendJson(res, 400, { error: "Поддерживаются только настоящие изображения WebP, JPG, PNG и GIF." });
      return true;
    }
    const base = sanitizeCoverBasename(body.filename);
    let safeName = `${base}${detectedExt}`;
    try {
      fs.mkdirSync(COVERS_DIR, { recursive: true });
      let resolved = path.resolve(COVERS_DIR, safeName);
      if (!resolved.startsWith(COVERS_DIR + path.sep)) {
        sendJson(res, 400, { error: "Недопустимое имя файла." });
        return true;
      }
      if (body.overwrite !== true && fs.existsSync(resolved)) {
        safeName = `${base}-${Date.now().toString(36)}${detectedExt}`;
        resolved = path.resolve(COVERS_DIR, safeName);
      }
      writeFileAtomic(resolved, buf);
      sendJson(res, 200, { cover: `/covers/${safeName}`, filename: safeName });
    } catch (err) {
      console.error("[WSFLP] save cover failed:", err);
      sendJson(res, 500, { error: describeWriteError(err, "обложки"), code: err?.code || "UNKNOWN" });
    }
    return true;
  }

  if (pathname === "/api/catalog" && req.method === "GET") {
    try {
      const content = fs.readFileSync(MUSIC_JSON_PATH, "utf8");
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(content);
    } catch (err) {
      console.error("[WSFLP] read music.json failed:", err);
      sendJson(res, 500, { error: "Не удалось прочитать music.json.", code: err?.code || "UNKNOWN" });
    }
    return true;
  }

  if (pathname === "/api/catalog" && req.method === "PUT") {
    if (!isAdminAuthenticated(req)) {
      sendJson(res, 401, { error: "Требуется вход." });
      return true;
    }
    let body;
    try {
      body = await readJsonBody(req, MAX_CATALOG_BYTES);
    } catch (err) {
      sendJson(res, err.statusCode || 400, { error: "Некорректный JSON или превышен лимит 2 МБ." });
      return true;
    }
    const result = validateAndSanitizeCatalog(body);
    if (result.error) {
      sendJson(res, 400, { error: result.error });
      return true;
    }
    try {
      writeFileAtomic(MUSIC_JSON_PATH, JSON.stringify(result.data, null, 2) + "\n");
      sendJson(res, 200, { ok: true, artists: result.data.length });
    } catch (err) {
      console.error("[WSFLP] save music.json failed:", {
        path: MUSIC_JSON_PATH,
        code: err?.code,
        message: err?.message,
      });
      sendJson(res, 500, {
        error: describeWriteError(err, "music.json"),
        code: err?.code || "UNKNOWN",
      });
    }
    return true;
  }

  sendJson(res, 404, { error: "API route not found" });
  return true;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;

  if (pathname.startsWith("/api/")) {
    await handleApi(req, res, url);
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end("Method Not Allowed");
    return;
  }

  const redirects = new Set(["/gallery", "/sixseven", "/addtracks", "/telegram", "/donate", "/chat"]);
  if (redirects.has(pathname)) {
    res.writeHead(301, { Location: `${pathname}/${url.search}` });
    res.end();
    return;
  }

  const candidate = safeResolve(pathname);
  if (!candidate) {
    sendNotFound(res);
    return;
  }

  let stat = null;
  try {
    stat = fs.statSync(candidate);
  } catch {
    stat = null;
  }

  if (stat && stat.isDirectory()) {
    const indexPath = path.join(candidate, "index.html");
    if (fs.existsSync(indexPath) && fs.statSync(indexPath).isFile()) {
      serveFile(req, res, indexPath);
      return;
    }
    sendNotFound(res);
    return;
  }

  if (stat && stat.isFile()) {
    const forceNoCache = pathname === "/data/music.json";
    serveFile(req, res, candidate, forceNoCache);
    return;
  }

  if (pathname.startsWith("/catalog/")) {
    const indexPath = path.join(PUBLIC_DIR, "index.html");
    if (fs.existsSync(indexPath)) {
      serveFile(req, res, indexPath);
      return;
    }
  }

  sendNotFound(res);
});

server.on("upgrade", (req, socket, head) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (url.pathname !== "/ws/chat") {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }
    if (!isSameOriginRequest(req)) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  } catch {
    socket.destroy();
  }
});

server.listen(PORT, HOST, () => {
  const catWritable = checkPathWritable(MUSIC_JSON_PATH);
  console.log(`WSFLP server listening on http://${HOST}:${PORT} (WebSocket: /ws/chat)`);
  console.log(`music.json writable: ${catWritable.writable ? "yes" : `NO — ${catWritable.error}`}`);
});
