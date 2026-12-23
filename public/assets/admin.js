(() => {
  "use strict";

  const state = {
    mode: "login", // "setup" | "login" | "static"
    token: null, // kept in memory only, never persisted to localStorage
    catalog: [],
    selectedArtistIdx: -1,
    selectedReleaseIdx: -1,
    expandedArtists: new Set(),
    searchQuery: "",
    dirty: false,
    saving: false,
    uploading: false,
    showCardOverrides: false,
    coversList: null,
    catalogWritable: true,
    catalogError: "",
    coversWritable: true,
    coversError: "",
  };

  const el = {
    authGate: document.getElementById("authGate"),
    authTitle: document.getElementById("authTitle"),
    authDesc: document.getElementById("authDesc"),
    authForm: document.getElementById("authForm"),
    authPassword: document.getElementById("authPassword"),
    authError: document.getElementById("authError"),
    authSubmitBtn: document.getElementById("authSubmitBtn"),
    authNote: document.getElementById("authNote"),
    workspace: document.getElementById("workspace"),
    statArtists: document.getElementById("statArtists"),
    statReleases: document.getElementById("statReleases"),
    statTracks: document.getElementById("statTracks"),
    dirtyFlag: document.getElementById("dirtyFlag"),
    newArtistBtn: document.getElementById("newArtistBtn"),
    newReleaseBtn: document.getElementById("newReleaseBtn"),
    moderationBtn: document.getElementById("moderationBtn"),
    downloadJsonBtn: document.getElementById("downloadJsonBtn"),
    saveBtn: document.getElementById("saveBtn"),
    logoutBtn: document.getElementById("logoutBtn"),
    staticBanner: document.getElementById("staticBanner"),
    sidebarSearch: document.getElementById("sidebarSearch"),
    sidebarSearchClear: document.getElementById("sidebarSearchClear"),
    artistTree: document.getElementById("artistTree"),
    editorPanel: document.getElementById("editorPanel"),
    coverFileInput: document.getElementById("coverFileInput"),
    modalBackdrop: document.getElementById("modalBackdrop"),
    modalDialog: document.getElementById("modalDialog"),
    modalTitle: document.getElementById("modalTitle"),
    modalBody: document.getElementById("modalBody"),
    modalCloseBtn: document.getElementById("modalCloseBtn"),
    toastContainer: document.getElementById("toastContainer"),
  };

  /* ---------- Utilities ---------- */
  function createSvg(paths, viewBox = "0 0 24 24") {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", viewBox);
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    paths.forEach(([tag, attrs]) => {
      const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
      Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)));
      svg.appendChild(node);
    });
    return svg;
  }

  const ICONS = {
    chevron: () => createSvg([["polyline", { points: "9 18 15 12 9 6" }]]),
    plus: () => createSvg([["line", { x1: 12, y1: 5, x2: 12, y2: 19 }], ["line", { x1: 5, y1: 12, x2: 19, y2: 12 }]]),
    edit: () => createSvg([["path", { d: "M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" }], ["path", { d: "M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" }]]),
    trash: () => createSvg([["polyline", { points: "3 6 5 6 21 6" }], ["path", { d: "M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" }], ["path", { d: "M10 11v6" }], ["path", { d: "M14 11v6" }]]),
    up: () => createSvg([["polyline", { points: "18 15 12 9 6 15" }]]),
    down: () => createSvg([["polyline", { points: "6 9 12 15 18 9" }]]),
    ext: () => createSvg([["path", { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" }], ["polyline", { points: "15 3 21 3 21 9" }], ["line", { x1: 10, y1: 14, x2: 21, y2: 3 }]]),
    upload: () => createSvg([["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }], ["polyline", { points: "17 8 12 3 7 8" }], ["line", { x1: 12, y1: 3, x2: 12, y2: 15 }]]),
    folder: () => createSvg([["path", { d: "M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" }]]),
    copy: () => createSvg([["rect", { x: 9, y: 9, width: 13, height: 13, rx: 2, ry: 2 }], ["path", { d: "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" }]]),
    list: () => createSvg([["line", { x1: 8, y1: 6, x2: 21, y2: 6 }], ["line", { x1: 8, y1: 12, x2: 21, y2: 12 }], ["line", { x1: 8, y1: 18, x2: 21, y2: 18 }], ["line", { x1: 3, y1: 6, x2: 3.01, y2: 6 }], ["line", { x1: 3, y1: 12, x2: 3.01, y2: 12 }], ["line", { x1: 3, y1: 18, x2: 3.01, y2: 18 }]]),
  };

  function pluralize(count, one, few, many) {
    const abs = Math.abs(count) % 100;
    const mod10 = abs % 10;
    if (abs > 10 && abs < 20) return many;
    if (mod10 > 1 && mod10 < 5) return few;
    if (mod10 === 1) return one;
    return many;
  }

  function formatTracksCount(count) {
    return `${count} ${pluralize(count, "трек", "трека", "треков")}`;
  }

  function getMonogram(title) {
    const cleaned = String(title || "WS").replace(/[^a-zA-Zа-яА-ЯёЁ0-9\s]/g, " ").trim();
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return cleaned.slice(0, 2).toUpperCase() || "WS";
  }

  function isSafeExternalUrl(value) {
    const s = String(value || "").trim();
    if (!s) return true;
    try {
      const u = new URL(s);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  }

  function isSafeCoverUrl(value) {
    const s = String(value || "").trim();
    if (!s) return true;
    if (s.startsWith("/covers/")) {
      return !s.includes("..") && !s.includes("\\") && s.length > "/covers/".length;
    }
    return isSafeExternalUrl(s);
  }

  function cloneCatalog(data) {
    return JSON.parse(JSON.stringify(data));
  }

  function setDirty(flag) {
    state.dirty = Boolean(flag);
    el.dirtyFlag.hidden = !state.dirty;
    el.saveBtn.textContent = state.saving ? "Сохраняю…" : state.dirty ? "Сохранить *" : "Сохранить";
  }

  function getCurrentArtist() {
    if (state.selectedArtistIdx < 0 || state.selectedArtistIdx >= state.catalog.length) return null;
    return state.catalog[state.selectedArtistIdx];
  }

  function getCurrentRelease() {
    const artist = getCurrentArtist();
    if (!artist || state.selectedReleaseIdx < 0 || state.selectedReleaseIdx >= artist.tracks.length) return null;
    return artist.tracks[state.selectedReleaseIdx];
  }

  /* ---------- Toast ---------- */
  let toastTimer = null;
  function showToast(message, actionLabel, onAction) {
    const toast = document.createElement("div");
    toast.className = "toast";

    const span = document.createElement("span");
    span.textContent = message;
    toast.appendChild(span);

    if (actionLabel && typeof onAction === "function") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = actionLabel;
      btn.addEventListener("click", () => {
        onAction();
        toast.remove();
      });
      toast.appendChild(btn);
    }

    el.toastContainer.replaceChildren(toast);
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.remove(), actionLabel ? 5500 : 2800);
  }

  /* ---------- Modal ---------- */
  function openModal(title, contentEl, wide = false) {
    el.modalTitle.textContent = title;
    el.modalDialog.classList.toggle("is-wide", Boolean(wide));
    el.modalBody.replaceChildren(contentEl);
    el.modalBackdrop.hidden = false;
  }

  function closeModal() {
    el.modalBackdrop.hidden = true;
    el.modalBody.replaceChildren();
  }

  /* ---------- API helper ---------- */
  async function apiFetch(url, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    if (state.token) {
      headers.Authorization = `Bearer ${state.token}`;
    }
    const res = await fetch(url, { ...options, headers, cache: "no-store" });
    return res;
  }

  /* ---------- Auth flow ---------- */
  function renderAuthGate() {
    el.workspace.hidden = true;
    el.authGate.hidden = false;
    el.authError.textContent = "";
    el.authPassword.value = "";
    el.authTitle.textContent = "Вход в редактор";
    el.authDesc.textContent = "Введи пароль, чтобы добавлять, редактировать и удалять карточки.";
    el.authSubmitBtn.textContent = "Войти";
    el.authNote.textContent = "Проверка идёт только на сервере. Токен сессии хранится в памяти вкладки.";
    window.setTimeout(() => el.authPassword.focus(), 40);
  }

  function updateDiagnosticBanner() {
    if (state.mode === "static") {
      el.staticBanner.textContent = "";
      const prefix = document.createTextNode(
        "Сервер не поддерживает прямую запись файлов (статический хостинг). Все изменения можно сделать здесь и выгрузить кнопкой «Скачать JSON», затем заменить "
      );
      const code = document.createElement("code");
      code.textContent = "public/data/music.json";
      el.staticBanner.append(prefix, code, document.createTextNode("."));
      el.staticBanner.hidden = false;
      return;
    }

    if (state.catalogWritable === false) {
      el.staticBanner.textContent = "";
      const strong = document.createElement("strong");
      strong.textContent = "Проблема с записью music.json: ";
      el.staticBanner.append(
        strong,
        document.createTextNode(state.catalogError || "нет прав на запись в public/data/music.json.")
      );
      el.staticBanner.hidden = false;
      return;
    }

    el.staticBanner.hidden = true;
  }

  async function enterWorkspace() {
    el.authGate.hidden = true;
    el.workspace.hidden = false;
    updateDiagnosticBanner();
    el.saveBtn.hidden = state.mode === "static";
    if (el.moderationBtn) {
      el.moderationBtn.hidden = state.mode === "static" || !state.token;
    }
    el.logoutBtn.hidden = state.mode === "static" || !state.token;
    await loadCatalog();
  }

  async function bootstrap() {
    try {
      const res = await fetch("/api/admin/status", { cache: "no-store" });
      if (!res.ok) {
        state.mode = "static";
        await enterWorkspace();
        return;
      }
      const data = await res.json();
      state.mode = "login";
      state.catalogWritable = data.catalogWritable !== false;
      state.catalogError = data.catalogError || "";
      state.coversWritable = data.coversWritable !== false;
      state.coversError = data.coversError || "";
      if (data.authenticated) {
        await enterWorkspace();
      } else {
        renderAuthGate();
      }
    } catch {
      state.mode = "static";
      await enterWorkspace();
    }
  }

  el.authForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    el.authError.textContent = "";
    const password = el.authPassword.value;
    if (!password) {
      el.authError.textContent = "Введи пароль.";
      return;
    }

    el.authSubmitBtn.disabled = true;
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        el.authError.textContent = data.error || "Неверный пароль.";
        return;
      }
      state.token = data.token || null;
      state.mode = "login";
      await enterWorkspace();
    } catch {
      el.authError.textContent = "Ошибка соединения с сервером.";
    } finally {
      el.authSubmitBtn.disabled = false;
    }
  });

  el.logoutBtn.addEventListener("click", async () => {
    if (state.dirty) {
      confirmDialog(
        "Выйти без сохранения?",
        "Несохранённые изменения будут потеряны.",
        "Выйти",
        async () => {
          await doLogout();
        }
      );
      return;
    }
    await doLogout();
  });

  async function doLogout() {
    try {
      await apiFetch("/api/admin/logout", { method: "POST" });
    } catch {
      // ignore
    }
    state.token = null;
    setDirty(false);
    renderAuthGate();
  }

  /* ---------- Load / Save catalog ---------- */
  async function loadCatalog() {
    const urls = state.mode === "static"
      ? ["/data/music.json", "../data/music.json"]
      : ["/api/catalog", "/data/music.json"];

    let loaded = null;
    for (const url of urls) {
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) continue;
        const json = await res.json();
        if (Array.isArray(json)) {
          loaded = json;
          break;
        }
      } catch {
        // try next
      }
    }

    if (!loaded) {
      state.catalog = [];
      showToast("Не удалось загрузить music.json");
    } else {
      state.catalog = loaded.map((entry) => ({
        artist: String(entry.artist || "").trim() || "Без имени",
        tracks: Array.isArray(entry.tracks)
          ? entry.tracks.map((rel) => ({
              title: String(rel.title || ""),
              cover: String(rel.cover || ""),
              spotify: String(rel.spotify || ""),
              yandex: String(rel.yandex || ""),
              ...(rel.cardTitle ? { cardTitle: String(rel.cardTitle) } : {}),
              ...(rel.cardSubtitle ? { cardSubtitle: String(rel.cardSubtitle) } : {}),
              songs: Array.isArray(rel.songs)
                ? rel.songs.map((s) => ({
                    title: String(s.title || ""),
                    yandex: String(s.yandex || ""),
                    spotify: String(s.spotify || ""),
                  }))
                : [],
            }))
          : [],
      }));
    }

    if (state.catalog.length > 0) {
      state.selectedArtistIdx = 0;
      state.expandedArtists.add(0);
      state.selectedReleaseIdx = state.catalog[0].tracks.length > 0 ? 0 : -1;
    } else {
      state.selectedArtistIdx = -1;
      state.selectedReleaseIdx = -1;
    }

    setDirty(false);
    renderStats();
    renderSidebar();
    renderEditor();
  }

  function validateClientCatalog() {
    for (let i = 0; i < state.catalog.length; i++) {
      const a = state.catalog[i];
      if (!a.artist.trim()) {
        return { error: `У артиста #${i + 1} пустое имя.`, artistIdx: i, releaseIdx: -1 };
      }
      for (let j = 0; j < a.tracks.length; j++) {
        const r = a.tracks[j];
        if (!r.title.trim()) {
          return { error: `У карточки #${j + 1} артиста «${a.artist}» не указано название.`, artistIdx: i, releaseIdx: j };
        }
        if (!isSafeCoverUrl(r.cover)) {
          return { error: `Некорректный путь обложки у «${r.title}».`, artistIdx: i, releaseIdx: j };
        }
        if (!isSafeExternalUrl(r.yandex) || !isSafeExternalUrl(r.spotify)) {
          return { error: `Ссылки релиза «${r.title}» должны начинаться с http:// или https://.`, artistIdx: i, releaseIdx: j };
        }
        for (let k = 0; k < r.songs.length; k++) {
          const s = r.songs[k];
          if (!s.title.trim()) {
            return { error: `У трека #${k + 1} в «${r.title}» пустое название.`, artistIdx: i, releaseIdx: j };
          }
          if (!isSafeExternalUrl(s.yandex) || !isSafeExternalUrl(s.spotify)) {
            return { error: `Ссылки у трека «${s.title}» должны начинаться с http:// или https://.`, artistIdx: i, releaseIdx: j };
          }
        }
      }
    }
    return { error: null };
  }

  async function saveCatalog() {
    if (state.mode === "static") {
      downloadCatalogJson();
      return;
    }
    if (state.saving) return;

    const check = validateClientCatalog();
    if (check.error) {
      if (check.artistIdx >= 0) {
        state.selectedArtistIdx = check.artistIdx;
        state.expandedArtists.add(check.artistIdx);
        state.selectedReleaseIdx = check.releaseIdx;
        renderSidebar();
        renderEditor();
      }
      showToast(check.error);
      return;
    }

    state.saving = true;
    el.saveBtn.disabled = true;
    el.saveBtn.textContent = "Сохраняю…";

    try {
      const res = await apiFetch("/api/catalog", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(state.catalog),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        state.token = null;
        renderAuthGate();
        showToast("Сессия истекла — войди снова");
        return;
      }
      if (!res.ok) {
        showToast(data.error || "Ошибка сохранения");
        return;
      }
      setDirty(false);
      showToast("Сохранено в public/data/music.json");
    } catch {
      showToast("Не удалось связаться с сервером");
    } finally {
      state.saving = false;
      el.saveBtn.disabled = false;
      el.saveBtn.textContent = state.dirty ? "Сохранить *" : "Сохранить";
    }
  }

  function downloadCatalogJson() {
    const check = validateClientCatalog();
    if (check.error) {
      showToast(check.error);
      return;
    }
    const text = JSON.stringify(state.catalog, null, 2) + "\n";
    const blob = new Blob([text], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "music.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("Файл music.json скачан");
  }

  /* ---------- Stats ---------- */
  function renderStats() {
    const artistCount = state.catalog.length;
    let releaseCount = 0;
    let trackCount = 0;
    for (const a of state.catalog) {
      releaseCount += a.tracks.length;
      for (const r of a.tracks) {
        trackCount += r.songs.length;
      }
    }
    el.statArtists.textContent = String(artistCount);
    el.statReleases.textContent = String(releaseCount);
    el.statTracks.textContent = String(trackCount);
  }

  /* ---------- Sidebar ---------- */
  function renderSidebar() {
    const q = state.searchQuery.trim().toLowerCase();
    const frag = document.createDocumentFragment();
    let visibleCount = 0;

    state.catalog.forEach((artist, aIdx) => {
      const artistMatch = !q || artist.artist.toLowerCase().includes(q);
      const matchingReleaseIndices = [];
      artist.tracks.forEach((rel, rIdx) => {
        if (!q || artistMatch) {
          matchingReleaseIndices.push(rIdx);
        } else {
          const hitRel =
            rel.title.toLowerCase().includes(q) ||
            (rel.cardTitle || "").toLowerCase().includes(q) ||
            rel.songs.some((s) => s.title.toLowerCase().includes(q));
          if (hitRel) matchingReleaseIndices.push(rIdx);
        }
      });

      if (q && !artistMatch && matchingReleaseIndices.length === 0) return;
      visibleCount += 1;

      const isOpen = q ? true : state.expandedArtists.has(aIdx);
      const group = document.createElement("div");
      group.className = "admin-artist-group" + (isOpen ? " is-open" : "");

      const head = document.createElement("div");
      head.className = "admin-artist-head";

      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "admin-artist-toggle";
      toggle.setAttribute("aria-expanded", String(isOpen));
      const chev = ICONS.chevron();
      chev.classList.add("admin-chevron");
      const nameSpan = document.createElement("span");
      nameSpan.className = "admin-artist-name";
      nameSpan.textContent = artist.artist;
      const countSpan = document.createElement("span");
      countSpan.className = "admin-artist-count";
      countSpan.textContent = String(artist.tracks.length);
      toggle.append(chev, nameSpan, countSpan);
      toggle.addEventListener("click", () => {
        if (state.expandedArtists.has(aIdx)) state.expandedArtists.delete(aIdx);
        else state.expandedArtists.add(aIdx);
        renderSidebar();
      });

      const tools = document.createElement("div");
      tools.className = "admin-artist-tools";

      const addRelBtn = document.createElement("button");
      addRelBtn.type = "button";
      addRelBtn.className = "adm-icon-btn";
      addRelBtn.title = `Добавить карточку для «${artist.artist}»`;
      addRelBtn.setAttribute("aria-label", addRelBtn.title);
      addRelBtn.appendChild(ICONS.plus());
      addRelBtn.addEventListener("click", () => createRelease(aIdx));

      const renameBtn = document.createElement("button");
      renameBtn.type = "button";
      renameBtn.className = "adm-icon-btn";
      renameBtn.title = "Переименовать артиста";
      renameBtn.setAttribute("aria-label", renameBtn.title);
      renameBtn.appendChild(ICONS.edit());
      renameBtn.addEventListener("click", () => openRenameArtistModal(aIdx));

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "adm-icon-btn is-danger";
      delBtn.title = "Удалить артиста";
      delBtn.setAttribute("aria-label", delBtn.title);
      delBtn.appendChild(ICONS.trash());
      delBtn.addEventListener("click", () => confirmDeleteArtist(aIdx));

      tools.append(addRelBtn, renameBtn, delBtn);
      head.append(toggle, tools);
      group.appendChild(head);

      if (isOpen) {
        const list = document.createElement("div");
        list.className = "admin-release-list";
        if (matchingReleaseIndices.length === 0) {
          const empty = document.createElement("div");
          empty.className = "admin-tree-empty";
          empty.textContent = "Пока нет карточек";
          list.appendChild(empty);
        } else {
          matchingReleaseIndices.forEach((rIdx) => {
            const rel = artist.tracks[rIdx];
            const item = document.createElement("button");
            item.type = "button";
            const isActive = aIdx === state.selectedArtistIdx && rIdx === state.selectedReleaseIdx;
            item.className = "admin-release-item" + (isActive ? " is-active" : "");
            const titleEl = document.createElement("span");
            titleEl.className = "admin-release-item-name";
            titleEl.textContent = rel.cardTitle || rel.title || "Без названия";
            const metaEl = document.createElement("span");
            metaEl.className = "admin-release-item-meta";
            metaEl.textContent = String(rel.songs.length);
            item.append(titleEl, metaEl);
            item.addEventListener("click", () => {
              state.selectedArtistIdx = aIdx;
              state.selectedReleaseIdx = rIdx;
              state.showCardOverrides = Boolean(rel.cardTitle || rel.cardSubtitle);
              renderSidebar();
              renderEditor();
            });
            list.appendChild(item);
          });
        }
        group.appendChild(list);
      }

      frag.appendChild(group);
    });

    if (visibleCount === 0) {
      const empty = document.createElement("div");
      empty.className = "admin-tree-empty";
      empty.textContent = q ? "Ничего не найдено" : "Каталог пуст — нажми «+ Артист»";
      frag.appendChild(empty);
    }

    el.artistTree.replaceChildren(frag);
  }

  /* ---------- Editor panel ---------- */
  function buildCoverPreviewContent(coverBox, coverUrl, titleText) {
    coverBox.replaceChildren();
    const trimmed = String(coverUrl || "").trim();
    if (trimmed && isSafeCoverUrl(trimmed)) {
      const img = document.createElement("img");
      img.alt = titleText || "Обложка";
      img.decoding = "async";
      img.addEventListener("error", () => {
        coverBox.replaceChildren(buildFallback(titleText));
      }, { once: true });
      img.src = trimmed;
      coverBox.appendChild(img);
    } else {
      coverBox.appendChild(buildFallback(titleText));
    }
  }

  function buildFallback(titleText) {
    const fallback = document.createElement("div");
    fallback.className = "cover-fallback";
    const mark = document.createElement("span");
    mark.className = "cover-fallback-mark";
    mark.textContent = getMonogram(titleText);
    const label = document.createElement("span");
    label.className = "cover-fallback-label";
    label.textContent = titleText || "Обложка";
    fallback.append(mark, label);
    return fallback;
  }

  function makeLinkInputGroup(value, placeholder, onChange) {
    const wrap = document.createElement("div");
    wrap.className = "adm-input-group";

    const input = document.createElement("input");
    input.type = "url";
    input.className = "adm-input";
    input.value = value;
    input.placeholder = placeholder;

    const openLink = document.createElement("a");
    openLink.className = "adm-link-open";
    openLink.target = "_blank";
    openLink.rel = "noopener noreferrer";
    openLink.title = "Открыть ссылку";
    openLink.setAttribute("aria-label", "Открыть ссылку в новой вкладке");
    openLink.appendChild(ICONS.ext());

    const syncLink = () => {
      const v = input.value.trim();
      const valid = isSafeExternalUrl(v);
      input.classList.toggle("is-invalid", !valid);
      if (v && valid) {
        openLink.href = v;
        openLink.classList.remove("is-disabled");
      } else {
        openLink.removeAttribute("href");
        openLink.classList.add("is-disabled");
      }
    };
    syncLink();

    input.addEventListener("input", () => {
      syncLink();
      onChange(input.value);
    });

    wrap.append(input, openLink);
    return wrap;
  }

  function updateLivePreview(artist, rel, previewCover, previewTitle, previewSub) {
    const displayTitle = (rel.cardTitle || "").trim() || rel.title.trim() || "Без названия";
    const displaySub = (rel.cardSubtitle || "").trim() || artist.artist;
    previewTitle.textContent = displayTitle;
    previewSub.textContent = `${displaySub} · ${formatTracksCount(rel.songs.length)}`;
    buildCoverPreviewContent(previewCover, rel.cover, displayTitle);
  }

  function renderEditor() {
    const artist = getCurrentArtist();
    const rel = getCurrentRelease();

    if (!artist || !rel) {
      const empty = document.createElement("div");
      empty.className = "admin-empty-state";
      const h = document.createElement("h2");
      h.textContent = state.catalog.length === 0 ? "Каталог пуст" : "Выбери карточку";
      const p = document.createElement("p");
      p.textContent =
        state.catalog.length === 0
          ? "Создай первого артиста и добавь релиз с обложкой и ссылками на площадки."
          : "Выбери релиз в списке слева или создай новую карточку.";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "adm-btn is-primary";
      btn.textContent = state.catalog.length === 0 ? "+ Создать артиста" : "+ Новая карточка";
      btn.addEventListener("click", () => {
        if (state.catalog.length === 0) openNewArtistModal();
        else createRelease(state.selectedArtistIdx >= 0 ? state.selectedArtistIdx : 0);
      });
      empty.append(h, p, btn);
      el.editorPanel.replaceChildren(empty);
      return;
    }

    const frag = document.createDocumentFragment();

    // Top split: live preview + fields
    const top = document.createElement("div");
    top.className = "admin-editor-top";

    // Preview column
    const previewCol = document.createElement("div");
    previewCol.className = "admin-preview-col";

    const previewCard = document.createElement("div");
    previewCard.className = "admin-preview-card";

    const previewCover = document.createElement("div");
    previewCover.className = "admin-preview-cover";
    previewCover.title = "Нажми или перетащи картинку, чтобы загрузить обложку";
    previewCover.addEventListener("click", () => {
      if (state.mode === "static") {
        showToast("Загрузка файлов недоступна на статическом хостинге — укажи путь вручную.");
        return;
      }
      el.coverFileInput.value = "";
      el.coverFileInput.click();
    });
    previewCover.addEventListener("dragover", (e) => {
      e.preventDefault();
      previewCover.classList.add("is-dragover");
    });
    previewCover.addEventListener("dragleave", () => previewCover.classList.remove("is-dragover"));
    previewCover.addEventListener("drop", (e) => {
      e.preventDefault();
      previewCover.classList.remove("is-dragover");
      const file = e.dataTransfer?.files?.[0];
      if (file) uploadCoverFile(file);
    });

    const previewCaption = document.createElement("div");
    previewCaption.className = "admin-preview-caption";
    const previewTitle = document.createElement("div");
    previewTitle.className = "admin-preview-title";
    const previewSub = document.createElement("div");
    previewSub.className = "admin-preview-sub";
    previewCaption.append(previewTitle, previewSub);
    previewCard.append(previewCover, previewCaption);

    const coverBtns = document.createElement("div");
    coverBtns.className = "admin-cover-actions";

    const uploadBtn = document.createElement("button");
    uploadBtn.type = "button";
    uploadBtn.className = "adm-btn is-compact";
    uploadBtn.append(ICONS.upload(), document.createTextNode(state.uploading ? "Загрузка…" : "Загрузить"));
    uploadBtn.disabled = state.mode === "static" || state.uploading;
    uploadBtn.addEventListener("click", () => {
      el.coverFileInput.value = "";
      el.coverFileInput.click();
    });

    const pickBtn = document.createElement("button");
    pickBtn.type = "button";
    pickBtn.className = "adm-btn is-compact";
    pickBtn.append(ICONS.folder(), document.createTextNode("Из папки"));
    pickBtn.disabled = state.mode === "static";
    pickBtn.addEventListener("click", openCoverPickerModal);

    coverBtns.append(uploadBtn, pickBtn);

    const coverHint = document.createElement("div");
    coverHint.className = "admin-cover-hint";
    coverHint.textContent = state.mode === "static"
      ? "Положи файл в public/covers/ и укажи путь"
      : "WebP, JPG, PNG, GIF · до 5 МБ · можно перетащить";

    previewCol.append(previewCard, coverBtns, coverHint);
    updateLivePreview(artist, rel, previewCover, previewTitle, previewSub);

    // Fields column
    const fields = document.createElement("div");
    fields.className = "admin-fields";

    const row1 = document.createElement("div");
    row1.className = "admin-field-row";

    // Title
    const titleField = document.createElement("div");
    titleField.className = "adm-field";
    const titleLabel = document.createElement("label");
    titleLabel.className = "adm-label";
    titleLabel.textContent = "Название релиза";
    titleLabel.htmlFor = "fieldReleaseTitle";
    const titleInput = document.createElement("input");
    titleInput.id = "fieldReleaseTitle";
    titleInput.type = "text";
    titleInput.className = "adm-input";
    titleInput.value = rel.title;
    titleInput.placeholder = "Например: nowsflp";
    titleInput.addEventListener("input", () => {
      rel.title = titleInput.value;
      setDirty(true);
      updateLivePreview(artist, rel, previewCover, previewTitle, previewSub);
      syncSidebarActiveLabel(rel);
    });
    titleField.append(titleLabel, titleInput);

    // Artist select (move between artists!)
    const artistField = document.createElement("div");
    artistField.className = "adm-field";
    const artistLabel = document.createElement("label");
    artistLabel.className = "adm-label";
    artistLabel.textContent = "Артист";
    artistLabel.htmlFor = "fieldArtistSelect";
    const artistSelect = document.createElement("select");
    artistSelect.id = "fieldArtistSelect";
    artistSelect.className = "adm-select";
    state.catalog.forEach((a, idx) => {
      const opt = document.createElement("option");
      opt.value = String(idx);
      opt.textContent = a.artist;
      if (idx === state.selectedArtistIdx) opt.selected = true;
      artistSelect.appendChild(opt);
    });
    artistSelect.addEventListener("change", () => {
      const newIdx = Number(artistSelect.value);
      if (Number.isNaN(newIdx) || newIdx === state.selectedArtistIdx) return;
      const [moved] = artist.tracks.splice(state.selectedReleaseIdx, 1);
      state.catalog[newIdx].tracks.push(moved);
      state.selectedArtistIdx = newIdx;
      state.selectedReleaseIdx = state.catalog[newIdx].tracks.length - 1;
      state.expandedArtists.add(newIdx);
      setDirty(true);
      renderSidebar();
      renderEditor();
      showToast(`Карточка перенесена к «${state.catalog[newIdx].artist}»`);
    });
    artistField.append(artistLabel, artistSelect);
    row1.append(titleField, artistField);

    // Cover URL/path
    const coverField = document.createElement("div");
    coverField.className = "adm-field";
    const coverLabel = document.createElement("label");
    coverLabel.className = "adm-label";
    const clText = document.createElement("span");
    clText.textContent = "Путь к обложке";
    const clHint = document.createElement("span");
    clHint.className = "adm-label-hint";
    clHint.textContent = "/covers/имя.webp или https://…";
    coverLabel.append(clText, clHint);
    coverLabel.htmlFor = "fieldCoverUrl";
    const coverInput = document.createElement("input");
    coverInput.id = "fieldCoverUrl";
    coverInput.type = "text";
    coverInput.className = "adm-input";
    coverInput.value = rel.cover;
    coverInput.placeholder = "/covers/my-release.webp";
    coverInput.addEventListener("input", () => {
      rel.cover = coverInput.value;
      coverInput.classList.toggle("is-invalid", !isSafeCoverUrl(coverInput.value));
      setDirty(true);
      updateLivePreview(artist, rel, previewCover, previewTitle, previewSub);
    });
    coverField.append(coverLabel, coverInput);

    // Release platform links
    const rowLinks = document.createElement("div");
    rowLinks.className = "admin-field-row";

    const yaField = document.createElement("div");
    yaField.className = "adm-field";
    const yaLabel = document.createElement("label");
    yaLabel.className = "adm-label";
    yaLabel.textContent = "Яндекс Музыка (релиз)";
    yaField.append(
      yaLabel,
      makeLinkInputGroup(rel.yandex, "https://music.yandex.ru/album/…", (val) => {
        rel.yandex = val;
        setDirty(true);
      })
    );

    const spField = document.createElement("div");
    spField.className = "adm-field";
    const spLabel = document.createElement("label");
    spLabel.className = "adm-label";
    spLabel.textContent = "Spotify (релиз)";
    spField.append(
      spLabel,
      makeLinkInputGroup(rel.spotify, "https://open.spotify.com/album/…", (val) => {
        rel.spotify = val;
        setDirty(true);
      })
    );
    rowLinks.append(yaField, spField);

    // Optional card face overrides
    const overrideToggleWrap = document.createElement("div");
    overrideToggleWrap.className = "admin-section-divider";
    const overrideBtn = document.createElement("button");
    overrideBtn.type = "button";
    overrideBtn.className = "admin-details-toggle";
    overrideBtn.textContent = state.showCardOverrides
      ? "▾ Скрыть отдельную подпись карточки"
      : "▸ Отдельная подпись карточки (необязательно)";
    overrideBtn.addEventListener("click", () => {
      state.showCardOverrides = !state.showCardOverrides;
      renderEditor();
    });
    overrideToggleWrap.appendChild(overrideBtn);

    fields.append(row1, coverField, rowLinks, overrideToggleWrap);

    if (state.showCardOverrides) {
      const rowOver = document.createElement("div");
      rowOver.className = "admin-field-row";

      const ctField = document.createElement("div");
      ctField.className = "adm-field";
      const ctLabel = document.createElement("label");
      ctLabel.className = "adm-label";
      ctLabel.textContent = "Заголовок на карточке";
      const ctInput = document.createElement("input");
      ctInput.type = "text";
      ctInput.className = "adm-input";
      ctInput.value = rel.cardTitle || "";
      ctInput.placeholder = "По умолчанию = название релиза";
      ctInput.addEventListener("input", () => {
        const v = ctInput.value;
        if (v.trim()) rel.cardTitle = v;
        else delete rel.cardTitle;
        setDirty(true);
        updateLivePreview(artist, rel, previewCover, previewTitle, previewSub);
        syncSidebarActiveLabel(rel);
      });
      ctField.append(ctLabel, ctInput);

      const csField = document.createElement("div");
      csField.className = "adm-field";
      const csLabel = document.createElement("label");
      csLabel.className = "adm-label";
      csLabel.textContent = "Подпись под заголовком";
      const csInput = document.createElement("input");
      csInput.type = "text";
      csInput.className = "adm-input";
      csInput.value = rel.cardSubtitle || "";
      csInput.placeholder = "По умолчанию = имя артиста";
      csInput.addEventListener("input", () => {
        const v = csInput.value;
        if (v.trim()) rel.cardSubtitle = v;
        else delete rel.cardSubtitle;
        setDirty(true);
        updateLivePreview(artist, rel, previewCover, previewTitle, previewSub);
      });
      csField.append(csLabel, csInput);

      rowOver.append(ctField, csField);
      fields.appendChild(rowOver);
    }

    top.append(previewCol, fields);
    frag.appendChild(top);

    // Tracklist section
    const tracksSec = document.createElement("div");
    tracksSec.className = "admin-tracks-section";

    const tracksHead = document.createElement("div");
    tracksHead.className = "admin-tracks-header";
    const tracksTitle = document.createElement("h2");
    tracksTitle.className = "admin-tracks-title";
    tracksTitle.textContent = "Треки в релизе";
    const tracksCount = document.createElement("span");
    tracksCount.textContent = String(rel.songs.length);
    tracksTitle.appendChild(tracksCount);

    const tracksActions = document.createElement("div");
    tracksActions.className = "admin-tracks-actions";

    const bulkBtn = document.createElement("button");
    bulkBtn.type = "button";
    bulkBtn.className = "adm-btn is-compact";
    bulkBtn.append(ICONS.list(), document.createTextNode("Вставить списком"));
    bulkBtn.addEventListener("click", () => openBulkTracksModal(rel));

    const addTrackBtn = document.createElement("button");
    addTrackBtn.type = "button";
    addTrackBtn.className = "adm-btn is-compact is-primary";
    addTrackBtn.append(ICONS.plus(), document.createTextNode("Добавить трек"));
    addTrackBtn.addEventListener("click", () => {
      rel.songs.push({ title: "", yandex: "", spotify: "" });
      setDirty(true);
      renderStats();
      renderSidebar();
      renderEditor();
      const inputs = el.editorPanel.querySelectorAll(".admin-track-title-in");
      if (inputs.length) inputs[inputs.length - 1].focus();
    });

    tracksActions.append(bulkBtn, addTrackBtn);
    tracksHead.append(tracksTitle, tracksActions);
    tracksSec.appendChild(tracksHead);

    if (rel.songs.length === 0) {
      const emptyTracks = document.createElement("div");
      emptyTracks.className = "admin-tracks-empty";
      emptyTracks.textContent = "В этом релизе пока нет треков — нажми «Добавить трек» или вставь список построчно.";
      tracksSec.appendChild(emptyTracks);
    } else {
      const colLabels = document.createElement("div");
      colLabels.className = "admin-track-col-labels";
      ["#", "Название трека", "Яндекс Музыка", "Spotify", ""].forEach((txt) => {
        const s = document.createElement("span");
        s.textContent = txt;
        colLabels.appendChild(s);
      });
      tracksSec.appendChild(colLabels);

      const list = document.createElement("div");
      list.className = "admin-tracks-list";

      rel.songs.forEach((song, sIdx) => {
        const row = document.createElement("div");
        row.className = "admin-track-row";

        const num = document.createElement("span");
        num.className = "admin-track-num";
        num.textContent = String(sIdx + 1).padStart(2, "0");

        const titleIn = document.createElement("input");
        titleIn.type = "text";
        titleIn.className = "adm-input admin-track-title-in";
        titleIn.value = song.title;
        titleIn.placeholder = "Название трека";
        titleIn.addEventListener("input", () => {
          song.title = titleIn.value;
          setDirty(true);
        });

        const yaWrap = makeLinkInputGroup(song.yandex, "Яндекс ссылка", (val) => {
          song.yandex = val;
          setDirty(true);
        });
        yaWrap.classList.add("admin-track-yandex-in");

        const spWrap = makeLinkInputGroup(song.spotify, "Spotify ссылка", (val) => {
          song.spotify = val;
          setDirty(true);
        });
        spWrap.classList.add("admin-track-spotify-in");

        const tools = document.createElement("div");
        tools.className = "admin-track-tools";

        const upBtn = document.createElement("button");
        upBtn.type = "button";
        upBtn.className = "adm-icon-btn";
        upBtn.title = "Выше";
        upBtn.setAttribute("aria-label", "Переместить трек выше");
        upBtn.disabled = sIdx === 0;
        upBtn.appendChild(ICONS.up());
        upBtn.addEventListener("click", () => {
          [rel.songs[sIdx - 1], rel.songs[sIdx]] = [rel.songs[sIdx], rel.songs[sIdx - 1]];
          setDirty(true);
          renderEditor();
        });

        const downBtn = document.createElement("button");
        downBtn.type = "button";
        downBtn.className = "adm-icon-btn";
        downBtn.title = "Ниже";
        downBtn.setAttribute("aria-label", "Переместить трек ниже");
        downBtn.disabled = sIdx === rel.songs.length - 1;
        downBtn.appendChild(ICONS.down());
        downBtn.addEventListener("click", () => {
          [rel.songs[sIdx + 1], rel.songs[sIdx]] = [rel.songs[sIdx], rel.songs[sIdx + 1]];
          setDirty(true);
          renderEditor();
        });

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "adm-icon-btn is-danger";
        delBtn.title = "Удалить трек";
        delBtn.setAttribute("aria-label", "Удалить трек");
        delBtn.appendChild(ICONS.trash());
        delBtn.addEventListener("click", () => {
          const backup = { ...song };
          rel.songs.splice(sIdx, 1);
          setDirty(true);
          renderStats();
          renderSidebar();
          renderEditor();
          showToast(`Трек «${backup.title || "Без названия"}» удалён`, "Отменить", () => {
            rel.songs.splice(sIdx, 0, backup);
            setDirty(true);
            renderStats();
            renderSidebar();
            renderEditor();
          });
        });

        tools.append(upBtn, downBtn, delBtn);
        row.append(num, titleIn, yaWrap, spWrap, tools);
        list.appendChild(row);
      });

      tracksSec.appendChild(list);
    }

    frag.appendChild(tracksSec);

    // Bottom actions bar
    const footer = document.createElement("div");
    footer.className = "admin-editor-footer";

    const leftActions = document.createElement("div");
    leftActions.className = "admin-footer-left";

    const moveUpBtn = document.createElement("button");
    moveUpBtn.type = "button";
    moveUpBtn.className = "adm-btn is-compact";
    moveUpBtn.disabled = state.selectedReleaseIdx === 0;
    moveUpBtn.append(ICONS.up(), document.createTextNode("Выше"));
    moveUpBtn.addEventListener("click", () => {
      const i = state.selectedReleaseIdx;
      [artist.tracks[i - 1], artist.tracks[i]] = [artist.tracks[i], artist.tracks[i - 1]];
      state.selectedReleaseIdx = i - 1;
      setDirty(true);
      renderSidebar();
      renderEditor();
    });

    const moveDownBtn = document.createElement("button");
    moveDownBtn.type = "button";
    moveDownBtn.className = "adm-btn is-compact";
    moveDownBtn.disabled = state.selectedReleaseIdx >= artist.tracks.length - 1;
    moveDownBtn.append(ICONS.down(), document.createTextNode("Ниже"));
    moveDownBtn.addEventListener("click", () => {
      const i = state.selectedReleaseIdx;
      [artist.tracks[i + 1], artist.tracks[i]] = [artist.tracks[i], artist.tracks[i + 1]];
      state.selectedReleaseIdx = i + 1;
      setDirty(true);
      renderSidebar();
      renderEditor();
    });

    const dupBtn = document.createElement("button");
    dupBtn.type = "button";
    dupBtn.className = "adm-btn is-compact";
    dupBtn.append(ICONS.copy(), document.createTextNode("Дублировать"));
    dupBtn.addEventListener("click", () => {
      const copy = JSON.parse(JSON.stringify(rel));
      copy.title = `${copy.title} (копия)`.trim();
      artist.tracks.splice(state.selectedReleaseIdx + 1, 0, copy);
      state.selectedReleaseIdx += 1;
      setDirty(true);
      renderStats();
      renderSidebar();
      renderEditor();
      showToast("Создана копия карточки");
    });

    leftActions.append(moveUpBtn, moveDownBtn, dupBtn);

    const deleteRelBtn = document.createElement("button");
    deleteRelBtn.type = "button";
    deleteRelBtn.className = "adm-btn is-compact is-danger";
    deleteRelBtn.append(ICONS.trash(), document.createTextNode("Удалить карточку"));
    deleteRelBtn.addEventListener("click", () => confirmDeleteRelease());

    footer.append(leftActions, deleteRelBtn);
    frag.appendChild(footer);

    el.editorPanel.replaceChildren(frag);
  }

  function syncSidebarActiveLabel(rel) {
    const active = el.artistTree.querySelector(".admin-release-item.is-active .admin-release-item-name");
    if (active) active.textContent = rel.cardTitle || rel.title || "Без названия";
  }

  /* ---------- Actions & Modals ---------- */
  function createRelease(artistIdx) {
    if (state.catalog.length === 0) {
      openNewArtistModal();
      return;
    }
    const targetIdx = artistIdx >= 0 && artistIdx < state.catalog.length ? artistIdx : 0;
    const newRel = {
      title: "Новый релиз",
      cover: "",
      spotify: "",
      yandex: "",
      songs: [],
    };
    state.catalog[targetIdx].tracks.push(newRel);
    state.selectedArtistIdx = targetIdx;
    state.selectedReleaseIdx = state.catalog[targetIdx].tracks.length - 1;
    state.expandedArtists.add(targetIdx);
    state.showCardOverrides = false;
    setDirty(true);
    renderStats();
    renderSidebar();
    renderEditor();
    const titleEl = document.getElementById("fieldReleaseTitle");
    if (titleEl) {
      titleEl.focus();
      titleEl.select();
    }
  }

  function confirmDialog(title, message, confirmLabel, onConfirm, isDanger = true) {
    const wrap = document.createElement("div");
    wrap.className = "admin-fields";
    const p = document.createElement("p");
    p.className = "adm-modal-text";
    p.textContent = message;

    const actions = document.createElement("div");
    actions.className = "adm-modal-actions";

    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "adm-btn";
    cancel.textContent = "Отмена";
    cancel.addEventListener("click", closeModal);

    const ok = document.createElement("button");
    ok.type = "button";
    ok.className = "adm-btn " + (isDanger ? "is-danger" : "is-primary");
    ok.textContent = confirmLabel;
    ok.addEventListener("click", () => {
      closeModal();
      onConfirm();
    });

    actions.append(cancel, ok);
    wrap.append(p, actions);
    openModal(title, wrap);
  }

  function confirmDeleteRelease() {
    const artist = getCurrentArtist();
    const rel = getCurrentRelease();
    if (!artist || !rel) return;
    const aIdx = state.selectedArtistIdx;
    const rIdx = state.selectedReleaseIdx;
    const backup = cloneCatalog(rel);

    confirmDialog(
      "Удалить карточку?",
      `Релиз «${rel.title || "Без названия"}» у артиста «${artist.artist}» будет удалён из списка (не забудь нажать «Сохранить»).`,
      "Удалить",
      () => {
        artist.tracks.splice(rIdx, 1);
        if (artist.tracks.length === 0) state.selectedReleaseIdx = -1;
        else state.selectedReleaseIdx = Math.min(rIdx, artist.tracks.length - 1);
        setDirty(true);
        renderStats();
        renderSidebar();
        renderEditor();
        showToast(`Карточка «${backup.title}» удалена`, "Отменить", () => {
          state.catalog[aIdx].tracks.splice(rIdx, 0, backup);
          state.selectedArtistIdx = aIdx;
          state.selectedReleaseIdx = rIdx;
          setDirty(true);
          renderStats();
          renderSidebar();
          renderEditor();
        });
      }
    );
  }

  function confirmDeleteArtist(aIdx) {
    const artist = state.catalog[aIdx];
    if (!artist) return;
    const backup = cloneCatalog(artist);

    confirmDialog(
      "Удалить артиста?",
      `Артист «${artist.artist}» и все его карточки (${artist.tracks.length}) будут удалены.`,
      "Удалить",
      () => {
        state.catalog.splice(aIdx, 1);
        const rebuiltExpanded = new Set();
        state.expandedArtists.forEach((idx) => {
          if (idx < aIdx) rebuiltExpanded.add(idx);
          else if (idx > aIdx) rebuiltExpanded.add(idx - 1);
        });
        state.expandedArtists = rebuiltExpanded;

        if (state.catalog.length === 0) {
          state.selectedArtistIdx = -1;
          state.selectedReleaseIdx = -1;
        } else {
          state.selectedArtistIdx = Math.min(aIdx, state.catalog.length - 1);
          const len = state.catalog[state.selectedArtistIdx].tracks.length;
          state.selectedReleaseIdx = len > 0 ? 0 : -1;
        }
        setDirty(true);
        renderStats();
        renderSidebar();
        renderEditor();
        showToast(`Артист «${backup.artist}» удалён`, "Отменить", () => {
          state.catalog.splice(aIdx, 0, backup);
          state.selectedArtistIdx = aIdx;
          state.selectedReleaseIdx = backup.tracks.length > 0 ? 0 : -1;
          state.expandedArtists.add(aIdx);
          setDirty(true);
          renderStats();
          renderSidebar();
          renderEditor();
        });
      }
    );
  }

  function openNewArtistModal() {
    const form = document.createElement("form");
    form.className = "admin-fields";

    const field = document.createElement("div");
    field.className = "adm-field";
    const label = document.createElement("label");
    label.className = "adm-label";
    label.textContent = "Имя артиста";
    const input = document.createElement("input");
    input.type = "text";
    input.className = "adm-input";
    input.required = true;
    input.placeholder = "Например: Кишлак";
    field.append(label, input);

    const actions = document.createElement("div");
    actions.className = "adm-modal-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "adm-btn";
    cancel.textContent = "Отмена";
    cancel.addEventListener("click", closeModal);
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.className = "adm-btn is-primary";
    submit.textContent = "Создать";
    actions.append(cancel, submit);

    form.append(field, actions);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      state.catalog.push({ artist: name, tracks: [] });
      const idx = state.catalog.length - 1;
      state.selectedArtistIdx = idx;
      state.selectedReleaseIdx = -1;
      state.expandedArtists.add(idx);
      setDirty(true);
      closeModal();
      renderStats();
      renderSidebar();
      renderEditor();
      showToast(`Артист «${name}» добавлен`);
    });

    openModal("Новый артист", form);
    window.setTimeout(() => input.focus(), 40);
  }

  function openRenameArtistModal(aIdx) {
    const artist = state.catalog[aIdx];
    if (!artist) return;
    const form = document.createElement("form");
    form.className = "admin-fields";

    const field = document.createElement("div");
    field.className = "adm-field";
    const label = document.createElement("label");
    label.className = "adm-label";
    label.textContent = "Новое имя";
    const input = document.createElement("input");
    input.type = "text";
    input.className = "adm-input";
    input.required = true;
    input.value = artist.artist;
    field.append(label, input);

    const actions = document.createElement("div");
    actions.className = "adm-modal-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "adm-btn";
    cancel.textContent = "Отмена";
    cancel.addEventListener("click", closeModal);
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.className = "adm-btn is-primary";
    submit.textContent = "Переименовать";
    actions.append(cancel, submit);

    form.append(field, actions);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      artist.artist = name;
      setDirty(true);
      closeModal();
      renderSidebar();
      renderEditor();
    });

    openModal("Переименовать артиста", form);
    window.setTimeout(() => {
      input.focus();
      input.select();
    }, 40);
  }

  function openBulkTracksModal(rel) {
    const form = document.createElement("form");
    form.className = "admin-fields";

    const desc = document.createElement("p");
    desc.className = "adm-modal-text";
    desc.textContent = "Вставь названия треков — по одному на строку. Ссылки можно добавить потом.";

    const textarea = document.createElement("textarea");
    textarea.className = "adm-textarea";
    textarea.placeholder = "Трек 1\nТрек 2\nТрек 3";

    const actions = document.createElement("div");
    actions.className = "adm-modal-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "adm-btn";
    cancel.textContent = "Отмена";
    cancel.addEventListener("click", closeModal);
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.className = "adm-btn is-primary";
    submit.textContent = "Добавить";
    actions.append(cancel, submit);

    form.append(desc, textarea, actions);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const lines = textarea.value
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (!lines.length) {
        closeModal();
        return;
      }
      lines.forEach((title) => rel.songs.push({ title, yandex: "", spotify: "" }));
      setDirty(true);
      closeModal();
      renderStats();
      renderSidebar();
      renderEditor();
      showToast(`Добавлено: ${formatTracksCount(lines.length)}`);
    });

    openModal("Вставить треки списком", form);
    window.setTimeout(() => textarea.focus(), 40);
  }

  /* ---------- Cover upload & picker ---------- */
  async function uploadCoverFile(file) {
    const rel = getCurrentRelease();
    if (!rel || state.mode === "static") return;
    if (file.size > 5 * 1024 * 1024) {
      showToast("Файл больше 5 МБ");
      return;
    }

    state.uploading = true;
    renderEditor();

    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const commaIdx = dataUrl.indexOf(",");
      const dataBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : "";

      const res = await apiFetch("/api/covers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: file.name || "cover",
          dataBase64,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        state.token = null;
        renderAuthGate();
        showToast("Сессия истекла — войди снова");
        return;
      }
      if (!res.ok) {
        showToast(data.error || "Не удалось загрузить обложку");
        return;
      }
      rel.cover = data.cover;
      state.coversList = null;
      setDirty(true);
      showToast(`Обложка загружена: ${data.filename}`);
    } catch {
      showToast("Ошибка при загрузке файла");
    } finally {
      state.uploading = false;
      renderEditor();
    }
  }

  async function openCoverPickerModal() {
    const rel = getCurrentRelease();
    if (!rel) return;

    const wrap = document.createElement("div");
    const loading = document.createElement("p");
    loading.className = "adm-modal-text";
    loading.textContent = "Загружаю список файлов из public/covers/…";
    wrap.appendChild(loading);
    openModal("Выбрать обложку из папки", wrap, true);

    try {
      const res = await apiFetch("/api/covers");
      if (res.status === 401) {
        closeModal();
        state.token = null;
        renderAuthGate();
        return;
      }
      const data = await res.json();
      const files = Array.isArray(data.files) ? data.files : [];
      wrap.replaceChildren();

      if (files.length === 0) {
        const empty = document.createElement("p");
        empty.className = "adm-modal-text";
        empty.textContent = "Папка public/covers/ пока пуста. Загрузи первую обложку кнопкой «Загрузить».";
        wrap.appendChild(empty);
        return;
      }

      const grid = document.createElement("div");
      grid.className = "adm-covers-grid";
      files.forEach((url) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "adm-cover-pick";
        const img = document.createElement("img");
        img.src = url;
        img.alt = url;
        img.loading = "lazy";
        const name = document.createElement("span");
        name.textContent = url.replace("/covers/", "");
        btn.append(img, name);
        btn.addEventListener("click", () => {
          rel.cover = url;
          setDirty(true);
          closeModal();
          renderEditor();
        });
        grid.appendChild(btn);
      });
      wrap.appendChild(grid);
    } catch {
      wrap.replaceChildren();
      const err = document.createElement("p");
      err.className = "adm-modal-text";
      err.textContent = "Не удалось получить список файлов.";
      wrap.appendChild(err);
    }
  }

  async function openModerationModal() {
    const wrap = document.createElement("div");
    wrap.style.display = "flex";
    wrap.style.flexDirection = "column";
    wrap.style.gap = "14px";

    const loading = document.createElement("p");
    loading.className = "adm-modal-text";
    loading.textContent = "Загружаю настройки модерации…";
    wrap.appendChild(loading);
    openModal("Модерация чата и комментариев", wrap, true);

    try {
      const res = await apiFetch("/api/admin/moderation");
      if (res.status === 401) {
        closeModal();
        state.token = null;
        renderAuthGate();
        showToast("Сессия истекла — войди снова");
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        wrap.replaceChildren();
        const err = document.createElement("p");
        err.className = "adm-modal-text";
        err.textContent = data.error || "Не удалось загрузить настройки.";
        wrap.appendChild(err);
        return;
      }

      wrap.replaceChildren();

      const stats = data.stats || {};
      const statsLine = document.createElement("p");
      statsLine.className = "adm-modal-text";
      statsLine.textContent = `Пользователей: ${stats.users || 0} · Комментариев: ${stats.comments || 0} · Сообщений в чате: ${stats.chatMessages || 0}`;
      wrap.appendChild(statsLine);

      if (stats.keyPersistent === false) {
        const keyWarn = document.createElement("p");
        keyWarn.className = "adm-modal-text";
        keyWarn.style.color = "var(--accent)";
        keyWarn.textContent =
          "Внимание: переменная CHAT_ENCRYPTION_KEY не задана — сейчас используется временный ключ в памяти. Задай постоянный ключ на сервере Debian, чтобы старая история чата читалась после перезапуска.";
        wrap.appendChild(keyWarn);
      }

      const linkRow = document.createElement("label");
      linkRow.style.display = "flex";
      linkRow.style.alignItems = "center";
      linkRow.style.gap = "8px";
      linkRow.style.cursor = "pointer";
      const linkCb = document.createElement("input");
      linkCb.type = "checkbox";
      linkCb.checked = data.blockLinks !== false;
      const linkLbl = document.createElement("span");
      linkLbl.textContent = "Блокировать ссылки, домены и приглашения в чате и комментариях";
      linkRow.append(linkCb, linkLbl);
      wrap.appendChild(linkRow);

      const wordsField = document.createElement("div");
      wordsField.className = "adm-field";
      const wordsLabel = document.createElement("label");
      wordsLabel.className = "adm-label";
      wordsLabel.textContent = "Запрещённые слова (по одному на строку)";
      const wordsArea = document.createElement("textarea");
      wordsArea.className = "adm-input";
      wordsArea.rows = 6;
      wordsArea.style.height = "auto";
      wordsArea.style.padding = "10px";
      wordsArea.value = Array.isArray(data.bannedWords) ? data.bannedWords.join("\n") : "";
      wordsField.append(wordsLabel, wordsArea);
      wrap.appendChild(wordsField);

      const ipsField = document.createElement("div");
      ipsField.className = "adm-field";
      const ipsLabel = document.createElement("label");
      ipsLabel.className = "adm-label";
      ipsLabel.textContent = "Заблокированные IP или IP-хеши (по одному на строку)";
      const ipsArea = document.createElement("textarea");
      ipsArea.className = "adm-input";
      ipsArea.rows = 4;
      ipsArea.style.height = "auto";
      ipsArea.style.padding = "10px";
      ipsArea.value = Array.isArray(data.bannedIps) ? data.bannedIps.join("\n") : "";
      ipsField.append(ipsLabel, ipsArea);
      wrap.appendChild(ipsField);

      const actions = document.createElement("div");
      actions.style.display = "flex";
      actions.style.justifyContent = "flex-end";
      actions.style.gap = "8px";

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "adm-btn";
      cancelBtn.textContent = "Закрыть";
      cancelBtn.addEventListener("click", closeModal);

      const saveModBtn = document.createElement("button");
      saveModBtn.type = "button";
      saveModBtn.className = "adm-btn is-primary";
      saveModBtn.textContent = "Сохранить фильтр";
      saveModBtn.addEventListener("click", async () => {
        saveModBtn.disabled = true;
        try {
          const payload = {
            blockLinks: linkCb.checked,
            bannedWords: wordsArea.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
            bannedIps: ipsArea.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
          };
          const putRes = await apiFetch("/api/admin/moderation", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          const putData = await putRes.json().catch(() => ({}));
          if (!putRes.ok) {
            showToast(putData.error || "Ошибка сохранения модерации");
            return;
          }
          closeModal();
          showToast("Настройки модерации сохранены");
        } catch {
          showToast("Не удалось связаться с сервером");
        } finally {
          saveModBtn.disabled = false;
        }
      });

      actions.append(cancelBtn, saveModBtn);
      wrap.appendChild(actions);
    } catch {
      wrap.replaceChildren();
      const err = document.createElement("p");
      err.className = "adm-modal-text";
      err.textContent = "Ошибка соединения с сервером.";
      wrap.appendChild(err);
    }
  }

  /* ---------- Events ---------- */
  el.coverFileInput.addEventListener("change", () => {
    const file = el.coverFileInput.files?.[0];
    if (file) uploadCoverFile(file);
  });

  el.newArtistBtn.addEventListener("click", openNewArtistModal);
  el.newReleaseBtn.addEventListener("click", () => createRelease(state.selectedArtistIdx));
  if (el.moderationBtn) el.moderationBtn.addEventListener("click", openModerationModal);
  el.downloadJsonBtn.addEventListener("click", downloadCatalogJson);
  el.saveBtn.addEventListener("click", saveCatalog);

  el.sidebarSearch.addEventListener("input", () => {
    state.searchQuery = el.sidebarSearch.value;
    el.sidebarSearchClear.hidden = state.searchQuery.length === 0;
    renderSidebar();
  });

  el.sidebarSearchClear.addEventListener("click", () => {
    el.sidebarSearch.value = "";
    state.searchQuery = "";
    el.sidebarSearchClear.hidden = true;
    renderSidebar();
    el.sidebarSearch.focus();
  });

  el.modalCloseBtn.addEventListener("click", closeModal);
  el.modalBackdrop.addEventListener("click", (e) => {
    if (e.target === el.modalBackdrop) closeModal();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !el.modalBackdrop.hidden) {
      closeModal();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && !el.workspace.hidden) {
      e.preventDefault();
      saveCatalog();
    }
  });

  window.addEventListener("beforeunload", (e) => {
    if (state.dirty) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  bootstrap();
})();
