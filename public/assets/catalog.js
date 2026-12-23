(() => {
  "use strict";

  const FAVORITES_KEY = "wsflp_favorites";
  const FOCUSABLE_SELECTOR =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  const TRANSLIT_MAP = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "zh", з: "z",
    и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
    с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh",
    щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  };

  const state = {
    catalog: [],
    releases: [],
    visibleReleaseList: [],
    tracks: [],
    tracksById: new Map(),
    favorites: new Set(),
    view: "releases", // "releases" | "tracks" | "favorites"
    selectedArtist: "all",
    unknownSlug: null,
    searchQuery: "",
    platform: "all", // "all" | "yandex" | "spotify"
    sortBy: "default",
    activeRelease: null,
    activeRandomTrack: null,
    modalTab: "tracks",
    commentCounts: {},
    commentsLoadingKey: null,
    lastFocusedEl: null,
    loadError: false,
  };

  const el = {
    heroSplit: document.getElementById("heroSplit"),
    welcomeBlock: document.getElementById("welcomeBlock"),
    backToCatalog: document.getElementById("backToCatalog"),
    heroTag: document.getElementById("heroTag"),
    heroTitle: document.getElementById("heroTitle"),
    artistCount: document.getElementById("artistCount"),
    projectCount: document.getElementById("projectCount"),
    songCount: document.getElementById("songCount"),
    randomTrackBtn: document.getElementById("randomTrackBtn"),
    artistNotFound: document.getElementById("artistNotFound"),
    artistNotFoundText: document.getElementById("artistNotFoundText"),
    notFoundBack: document.getElementById("notFoundBack"),
    artistsMeta: document.getElementById("artistsMeta"),
    artistsList: document.getElementById("artistsList"),
    viewTabs: Array.from(document.querySelectorAll("[data-view]")),
    tabCountReleases: document.getElementById("tabCountReleases"),
    tabCountTracks: document.getElementById("tabCountTracks"),
    tabCountFavorites: document.getElementById("tabCountFavorites"),
    clearFavoritesBtn: document.getElementById("clearFavoritesBtn"),
    resultsMeta: document.getElementById("resultsMeta"),
    searchInput: document.getElementById("searchInput"),
    searchClear: document.getElementById("searchClear"),
    platformButtons: Array.from(document.querySelectorAll("[data-platform]")),
    sortSelect: document.getElementById("sortSelect"),
    catalogOutput: document.getElementById("catalogOutput"),
    releaseModal: document.getElementById("releaseModal"),
    modalClose: document.getElementById("modalClose"),
    modalCoverBox: document.getElementById("modalCoverBox"),
    modalTitle: document.getElementById("modalTitle"),
    modalArtistLink: document.getElementById("modalArtistLink"),
    modalMeta: document.getElementById("modalMeta"),
    modalCopyBtn: document.getElementById("modalCopyBtn"),
    modalNavRow: document.getElementById("modalNavRow"),
    modalPrevRelease: document.getElementById("modalPrevRelease"),
    modalNextRelease: document.getElementById("modalNextRelease"),
    modalNavCounter: document.getElementById("modalNavCounter"),
    modalTracksHeading: document.getElementById("modalTracksHeading"),
    modalTrackList: document.getElementById("modalTrackList"),
    modalTabTracks: document.getElementById("modalTabTracks"),
    modalTabComments: document.getElementById("modalTabComments"),
    modalCommentsCount: document.getElementById("modalCommentsCount"),
    modalTracksPanel: document.getElementById("modalTracksPanel"),
    modalCommentsPanel: document.getElementById("modalCommentsPanel"),
    modalCommentsList: document.getElementById("modalCommentsList"),
    modalCommentForm: document.getElementById("modalCommentForm"),
    modalCommentAuthBar: document.getElementById("modalCommentAuthBar"),
    modalCommentUserBar: document.getElementById("modalCommentUserBar"),
    modalCommentUsername: document.getElementById("modalCommentUsername"),
    modalCommentLoginBtn: document.getElementById("modalCommentLoginBtn"),
    modalCommentAccountBtn: document.getElementById("modalCommentAccountBtn"),
    modalCommentAuthor: document.getElementById("modalCommentAuthor"),
    modalCommentText: document.getElementById("modalCommentText"),
    modalCommentError: document.getElementById("modalCommentError"),
    modalCommentSubmit: document.getElementById("modalCommentSubmit"),
    randomModal: document.getElementById("randomModal"),
    randomDialog: document.getElementById("randomDialog"),
    randomClose: document.getElementById("randomClose"),
    randomCoverBox: document.getElementById("randomCoverBox"),
    randomTrackTitle: document.getElementById("randomTrackTitle"),
    randomArtistLink: document.getElementById("randomArtistLink"),
    randomReleaseBtn: document.getElementById("randomReleaseBtn"),
    randomLinks: document.getElementById("randomLinks"),
    rerollBtn: document.getElementById("rerollBtn"),
    randomFavBtn: document.getElementById("randomFavBtn"),
    randomCopyBtn: document.getElementById("randomCopyBtn"),
    toastContainer: document.getElementById("toastContainer"),
    logoMeow: document.getElementById("logoMeow"),
    meowSound: document.getElementById("meowSound"),
  };

  /* ---------- Utilities ---------- */
  function artistSlug(name) {
    return String(name || "")
      .toLowerCase()
      .split("")
      .map((char) => (Object.prototype.hasOwnProperty.call(TRANSLIT_MAP, char) ? TRANSLIT_MAP[char] : char))
      .join("")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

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

  function formatReleasesCount(count) {
    return `${count} ${pluralize(count, "релиз", "релиза", "релизов")}`;
  }

  function formatArtistsCount(count) {
    return `${count} ${pluralize(count, "исполнитель", "исполнителя", "исполнителей")}`;
  }

  function getMonogram(title) {
    const cleaned = String(title || "WS").replace(/[^a-zA-Zа-яА-ЯёЁ0-9\s]/g, " ").trim();
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return cleaned.slice(0, 2).toUpperCase() || "WS";
  }

  function isModifiedClick(event) {
    return event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
  }

  function cssEscape(value) {
    if (window.CSS && typeof window.CSS.escape === "function") return window.CSS.escape(value);
    return String(value).replace(/"/g, '\\"');
  }

  function appendHighlightedText(container, text, query) {
    const str = String(text || "");
    const q = String(query || "").trim().toLowerCase();
    if (!q) {
      container.textContent = str;
      return;
    }

    const lower = str.toLowerCase();
    let idx = lower.indexOf(q);
    if (idx === -1) {
      container.textContent = str;
      return;
    }

    container.textContent = "";
    let cursor = 0;
    while (idx !== -1) {
      if (idx > cursor) {
        container.appendChild(document.createTextNode(str.slice(cursor, idx)));
      }
      const mark = document.createElement("mark");
      mark.className = "search-mark";
      mark.textContent = str.slice(idx, idx + q.length);
      container.appendChild(mark);
      cursor = idx + q.length;
      idx = lower.indexOf(q, cursor);
    }
    if (cursor < str.length) {
      container.appendChild(document.createTextNode(str.slice(cursor)));
    }
  }

  async function copyText(text, successMsg) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      showToast(successMsg || "Ссылка скопирована");
    } catch {
      showToast("Не удалось скопировать ссылку");
    }
  }

  /* ---------- Scroll lock & focus trap ---------- */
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

  function trapFocus(event, modalRoot) {
    if (event.key !== "Tab") return;
    const focusables = Array.from(modalRoot.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
      (node) => node.offsetParent !== null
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

  /* ---------- Persistence (Favorites) ---------- */
  function loadFavorites() {
    try {
      const raw = window.localStorage.getItem(FAVORITES_KEY);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? new Set(parsed.filter((id) => typeof id === "string")) : new Set();
    } catch {
      return new Set();
    }
  }

  function saveFavorites() {
    try {
      window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(Array.from(state.favorites)));
    } catch {
      // ignore storage errors
    }
  }

  function toggleFavorite(trackId, silent) {
    if (!trackId) return false;
    const adding = !state.favorites.has(trackId);
    if (adding) {
      state.favorites.add(trackId);
    } else {
      state.favorites.delete(trackId);
    }
    saveFavorites();
    syncFavoriteUI(trackId, true);
    updateTabCounts();

    if (!silent) {
      const track = state.tracksById.get(trackId);
      const label = track ? `«${track.title}»` : "Трек";
      showToast(adding ? `${label} в избранном` : `${label} убран из избранного`);
    }

    if (state.view === "favorites") {
      renderCurrentView();
    } else if (state.view === "releases") {
      updateReleaseCardFavNotes();
    }
    return adding;
  }

  function clearAllFavorites() {
    if (state.favorites.size === 0) return;
    const backup = Array.from(state.favorites);
    state.favorites.clear();
    saveFavorites();
    updateTabCounts();
    syncAllVisibleFavButtons();
    renderCurrentView();

    showToast("Избранное очищено", "Отменить", () => {
      state.favorites = new Set(backup);
      saveFavorites();
      updateTabCounts();
      syncAllVisibleFavButtons();
      renderCurrentView();
    });
  }

  function syncFavoriteUI(trackId, pop) {
    const isFav = state.favorites.has(trackId);
    document.querySelectorAll(`[data-fav-id="${cssEscape(trackId)}"]`).forEach((btn) => {
      updateHeartButtonState(btn, isFav);
      if (pop) {
        btn.classList.remove("is-pop");
        void btn.offsetWidth;
        btn.classList.add("is-pop");
      }
    });
    if (state.activeRandomTrack && state.activeRandomTrack.id === trackId) {
      updateRandomFavButton();
    }
  }

  function syncAllVisibleFavButtons() {
    document.querySelectorAll("[data-fav-id]").forEach((btn) => {
      const id = btn.dataset.favId;
      updateHeartButtonState(btn, state.favorites.has(id));
    });
    if (state.activeRandomTrack) updateRandomFavButton();
  }

  /* ---------- Toast ---------- */
  let toastTimer = null;
  function showToast(message, actionLabel, onAction) {
    const toast = document.createElement("div");
    toast.className = "toast";

    const text = document.createElement("span");
    text.textContent = message;
    toast.appendChild(text);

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
    toastTimer = window.setTimeout(() => {
      toast.remove();
    }, actionLabel ? 4500 : 2400);
  }

  /* ---------- SVG helpers ---------- */
  function createSvgIcon(kind) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", "none");

    if (kind === "heart") {
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.setAttribute("d", "M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z");
      svg.appendChild(p);
    } else if (kind === "yandex") {
      const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("cx", "12");
      c.setAttribute("cy", "12");
      c.setAttribute("r", "9");
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.setAttribute("d", "M10 15V9l5-1v6");
      svg.append(c, p);
    } else if (kind === "spotify") {
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.setAttribute("d", "M9 18V5l12-2v13");
      const c1 = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c1.setAttribute("cx", "6");
      c1.setAttribute("cy", "18");
      c1.setAttribute("r", "3");
      const c2 = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c2.setAttribute("cx", "18");
      c2.setAttribute("cy", "16");
      c2.setAttribute("r", "3");
      svg.append(p, c1, c2);
    }
    return svg;
  }

  function updateHeartButtonState(btn, isFav) {
    btn.classList.toggle("is-fav", isFav);
    btn.setAttribute("aria-pressed", isFav ? "true" : "false");
    btn.setAttribute("aria-label", isFav ? "Убрать из избранного" : "Добавить в избранное");
    btn.setAttribute("title", isFav ? "Убрать из избранного" : "В избранное");
    const svg = btn.querySelector("svg");
    if (svg) svg.setAttribute("fill", isFav ? "currentColor" : "none");
  }

  function createHeartButton(trackId) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "fav-btn";
    btn.dataset.favId = trackId;
    btn.appendChild(createSvgIcon("heart"));
    updateHeartButtonState(btn, state.favorites.has(trackId));
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      toggleFavorite(trackId, false);
    });
    return btn;
  }

  function createPlatformLink(type, url, compact) {
    const link = document.createElement("a");
    link.className = "platform-link";
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.appendChild(createSvgIcon(type));
    const label = document.createElement("span");
    label.textContent = type === "yandex" ? (compact ? "Яндекс" : "Яндекс Музыка") : "Spotify";
    link.appendChild(label);
    return link;
  }

  /* ---------- Media helpers ---------- */
  function createFallbackBox(title, mini) {
    const fallback = document.createElement("div");
    fallback.className = "cover-fallback" + (mini ? " is-mini" : "");
    const mark = document.createElement("span");
    mark.className = "cover-fallback-mark";
    mark.textContent = getMonogram(title);
    const label = document.createElement("span");
    label.className = "cover-fallback-label";
    label.textContent = title;
    fallback.append(mark, label);
    return fallback;
  }

  function buildCoverMedia(coverUrl, title, priority, mini) {
    const frag = document.createDocumentFragment();
    if (!coverUrl) {
      frag.appendChild(createFallbackBox(title, mini));
      return frag;
    }

    const img = document.createElement("img");
    img.className = "media-fade";
    img.alt = `Обложка ${title}`;
    img.width = mini ? 42 : 400;
    img.height = mini ? 42 : 400;
    img.decoding = "async";
    img.loading = priority === "high" || priority === "eager" ? "eager" : "lazy";
    if (priority === "high") img.fetchPriority = "high";
    img.referrerPolicy = "no-referrer";

    let triedWebp = /\.webp(\?.*)?$/i.test(coverUrl);
    img.addEventListener("error", () => {
      if (!triedWebp) {
        triedWebp = true;
        img.src = coverUrl.replace(/\.(png|jpe?g)(\?.*)?$/i, ".webp$2");
        return;
      }
      img.replaceWith(createFallbackBox(title, mini));
    });

    img.src = coverUrl;

    frag.appendChild(img);
    return frag;
  }

  /* ---------- Routing ---------- */
  function readRouteSlug() {
    const pathMatch = window.location.pathname.match(/^\/catalog\/([^/]+)\/?$/);
    if (pathMatch) {
      try {
        return decodeURIComponent(pathMatch[1]);
      } catch {
        return pathMatch[1];
      }
    }
    const hashMatch = window.location.hash.match(/^#\/catalog\/([^/]+)\/?$/);
    if (hashMatch) {
      try {
        return decodeURIComponent(hashMatch[1]);
      } catch {
        return hashMatch[1];
      }
    }
    return null;
  }

  function resolveArtistFromUrl() {
    const slug = readRouteSlug();
    if (!slug) {
      state.selectedArtist = "all";
      state.unknownSlug = null;
      return;
    }
    const found = state.catalog.find((entry) => entry.slug === slug);
    if (found) {
      state.selectedArtist = found.artist;
      state.unknownSlug = null;
    } else {
      state.selectedArtist = "all";
      state.unknownSlug = slug;
    }
  }

  function navigateToArtist(artistName) {
    const found = state.catalog.find((entry) => entry.artist === artistName);
    const nextPath = artistName === "all" || !found ? "/" : `/catalog/${found.slug}`;

    if (window.location.protocol !== "file:") {
      if (window.location.pathname !== nextPath || window.location.hash) {
        window.history.pushState({}, "", nextPath);
      }
    } else {
      window.location.hash = nextPath === "/" ? "" : `#${nextPath}`;
    }

    state.selectedArtist = artistName === "all" || !found ? "all" : found.artist;
    state.unknownSlug = null;
    renderHeaderAndHero();
    renderArtists();
    updateTabCounts();
    renderCurrentView();
  }

  /* ---------- Filtering & Sorting ---------- */
  function matchesPlatform(item, platform) {
    if (platform === "all") return true;
    return Boolean(item && item[platform]);
  }

  function getFilteredReleases() {
    const query = state.searchQuery.trim().toLowerCase();
    const list = [];

    for (const release of state.releases) {
      if (state.selectedArtist !== "all" && release.artist !== state.selectedArtist) continue;
      const songs = release.songs || [];
      const platSongs = songs.length ? songs.filter((s) => matchesPlatform(s, state.platform)) : [];
      const hasPlat =
        state.platform === "all" ||
        platSongs.length > 0 ||
        (songs.length === 0 && matchesPlatform(release, state.platform));
      if (!hasPlat) continue;

      let matchedSong = null;
      if (query) {
        const headerHit = release.searchHeader.includes(query);
        matchedSong =
          platSongs.find((s) => String(s.title || "").toLowerCase().includes(query)) || null;
        if (!headerHit && !matchedSong) continue;
      }

      const favCount = songs.reduce((n, s) => n + (state.favorites.has(s.id) ? 1 : 0), 0);
      list.push({ release, matchedSong, songCount: songs.length, favCount });
    }

    if (state.sortBy === "az") {
      list.sort((a, b) => a.release.displayTitle.localeCompare(b.release.displayTitle, "ru"));
    } else if (state.sortBy === "za") {
      list.sort((a, b) => b.release.displayTitle.localeCompare(a.release.displayTitle, "ru"));
    } else if (state.sortBy === "tracks") {
      list.sort(
        (a, b) =>
          b.songCount - a.songCount ||
          a.release.displayTitle.localeCompare(b.release.displayTitle, "ru")
      );
    }

    return list;
  }

  function getFilteredTracks(onlyFavorites) {
    const query = state.searchQuery.trim().toLowerCase();
    const list = [];

    for (const track of state.tracks) {
      if (onlyFavorites && !state.favorites.has(track.id)) continue;
      if (!onlyFavorites && state.selectedArtist !== "all" && track.artist !== state.selectedArtist) {
        continue;
      }
      if (!matchesPlatform(track, state.platform)) continue;
      if (query && !track.searchText.includes(query)) continue;
      list.push(track);
    }

    if (state.sortBy === "az") {
      list.sort((a, b) => a.title.localeCompare(b.title, "ru"));
    } else if (state.sortBy === "za") {
      list.sort((a, b) => b.title.localeCompare(a.title, "ru"));
    } else if (state.sortBy === "artist") {
      list.sort(
        (a, b) =>
          a.artist.localeCompare(b.artist, "ru") || a.title.localeCompare(b.title, "ru")
      );
    }

    return list;
  }

  function syncSortOptions() {
    const current = state.sortBy;
    const isReleases = state.view === "releases";
    const options = isReleases
      ? [
          { value: "default", label: "По умолчанию" },
          { value: "az", label: "А–Я" },
          { value: "za", label: "Я–А" },
          { value: "tracks", label: "Больше треков" },
        ]
      : [
          { value: "default", label: "По умолчанию" },
          { value: "az", label: "А–Я" },
          { value: "za", label: "Я–А" },
          { value: "artist", label: "По артисту" },
        ];

    const frag = document.createDocumentFragment();
    for (const opt of options) {
      const node = document.createElement("option");
      node.value = opt.value;
      node.textContent = opt.label;
      frag.appendChild(node);
    }
    el.sortSelect.replaceChildren(frag);

    const valid = options.some((o) => o.value === current);
    state.sortBy = valid ? current : "default";
    el.sortSelect.value = state.sortBy;
  }

  /* ---------- Rendering ---------- */
  function renderHeaderAndHero() {
    const isArtistPage = state.selectedArtist !== "all";
    el.welcomeBlock.hidden = isArtistPage;
    el.backToCatalog.hidden = !isArtistPage;
    el.heroSplit.classList.toggle("is-artist-mode", isArtistPage);

    if (state.unknownSlug) {
      el.artistNotFound.hidden = false;
      el.artistNotFoundText.textContent = `Исполнитель «${state.unknownSlug}» не найден — показан общий каталог.`;
    } else {
      el.artistNotFound.hidden = true;
    }

    if (isArtistPage) {
      const entry = state.catalog.find((item) => item.artist === state.selectedArtist);
      const relCount = entry ? entry.tracks.length : 0;
      const songCount = entry
        ? entry.tracks.reduce((sum, r) => sum + (r.songs || []).length, 0)
        : 0;
      el.heroTag.textContent = "ИСПОЛНИТЕЛЬ";
      el.heroTitle.textContent = state.selectedArtist;
      el.artistCount.textContent = "1";
      el.projectCount.textContent = String(relCount);
      el.songCount.textContent = String(songCount);
      document.title = `${state.selectedArtist} — WSFLP`;
    } else {
      el.heroTag.textContent = "МУЗЫКАЛЬНЫЙ АРХИВ";
      el.heroTitle.innerHTML = "Коллекция<br><span>перезаливов.</span>";
      el.artistCount.textContent = String(state.catalog.length);
      el.projectCount.textContent = String(state.releases.length);
      el.songCount.textContent = String(state.tracks.length);
      document.title = "WSFLP — Music Archive";
    }

    el.artistsMeta.textContent = formatArtistsCount(state.catalog.length);
  }

  function renderArtists() {
    const frag = document.createDocumentFragment();

    const allLink = document.createElement("a");
    allLink.className = "artist-btn" + (state.selectedArtist === "all" ? " active" : "");
    allLink.href = "/";
    allLink.textContent = "Все";
    allLink.addEventListener("click", (event) => {
      if (isModifiedClick(event)) return;
      event.preventDefault();
      navigateToArtist("all");
    });
    frag.appendChild(allLink);

    for (const entry of state.catalog) {
      const link = document.createElement("a");
      link.className = "artist-btn" + (state.selectedArtist === entry.artist ? " active" : "");
      link.href = `/catalog/${entry.slug}`;
      link.textContent = entry.artist;
      link.addEventListener("click", (event) => {
        if (isModifiedClick(event)) return;
        event.preventDefault();
        navigateToArtist(entry.artist);
      });
      frag.appendChild(link);
    }

    el.artistsList.replaceChildren(frag);
  }

  function updateTabCounts() {
    const scopeReleases =
      state.selectedArtist === "all"
        ? state.releases
        : state.releases.filter((r) => r.artist === state.selectedArtist);
    const scopeTracks =
      state.selectedArtist === "all"
        ? state.tracks
        : state.tracks.filter((t) => t.artist === state.selectedArtist);

    el.tabCountReleases.textContent = String(scopeReleases.length);
    el.tabCountTracks.textContent = String(scopeTracks.length);
    el.tabCountFavorites.textContent = String(state.favorites.size);
    el.clearFavoritesBtn.hidden = !(state.view === "favorites" && state.favorites.size > 0);
  }

  function updateReleaseCardFavNotes() {
    el.catalogOutput.querySelectorAll("[data-release-key]").forEach((card) => {
      const key = card.dataset.releaseKey;
      const rel = state.releases.find((r) => r.key === key);
      if (!rel) return;
      const favCount = (rel.songs || []).reduce((n, s) => n + (state.favorites.has(s.id) ? 1 : 0), 0);
      let badge = card.querySelector(".release-fav-note");
      if (favCount > 0) {
        if (!badge) {
          const meta = card.querySelector(".release-meta");
          if (meta) {
            const sep = document.createElement("span");
            sep.className = "meta-sep release-fav-sep";
            sep.setAttribute("aria-hidden", "true");
            sep.textContent = "·";
            badge = document.createElement("span");
            badge.className = "release-fav-note";
            meta.append(sep, badge);
          }
        }
        if (badge) badge.textContent = `♥ ${favCount}`;
      } else {
        const sep = card.querySelector(".release-fav-sep");
        if (sep) sep.remove();
        if (badge) badge.remove();
      }
    });
  }

  function renderCurrentView() {
    if (state.loadError) return;

    el.viewTabs.forEach((tab) => {
      const active = tab.dataset.view === state.view;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", active ? "true" : "false");
    });

    el.clearFavoritesBtn.hidden = !(state.view === "favorites" && state.favorites.size > 0);

    if (state.view === "releases") {
      renderReleasesView();
    } else if (state.view === "tracks") {
      renderTracksView(false);
    } else {
      renderTracksView(true);
    }
  }

  function renderReleasesView() {
    const results = getFilteredReleases();
    state.visibleReleaseList = results.map((item) => item.release);
    el.resultsMeta.textContent = formatReleasesCount(results.length);

    if (results.length === 0) {
      el.catalogOutput.replaceChildren(
        createEmptyState(
          "Ничего не найдено",
          "Попробуй изменить поисковый запрос, выбрать другую площадку или показать всех исполнителей.",
          "Сбросить фильтры",
          resetFilters
        )
      );
      return;
    }

    const query = state.searchQuery.trim();
    const grid = document.createElement("div");
    grid.className = "releases-grid";

    results.forEach(({ release, matchedSong, songCount, favCount }, index) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "release-card";
      card.dataset.releaseKey = release.key;
      card.style.animationDelay = `${Math.min(index * 12, 140)}ms`;
      card.setAttribute(
        "aria-label",
        `${release.displayTitle} — ${release.artist}, ${formatTracksCount(songCount)}`
      );

      const coverBox = document.createElement("div");
      coverBox.className = "cover-box";
      const priority = index < 6 ? "high" : index < 10 ? "eager" : "lazy";
      coverBox.appendChild(buildCoverMedia(release.cover, release.displayTitle, priority, false));

      const body = document.createElement("div");
      body.className = "release-body";

      const title = document.createElement("h3");
      title.className = "release-title";
      appendHighlightedText(title, release.displayTitle, query);

      const meta = document.createElement("div");
      meta.className = "release-meta";

      const artistSpan = document.createElement("span");
      appendHighlightedText(artistSpan, release.displaySubtitle, query);

      const sep = document.createElement("span");
      sep.className = "meta-sep";
      sep.setAttribute("aria-hidden", "true");
      sep.textContent = "·";

      const countSpan = document.createElement("span");
      countSpan.textContent = formatTracksCount(songCount);

      meta.append(artistSpan, sep, countSpan);

      if (favCount > 0) {
        const favSep = document.createElement("span");
        favSep.className = "meta-sep release-fav-sep";
        favSep.setAttribute("aria-hidden", "true");
        favSep.textContent = "·";
        const favNote = document.createElement("span");
        favNote.className = "release-fav-note";
        favNote.textContent = `♥ ${favCount}`;
        meta.append(favSep, favNote);
      }

      const commentCount = Number(state.commentCounts[release.key] || 0);
      if (commentCount > 0) {
        const cSep = document.createElement("span");
        cSep.className = "meta-sep release-comment-sep";
        cSep.setAttribute("aria-hidden", "true");
        cSep.textContent = "·";
        const cNote = document.createElement("span");
        cNote.className = "release-comment-note";
        cNote.textContent = `💬 ${commentCount}`;
        meta.append(cSep, cNote);
      }

      body.append(title, meta);

      if (matchedSong && matchedSong.title) {
        const matchLine = document.createElement("div");
        matchLine.className = "release-match";
        matchLine.appendChild(document.createTextNode("Трек: "));
        const span = document.createElement("span");
        appendHighlightedText(span, matchedSong.title, query);
        matchLine.appendChild(span);
        body.appendChild(matchLine);
      }

      card.append(coverBox, body);
      card.addEventListener("click", () => openReleaseModal(release, card));
      grid.appendChild(card);
    });

    el.catalogOutput.replaceChildren(grid);
  }

  function renderTracksView(onlyFavorites) {
    const list = getFilteredTracks(onlyFavorites);
    if (onlyFavorites && state.selectedArtist !== "all") {
      el.resultsMeta.textContent = `Все избранные · ${formatTracksCount(list.length)}`;
    } else {
      el.resultsMeta.textContent = formatTracksCount(list.length);
    }

    if (list.length === 0) {
      if (onlyFavorites && state.favorites.size === 0) {
        const empty = createEmptyState(
          "В избранном пока пусто",
          "Нажимай на сердечко рядом с любимым треком в таблице или в окне релиза — он сохранится прямо в этом браузере.",
          "Случайный трек",
          () => openRandomTrack(el.randomTrackBtn)
        );
        const browseBtn = document.createElement("button");
        browseBtn.type = "button";
        browseBtn.className = "btn-secondary";
        browseBtn.textContent = "Открыть все треки";
        browseBtn.addEventListener("click", () => switchView("tracks"));
        const actions = empty.querySelector(".empty-actions");
        if (actions) actions.appendChild(browseBtn);
        el.catalogOutput.replaceChildren(empty);
      } else {
        el.catalogOutput.replaceChildren(
          createEmptyState(
            "Треки не найдены",
            "Попробуй другой запрос, площадку или сбрось фильтры.",
            "Сбросить фильтры",
            resetFilters
          )
        );
      }
      return;
    }

    const query = state.searchQuery.trim();
    const table = document.createElement("div");
    table.className = "tracks-table";

    const head = document.createElement("div");
    head.className = "tracks-head";
    head.setAttribute("aria-hidden", "true");
    head.innerHTML =
      '<span>#</span><span>ТРЕК / РЕЛИЗ</span><span>ИСПОЛНИТЕЛЬ</span><span class="col-right">ПЛОЩАДКИ</span><span></span>';
    table.appendChild(head);

    list.forEach((track, idx) => {
      const row = document.createElement("div");
      row.className = "table-track-row";
      row.style.animationDelay = `${Math.min(idx * 8, 120)}ms`;

      const num = document.createElement("span");
      num.className = "track-idx";
      num.textContent = String(idx + 1).padStart(2, "0");

      const primary = document.createElement("div");
      primary.className = "track-primary";

      const coverBtn = document.createElement("button");
      coverBtn.type = "button";
      coverBtn.className = "mini-cover";
      coverBtn.setAttribute("aria-label", `Открыть релиз ${track.releaseTitle}`);
      coverBtn.appendChild(
        buildCoverMedia(track.cover, track.releaseTitle, idx < 6 ? "high" : "lazy", true)
      );
      coverBtn.addEventListener("click", () => openReleaseModal(track.release, coverBtn));

      const textBox = document.createElement("div");
      textBox.className = "track-text";

      const title = document.createElement("span");
      title.className = "track-title-main";
      appendHighlightedText(title, track.title, query);

      const relBtn = document.createElement("button");
      relBtn.type = "button";
      relBtn.className = "track-release-btn";

      const mobileArtist = document.createElement("span");
      mobileArtist.className = "mobile-artist-prefix";
      mobileArtist.textContent = `${track.artist} · `;
      const relSpan = document.createElement("span");
      appendHighlightedText(relSpan, track.releaseTitle, query);
      relBtn.append(mobileArtist, relSpan);

      relBtn.addEventListener("click", () => openReleaseModal(track.release, relBtn));

      textBox.append(title, relBtn);
      primary.append(coverBtn, textBox);

      const artistBtn = document.createElement("button");
      artistBtn.type = "button";
      artistBtn.className = "track-artist-btn";
      appendHighlightedText(artistBtn, track.artist, query);
      artistBtn.title = `Показать релизы: ${track.artist}`;
      artistBtn.addEventListener("click", () => {
        if (onlyFavorites) state.view = "tracks";
        navigateToArtist(track.artist);
      });

      const links = document.createElement("div");
      links.className = "track-links";
      if (track.yandex) links.appendChild(createPlatformLink("yandex", track.yandex, true));
      if (track.spotify) links.appendChild(createPlatformLink("spotify", track.spotify, true));

      const favBtn = createHeartButton(track.id);

      row.append(num, primary, artistBtn, links, favBtn);
      table.appendChild(row);
    });

    el.catalogOutput.replaceChildren(table);
  }

  function createEmptyState(headingText, descText, ctaLabel, onCta) {
    const box = document.createElement("div");
    box.className = "empty-state";
    const h = document.createElement("h4");
    h.textContent = headingText;
    const p = document.createElement("p");
    p.textContent = descText;
    const actions = document.createElement("div");
    actions.className = "empty-actions";

    if (ctaLabel && typeof onCta === "function") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn-primary";
      btn.textContent = ctaLabel;
      btn.addEventListener("click", onCta);
      actions.appendChild(btn);
    }

    box.append(h, p, actions);
    return box;
  }

  function switchView(nextView) {
    if (state.view === nextView) return;
    state.view = nextView;
    syncSortOptions();
    updateTabCounts();
    renderCurrentView();
  }

  function resetFilters() {
    state.searchQuery = "";
    state.platform = "all";
    state.sortBy = "default";
    el.searchInput.value = "";
    el.searchClear.hidden = true;
    syncPlatformButtons();
    syncSortOptions();
    if (state.selectedArtist !== "all") {
      navigateToArtist("all");
    } else {
      renderCurrentView();
    }
  }

  function syncPlatformButtons() {
    for (const btn of el.platformButtons) {
      const active = btn.dataset.platform === state.platform;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }
  }

  /* ---------- Modals ---------- */
  function getReleaseNavPool() {
    return state.visibleReleaseList.length > 0 ? state.visibleReleaseList : state.releases;
  }

  function chatCore() {
    return window.WSFLPChatCore || null;
  }

  function updateReleaseCardCommentBadges() {
    el.catalogOutput.querySelectorAll("[data-release-key]").forEach((card) => {
      const key = card.dataset.releaseKey;
      const count = Number(state.commentCounts[key] || 0);
      let badge = card.querySelector(".release-comment-note");
      if (count > 0) {
        if (!badge) {
          const meta = card.querySelector(".release-meta");
          if (meta) {
            const sep = document.createElement("span");
            sep.className = "meta-sep release-comment-sep";
            sep.setAttribute("aria-hidden", "true");
            sep.textContent = "·";
            badge = document.createElement("span");
            badge.className = "release-comment-note";
            meta.append(sep, badge);
          }
        }
        if (badge) badge.textContent = `💬 ${count}`;
      } else {
        const sep = card.querySelector(".release-comment-sep");
        if (sep) sep.remove();
        if (badge) badge.remove();
      }
    });
  }

  async function loadCommentCounts() {
    const core = chatCore();
    if (!core) return;
    try {
      const res = await core.apiJson("/api/comments?counts=1");
      if (res.ok && res.data && res.data.counts && typeof res.data.counts === "object") {
        state.commentCounts = res.data.counts;
        updateReleaseCardCommentBadges();
        if (state.activeRelease && el.modalCommentsCount) {
          el.modalCommentsCount.textContent = String(state.commentCounts[state.activeRelease.key] || 0);
        }
      }
    } catch {
      // non-blocking
    }
  }

  function setModalTab(tab) {
    const next = tab === "comments" ? "comments" : "tracks";
    state.modalTab = next;
    if (!el.modalTabTracks || !el.modalTabComments || !el.modalTracksPanel || !el.modalCommentsPanel) return;
    const isComments = next === "comments";
    el.modalTabTracks.classList.toggle("is-active", !isComments);
    el.modalTabTracks.setAttribute("aria-selected", isComments ? "false" : "true");
    el.modalTabComments.classList.toggle("is-active", isComments);
    el.modalTabComments.setAttribute("aria-selected", isComments ? "true" : "false");
    el.modalTracksPanel.hidden = isComments;
    el.modalCommentsPanel.hidden = !isComments;
  }

  function syncCommentAuthUi(user) {
    if (!el.modalCommentAuthBar || !el.modalCommentUserBar) return;
    if (user && user.username) {
      el.modalCommentAuthBar.hidden = true;
      el.modalCommentUserBar.hidden = false;
      if (el.modalCommentUsername) el.modalCommentUsername.textContent = user.username;
    } else {
      el.modalCommentAuthBar.hidden = false;
      el.modalCommentUserBar.hidden = true;
    }
  }

  function renderCommentsList(comments) {
    if (!el.modalCommentsList) return;
    const core = chatCore();
    if (!Array.isArray(comments) || comments.length === 0) {
      const empty = document.createElement("div");
      empty.className = "comments-empty";
      empty.textContent = "Пока нет комментариев. Напиши первый!";
      el.modalCommentsList.replaceChildren(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    comments.forEach((c) => {
      const card = document.createElement("article");
      card.className = "comment-card";
      card.dataset.commentId = String(c.id || "");

      const head = document.createElement("div");
      head.className = "comment-card-head";

      const authorWrap = document.createElement("div");
      authorWrap.className = "comment-author-wrap";
      const author = document.createElement("span");
      author.className = "comment-author";
      author.textContent = String(c.author || "Гость");
      if (c.color) author.style.color = String(c.color);
      authorWrap.appendChild(author);

      if (c.verified) {
        const badge = document.createElement("span");
        badge.className = "comment-badge";
        badge.textContent = "✓";
        badge.title = "Зарегистрированный пользователь";
        authorWrap.appendChild(badge);
      }

      const metaRight = document.createElement("div");
      metaRight.className = "comment-meta-right";
      const time = document.createElement("span");
      time.className = "comment-time";
      time.textContent = core ? core.formatRelativeTime(c.createdAt) : "";
      metaRight.appendChild(time);

      if (c.canDelete) {
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "comment-del-btn";
        delBtn.textContent = "Удалить";
        delBtn.addEventListener("click", async () => {
          if (!core || !state.activeRelease) return;
          delBtn.disabled = true;
          try {
            const res = await core.apiJson(`/api/comments/${encodeURIComponent(c.id)}`, { method: "DELETE" });
            if (res.ok) {
              card.remove();
              const releaseKey = state.activeRelease.key;
              const nextCount = Math.max(0, Number(state.commentCounts[releaseKey] || 1) - 1);
              if (nextCount > 0) state.commentCounts[releaseKey] = nextCount;
              else delete state.commentCounts[releaseKey];
              if (el.modalCommentsCount) el.modalCommentsCount.textContent = String(nextCount);
              updateReleaseCardCommentBadges();
              if (!el.modalCommentsList.querySelector(".comment-card")) {
                renderCommentsList([]);
              }
              showToast("Комментарий удалён");
            } else {
              delBtn.disabled = false;
              showToast(res.data?.error || "Не удалось удалить комментарий");
            }
          } catch {
            delBtn.disabled = false;
            showToast("Ошибка соединения");
          }
        });
        metaRight.appendChild(delBtn);
      }

      head.append(authorWrap, metaRight);

      const body = document.createElement("div");
      body.className = "comment-text";
      body.textContent = String(c.text || "");

      card.append(head, body);
      frag.appendChild(card);
    });

    el.modalCommentsList.replaceChildren(frag);
  }

  async function loadCommentsForRelease(releaseKey) {
    if (!el.modalCommentsList) return;
    const core = chatCore();
    if (!core) return;
    state.commentsLoadingKey = releaseKey;
    if (el.modalCommentsCount) {
      el.modalCommentsCount.textContent = String(state.commentCounts[releaseKey] || 0);
    }
    if (el.modalCommentError) el.modalCommentError.textContent = "";

    const loading = document.createElement("div");
    loading.className = "comments-empty";
    loading.textContent = "Загружаю комментарии…";
    el.modalCommentsList.replaceChildren(loading);

    try {
      const res = await core.apiJson(`/api/comments?releaseKey=${encodeURIComponent(releaseKey)}`);
      if (state.commentsLoadingKey !== releaseKey) return;
      if (!res.ok) {
        const errBox = document.createElement("div");
        errBox.className = "comments-empty";
        errBox.textContent = res.data?.error || "Не удалось загрузить комментарии.";
        el.modalCommentsList.replaceChildren(errBox);
        return;
      }
      const list = Array.isArray(res.data.comments) ? res.data.comments : [];
      state.commentCounts[releaseKey] = list.length;
      if (el.modalCommentsCount) el.modalCommentsCount.textContent = String(list.length);
      updateReleaseCardCommentBadges();
      renderCommentsList(list);
    } catch {
      if (state.commentsLoadingKey !== releaseKey) return;
      const errBox = document.createElement("div");
      errBox.className = "comments-empty";
      errBox.textContent = "Ошибка соединения при загрузке комментариев.";
      el.modalCommentsList.replaceChildren(errBox);
    }
  }

  function populateReleaseModal(release) {
    state.activeRelease = release;

    el.modalCoverBox.replaceChildren(buildCoverMedia(release.cover, release.displayTitle, "high", false));
    el.modalTitle.textContent = release.displayTitle;
    el.modalArtistLink.textContent = release.artist;
    el.modalArtistLink.href = `/catalog/${release.artistSlug}`;
    el.modalArtistLink.onclick = (event) => {
      if (isModifiedClick(event)) return;
      event.preventDefault();
      closeReleaseModal(false);
      navigateToArtist(release.artist);
    };

    const songs = release.songs || [];
    const query = state.searchQuery.trim();
    const queryLower = query.toLowerCase();
    el.modalMeta.textContent = formatTracksCount(songs.length);
    el.modalTracksHeading.textContent = songs.length > 0 ? `ТРЕКЛИСТ · ${songs.length}` : "ССЫЛКИ НА РЕЛИЗ";

    el.modalCopyBtn.onclick = () => {
      const url = `${window.location.origin}/catalog/${release.artistSlug}`;
      copyText(url, `Ссылка на ${release.artist} скопирована`);
    };

    const pool = getReleaseNavPool();
    const idx = pool.findIndex((item) => item.key === release.key);
    const canNav = pool.length > 1 && idx !== -1;
    el.modalNavRow.hidden = !canNav;
    if (canNav) {
      el.modalNavCounter.textContent = `${idx + 1} / ${pool.length}`;
    }

    const frag = document.createDocumentFragment();
    if (songs.length > 0) {
      songs.forEach((song, i) => {
        const row = document.createElement("div");
        const isMatch = Boolean(queryLower && String(song.title || "").toLowerCase().includes(queryLower));
        row.className = "modal-track-row" + (isMatch ? " is-match" : "");

        const num = document.createElement("span");
        num.className = "track-idx";
        num.textContent = String(i + 1).padStart(2, "0");

        const name = document.createElement("span");
        name.className = "modal-track-name";
        appendHighlightedText(name, song.title, query);

        const links = document.createElement("div");
        links.className = "track-links";
        if (song.yandex) links.appendChild(createPlatformLink("yandex", song.yandex, true));
        if (song.spotify) links.appendChild(createPlatformLink("spotify", song.spotify, true));

        const favBtn = createHeartButton(song.id);

        row.append(num, name, links, favBtn);
        frag.appendChild(row);
      });
    } else {
      const row = document.createElement("div");
      row.className = "modal-track-row";
      const num = document.createElement("span");
      num.className = "track-idx";
      num.textContent = "—";
      const name = document.createElement("span");
      name.className = "modal-track-name";
      name.textContent = release.displayTitle;
      const links = document.createElement("div");
      links.className = "track-links";
      if (release.yandex) links.appendChild(createPlatformLink("yandex", release.yandex, true));
      if (release.spotify) links.appendChild(createPlatformLink("spotify", release.spotify, true));
      const spacer = document.createElement("span");
      row.append(num, name, links, spacer);
      frag.appendChild(row);
    }

    el.modalTrackList.replaceChildren(frag);
    el.modalTrackList.scrollTop = 0;

    setModalTab(state.modalTab);
    loadCommentsForRelease(release.key);
  }

  function stepReleaseModal(delta) {
    if (!state.activeRelease) return;
    const pool = getReleaseNavPool();
    const idx = pool.findIndex((item) => item.key === state.activeRelease.key);
    if (pool.length <= 1 || idx === -1) return;
    const nextIdx = (idx + delta + pool.length) % pool.length;
    populateReleaseModal(pool[nextIdx]);
  }

  function openReleaseModal(release, triggerEl) {
    closeRandomModal(false);
    state.lastFocusedEl = triggerEl || document.activeElement;
    populateReleaseModal(release);
    el.releaseModal.classList.add("open");
    el.releaseModal.setAttribute("aria-hidden", "false");
    lockScroll();
    el.modalClose.focus({ preventScroll: true });
  }

  function closeReleaseModal(restoreFocus = true) {
    if (!state.activeRelease) return;
    state.activeRelease = null;
    el.releaseModal.classList.remove("open");
    el.releaseModal.setAttribute("aria-hidden", "true");
    if (!state.activeRandomTrack) unlockScroll();
    if (restoreFocus && state.lastFocusedEl && typeof state.lastFocusedEl.focus === "function") {
      state.lastFocusedEl.focus({ preventScroll: true });
    }
    state.lastFocusedEl = null;
  }

  function pickRandomTrack() {
    const filtered = getFilteredTracks(state.view === "favorites");
    const usedFallback = filtered.length === 0 && state.tracks.length > 0;
    const pool = usedFallback ? state.tracks : filtered;
    if (!pool.length) return { track: null, usedFallback: false };
    if (pool.length === 1) return { track: pool[0], usedFallback };

    let candidate = pool[Math.floor(Math.random() * pool.length)];
    let guard = 0;
    while (state.activeRandomTrack && candidate.id === state.activeRandomTrack.id && guard < 12) {
      candidate = pool[Math.floor(Math.random() * pool.length)];
      guard++;
    }
    return { track: candidate, usedFallback };
  }

  function updateRandomFavButton() {
    const track = state.activeRandomTrack;
    if (!track) return;
    const isFav = state.favorites.has(track.id);
    const label = document.createElement("span");
    label.textContent = isFav ? "В избранном" : "В избранное";
    const icon = createSvgIcon("heart");
    icon.setAttribute("fill", isFav ? "currentColor" : "none");
    el.randomFavBtn.classList.toggle("is-fav-active", isFav);
    el.randomFavBtn.replaceChildren(icon, label);
  }

  function populateRandomModal(track) {
    state.activeRandomTrack = track;
    el.randomCoverBox.replaceChildren(buildCoverMedia(track.cover, track.releaseTitle, "high", false));
    el.randomTrackTitle.textContent = track.title;
    el.randomArtistLink.textContent = track.artist;
    el.randomArtistLink.href = `/catalog/${track.artistSlug}`;
    el.randomArtistLink.onclick = (event) => {
      if (isModifiedClick(event)) return;
      event.preventDefault();
      closeRandomModal(false);
      navigateToArtist(track.artist);
    };

    el.randomReleaseBtn.textContent = track.releaseTitle;
    el.randomReleaseBtn.onclick = () => {
      closeRandomModal(false);
      openReleaseModal(track.release, el.randomTrackBtn);
    };

    const linksFrag = document.createDocumentFragment();
    if (track.yandex) linksFrag.appendChild(createPlatformLink("yandex", track.yandex, false));
    if (track.spotify) linksFrag.appendChild(createPlatformLink("spotify", track.spotify, false));
    el.randomLinks.replaceChildren(linksFrag);

    el.randomCopyBtn.onclick = () => {
      const shareUrl = track.yandex || track.spotify || `${window.location.origin}/catalog/${track.artistSlug}`;
      copyText(shareUrl, `Ссылка на «${track.title}» скопирована`);
    };

    updateRandomFavButton();

    el.randomDialog.classList.remove("spotlight-bump");
    void el.randomDialog.offsetWidth;
    el.randomDialog.classList.add("spotlight-bump");
  }

  function openRandomTrack(triggerEl) {
    const { track, usedFallback } = pickRandomTrack();
    if (!track) return;
    closeReleaseModal(false);
    state.lastFocusedEl = triggerEl || document.activeElement;
    populateRandomModal(track);
    el.randomModal.classList.add("open");
    el.randomModal.setAttribute("aria-hidden", "false");
    lockScroll();
    el.rerollBtn.focus({ preventScroll: true });

    if (usedFallback) {
      showToast("В текущем фильтре пусто — выбрали из всего архива");
    }
  }

  function closeRandomModal(restoreFocus = true) {
    if (!state.activeRandomTrack) return;
    state.activeRandomTrack = null;
    el.randomModal.classList.remove("open");
    el.randomModal.setAttribute("aria-hidden", "true");
    if (!state.activeRelease) unlockScroll();
    if (restoreFocus && state.lastFocusedEl && typeof state.lastFocusedEl.focus === "function") {
      state.lastFocusedEl.focus({ preventScroll: true });
    }
    state.lastFocusedEl = null;
  }

  /* ---------- Data loading ---------- */
  async function fetchJsonWithFallback(paths) {
    let lastError = null;
    for (const url of paths) {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError || new Error("Fetch failed");
  }

  async function loadCatalog() {
    try {
      const raw = await fetchJsonWithFallback(["/data/music.json", "./data/music.json"]);
      if (!Array.isArray(raw)) throw new Error("Неверный формат music.json");

      const usedSlugs = new Set();
      const usedTrackIds = new Set();

      state.catalog = raw.map((entry) => {
        const baseSlug = artistSlug(entry.artist) || "artist";
        let uniqueSlug = baseSlug;
        let suffix = 2;
        while (usedSlugs.has(uniqueSlug)) uniqueSlug = `${baseSlug}-${suffix++}`;
        usedSlugs.add(uniqueSlug);
        return {
          ...entry,
          slug: uniqueSlug,
          tracks: Array.isArray(entry.tracks) ? entry.tracks : [],
        };
      });

      state.releases = [];
      state.tracks = [];
      state.tracksById = new Map();

      for (const entry of state.catalog) {
        for (const profile of entry.tracks) {
          const displayTitle = profile.cardTitle || profile.title || "Без названия";
          const displaySubtitle = profile.cardSubtitle || entry.artist;
          const releaseKey = `${entry.slug}::${profile.title}`;
          const releaseObj = {
            ...profile,
            key: releaseKey,
            artist: entry.artist,
            artistSlug: entry.slug,
            displayTitle,
            displaySubtitle,
            songs: [],
            searchHeader: `${displayTitle} ${profile.title || ""} ${entry.artist}`.toLowerCase(),
          };

          const rawSongs = Array.isArray(profile.songs) ? profile.songs : [];
          for (const song of rawSongs) {
            const baseId = `${entry.slug}::${profile.title}::${song.title}`;
            let id = baseId;
            let n = 2;
            while (usedTrackIds.has(id)) id = `${baseId}#${n++}`;
            usedTrackIds.add(id);

            const trackObj = {
              id,
              title: song.title || "Без названия",
              yandex: song.yandex || "",
              spotify: song.spotify || "",
              artist: entry.artist,
              artistSlug: entry.slug,
              releaseTitle: displayTitle,
              cover: profile.cover || "",
              release: releaseObj,
              searchText: `${song.title || ""} ${displayTitle} ${profile.title || ""} ${entry.artist}`.toLowerCase(),
            };
            releaseObj.songs.push(trackObj);
            state.tracks.push(trackObj);
            state.tracksById.set(id, trackObj);
          }

          state.releases.push(releaseObj);
        }
      }

      // Drop stale favorite IDs no longer in catalog
      let pruned = false;
      for (const id of Array.from(state.favorites)) {
        if (!state.tracksById.has(id)) {
          state.favorites.delete(id);
          pruned = true;
        }
      }
      if (pruned) saveFavorites();

      resolveArtistFromUrl();
      renderHeaderAndHero();
      renderArtists();
      syncSortOptions();
      updateTabCounts();
      renderCurrentView();
      loadCommentCounts();
    } catch {
      state.loadError = true;
      const isFile = window.location.protocol === "file:";
      el.catalogOutput.replaceChildren(
        createEmptyState(
          "Не удалось загрузить каталог",
          isFile
            ? "Браузер блокирует чтение JSON напрямую с диска. Запусти сайт через start.bat (Windows) или start.sh (Linux/macOS)."
            : "Проверь, что файл public/data/music.json доступен и содержит корректный JSON.",
          "Попробовать снова",
          () => {
            state.loadError = false;
            loadCatalog();
          }
        )
      );
    }
  }

  /* ---------- Events ---------- */
  function setupEvents() {
    el.backToCatalog.addEventListener("click", (event) => {
      if (isModifiedClick(event)) return;
      event.preventDefault();
      navigateToArtist("all");
    });

    el.notFoundBack.addEventListener("click", (event) => {
      if (isModifiedClick(event)) return;
      event.preventDefault();
      navigateToArtist("all");
    });

    el.randomTrackBtn.addEventListener("click", () => openRandomTrack(el.randomTrackBtn));
    el.rerollBtn.addEventListener("click", () => {
      const { track, usedFallback } = pickRandomTrack();
      if (track) populateRandomModal(track);
      if (usedFallback) showToast("В текущем фильтре пусто — выбрали из всего архива");
    });
    el.randomFavBtn.addEventListener("click", () => {
      if (state.activeRandomTrack) toggleFavorite(state.activeRandomTrack.id, false);
    });

    el.modalPrevRelease.addEventListener("click", () => stepReleaseModal(-1));
    el.modalNextRelease.addEventListener("click", () => stepReleaseModal(1));

    el.viewTabs.forEach((tab) => {
      tab.addEventListener("click", () => switchView(tab.dataset.view));
    });

    el.clearFavoritesBtn.addEventListener("click", clearAllFavorites);

    let searchTimer = null;
    el.searchInput.addEventListener("input", (event) => {
      const value = event.target.value;
      el.searchClear.hidden = value.length === 0;
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(() => {
        state.searchQuery = value;
        renderCurrentView();
      }, 75);
    });

    el.searchClear.addEventListener("click", () => {
      el.searchInput.value = "";
      el.searchClear.hidden = true;
      state.searchQuery = "";
      renderCurrentView();
      el.searchInput.focus();
    });

    el.platformButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        state.platform = btn.dataset.platform || "all";
        syncPlatformButtons();
        renderCurrentView();
      });
    });

    el.sortSelect.addEventListener("change", (event) => {
      state.sortBy = event.target.value;
      renderCurrentView();
    });

    if (el.modalTabTracks) {
      el.modalTabTracks.addEventListener("click", () => setModalTab("tracks"));
    }
    if (el.modalTabComments) {
      el.modalTabComments.addEventListener("click", () => {
        setModalTab("comments");
        if (state.activeRelease) loadCommentsForRelease(state.activeRelease.key);
      });
    }
    if (el.modalCommentLoginBtn) {
      el.modalCommentLoginBtn.addEventListener("click", () => {
        const core = chatCore();
        if (core) core.openAuthModal("register");
      });
    }
    if (el.modalCommentAccountBtn) {
      el.modalCommentAccountBtn.addEventListener("click", () => {
        if (window.WSFLPChatWidget && typeof window.WSFLPChatWidget.open === "function") {
          window.WSFLPChatWidget.open();
        } else {
          window.location.href = "/chat/";
        }
      });
    }
    if (el.modalCommentText) {
      el.modalCommentText.addEventListener("input", () => {
        const core = chatCore();
        if (!el.modalCommentError) return;
        if (core && core.looksLikeLink(el.modalCommentText.value)) {
          el.modalCommentError.textContent = "Ссылки в комментариях запрещены.";
        } else {
          el.modalCommentError.textContent = "";
        }
      });
    }
    if (el.modalCommentForm) {
      el.modalCommentForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const core = chatCore();
        if (!core || !state.activeRelease || !el.modalCommentText) return;
        const user = core.getState().user;
        const text = el.modalCommentText.value.trim();
        const author = el.modalCommentAuthor ? el.modalCommentAuthor.value.trim() : "";

        el.modalCommentError.textContent = "";
        if (!user && author.length < 2) {
          el.modalCommentError.textContent = "Укажи имя (минимум 2 символа) или войди в аккаунт.";
          return;
        }
        if (text.length < 2) {
          el.modalCommentError.textContent = "Напиши комментарий (минимум 2 символа).";
          return;
        }
        if (core.looksLikeLink(text) || (!user && core.looksLikeLink(author))) {
          el.modalCommentError.textContent = "Ссылки в комментариях запрещены.";
          return;
        }

        el.modalCommentSubmit.disabled = true;
        try {
          const res = await core.apiJson("/api/comments", {
            method: "POST",
            body: JSON.stringify({
              releaseKey: state.activeRelease.key,
              author: user ? undefined : author,
              text,
            }),
          });
          if (!res.ok) {
            el.modalCommentError.textContent = res.data?.error || "Не удалось отправить комментарий.";
            return;
          }
          el.modalCommentText.value = "";
          if (!user && author) {
            try { localStorage.setItem("wsflp_guest_name", author); } catch {}
          }
          await loadCommentsForRelease(state.activeRelease.key);
          showToast("Комментарий добавлен");
        } catch {
          el.modalCommentError.textContent = "Ошибка соединения с сервером.";
        } finally {
          el.modalCommentSubmit.disabled = false;
        }
      });
    }

    if (el.modalCommentAuthor) {
      try {
        const savedName = localStorage.getItem("wsflp_guest_name");
        if (savedName) el.modalCommentAuthor.value = savedName;
      } catch {}
    }

    const coreRef = chatCore();
    if (coreRef) {
      coreRef.onAuthChange(({ user }) => {
        syncCommentAuthUi(user);
        if (state.activeRelease && state.modalTab === "comments") {
          loadCommentsForRelease(state.activeRelease.key);
        }
      });
      coreRef.fetchMe();
    }

    el.modalClose.addEventListener("click", () => closeReleaseModal(true));
    el.releaseModal.addEventListener("click", (event) => {
      if (event.target === el.releaseModal) closeReleaseModal(true);
    });

    el.randomClose.addEventListener("click", () => closeRandomModal(true));
    el.randomModal.addEventListener("click", (event) => {
      if (event.target === el.randomModal) closeRandomModal(true);
    });

    document.addEventListener("keydown", (event) => {
      const inEditable =
        document.activeElement?.tagName === "INPUT" ||
        document.activeElement?.tagName === "TEXTAREA" ||
        document.activeElement?.isContentEditable;
      if (state.activeRelease) {
        if (event.key === "Escape") closeReleaseModal(true);
        else if (!inEditable && event.key === "ArrowLeft") stepReleaseModal(-1);
        else if (!inEditable && event.key === "ArrowRight") stepReleaseModal(1);
        else trapFocus(event, el.releaseModal);
        return;
      }

      if (state.activeRandomTrack) {
        if (event.key === "Escape") closeRandomModal(true);
        else trapFocus(event, el.randomModal);
        return;
      }

      if (
        event.key === "/" &&
        document.activeElement !== el.searchInput &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        event.preventDefault();
        el.searchInput.focus();
      }
    });

    window.addEventListener("popstate", () => {
      if (!state.catalog.length) return;
      closeReleaseModal(false);
      closeRandomModal(false);
      resolveArtistFromUrl();
      renderHeaderAndHero();
      renderArtists();
      updateTabCounts();
      renderCurrentView();
    });

    el.logoMeow.addEventListener("click", () => {
      el.logoMeow.classList.remove("is-meowing");
      void el.logoMeow.offsetWidth;
      el.logoMeow.classList.add("is-meowing");
      if (el.meowSound) {
        el.meowSound.currentTime = 0;
        el.meowSound.play().catch(() => {
          console.info("Добавь public/sounds/meow.mp3 или meow.wav, чтобы логотип мяукал.");
        });
      }
    });

    window.addEventListener("storage", (event) => {
      if (event.key === FAVORITES_KEY) {
        state.favorites = loadFavorites();
        updateTabCounts();
        syncAllVisibleFavButtons();
        if (state.view === "favorites") renderCurrentView();
        else if (state.view === "releases") updateReleaseCardFavNotes();
      }
    });
  }

  state.favorites = loadFavorites();
  setupEvents();
  loadCatalog();
})();
