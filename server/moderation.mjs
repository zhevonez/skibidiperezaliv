import crypto from "node:crypto";
import { IP_HASH_SECRET } from "./store.mjs";

export const DEFAULT_BANNED_WORDS = [
  // Russian profanity / severe abuse roots & slurs (normalized form)
  "хуй",
  "хуя",
  "хуе",
  "хуи",
  "хуё",
  "пизд",
  "ебать",
  "ебал",
  "ебан",
  "ебут",
  "ебёт",
  "ебл",
  "блят",
  "бляд",
  "сука",
  "суки",
  "сучк",
  "гандон",
  "гондон",
  "мудак",
  "мудил",
  "пидор",
  "пидар",
  "педик",
  "даун",
  "долбоеб",
  "долбоёб",
  "залуп",
  "шлюх",
  "уебан",
  "уебок",
  "уёбок",
  "мразь",
  "ниггер",
  "нигер",
  "хач",
  "чурк",
  // English severe slurs / spam terms
  "nigger",
  "nigga",
  "faggot",
  "kys",
  "casino",
  "stavka",
  "1xbet",
  "mostbet",
  "kraken",
  "hydra",
  "закладк",
  "мефедрон куп",
  "купить соль",
  "казино",
  "криптосигнал",
];

const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

const CONFUSABLES = {
  // Latin to Cyrillic-friendly / unified lowercase
  a: "а",
  b: "в",
  c: "с",
  e: "е",
  h: "н",
  k: "к",
  m: "м",
  o: "о",
  p: "р",
  t: "т",
  x: "х",
  y: "у",
  ё: "е",
  й: "и",
  // Leetspeak
  "0": "о",
  "3": "з",
  "4": "ч",
  "@": "а",
  "$": "с",
  "1": "и",
  "!": "и",
  "6": "б",
  "8": "в",
};

const TLD_LIST =
  "com|ru|net|org|me|gg|io|ly|cc|xyz|info|biz|tv|ua|kz|by|dev|app|site|online|shop|club|top|su|rf|рф|бел|укр|to|in|co|ai|fm|be|uk|de|fr|cn|jp|edu|gov|link|click|tk|ml|ga|cf|gq|pro|vip|fun|space|store|tech|cloud|wiki|news|blog|live|lol|wtf|porn|xxx|sex|gl|im|is|ws|pw|la|ac|sh";

const URL_SCHEME_RE = /(?:https?|ftp|tg|mailto|javascript|data|vbscript)\s*:/i;
const WWW_RE = /\bwww\s*[.,]\s*[a-zа-я0-9-]+/i;
const DEFANGED_LINK_RE = new RegExp(
  `[a-z0-9][a-z0-9-]{1,61}\\s*(?:\\(\\s*\\.\\s*\\)|\\[\\s*\\.\\s*\\]|\\(\\s*dot\\s*\\)|\\[\\s*dot\\s*\\]|\\sточка\\s|\\sdot\\s|\\.)\\s*(?:${TLD_LIST})(?:\\b|/|\\?|:|$)`,
  "i"
);
const SHORT_INVITE_RE = /\b(?:t\.me|telegram\.me|telegram\.dog|vk\.com|vk\.cc|youtu\.be|discord\.gg|bit\.ly|clck\.ru|tinyurl\.com|goo\.gl|cutt\.ly|wa\.me|ok\.ru)\b/i;
const IPV4_RE = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?::\d{1,5})?\b/;
const BARE_DOMAIN_RE = new RegExp(
  `(?:^|[\\s(\\[{"'<,;])([a-zа-я0-9](?:[a-zа-я0-9-]{0,61}[a-zа-я0-9])?\\.(?:${TLD_LIST}))(?:[\\s)\\]}"'>,;:/?#]|$)`,
  "i"
);

export function stripInvisible(text) {
  return String(text || "").replace(ZERO_WIDTH_RE, "");
}

export function isValidIp(value) {
  if (typeof value !== "string") return false;
  const s = value.trim();
  if (!s) return false;
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(s)) {
    return s.split(".").every((part) => Number(part) >= 0 && Number(part) <= 255);
  }
  return /^[0-9a-fA-F:]+$/.test(s) && s.includes(":");
}

function isLoopbackIp(ip) {
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

export function getClientIp(req) {
  const socketIp = String(req.socket?.remoteAddress || "").replace(/^::ffff:/, "");
  const trustProxyEnv = String(process.env.TRUST_PROXY || "").trim().toLowerCase();
  const shouldTrustProxy =
    trustProxyEnv === "1" ||
    trustProxyEnv === "true" ||
    trustProxyEnv === "yes" ||
    isLoopbackIp(req.socket?.remoteAddress || "") ||
    isLoopbackIp(socketIp);

  if (shouldTrustProxy) {
    const cf = req.headers["cf-connecting-ip"];
    if (typeof cf === "string" && isValidIp(cf.trim())) {
      return cf.trim().replace(/^::ffff:/, "");
    }
    const realIp = req.headers["x-real-ip"];
    if (typeof realIp === "string" && isValidIp(realIp.trim())) {
      return realIp.trim().replace(/^::ffff:/, "");
    }
    const fwd = req.headers["x-forwarded-for"];
    if (typeof fwd === "string" && fwd.trim()) {
      const first = fwd.split(",")[0].trim().replace(/^::ffff:/, "");
      if (isValidIp(first)) return first;
    }
  }
  return socketIp || "local";
}

export function hashIp(ip) {
  const normalized = String(ip || "local").trim().toLowerCase().replace(/^::ffff:/, "");
  return crypto.createHmac("sha256", IP_HASH_SECRET).update(normalized, "utf8").digest("hex").slice(0, 32);
}

export function normalizeForWordFilter(input) {
  const lower = stripInvisible(input).toLowerCase();
  let mapped = "";
  for (const ch of lower) {
    mapped += Object.prototype.hasOwnProperty.call(CONFUSABLES, ch) ? CONFUSABLES[ch] : ch;
  }
  const tokens = mapped.replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  const collapsed = tokens.replace(/(.)\1{2,}/gu, "$1");
  const squashed = mapped.replace(/[^\p{L}\p{N}]/gu, "").replace(/(.)\1{2,}/gu, "$1");
  return { tokens, collapsed, squashed };
}

export function containsLink(text) {
  const cleaned = stripInvisible(text);
  if (!cleaned) return false;
  if (URL_SCHEME_RE.test(cleaned)) return true;
  if (WWW_RE.test(cleaned)) return true;
  if (SHORT_INVITE_RE.test(cleaned)) return true;
  if (IPV4_RE.test(cleaned)) return true;
  if (BARE_DOMAIN_RE.test(cleaned)) return true;
  if (DEFANGED_LINK_RE.test(cleaned)) return true;
  return false;
}

export function findBannedWord(text, wordList) {
  const words = Array.isArray(wordList) ? wordList : DEFAULT_BANNED_WORDS;
  if (!words.length) return null;

  const { tokens, collapsed, squashed } = normalizeForWordFilter(text);
  const rawTokenSet = tokens.split(" ").filter(Boolean);
  const collapsedTokens = collapsed.split(" ").filter(Boolean);

  for (const rawWord of words) {
    const w = String(rawWord || "").trim();
    if (!w) continue;
    const norm = normalizeForWordFilter(w);
    const target = norm.squashed;
    if (!target) continue;

    // Multi-word phrase check
    if (norm.collapsed.includes(" ")) {
      if (collapsed.includes(norm.collapsed)) return w;
      continue;
    }

    // Short terms (<= 4 chars) require exact token match to avoid false positives
    if (target.length <= 4) {
      if (rawTokenSet.includes(target) || collapsedTokens.includes(target)) return w;
      continue;
    }

    // Longer terms check token contains or squashed evasion (like "п.и.з.д.а")
    if (collapsedTokens.some((tok) => tok.includes(target))) return w;
    if (squashed.includes(target)) return w;
  }
  return null;
}

export function validateUserText(text, { minLen = 1, maxLen = 500, bannedWords = DEFAULT_BANNED_WORDS, blockLinks = true } = {}) {
  const cleaned = stripInvisible(text).replace(/\r\n/g, "\n").trim();
  if (cleaned.length < minLen) {
    return { ok: false, error: minLen === 1 ? "Текст не может быть пустым." : `Минимум ${minLen} символа(ов).` };
  }
  if (cleaned.length > maxLen) {
    return { ok: false, error: `Слишком длинное сообщение (макс. ${maxLen} символов).` };
  }
  if (blockLinks && containsLink(cleaned)) {
    return { ok: false, error: "Ссылки и домены в сообщениях запрещены." };
  }
  const hit = findBannedWord(cleaned, bannedWords);
  if (hit) {
    return { ok: false, error: "Сообщение не прошло фильтр запрещённых слов." };
  }
  return { ok: true, text: cleaned };
}

export function sanitizeUsername(raw) {
  const name = stripInvisible(String(raw || "")).trim();
  if (name.length < 3 || name.length > 24) {
    return { ok: false, error: "Никнейм должен быть от 3 до 24 символов." };
  }
  if (!/^[a-zA-Zа-яА-ЯёЁ0-9_-]+$/.test(name)) {
    return { ok: false, error: "В никнейме можно использовать только буквы, цифры, «_» и «-»." };
  }
  const reserved = new Set(["admin", "administrator", "root", "wsflp", "moderator", "mod", "system", "система", "админ", "модератор"]);
  if (reserved.has(name.toLowerCase())) {
    return { ok: false, error: "Этот никнейм зарезервирован." };
  }
  return { ok: true, value: name };
}

export function isIpBanned(ipHash, rawIp, bannedIps = []) {
  if (!Array.isArray(bannedIps) || bannedIps.length === 0) return false;
  const cleanRaw = String(rawIp || "").trim().toLowerCase().replace(/^::ffff:/, "");
  return bannedIps.some((entry) => {
    const val = String(entry || "").trim().toLowerCase();
    if (!val) return false;
    return val === ipHash || (cleanRaw && val === cleanRaw);
  });
}
