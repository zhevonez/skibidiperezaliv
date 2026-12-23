(() => {
  "use strict";

  const AUTH_LISTENERS = new Set();
  const authState = {
    user: null,
    isAdmin: false,
    loaded: false,
  };

  function emitAuth() {
    AUTH_LISTENERS.forEach((fn) => {
      try {
        fn({ user: authState.user, isAdmin: authState.isAdmin });
      } catch {
        // ignore listener errors
      }
    });
  }

  function onAuthChange(fn) {
    AUTH_LISTENERS.add(fn);
    if (authState.loaded) {
      fn({ user: authState.user, isAdmin: authState.isAdmin });
    }
    return () => AUTH_LISTENERS.delete(fn);
  }

  async function apiJson(url, options = {}) {
    const headers = Object.assign(
      { "X-Requested-With": "XMLHttpRequest" },
      options.headers || {}
    );
    if (options.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    const res = await fetch(url, {
      ...options,
      headers,
      credentials: "same-origin",
      cache: "no-store",
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  async function fetchMe(force = false) {
    if (authState.loaded && !force) {
      return { user: authState.user, isAdmin: authState.isAdmin };
    }
    try {
      const res = await apiJson("/api/auth/me");
      if (res.ok) {
        authState.user = res.data.user || null;
        authState.isAdmin = Boolean(res.data.isAdmin);
      }
    } catch {
      // keep existing state
    } finally {
      authState.loaded = true;
      emitAuth();
    }
    return { user: authState.user, isAdmin: authState.isAdmin };
  }

  async function login(username, password) {
    const res = await apiJson("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    if (res.ok) {
      authState.user = res.data.user || null;
      authState.loaded = true;
      emitAuth();
    }
    return res;
  }

  async function register(username, password, email) {
    const res = await apiJson("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ username, password, email }),
    });
    if (res.ok) {
      authState.user = res.data.user || null;
      authState.loaded = true;
      emitAuth();
    }
    return res;
  }

  async function logout() {
    await apiJson("/api/auth/logout", { method: "POST" }).catch(() => {});
    authState.user = null;
    authState.loaded = true;
    emitAuth();
  }

  /* ---------- Web Crypto E2EE (AES-256-GCM + PBKDF2) ---------- */
  function bytesToB64(bytes) {
    let bin = "";
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
    return btoa(bin);
  }

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function deriveRoomKey(passphrase, roomId) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error("Web Crypto API недоступен (требуется HTTPS или localhost).");
    }
    const enc = new TextEncoder();
    const keyMaterial = await window.crypto.subtle.importKey(
      "raw",
      enc.encode(passphrase),
      "PBKDF2",
      false,
      ["deriveKey"]
    );
    const salt = enc.encode(`wsflp-e2ee-room-v1::${roomId}`);
    return window.crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt,
        iterations: 120000,
        hash: "SHA-256",
      },
      keyMaterial,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  async function encryptE2EE(cryptoKey, plaintext) {
    const enc = new TextEncoder();
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const ctBuf = await window.crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      cryptoKey,
      enc.encode(String(plaintext))
    );
    return {
      alg: "e2ee-aes-256-gcm",
      iv: bytesToB64(iv),
      ct: bytesToB64(new Uint8Array(ctBuf)),
    };
  }

  async function decryptE2EE(cryptoKey, payload) {
    if (!cryptoKey || !payload || !payload.iv || !payload.ct) return null;
    try {
      const iv = b64ToBytes(payload.iv);
      const ct = b64ToBytes(payload.ct);
      const plainBuf = await window.crypto.subtle.decrypt(
        { name: "AES-GCM", iv },
        cryptoKey,
        ct
      );
      return new TextDecoder().decode(plainBuf);
    } catch {
      return null;
    }
  }

  /* ---------- Client-side instant link hint ---------- */
  const CLIENT_LINK_RE =
    /(?:https?|ftp|tg|mailto|javascript)\s*:|\bwww\s*[.,]\s*[a-zа-я0-9-]+|\b(?:t\.me|telegram\.me|vk\.com|vk\.cc|youtu\.be|discord\.gg|bit\.ly|clck\.ru|tinyurl\.com)\b|\b[a-zа-я0-9-]{2,}\.(?:com|ru|net|org|me|gg|io|ly|cc|xyz|info|biz|tv|ua|kz|by|dev|app|site|online|shop|club|top|su|rf|рф|link|click)\b/i;

  function looksLikeLink(text) {
    return CLIENT_LINK_RE.test(String(text || ""));
  }

  /* ---------- Formatting ---------- */
  function formatTime(ts) {
    const d = new Date(ts);
    const now = new Date();
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) return `${hh}:${mm}`;
    const day = String(d.getDate()).padStart(2, "0");
    const mon = String(d.getMonth() + 1).padStart(2, "0");
    return `${day}.${mon} ${hh}:${mm}`;
  }

  function formatRelativeTime(ts) {
    const diff = Math.max(0, Date.now() - Number(ts || 0));
    const sec = Math.floor(diff / 1000);
    if (sec < 45) return "только что";
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min} мин. назад`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr} ч. назад`;
    return formatTime(ts);
  }

  /* ---------- WebSocket Client (auto-reconnect + heartbeat) ---------- */
  function createSocketClient(handlers = {}) {
    let ws = null;
    let closedByUser = false;
    let reconnectAttempt = 0;
    let reconnectTimer = null;
    let pingTimer = null;
    let currentRoom = handlers.initialRoom || "general";

    function wsUrl() {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      return `${proto}//${window.location.host}/ws/chat`;
    }

    function stopPing() {
      if (pingTimer) {
        window.clearInterval(pingTimer);
        pingTimer = null;
      }
    }

    function scheduleReconnect() {
      if (closedByUser) return;
      if (reconnectTimer) return;
      const delay = Math.min(1000 * Math.pow(1.8, reconnectAttempt), 10000);
      reconnectAttempt += 1;
      handlers.onStatus?.("reconnecting");
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, delay);
    }

    function send(payload) {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
        return true;
      }
      return false;
    }

    function connect() {
      if (closedByUser) return;
      handlers.onStatus?.("connecting");
      try {
        ws = new WebSocket(wsUrl());
      } catch {
        scheduleReconnect();
        return;
      }

      ws.addEventListener("open", () => {
        reconnectAttempt = 0;
        handlers.onStatus?.("connected");
        stopPing();
        pingTimer = window.setInterval(() => {
          send({ type: "ping" });
        }, 25000);
        if (currentRoom && currentRoom !== "general") {
          send({ type: "join", room: currentRoom });
        }
      });

      ws.addEventListener("message", (event) => {
        let msg;
        try {
          msg = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (!msg || typeof msg !== "object") return;
        switch (msg.type) {
          case "ready":
            if (msg.user !== undefined) {
              authState.user = msg.user || null;
              authState.loaded = true;
              emitAuth();
            }
            handlers.onReady?.(msg);
            break;
          case "init":
            handlers.onInit?.(msg);
            break;
          case "message:new":
            handlers.onMessage?.(msg);
            break;
          case "message:delete":
            handlers.onDelete?.(msg);
            break;
          case "presence:update":
            handlers.onPresence?.(msg);
            break;
          case "typing:update":
            handlers.onTyping?.(msg);
            break;
          case "auth:ok":
            authState.user = msg.user || null;
            authState.loaded = true;
            emitAuth();
            handlers.onAuthOk?.(msg);
            break;
          case "error":
            handlers.onError?.(msg);
            break;
          default:
            break;
        }
      });

      ws.addEventListener("close", () => {
        stopPing();
        handlers.onStatus?.("disconnected");
        scheduleReconnect();
      });

      ws.addEventListener("error", () => {
        try {
          ws.close();
        } catch {
          // ignore
        }
      });
    }

    function join(roomId) {
      currentRoom = roomId;
      return send({ type: "join", room: roomId });
    }

    function sendMessage(data) {
      return send({ type: "message:send", room: currentRoom, ...data });
    }

    function deleteMessage(id) {
      return send({ type: "message:delete", id });
    }

    function sendTyping(isTyping) {
      return send({ type: "typing", isTyping: Boolean(isTyping) });
    }

    function syncAuth(token) {
      return send({ type: "auth", token: token || null });
    }

    function close() {
      closedByUser = true;
      stopPing();
      if (reconnectTimer) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (ws) ws.close();
    }

    connect();

    return {
      join,
      sendMessage,
      deleteMessage,
      sendTyping,
      syncAuth,
      close,
      getRoom: () => currentRoom,
      isConnected: () => Boolean(ws && ws.readyState === WebSocket.OPEN),
    };
  }

  /* ---------- Reusable Auth Modal ---------- */
  let authModalEl = null;

  function ensureAuthModal() {
    if (authModalEl) return authModalEl;
    const backdrop = document.createElement("div");
    backdrop.className = "ws-auth-backdrop";
    backdrop.hidden = true;
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.setAttribute("aria-labelledby", "wsAuthTitle");

    const dialog = document.createElement("div");
    dialog.className = "ws-auth-dialog";

    const head = document.createElement("div");
    head.className = "ws-auth-head";
    const title = document.createElement("h3");
    title.id = "wsAuthTitle";
    title.className = "ws-auth-title";
    title.textContent = "Аккаунт WSFLP";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "ws-icon-btn";
    closeBtn.setAttribute("aria-label", "Закрыть");
    closeBtn.textContent = "×";
    head.append(title, closeBtn);

    const tabs = document.createElement("div");
    tabs.className = "ws-auth-tabs";
    const loginTab = document.createElement("button");
    loginTab.type = "button";
    loginTab.className = "ws-auth-tab is-active";
    loginTab.textContent = "Вход";
    const regTab = document.createElement("button");
    regTab.type = "button";
    regTab.className = "ws-auth-tab";
    regTab.textContent = "Регистрация";
    tabs.append(loginTab, regTab);

    const form = document.createElement("form");
    form.className = "ws-auth-form";

    const userLabel = document.createElement("label");
    userLabel.className = "ws-field";
    const userSpan = document.createElement("span");
    userSpan.textContent = "Никнейм";
    const userIn = document.createElement("input");
    userIn.type = "text";
    userIn.required = true;
    userIn.autocomplete = "username";
    userIn.placeholder = "Например: vasya_67";
    userLabel.append(userSpan, userIn);

    const emailLabel = document.createElement("label");
    emailLabel.className = "ws-field";
    emailLabel.hidden = true;
    const emailSpan = document.createElement("span");
    emailSpan.textContent = "Email (необязательно)";
    const emailIn = document.createElement("input");
    emailIn.type = "email";
    emailIn.autocomplete = "email";
    emailIn.placeholder = "name@example.com";
    emailLabel.append(emailSpan, emailIn);

    const passLabel = document.createElement("label");
    passLabel.className = "ws-field";
    const passSpan = document.createElement("span");
    passSpan.textContent = "Пароль";
    const passIn = document.createElement("input");
    passIn.type = "password";
    passIn.required = true;
    passIn.autocomplete = "current-password";
    passIn.placeholder = "Минимум 8 символов";
    passLabel.append(passSpan, passIn);

    const errBox = document.createElement("div");
    errBox.className = "ws-auth-error";
    errBox.setAttribute("role", "alert");

    const submitBtn = document.createElement("button");
    submitBtn.type = "submit";
    submitBtn.className = "ws-btn-primary";
    submitBtn.textContent = "Войти";

    const note = document.createElement("p");
    note.className = "ws-auth-note";
    note.textContent = "Пароли хранятся только в виде scrypt-хеша. Сессия защищена HttpOnly cookie.";

    form.append(userLabel, emailLabel, passLabel, errBox, submitBtn, note);
    dialog.append(head, tabs, form);
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);

    let mode = "login";
    let onSuccessCb = null;

    function setMode(next) {
      mode = next === "register" ? "register" : "login";
      loginTab.classList.toggle("is-active", mode === "login");
      regTab.classList.toggle("is-active", mode === "register");
      emailLabel.hidden = mode === "login";
      userSpan.textContent = mode === "login" ? "Никнейм или email" : "Никнейм (3–24 символа)";
      passIn.autocomplete = mode === "login" ? "current-password" : "new-password";
      submitBtn.textContent = mode === "login" ? "Войти" : "Создать аккаунт";
      errBox.textContent = "";
    }

    function close() {
      backdrop.hidden = true;
      errBox.textContent = "";
      passIn.value = "";
    }

    loginTab.addEventListener("click", () => setMode("login"));
    regTab.addEventListener("click", () => setMode("register"));
    closeBtn.addEventListener("click", close);
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !backdrop.hidden) close();
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      errBox.textContent = "";
      submitBtn.disabled = true;
      try {
        const res =
          mode === "register"
            ? await register(userIn.value.trim(), passIn.value, emailIn.value.trim())
            : await login(userIn.value.trim(), passIn.value);
        if (!res.ok) {
          errBox.textContent = res.data?.error || "Ошибка авторизации.";
          return;
        }
        const cb = onSuccessCb;
        close();
        if (typeof cb === "function") cb(res.data);
      } catch {
        errBox.textContent = "Ошибка соединения с сервером.";
      } finally {
        submitBtn.disabled = false;
      }
    });

    authModalEl = {
      open(initialMode = "login", onSuccess = null) {
        onSuccessCb = onSuccess;
        setMode(initialMode);
        backdrop.hidden = false;
        window.setTimeout(() => userIn.focus(), 40);
      },
      close,
    };
    return authModalEl;
  }

  function openAuthModal(initialMode = "login", onSuccess = null) {
    ensureAuthModal().open(initialMode, onSuccess);
  }

  window.WSFLPChatCore = {
    getState: () => ({ user: authState.user, isAdmin: authState.isAdmin, loaded: authState.loaded }),
    onAuthChange,
    fetchMe,
    login,
    register,
    logout,
    apiJson,
    deriveRoomKey,
    encryptE2EE,
    decryptE2EE,
    looksLikeLink,
    formatTime,
    formatRelativeTime,
    createSocketClient,
    openAuthModal,
  };
})();
