#!/usr/bin/env python3
"""Обновляет public/cat-gallery/manifest.json списком всех изображений в папке."""

from pathlib import Path
import json
import re

ALLOWED_EXTS = {".webp", ".jpg", ".jpeg", ".png", ".gif"}
ROOT = Path(__file__).resolve().parent
GALLERY_DIR = ROOT / "public" / "cat-gallery"
MANIFEST_PATH = GALLERY_DIR / "manifest.json"


def natural_key(name: str):
    return [int(part) if part.isdigit() else part.lower() for part in re.split(r"(\d+)", name)]


def update_manifest() -> list[str]:
    GALLERY_DIR.mkdir(parents=True, exist_ok=True)
    files = sorted(
        [
            p.name
            for p in GALLERY_DIR.iterdir()
            if p.is_file() and p.suffix.lower() in ALLOWED_EXTS
        ],
        key=natural_key,
    )
    MANIFEST_PATH.write_text(json.dumps(files, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return files


if __name__ == "__main__":
    photos = update_manifest()
    print(f"Готово! В manifest.json записано фото: {len(photos)}")
