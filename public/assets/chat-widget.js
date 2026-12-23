(() => {
  "use strict";

  const core = window.WSFLPChatCore;
  if (!core) return;
  // Never mount floating drawer on the dedicated /chat/ page or /addtracks/
  if (window.location.pathname.startsWith("/chat") || window.location.pathname.startsWith("/addtracks")) {
    return;
  }

  const ROOM_META = [
    { id: "general", name: "#общий", e2ee: false },
    { id: "releases", name: "#релизы", e2ee: false },
    { id: "search", name: "#поиск", e2ee: false },
    { id: "e2ee", name: "#приватный", e2ee: true },
  ];

  const state = {
    open: false,
    room: "general",
    messagesById: new Map(),
    messages: [],
    unread: 0,
    replyTo: null,
    e2eeKey: null,
    typingUsers: new Map(),
    typingTimer: null,
    totalOnline: 0,
    connected: false,
  };

  function createSvg(kind) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    if (kind === "chat") {
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.setAttribute("d", "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z");
      svg.appendChild(p);
    } else if (kind === "expand") {
      const p1 = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
      p1.setAttribute("points", "15 3 21 3 21 9");
      const p2 = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
      p2.setAttribute("points", "9 21 3 21 3 15");
      const l1 = document.createElementNS("http://www.w3.org/2000/svg", "line");
      l1.setAttribute("x1", "21"); l1.setAttribute("y1", "3"); l1.setAttribute("x2", "14"); l1.setAttribute("y2", "10");
      const l2 = document.createElementNS("http://www.w3.org/2000/svg", "line");
      l2.setAttribute("x1", "3"); l2.setAttribute("y1", "21"); l2.setAttribute("x2", "10"); l2.setAttribute("y2", "14");
      svg.append(p1, p2, l1, l2);
    } else if (kind === "send") {
      const l = document.createElementNS("http://www.w3.org/2000/svg", "line");
      l.setAttribute("x1", "22"); l.setAttribute("y1", "2"); l.setAttribute("x2", "11"); l.setAttribute("y2", "13");
      const poly = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
      poly.setAttribute("points", "22 2 15 22 11 13 2 9 22 2");
      svg.append(l, poly);
    }
    return svg;
  }

  /* ---------- Build DOM ---------- */
  const fab = document.createElement("button");
  fab.type = "button";
  fab.className = "chat-fab";
  fab.setAttribute("aria-label", "Открыть чат");
  fab.setAttribute("aria-expanded", "false");
  const fabDot = document.createElement("span");
  fabDot.className = "chat-fab-dot";
  const fabLabel = document.createElement("span");
  fabLabel.textContent = "Чат";
  const fabBadge = document.createElement("span");
  fabBadge.className = "chat-fab-badge";
  fabBadge.hidden = true;
  fab.append(createSvg("chat"), fabLabel, fabDot, fabBadge);

  const drawer = document.createElement("aside");
  drawer.className = "chat-drawer";
  drawer.setAttribute("aria-label", "Мини-чат WSFLP");
  drawer.setAttribute("aria-hidden", "true");

  // Header
  const head = document.createElement("div");
  head.className = "chat-drawer-head";
  const titleGroup = document.createElement("div");
  titleGroup.className = "chat-drawer-title-group";
  const titleEl = document.createElement("div");
  titleEl.className = "chat-drawer-title";
  titleEl.textContent = "Чат WSFLP";
  const subEl = document.createElement("div");
  subEl.className = "chat-drawer-sub";
  const statusDot = document.createElement("span");
  statusDot.className = "chat-status-dot";
  const onlineEl = document.createElement("span");
  onlineEl.textContent = "Подключение…";
  subEl.append(statusDot, onlineEl);
  titleGroup.append(titleEl, subEl);

  const actions = document.createElement("div");
  actions.className = "chat-drawer-actions";
  const expandLink = document.createElement("a");
  expandLink.className = "ws-icon-btn";
  expandLink.href = "/chat/";
  expandLink.title = "Открыть полный чат";
  expandLink.setAttribute("aria-label", "Открыть полный чат на отдельной странице");
  expandLink.appendChild(createSvg("expand"));
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "ws-icon-btn";
  closeBtn.title = "Свернуть чат";
  closeBtn.setAttribute("aria-label", "Закрыть чат");
  closeBtn.textContent = "×";
  actions.append(expandLink, closeBtn);
  head.append(titleGroup, actions);

  // Room chips
  const roomsBar = document.createElement("div");
  roomsBar.className = "chat-drawer-rooms";
  const roomButtons = new Map();
  for (const r of ROOM_META) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chat-room-chip" + (r.id === state.room ? " is-active" : "");
    btn.textContent = r.e2ee ? `🔒 ${r.name}` : r.name;
    btn.addEventListener("click", () => switchRoom(r.id));
    roomsBar.appendChild(btn);
    roomButtons.set(r.id, btn);
  }

  // E2EE passphrase bar (only for #приватный)
  const e2eeBar = document.createElement("div");
  e2eeBar.className = "chat-e2ee-bar";
  e2eeBar.hidden = true;
  const e2eeInput = document.createElement("input");
  e2eeInput.type = "password";
  e2eeInput.placeholder = "Ключ-пароль E2EE…";
  const e2eeBtn = document.createElement("button");
  e2eeBtn.type = "button";
  e2eeBtn.textContent = "Задать";
  e2eeBtn.addEventListener("click", async () => {
    const pass = e2eeInput.value;
    if (pass.length < 4) {
      errorEl.textContent = "Пароль E2EE: минимум 4 символа.";
      return;
    }
    try {
      state.e2eeKey = await core.deriveRoomKey(pass, "e2ee");
      errorEl.textContent = "";
      e2eeBtn.textContent = "Активен ✓";
      renderMessages();
    } catch (err) {
      errorEl.textContent = err?.message || "Ошибка ключа E2EE.";
    }
  });
  e2eeBar.append(e2eeInput, e2eeBtn);

  // Messages list
  const msgList = document.createElement("div");
  msgList.className = "chat-messages";

  const typingEl = document.createElement("div");
  typingEl.className = "chat-typing";

  // Composer
  const composer = document.createElement("div");
  composer.className = "chat-composer";

  const authBar = document.createElement("div");
  authBar.className = "chat-auth-bar";

  const replyBanner = document.createElement("div");
  replyBanner.className = "chat-reply-banner";
  replyBanner.hidden = true;
  const replyText = document.createElement("span");
  replyText.style.overflow = "hidden";
  replyText.style.textOverflow = "ellipsis";
  replyText.style.whiteSpace = "nowrap";
  const replyCancel = document.createElement("button");
  replyCancel.type = "button";
  replyCancel.className = "chat-msg-action";
  replyCancel.textContent = "×";
  replyCancel.addEventListener("click", () => setReply(null));
  replyBanner.append(replyText, replyCancel);

  const errorEl = document.createElement("div");
  errorEl.className = "chat-inline-error";

  const inputRow = document.createElement("div");
  inputRow.className = "chat-input-row";
  const textarea = document.createElement("textarea");
  textarea.placeholder = "Напиши сообщение (без ссылок)…";
  textarea.maxLength = 500;
  textarea.rows = 1;
  const sendBtn = document.createElement("button");
  sendBtn.type = "button";
  sendBtn.className = "chat-send-btn";
  sendBtn.setAttribute("aria-label", "Отправить");
  sendBtn.appendChild(createSvg("send"));
  inputRow.append(textarea, sendBtn);

  composer.append(authBar, replyBanner, errorEl, inputRow);
  drawer.append(head, roomsBar, e2eeBar, msgList, typingEl, composer);

  document.body.append(fab, drawer);

  /* ---------- UI Helpers ---------- */
  function setReply(msg) {
    state.replyTo = msg;
    if (!msg) {
      replyBanner.hidden = true;
      return;
    }
    replyText.textContent = `Ответ @${msg.username}: ${(msg.e2ee ? "🔒 сообщение" : msg.text).slice(0, 48)}`;
    replyBanner.hidden = false;
    textarea.focus();
  }

  function renderAuthBar() {
    const { user } = core.getState();
    authBar.replaceChildren();
    if (user) {
      const left = document.createElement("span");
      left.append(document.createTextNode("Вы: "));
      const strong = document.createElement("strong");
      strong.textContent = user.username;
      strong.style.color = user.color || "var(--accent)";
      left.appendChild(strong);
      const outBtn = document.createElement("button");
      outBtn.type = "button";
      outBtn.className = "chat-link-btn";
      outBtn.textContent = "Выйти";
      outBtn.addEventListener("click", async () => {
        await core.logout();
        socket.syncAuth(null);
      });
      authBar.append(left, outBtn);
      textarea.disabled = false;
      sendBtn.disabled = false;
      textarea.placeholder =
        state.room === "e2ee" ? "Зашифрованное сообщение…" : "Напиши сообщение (без ссылок)…";
    } else {
      const left = document.createElement("span");
      left.textContent = "Чтобы писать — войди:";
      const btns = document.createElement("div");
      btns.className = "chat-auth-bar-btns";
      const loginBtn = document.createElement("button");
      loginBtn.type = "button";
      loginBtn.className = "chat-link-btn";
      loginBtn.textContent = "Вход";
      loginBtn.addEventListener("click", () => core.openAuthModal("login", (d) => socket.syncAuth(d.token)));
      const regBtn = document.createElement("button");
      regBtn.type = "button";
      regBtn.className = "chat-link-btn";
      regBtn.textContent = "Регистрация";
      regBtn.addEventListener("click", () => core.openAuthModal("register", (d) => socket.syncAuth(d.token)));
      btns.append(loginBtn, document.createTextNode(" · "), regBtn);
      authBar.append(left, btns);
      textarea.disabled = true;
      sendBtn.disabled = true;
      textarea.placeholder = "Войди, чтобы отправить сообщение";
    }
  }

  function updateOnlineText() {
    if (!state.connected) {
      statusDot.classList.remove("is-online");
      onlineEl.textContent = "Переподключение…";
      return;
    }
    statusDot.classList.add("is-online");
    const encTag = state.room === "e2ee" ? "E2EE" : "AES-256";
    onlineEl.textContent = `${state.totalOnline} онлайн · ${encTag}`;
  }

  function updateUnreadBadge() {
    if (state.unread > 0 && !state.open) {
      fabBadge.textContent = state.unread > 99 ? "99+" : String(state.unread);
      fabBadge.hidden = false;
    } else {
      fabBadge.hidden = true;
    }
  }

  function renderTyping() {
    const names = Array.from(state.typingUsers.values());
    if (!names.length) {
      typingEl.textContent = "";
    } else if (names.length === 1) {
      typingEl.textContent = `${names[0]} печатает…`;
    } else {
      typingEl.textContent = `${names.slice(0, 2).join(", ")} печатают…`;
    }
  }

  async function renderMessages() {
    const atBottom = msgList.scrollHeight - msgList.scrollTop - msgList.clientHeight < 60;
    const { user } = core.getState();

    if (!state.messages.length) {
      const empty = document.createElement("div");
      empty.className = "chat-empty-msg";
      empty.textContent =
        state.room === "e2ee"
          ? "Приватный чат с E2EE-шифрованием. Задай общий пароль выше."
          : "Пока нет сообщений. Начни разговор!";
      msgList.replaceChildren(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const msg of state.messages) {
      const card = document.createElement("div");
      const isMine = Boolean(user && msg.userId === user.id);
      card.className = "chat-msg" + (isMine ? " is-mine" : "");
      card.dataset.msgId = msg.id;

      const headRow = document.createElement("div");
      headRow.className = "chat-msg-head";

      const author = document.createElement("span");
      author.className = "chat-msg-author";
      author.style.color = msg.color || "var(--text)";
      author.textContent = msg.username;

      const meta = document.createElement("span");
      meta.className = "chat-msg-meta";
      const time = document.createElement("span");
      time.textContent = core.formatTime(msg.createdAt);
      meta.appendChild(time);

      if (user) {
        const repBtn = document.createElement("button");
        repBtn.type = "button";
        repBtn.className = "chat-msg-action";
        repBtn.textContent = "↩";
        repBtn.title = "Ответить";
        repBtn.addEventListener("click", () => setReply(msg));
        meta.appendChild(repBtn);
      }

      if (isMine) {
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "chat-msg-action is-danger";
        delBtn.textContent = "×";
        delBtn.title = "Удалить";
        delBtn.addEventListener("click", () => socket.deleteMessage(msg.id));
        meta.appendChild(delBtn);
      }

      headRow.append(author, meta);
      card.appendChild(headRow);

      if (msg.replyTo && msg.replyTo.username) {
        const quote = document.createElement("div");
        quote.className = "chat-reply-quote";
        quote.textContent = `↪ ${msg.replyTo.username}: ${msg.replyTo.snippet || ""}`;
        card.appendChild(quote);
      }

      const body = document.createElement("div");
      body.className = "chat-msg-text";
      if (msg.e2ee) {
        if (!state.e2eeKey) {
          body.classList.add("is-locked");
          body.textContent = "🔒 Введи ключ E2EE сверху, чтобы расшифровать";
        } else {
          const decoded = await core.decryptE2EE(state.e2eeKey, msg.payload);
          if (decoded === null) {
            body.classList.add("is-locked");
            body.textContent = "🔒 Неверный ключ для этого сообщения";
          } else {
            body.textContent = decoded;
          }
        }
      } else {
        body.textContent = msg.text;
      }

      card.appendChild(body);
      frag.appendChild(card);
    }

    msgList.replaceChildren(frag);
    if (atBottom || state.messages.length <= 20) {
      msgList.scrollTop = msgList.scrollHeight;
    }
  }

  function switchRoom(roomId) {
    if (state.room === roomId) return;
    state.room = roomId;
    state.replyTo = null;
    state.typingUsers.clear();
    replyBanner.hidden = true;
    errorEl.textContent = "";
    roomButtons.forEach((btn, id) => btn.classList.toggle("is-active", id === roomId));
    const isE2ee = roomId === "e2ee";
    e2eeBar.hidden = !isE2ee;
    expandLink.href = `/chat/?room=${encodeURIComponent(roomId)}`;
    renderAuthBar();
    updateOnlineText();
    renderTyping();
    socket.join(roomId);
  }

  function setOpen(nextOpen) {
    state.open = Boolean(nextOpen);
    drawer.classList.toggle("is-open", state.open);
    drawer.setAttribute("aria-hidden", String(!state.open));
    fab.setAttribute("aria-expanded", String(state.open));
    fab.hidden = state.open;
    if (state.open) {
      state.unread = 0;
      updateUnreadBadge();
      msgList.scrollTop = msgList.scrollHeight;
      if (core.getState().user) {
        window.setTimeout(() => textarea.focus(), 120);
      }
    }
  }

  async function submitMessage() {
    errorEl.textContent = "";
    const { user } = core.getState();
    if (!user) {
      core.openAuthModal("login", (d) => socket.syncAuth(d.token));
      return;
    }
    const text = textarea.value.trim();
    if (!text) return;

    if (state.room === "e2ee") {
      if (!state.e2eeKey) {
        errorEl.textContent = "Сначала задай пароль E2EE сверху.";
        return;
      }
      const payload = await core.encryptE2EE(state.e2eeKey, text);
      socket.sendMessage({ payload, replyToId: state.replyTo?.id || null });
    } else {
      if (core.looksLikeLink(text)) {
        errorEl.textContent = "Ссылки и домены в чате запрещены.";
        return;
      }
      socket.sendMessage({ text, replyToId: state.replyTo?.id || null });
    }
    textarea.value = "";
    textarea.style.height = "40px";
    setReply(null);
    socket.sendTyping(false);
  }

  /* ---------- WebSocket connection ---------- */
  const socket = core.createSocketClient({
    initialRoom: state.room,
    onStatus(status) {
      state.connected = status === "connected";
      updateOnlineText();
    },
    onInit(msg) {
      state.messages = [];
      state.messagesById.clear();
      for (const m of msg.messages || []) {
        if (!state.messagesById.has(m.id)) {
          state.messagesById.set(m.id, m);
          state.messages.push(m);
        }
      }
      if (msg.global) state.totalOnline = msg.global.totalOnline || 0;
      updateOnlineText();
      renderMessages();
    },
    onMessage(msg) {
      const m = msg.message;
      if (!m || m.room !== state.room) return;
      if (state.messagesById.has(m.id)) return; // idempotent guard
      state.messagesById.set(m.id, m);
      state.messages.push(m);
      if (state.messages.length > 150) {
        const dropped = state.messages.shift();
        if (dropped) state.messagesById.delete(dropped.id);
      }
      if (!state.open) {
        state.unread += 1;
        updateUnreadBadge();
      }
      renderMessages();
    },
    onDelete(msg) {
      if (msg.room !== state.room) return;
      state.messagesById.delete(msg.id);
      state.messages = state.messages.filter((m) => m.id !== msg.id);
      renderMessages();
    },
    onPresence(msg) {
      if (msg.global) state.totalOnline = msg.global.totalOnline || 0;
      updateOnlineText();
    },
    onTyping(msg) {
      if (msg.room !== state.room) return;
      if (msg.isTyping) {
        state.typingUsers.set(msg.userId, msg.username);
        window.setTimeout(() => {
          state.typingUsers.delete(msg.userId);
          renderTyping();
        }, 4000);
      } else {
        state.typingUsers.delete(msg.userId);
      }
      renderTyping();
    },
    onError(msg) {
      errorEl.textContent = msg.error || "Ошибка чата.";
      if (msg.code === "AUTH_REQUIRED") {
        core.openAuthModal("login", (d) => socket.syncAuth(d.token));
      }
    },
  });

  /* ---------- Events ---------- */
  fab.addEventListener("click", () => setOpen(true));
  closeBtn.addEventListener("click", () => setOpen(false));
  sendBtn.addEventListener("click", submitMessage);

  textarea.addEventListener("input", () => {
    textarea.style.height = "40px";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 110)}px`;
    if (errorEl.textContent && !core.looksLikeLink(textarea.value)) {
      errorEl.textContent = "";
    }
    if (socket.isConnected() && core.getState().user) {
      socket.sendTyping(true);
      window.clearTimeout(state.typingTimer);
      state.typingTimer = window.setTimeout(() => socket.sendTyping(false), 1800);
    }
  });

  textarea.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitMessage();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.open) {
      setOpen(false);
    }
  });

  core.onAuthChange(() => {
    renderAuthBar();
    renderMessages();
  });

  core.fetchMe();
})();
