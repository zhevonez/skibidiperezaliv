WSFLP — Статическая версия (HTML + CSS + JS, без PHP)

ЗАПУСК ЛОКАЛЬНО (нужен Python 3, PHP больше не требуется)
Windows:
  Дважды нажми start.bat — сайт откроется по адресу http://127.0.0.1:8000

Linux / macOS:
  bash start.sh
  Открой http://127.0.0.1:8000

КАК ДОБАВЛЯТЬ РЕЛИЗЫ И ТРЕКИ
- Все данные лежат в public/data/music.json.
- Пути к бывшим .png-обложкам обновлены на .webp.
- Если какой-то файл обложки не найдётся, сайт сначала попробует .webp, а затем покажет аккуратную встроенную заглушку.

КАК ДОБАВЛЯТЬ ФОТО В КОТОГАЛЕРЕЮ
1. Положи картинки (.webp, .jpg, .png или .gif) в папку public/cat-gallery.
2. Запусти: python update-gallery.py (или python3 update-gallery.py) — он автоматически заполнит public/cat-gallery/manifest.json.
   (Также serve.py обновляет manifest.json сам при запуске, если в папке уже есть картинки.)
   Либо просто впиши имена файлов вручную в public/cat-gallery/manifest.json, например:
   ["cat1.webp", "cat2.webp"]

ЗВУК МЯУКАНЬЯ
- Положи файл meow.mp3 (или meow.wav) в папку public/sounds.
- Нажатие на логотип WSFLP. проиграет звук.

ПУБЛИКАЦИЯ НА ХОСТИНГ
- Просто залей содержимое папки public/ на любой статический хостинг:
  GitHub Pages, Netlify, Cloudflare Pages, Vercel или обычный Apache.
- Для Apache уже настроен public/.htaccess, для Netlify/Cloudflare Pages — public/_redirects.
