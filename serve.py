#!/usr/bin/env python3
"""Локальный статический сервер WSFLP с API редактора /addtracks (без PHP)."""

from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
import base64
import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import sys
import tempfile
import time
import webbrowser

ROOT = Path(__file__).resolve().parent
PUBLIC_DIR = ROOT / "public"
DATA_DIR = PUBLIC_DIR / "data"
MUSIC_JSON_PATH = DATA_DIR / "music.json"
COVERS_DIR = PUBLIC_DIR / "covers"
HOST = "127.0.0.1"
PORT = 8000

MAX_CATALOG_BYTES = 2 * 1024 * 1024
MAX_COVER_BYTES = 5 * 1024 * 1024
SESSION_TTL_SEC = 12 * 60 * 60

mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("application/json; charset=utf-8", ".json")

ALLOWED_IMAGE_EXTS = {".webp", ".jpg", ".jpeg", ".png", ".gif"}
MEDIA_EXTS = {".webp", ".jpg", ".jpeg", ".png", ".gif", ".mp3", ".wav"}
STATIC_ASSET_EXTS = {".css", ".js"}

DEFAULT_ADMIN_HASH = {
    "salt": "f69cc7129bb4ac0cbaa7c343cf85a46b",
    "hash": "f0507a8262d4fce8683055c55a5bea90dcce78e1d43db800b7a99fd486f8f57961685a76bee283566487e612276886ea746aff85d19522e63341d1ddfe7cc6b2",
}
LOGIN_WINDOW_SEC = 60
LOGIN_MAX_FAILS = 8
_login_attempts: dict[str, tuple[int, float]] = {}
_sessions: dict[str, float] = {}


def _hash_password(password: str, salt_hex: str | None = None) -> dict[str, str]:
    salt = salt_hex or secrets.token_hex(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=16384,
        r=8,
        p=1,
        dklen=64,
    ).hex()
    return {"salt": salt, "hash": digest}


def _verify_password(password: str) -> bool:
    check = _hash_password(password, DEFAULT_ADMIN_HASH["salt"])
    return hmac.compare_digest(check["hash"], DEFAULT_ADMIN_HASH["hash"])


def _is_rate_limited(key: str) -> bool:
    entry = _login_attempts.get(key)
    if not entry:
        return False
    count, reset_at = entry
    if reset_at <= time.time():
        _login_attempts.pop(key, None)
        return False
    return count >= LOGIN_MAX_FAILS


def _record_login_fail(key: str) -> None:
    now = time.time()
    entry = _login_attempts.get(key)
    if not entry or entry[1] <= now:
        _login_attempts[key] = (1, now + LOGIN_WINDOW_SEC)
    else:
        _login_attempts[key] = (entry[0] + 1, entry[1])


def _clear_login_fail(key: str) -> None:
    _login_attempts.pop(key, None)


def _issue_token() -> str:
    now = time.time()
    expired = [k for k, exp in _sessions.items() if exp <= now]
    for k in expired:
        _sessions.pop(k, None)
    token = secrets.token_hex(32)
    _sessions[token] = now + SESSION_TTL_SEC
    return token


def _bearer_token(headers) -> str | None:
    auth = headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        return None
    return auth[7:].strip() or None


def _is_authenticated(headers) -> bool:
    token = _bearer_token(headers)
    if not token:
        return False
    exp = _sessions.get(token)
    if not exp or exp <= time.time():
        _sessions.pop(token, None)
        return False
    return True


def _is_valid_url_or_empty(value) -> bool:
    if not isinstance(value, str):
        return False
    trimmed = value.strip()
    if not trimmed:
        return True
    parts = urlsplit(trimmed)
    return parts.scheme in {"http", "https"} and bool(parts.netloc)


def _is_valid_cover_or_empty(value) -> bool:
    if not isinstance(value, str):
        return False
    trimmed = value.strip()
    if not trimmed:
        return True
    if trimmed.startswith("/covers/"):
        raw_name = trimmed[len("/covers/"):]
        if not raw_name or ".." in raw_name or "\\" in raw_name or "\x00" in raw_name:
            return False
        resolved = (COVERS_DIR / raw_name).resolve()
        try:
            return resolved.is_relative_to(COVERS_DIR.resolve())
        except AttributeError:
            return str(resolved).startswith(str(COVERS_DIR.resolve()) + os.sep)
    return _is_valid_url_or_empty(trimmed)


def _validate_catalog(raw):
    if not isinstance(raw, list):
        return None, "Корневой формат каталога должен быть массивом артистов."
    clean = []
    for i, entry in enumerate(raw):
        if not isinstance(entry, dict):
            return None, f"Элемент #{i + 1} не является объектом артиста."
        artist = entry.get("artist", "")
        if not isinstance(artist, str) or not artist.strip():
            return None, f"У артиста #{i + 1} не указано имя."
        artist = artist.strip()
        tracks = entry.get("tracks", [])
        if not isinstance(tracks, list):
            tracks = []
        clean_tracks = []
        for j, rel in enumerate(tracks):
            if not isinstance(rel, dict):
                return None, f"Карточка #{j + 1} у «{artist}» имеет неверный формат."
            title = rel.get("title", "")
            if not isinstance(title, str) or not title.strip():
                return None, f"У одной из карточек артиста «{artist}» пустое название."
            title = title.strip()
            cover = rel.get("cover", "")
            yandex = rel.get("yandex", "")
            spotify = rel.get("spotify", "")
            if not _is_valid_cover_or_empty(cover):
                return None, f"Некорректный путь обложки у «{title}»."
            if not _is_valid_url_or_empty(yandex) or not _is_valid_url_or_empty(spotify):
                return None, f"Ссылки у «{title}» должны начинаться с http:// или https://."
            rel_obj = {
                "title": title,
                "cover": cover.strip(),
                "spotify": spotify.strip(),
                "yandex": yandex.strip(),
                "songs": [],
            }
            card_title = rel.get("cardTitle", "")
            if isinstance(card_title, str) and card_title.strip():
                rel_obj["cardTitle"] = card_title.strip()
            card_subtitle = rel.get("cardSubtitle", "")
            if isinstance(card_subtitle, str) and card_subtitle.strip():
                rel_obj["cardSubtitle"] = card_subtitle.strip()

            songs = rel.get("songs", [])
            if not isinstance(songs, list):
                songs = []
            for k, song in enumerate(songs):
                if not isinstance(song, dict):
                    return None, f"Трек #{k + 1} в «{title}» имеет неверный формат."
                s_title = song.get("title", "")
                if not isinstance(s_title, str) or not s_title.strip():
                    return None, f"У трека #{k + 1} в релизе «{title}» пустое название."
                s_yandex = song.get("yandex", "")
                s_spotify = song.get("spotify", "")
                if not _is_valid_url_or_empty(s_yandex) or not _is_valid_url_or_empty(s_spotify):
                    return None, f"Ссылки у трека «{s_title.strip()}» должны начинаться с http:// или https://."
                rel_obj["songs"].append({
                    "title": s_title.strip(),
                    "yandex": s_yandex.strip(),
                    "spotify": s_spotify.strip(),
                })
            clean_tracks.append(rel_obj)
        clean.append({"artist": artist, "tracks": clean_tracks})
    return clean, None


def _detect_image_ext(data: bytes) -> str | None:
    if len(data) < 12:
        return None
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    if data[:4] == b"\x89PNG":
        return ".png"
    if data[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if data[:4] == b"GIF8":
        return ".gif"
    return None


def _sanitize_cover_base(filename: str) -> str:
    stem = Path(str(filename or "cover")).stem.lower()
    cleaned = re.sub(r"[^a-z0-9_-]+", "-", stem).strip("-")[:64]
    return cleaned or f"cover-{int(time.time())}"


def _write_atomic(target: Path, data: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(target.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp_name, target)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def refresh_gallery_manifest() -> None:
    gallery_dir = PUBLIC_DIR / "cat-gallery"
    if not gallery_dir.exists():
        return
    files = sorted(
        [
            p.name
            for p in gallery_dir.iterdir()
            if p.is_file() and p.suffix.lower() in ALLOWED_IMAGE_EXTS
        ],
        key=lambda name: [int(part) if part.isdigit() else part.lower() for part in re.split(r"(\d+)", name)],
    )
    if files:
        manifest_path = gallery_dir / "manifest.json"
        manifest_path.write_text(json.dumps(files, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"Котогалерея: найдено фото — {len(files)}")


try:
    refresh_gallery_manifest()
except Exception as exc:
    print(f"Предупреждение при обновлении галереи: {exc}")


class WsflpHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        self._last_status = 200
        self._force_no_store = False
        super().__init__(*args, directory=str(PUBLIC_DIR), **kwargs)

    def send_response(self, code, message=None):
        self._last_status = code
        super().send_response(code, message)

    def _send_json(self, status: int, payload) -> None:
        self._force_no_store = True
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self, max_bytes: int):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ValueError("Некорректный Content-Length")
        if length < 0 or length > max_bytes:
            raise OverflowError("Слишком большой запрос")
        raw = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        parsed = urlsplit(self.path)
        path = parsed.path

        if path == "/api/admin/status":
            self._send_json(200, {
                "mode": "login",
                "authenticated": _is_authenticated(self.headers),
                "coversWritable": True,
            })
            return

        if path == "/api/covers":
            if not _is_authenticated(self.headers):
                self._send_json(401, {"error": "Требуется вход."})
                return
            files = []
            if COVERS_DIR.exists():
                files = sorted(
                    [f"/covers/{p.name}" for p in COVERS_DIR.iterdir() if p.is_file() and p.suffix.lower() in ALLOWED_IMAGE_EXTS],
                    key=lambda name: [int(part) if part.isdigit() else part.lower() for part in re.split(r"(\d+)", name)],
                )
            self._send_json(200, {"files": files})
            return

        if path == "/api/catalog":
            try:
                content = MUSIC_JSON_PATH.read_bytes()
                self._force_no_store = True
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(content)))
                self.end_headers()
                self.wfile.write(content)
            except OSError:
                self._send_json(500, {"error": "Не удалось прочитать music.json."})
            return

        if path == "/gallery":
            self.send_response(301)
            self.send_header("Location", "/gallery/")
            self.end_headers()
            return

        if path == "/sixseven":
            self.send_response(301)
            self.send_header("Location", "/sixseven/")
            self.end_headers()
            return

        if path == "/addtracks":
            self.send_response(301)
            self.send_header("Location", "/addtracks/")
            self.end_headers()
            return

        if path == "/telegram":
            self.send_response(301)
            self.send_header("Location", "/telegram/")
            self.end_headers()
            return

        if path == "/donate":
            self.send_response(301)
            self.send_header("Location", "/donate/")
            self.end_headers()
            return

        if path == "/data/music.json":
            self._force_no_store = True

        target = (PUBLIC_DIR / path.lstrip("/")).resolve()
        try:
            in_public = target.is_relative_to(PUBLIC_DIR.resolve())
        except AttributeError:
            in_public = str(target).startswith(str(PUBLIC_DIR.resolve()))

        if path.startswith("/catalog/") and (not in_public or not target.is_file()):
            self.path = "/index.html"

        return super().do_GET()

    def do_POST(self):
        path = urlsplit(self.path).path

        if path == "/api/admin/login":
            client_key = self.client_address[0] if self.client_address else "local"
            if _is_rate_limited(client_key):
                self._send_json(429, {"error": "Слишком много попыток. Подожди минуту."})
                return
            try:
                body = self._read_json(4096)
            except (ValueError, OverflowError, UnicodeDecodeError, json.JSONDecodeError):
                self._send_json(400, {"error": "Некорректный запрос."})
                return
            password = body.get("password", "") if isinstance(body, dict) else ""
            if not isinstance(password, str) or not _verify_password(password):
                _record_login_fail(client_key)
                self._send_json(401, {"error": "Неверный пароль."})
                return
            _clear_login_fail(client_key)
            self._send_json(200, {"token": _issue_token()})
            return

        if path == "/api/admin/logout":
            token = _bearer_token(self.headers)
            if token:
                _sessions.pop(token, None)
            self._send_json(200, {"ok": True})
            return

        if path == "/api/covers":
            if not _is_authenticated(self.headers):
                self._send_json(401, {"error": "Требуется вход."})
                return
            try:
                body = self._read_json(int(MAX_COVER_BYTES * 1.45))
            except OverflowError:
                self._send_json(413, {"error": "Файл слишком большой (макс. 5 МБ)."})
                return
            except (ValueError, UnicodeDecodeError, json.JSONDecodeError):
                self._send_json(400, {"error": "Некорректные данные файла."})
                return
            data_b64 = body.get("dataBase64", "") if isinstance(body, dict) else ""
            if not isinstance(data_b64, str):
                self._send_json(400, {"error": "Некорректные данные файла."})
                return
            try:
                raw_bytes = base64.b64decode(data_b64, validate=True)
            except Exception:
                self._send_json(400, {"error": "Ошибка декодирования файла."})
                return
            if not raw_bytes or len(raw_bytes) > MAX_COVER_BYTES:
                self._send_json(400, {"error": "Размер файла должен быть от 1 байта до 5 МБ."})
                return
            ext = _detect_image_ext(raw_bytes)
            if not ext:
                self._send_json(400, {"error": "Поддерживаются только настоящие изображения WebP, JPG, PNG и GIF."})
                return
            base = _sanitize_cover_base(body.get("filename", "cover"))
            safe_name = f"{base}{ext}"
            COVERS_DIR.mkdir(parents=True, exist_ok=True)
            target = (COVERS_DIR / safe_name).resolve()
            if not str(target).startswith(str(COVERS_DIR.resolve()) + os.sep):
                self._send_json(400, {"error": "Недопустимое имя файла."})
                return
            if body.get("overwrite") is not True and target.exists():
                safe_name = f"{base}-{int(time.time())}{ext}"
                target = (COVERS_DIR / safe_name).resolve()
            _write_atomic(target, raw_bytes)
            self._send_json(200, {"cover": f"/covers/{safe_name}", "filename": safe_name})
            return

        self._send_json(404, {"error": "API route not found"})

    def do_PUT(self):
        path = urlsplit(self.path).path
        if path != "/api/catalog":
            self._send_json(404, {"error": "API route not found"})
            return
        if not _is_authenticated(self.headers):
            self._send_json(401, {"error": "Требуется вход."})
            return
        try:
            body = self._read_json(MAX_CATALOG_BYTES)
        except OverflowError:
            self._send_json(413, {"error": "Превышен лимит 2 МБ."})
            return
        except (ValueError, UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(400, {"error": "Некорректный JSON."})
            return
        clean, err = _validate_catalog(body)
        if err:
            self._send_json(400, {"error": err})
            return
        try:
            payload = (json.dumps(clean, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
            _write_atomic(MUSIC_JSON_PATH, payload)
            self._send_json(200, {"ok": True, "artists": len(clean)})
        except OSError:
            self._send_json(500, {"error": "Не удалось сохранить music.json."})

    def end_headers(self):
        req_path = urlsplit(self.path).path.lower()
        ext = Path(req_path).suffix

        self.send_header("X-Content-Type-Options", "nosniff")
        if self._force_no_store or self._last_status >= 400:
            self.send_header("Cache-Control", "no-store")
        elif ext in MEDIA_EXTS:
            self.send_header("Cache-Control", "public, max-age=2592000, immutable")
        elif ext in STATIC_ASSET_EXTS:
            self.send_header("Cache-Control", "public, max-age=604800")
        elif ext == ".json":
            self.send_header("Cache-Control", "public, max-age=300")
        else:
            self.send_header("Cache-Control", "no-cache")

        super().end_headers()


if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, PORT), WsflpHandler)
    url = f"http://{HOST}:{PORT}"
    cat_exists = (PUBLIC_DIR / "cat.webp").is_file()
    print(f"WSFLP запущен: {url}")
    print(f"Папка сайта: {PUBLIC_DIR}")
    print(f"cat.webp найден: {'да' if cat_exists else 'нет'}")
    print("Нажми Ctrl+C, чтобы остановить.")
    if "--open" in sys.argv:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nСервер остановлен.")
        server.server_close()
