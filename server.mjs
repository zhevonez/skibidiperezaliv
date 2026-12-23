import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "public");
const DATA_DIR = path.join(PUBLIC_DIR, "data");
const MUSIC_JSON_PATH = path.join(DATA_DIR, "music.json");
const COVERS_DIR = path.join(PUBLIC_DIR, "covers");
const HOST = "0.0.0.0";
const PORT = Number(process.env.PORT) || 3000;

const MAX_CATALOG_BYTES = 2 * 1024 * 1024;
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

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
const loginAttempts = new Map(); // ip -> { count: number, resetAt: number }
const sessions = new Map(); // token -> expiresAt

function getClientKey(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.trim()) {
    return fwd.split(",")[0].trim();
  }
  return req.socket?.remoteAddress || "local";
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

function verifyPasswordHash(password, record) {
  if (!record) return false;
  const candidate = crypto.scryptSync(password, record.salt, 64, { N: 16384, r: 8, p: 1 });
  const stored = Buffer.from(record.hashHex, "hex");
  if (candidate.length !== stored.length) return false;
  return crypto.timingSafeEqual(candidate, stored);
}

function issueSessionToken() {
  const now = Date.now();
  for (const [token, exp] of sessions.entries()) {
    if (exp <= now) sessions.delete(token);
  }
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, now + SESSION_TTL_MS);
  return token;
}

function getBearerToken(req) {
  const auth = req.headers.authorization || "";
  if (!auth.startsWith("Bearer ")) return null;
  return auth.slice(7).trim() || null;
}

function isAuthenticated(req) {
  const token = getBearerToken(req);
  if (!token) return false;
  const exp = sessions.get(token);
  if (!exp) return false;
  if (exp <= Date.now()) {
    sessions.delete(token);
    return false;
  }
  return true;
}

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

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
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
        resolve(JSON.parse(text));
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
  // WebP: RIFF....WEBP
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return ".webp";
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return ".png";
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return ".jpg";
  }
  // GIF: GIF8
  const head = buf.subarray(0, 4).toString("ascii");
  if (head === "GIF8") {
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

function writeFileAtomic(targetPath, content) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, content);
  fs.renameSync(tmpPath, targetPath);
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

async function handleApi(req, res, pathname) {
  if (pathname === "/api/admin/status" && req.method === "GET") {
    sendJson(res, 200, {
      mode: "login",
      authenticated: isAuthenticated(req),
      coversWritable: true,
    });
    return true;
  }

  if (pathname === "/api/admin/login" && req.method === "POST") {
    const clientKey = getClientKey(req);
    if (isLoginRateLimited(clientKey)) {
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
    const ok = verifyPasswordHash(password, DEFAULT_ADMIN_HASH);
    if (!ok) {
      recordLoginFailure(clientKey);
      sendJson(res, 401, { error: "Неверный пароль." });
      return true;
    }
    clearLoginFailures(clientKey);
    const token = issueSessionToken();
    sendJson(res, 200, { token });
    return true;
  }

  if (pathname === "/api/admin/logout" && req.method === "POST") {
    const token = getBearerToken(req);
    if (token) sessions.delete(token);
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (pathname === "/api/covers" && req.method === "GET") {
    if (!isAuthenticated(req)) {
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
    } catch {
      sendJson(res, 500, { error: "Не удалось прочитать папку covers." });
    }
    return true;
  }

  if (pathname === "/api/covers" && req.method === "POST") {
    if (!isAuthenticated(req)) {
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
    } catch {
      sendJson(res, 500, { error: "Не удалось прочитать music.json." });
    }
    return true;
  }

  if (pathname === "/api/catalog" && req.method === "PUT") {
    if (!isAuthenticated(req)) {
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
    } catch {
      sendJson(res, 500, { error: "Не удалось сохранить music.json." });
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
    await handleApi(req, res, pathname);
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

  if (pathname === "/gallery") {
    res.writeHead(301, { Location: "/gallery/" + url.search });
    res.end();
    return;
  }

  if (pathname === "/sixseven") {
    res.writeHead(301, { Location: "/sixseven/" + url.search });
    res.end();
    return;
  }

  if (pathname === "/addtracks") {
    res.writeHead(301, { Location: "/addtracks/" + url.search });
    res.end();
    return;
  }

  if (pathname === "/telegram") {
    res.writeHead(301, { Location: "/telegram/" + url.search });
    res.end();
    return;
  }

  if (pathname === "/donate") {
    res.writeHead(301, { Location: "/donate/" + url.search });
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

server.listen(PORT, HOST, () => {
  console.log(`WSFLP dev server listening on http://localhost:${PORT}`);
});
