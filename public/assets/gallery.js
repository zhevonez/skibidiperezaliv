(() => {
  "use strict";

  const FOCUSABLE_SELECTOR =
    'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';

  const state = {
    photos: [],
    currentIndex: -1,
    lastFocusedEl: null,
    touchStartX: null,
    touchStartY: null,
  };

  const el = {
    photoCount: document.getElementById("photoCount"),
    grid: document.getElementById("galleryGrid"),
    lightbox: document.getElementById("lightbox"),
    lightboxStage: document.getElementById("lightboxStage"),
    lightboxImage: document.getElementById("lightboxImage"),
    lightboxFallback: document.getElementById("lightboxFallback"),
    lightboxFallbackLabel: document.getElementById("lightboxFallbackLabel"),
    lightboxCounter: document.getElementById("lightboxCounter"),
    lightboxCaption: document.getElementById("lightboxCaption"),
    lightboxClose: document.getElementById("lightboxClose"),
    lightboxPrev: document.getElementById("lightboxPrev"),
    lightboxNext: document.getElementById("lightboxNext"),
  };

  function lockScroll() {
    if (document.documentElement.classList.contains("scroll-locked")) return;
    const before = document.documentElement.clientWidth;
    document.documentElement.classList.add("scroll-locked");
    document.body.classList.add("scroll-locked");
    const diff = document.documentElement.clientWidth - before;
    if (diff > 0) {
      document.body.style.paddingRight = `${diff}px`;
    }
  }

  function unlockScroll() {
    document.documentElement.classList.remove("scroll-locked");
    document.body.classList.remove("scroll-locked");
    document.body.style.paddingRight = "";
  }

  function trapFocus(event) {
    if (event.key !== "Tab") return;
    const focusables = Array.from(el.lightbox.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
      (node) => !node.hidden && node.offsetParent !== null
    );
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function normalizePhoto(entry, index) {
    if (typeof entry === "string") {
      const trimmed = entry.trim();
      if (!trimmed) return null;
      const isPath = trimmed.startsWith("/") || /^https?:\/\//i.test(trimmed);
      const src = isPath ? trimmed : `/cat-gallery/${encodeURIComponent(trimmed)}`;
      return {
        src,
        alt: `Фото кота ${index + 1}`,
        label: trimmed.replace(/^\/cat-gallery\//, "").replace(/\.[^.]+$/, ""),
      };
    }

    if (entry && typeof entry === "object" && typeof entry.src === "string") {
      const raw = entry.src.trim();
      if (!raw) return null;
      const isPath = raw.startsWith("/") || /^https?:\/\//i.test(raw);
      return {
        src: isPath ? raw : `/cat-gallery/${encodeURIComponent(raw)}`,
        alt: entry.alt || `Фото кота ${index + 1}`,
        label: entry.caption || raw.replace(/^\/cat-gallery\//, "").replace(/\.[^.]+$/, ""),
      };
    }

    return null;
  }

  function createPhotoFallback(label) {
    const fallback = document.createElement("div");
    fallback.className = "cover-fallback";
    const mark = document.createElement("span");
    mark.className = "cover-fallback-mark";
    mark.textContent = "CAT";
    const text = document.createElement("span");
    text.className = "cover-fallback-label";
    text.textContent = label || "Нет файла";
    fallback.append(mark, text);
    return fallback;
  }

  function renderEmptyState(title, message) {
    el.grid.classList.remove("is-delayed-skeleton");
    const box = document.createElement("div");
    box.className = "empty-state";
    const h = document.createElement("h4");
    h.textContent = title;
    const p = document.createElement("p");
    p.textContent = message;
    const back = document.createElement("a");
    back.className = "btn-secondary";
    back.href = "/";
    back.textContent = "Вернуться в каталог";
    box.append(h, p, back);
    el.grid.replaceChildren(box);
  }

  function renderGallery() {
    el.grid.classList.remove("is-delayed-skeleton");
    el.photoCount.textContent = String(state.photos.length);

    if (state.photos.length === 0) {
      renderEmptyState(
        "Пока тут пустовато 🐈",
        "Добавь фотографии (.webp, .jpg, .png или .gif) в папку public/cat-gallery и перечисли имена файлов в public/cat-gallery/manifest.json — или запусти update-gallery.py."
      );
      return;
    }

    const frag = document.createDocumentFragment();
    state.photos.forEach((photo, index) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "photo-card";
      btn.style.animationDelay = `${Math.min(index * 16, 160)}ms`;
      btn.setAttribute("aria-label", `Открыть фото ${index + 1} из ${state.photos.length}`);

      const frame = document.createElement("div");
      frame.className = "photo-frame";

      const img = document.createElement("img");
      img.className = "media-fade";
      img.alt = photo.alt;
      img.width = 400;
      img.height = 400;
      img.loading = index < 8 ? "eager" : "lazy";
      if (index < 6) img.fetchPriority = "high";
      img.decoding = "async";
      img.referrerPolicy = "no-referrer";

      img.addEventListener("error", () => {
        img.replaceWith(createPhotoFallback(photo.label));
      });

      img.src = photo.src;

      frame.appendChild(img);
      btn.appendChild(frame);
      btn.addEventListener("click", () => openLightbox(index, btn));
      frag.appendChild(btn);
    });

    el.grid.replaceChildren(frag);
  }

  function preloadIndex(index) {
    if (!state.photos.length) return;
    const normalized = (index + state.photos.length) % state.photos.length;
    const pre = new Image();
    pre.src = state.photos[normalized].src;
  }

  function updateLightboxView() {
    const total = state.photos.length;
    if (total === 0 || state.currentIndex < 0) return;
    const photo = state.photos[state.currentIndex];

    el.lightboxFallback.hidden = true;
    el.lightboxImage.hidden = false;
    el.lightboxImage.style.opacity = "0";
    el.lightboxCounter.textContent = `${state.currentIndex + 1} / ${total}`;
    el.lightboxCaption.textContent = photo.label || "";
    el.lightboxImage.alt = photo.alt;

    const showNav = total > 1;
    el.lightboxPrev.hidden = !showNav;
    el.lightboxNext.hidden = !showNav;

    const targetSrc = photo.src;
    el.lightboxImage.onload = () => {
      if (state.currentIndex < 0 || state.photos[state.currentIndex]?.src !== targetSrc) return;
      el.lightboxFallback.hidden = true;
      el.lightboxImage.hidden = false;
      el.lightboxImage.style.opacity = "1";
    };
    el.lightboxImage.onerror = () => {
      if (state.currentIndex < 0 || state.photos[state.currentIndex]?.src !== targetSrc) return;
      el.lightboxImage.hidden = true;
      el.lightboxFallbackLabel.textContent = photo.label || "Файл не найден";
      el.lightboxFallback.hidden = false;
    };

    if (el.lightboxImage.getAttribute("src") === targetSrc && el.lightboxImage.complete) {
      if (el.lightboxImage.naturalWidth > 0) {
        el.lightboxImage.style.opacity = "1";
      } else {
        el.lightboxImage.hidden = true;
        el.lightboxFallbackLabel.textContent = photo.label || "Файл не найден";
        el.lightboxFallback.hidden = false;
      }
    } else {
      el.lightboxImage.src = targetSrc;
    }

    if (showNav) {
      preloadIndex(state.currentIndex + 1);
      preloadIndex(state.currentIndex - 1);
    }
  }

  function openLightbox(index, triggerEl) {
    if (!state.photos.length) return;
    state.currentIndex = index;
    state.lastFocusedEl = triggerEl || document.activeElement;
    updateLightboxView();
    el.lightbox.classList.add("open");
    el.lightbox.setAttribute("aria-hidden", "false");
    lockScroll();
    el.lightboxClose.focus({ preventScroll: true });
  }

  function closeLightbox() {
    if (state.currentIndex < 0) return;
    state.currentIndex = -1;
    el.lightbox.classList.remove("open");
    el.lightbox.setAttribute("aria-hidden", "true");
    el.lightboxImage.onload = null;
    el.lightboxImage.onerror = null;
    el.lightboxImage.removeAttribute("src");
    el.lightboxFallback.hidden = true;
    el.lightboxImage.hidden = false;
    unlockScroll();
    if (state.lastFocusedEl && typeof state.lastFocusedEl.focus === "function") {
      state.lastFocusedEl.focus({ preventScroll: true });
    }
    state.lastFocusedEl = null;
  }

  function stepPhoto(delta) {
    if (state.photos.length <= 1 || state.currentIndex < 0) return;
    state.currentIndex = (state.currentIndex + delta + state.photos.length) % state.photos.length;
    updateLightboxView();
  }

  async function loadPhotos() {
    const candidates = ["/cat-gallery/manifest.json", "../cat-gallery/manifest.json"];
    for (const url of candidates) {
      try {
        const res = await fetch(url);
        if (!res.ok) continue;
        const data = await res.json();
        const items = Array.isArray(data) ? data : Array.isArray(data?.photos) ? data.photos : [];
        state.photos = items
          .map((item, i) => normalizePhoto(item, i))
          .filter(Boolean)
          .sort((a, b) => a.src.localeCompare(b.src, "ru", { numeric: true }));
        renderGallery();
        return;
      } catch {
        // try next path
      }
    }

    el.photoCount.textContent = "0";
    renderEmptyState(
      "Не удалось загрузить список фото",
      window.location.protocol === "file:"
        ? "Запусти сайт через start.bat или start.sh, чтобы браузер смог прочитать manifest.json."
        : "Проверь, что файл public/cat-gallery/manifest.json существует и содержит корректный JSON-массив."
    );
  }

  function setupEvents() {
    el.lightboxClose.addEventListener("click", closeLightbox);
    el.lightboxPrev.addEventListener("click", (event) => {
      event.stopPropagation();
      stepPhoto(-1);
    });
    el.lightboxNext.addEventListener("click", (event) => {
      event.stopPropagation();
      stepPhoto(1);
    });

    el.lightbox.addEventListener("click", (event) => {
      if (event.target === el.lightbox || event.target === el.lightboxStage) {
        closeLightbox();
      }
    });

    document.addEventListener("keydown", (event) => {
      if (state.currentIndex < 0) return;
      if (event.key === "Escape") closeLightbox();
      else if (event.key === "ArrowLeft") stepPhoto(-1);
      else if (event.key === "ArrowRight") stepPhoto(1);
      else trapFocus(event);
    });

    el.lightbox.addEventListener(
      "touchstart",
      (event) => {
        if (event.touches.length !== 1) return;
        state.touchStartX = event.touches[0].clientX;
        state.touchStartY = event.touches[0].clientY;
      },
      { passive: true }
    );

    el.lightbox.addEventListener(
      "touchend",
      (event) => {
        if (state.touchStartX === null || state.touchStartY === null) return;
        const touch = event.changedTouches[0];
        const dx = touch.clientX - state.touchStartX;
        const dy = touch.clientY - state.touchStartY;
        state.touchStartX = null;
        state.touchStartY = null;

        if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          if (dx < 0) stepPhoto(1);
          else stepPhoto(-1);
        }
      },
      { passive: true }
    );
  }

  setupEvents();
  loadPhotos();
})();
