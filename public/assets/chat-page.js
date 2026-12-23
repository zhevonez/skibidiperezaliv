(() => {
  "use strict";

  const core = window.WSFLPChatCore;
  if (!core) return;

  const urlParams = new URLSearchParams(window.location.search);
  const initialRoomParam = urlParams.get("room") || "general";

  const state = {
    rooms: [
      { id: "general", name: "#общий", description: "Общение обо всём, музыка и новости архива.", e2ee: false },
      { id: "releases", name: "#релизы", description: "Обсуждение новых перезаливов и треков.", e2ee: false },
      { id: "search", name: "#поиск-треков", description: "Ищешь потерянный трек или релиз? Спрашивай здесь.", e2ee: false },
      { id: "e2ee", name: "#приватный", description: "Сквозное шифрование (AES-256-GCM) прямо в браузере по общему паролю.", e2ee: true },
    ],
    room: initialRoomParam,
    roomCounts: {},
    messages: [],
    messagesById: new Map(),
    hasMore: false,
    loadingMore: false,
    onlineUsers: [],
    totalOnline: 0,
    e2eeKey: null,
    replyTo: null,
    typingUsers: new Map(),
    typingTimer: null,
    connected: false,
  };

  if (!state.rooms.some((r) => r.id === state.room)) {
    state.room = "general";
  }

  const el = {
    roomList: document.getElementById("chatRoomList"),
    onlineList: document.getElementById("chatOnlineList"),
    onlineTotalCount: document.getElementById("onlineTotalCount"),
    accountBox: document.getElementById("chatAccountBox"),
    activeRoomTitle: document.getElementById("activeRoomTitle"),
    activeRoomEnc: document.getElementById("activeRoomEnc"),
    activeRoomDesc: document.getElementById("activeRoomDesc"),
    connDot: document.getElementById("chatConnDot"),
    connLabel: document.getElementById("chatConnLabel"),
    e2eeBar: document.getElementById("pageE2eeBar"),
    e2eeInput: document.getElementById("pageE2eeInput"),
    e2eeApply: document.getElementById("pageE2eeApply"),
    messages: document.getElementById("chatMessages"),
    typing: document.getElementById("chatTyping"),
    replyBanner: document.getElementById("pageReplyBanner"),
    replyText: document.getElementById("pageReplyText"),
    replyCancel: document.getElementById("pageReplyCancel"),
    error: document.getElementById("pageChatError"),
    input: document.getElementById("pageChatInput"),
    send: document.getElementById("pageChatSend"),
    hint: document.getElementById("pageComposerHint"),
    counter: document.getElementById("pageCharCounter"),
  };

  function getActiveRoom() {
    return state.rooms.find((r) => r.id === state.room) || state.rooms[0];
  }

  function renderRooms() {
    const frag = document.createDocumentFragment();
    for (const r of state.rooms) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chat-room-item" + (r.id === state.room ? " is-active" : "");
      const name = document.createElement("span");
      name.textContent = r.e2ee ? `🔒 ${r.name}` : r.name;
      const count = document.createElement("span");
      count.className = "chat-room-count";
      const n = state.roomCounts[r.id] || 0;
      count.textContent = n > 0 ? String(n) : "";
      btn.append(name, count);
      btn.addEventListener("click", () => switchRoom(r.id));
      frag.appendChild(btn);
    }
    el.roomList.replaceChildren(frag);
  }

  function renderRoomHeader() {
    const r = getActiveRoom();
    el.activeRoomTitle.textContent = r.e2ee ? `🔒 ${r.name}` : r.name;
    el.activeRoomDesc.textContent = r.description || "";
    el.activeRoomEnc.textContent = r.e2ee ? "E2EE · PBKDF2 + AES-256-GCM" : "AES-256-GCM";
    el.e2eeBar.hidden = !r.e2ee;
    el.hint.textContent = r.e2ee
      ? "Шифруется локально в браузере до отправки."
      : "Ссылки и домены запрещены. Фильтр слов активен.";
  }

  function renderOnline() {
    el.onlineTotalCount.textContent = String(state.totalOnline);
    const frag = document.createDocumentFragment();
    if (!state.onlineUsers.length) {
      const info = document.createElement("div");
      info.style.fontSize = "12px";
      info.style.color = "var(--muted-dim)";
      info.textContent = state.totalOnline > 0 ? `Гостей в сети: ${state.totalOnline}` : "Пока никого нет";
      frag.appendChild(info);
    } else {
      for (const u of state.onlineUsers) {
        const row = document.createElement("div");
        row.className = "chat-online-user";
        const avatar = document.createElement("span");
        avatar.className = "chat-user-avatar";
        avatar.style.background = u.color || "var(--accent)";
        avatar.textContent = String(u.username || "?").slice(0, 1).toUpperCase();
        const name = document.createElement("span");
        name.textContent = u.username;
        row.append(avatar, name);
        frag.appendChild(row);
      }
      const guests = Math.max(0, state.totalOnline - state.onlineUsers.length);
      if (guests > 0) {
        const g = document.createElement("div");
        g.style.fontSize = "11.5px";
        g.style.color = "var(--muted-dim)";
        g.textContent = `+ ${guests} гость(ей)`;
        frag.appendChild(g);
      }
    }
    el.onlineList.replaceChildren(frag);
  }

  function renderAccount() {
    const { user } = core.getState();
    el.accountBox.replaceChildren();
    if (user) {
      const row = document.createElement("div");
      row.className = "chat-account-row";
      const left = document.createElement("div");
      left.style.display = "flex";
      left.style.alignItems = "center";
      left.style.gap = "8px";
      const av = document.createElement("span");
      av.className = "chat-user-avatar";
      av.style.background = user.color || "var(--accent)";
      av.textContent = user.username.slice(0, 1).toUpperCase();
      const name = document.createElement("strong");
      name.textContent = user.username;
      left.append(av, name);
      const outBtn = document.createElement("button");
      outBtn.type = "button";
      outBtn.className = "chat-link-btn";
      outBtn.textContent = "Выйти";
      outBtn.addEventListener("click", async () => {
        await core.logout();
        socket.syncAuth(null);
      });
      row.append(left, outBtn);
      el.accountBox.appendChild(row);
      el.input.disabled = false;
      el.send.disabled = false;
    } else {
      const p = document.createElement("div");
      p.style.fontSize = "12px";
      p.style.color = "var(--muted)";
      p.textContent = "Войди, чтобы отправлять сообщения и отвечать.";
      const btns = document.createElement("div");
      btns.className = "chat-account-btns";
      const loginBtn = document.createElement("button");
      loginBtn.type = "button";
      loginBtn.className = "btn-secondary";
      loginBtn.style.minHeight = "36px";
      loginBtn.textContent = "Вход";
      loginBtn.addEventListener("click", () => core.openAuthModal("login", (d) => socket.syncAuth(d.token)));
      const regBtn = document.createElement("button");
      regBtn.type = "button";
      regBtn.className = "btn-primary";
      regBtn.style.minHeight = "36px";
      regBtn.style.padding = "0 10px";
      regBtn.style.fontSize = "12.5px";
      regBtn.textContent = "Регистрация";
      regBtn.addEventListener("click", () => core.openAuthModal("register", (d) => socket.syncAuth(d.token)));
      btns.append(loginBtn, regBtn);
      el.accountBox.append(p, btns);
      el.input.disabled = true;
      el.send.disabled = true;
    }
  }

  function renderTyping() {
    const names = Array.from(state.typingUsers.values());
    if (!names.length) el.typing.textContent = "";
    else if (names.length === 1) el.typing.textContent = `${names[0]} печатает…`;
    else el.typing.textContent = `${names.slice(0, 2).join(", ")} печатают…`;
  }

  function setReply(msg) {
    state.replyTo = msg;
    if (!msg) {
      el.replyBanner.hidden = true;
      return;
    }
    el.replyText.textContent = `Ответ @${msg.username}: ${(msg.e2ee ? "🔒 сообщение" : msg.text).slice(0, 72)}`;
    el.replyBanner.hidden = false;
    el.input.focus();
  }

  async function renderMessages(preserveScroll = false) {
    const prevHeight = el.messages.scrollHeight;
    const prevTop = el.messages.scrollTop;
    const atBottom = prevHeight - prevTop - el.messages.clientHeight < 80;
    const { user } = core.getState();

    const frag = document.createDocumentFragment();

    if (state.hasMore) {
      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "chat-load-more";
      moreBtn.disabled = state.loadingMore;
      moreBtn.textContent = state.loadingMore ? "Загружаю…" : "Загрузить ранние сообщения";
      moreBtn.addEventListener("click", loadOlderMessages);
      frag.appendChild(moreBtn);
    }

    if (!state.messages.length) {
      const empty = document.createElement("div");
      empty.className = "chat-empty-msg";
      empty.textContent = getActiveRoom().e2ee
        ? "В приватной комнате пока пусто. Задай общий пароль E2EE сверху и напиши первое сообщение."
        : "В этой комнате пока пусто. Напиши первым!";
      frag.appendChild(empty);
      el.messages.replaceChildren(frag);
      return;
    }

    for (const msg of state.messages) {
      const card = document.createElement("div");
      const isMine = Boolean(user && msg.userId === user.id);
      card.className = "chat-msg" + (isMine ? " is-mine" : "");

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
          body.textContent = "🔒 Зашифровано. Введи ключ E2EE сверху, чтобы прочитать.";
        } else {
          const decoded = await core.decryptE2EE(state.e2eeKey, msg.payload);
          if (decoded === null) {
            body.classList.add("is-locked");
            body.textContent = "🔒 Не удалось расшифровать (другой ключ).";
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

    el.messages.replaceChildren(frag);
    if (preserveScroll) {
      el.messages.scrollTop = el.messages.scrollHeight - prevHeight + prevTop;
    } else if (atBottom || state.messages.length <= 25) {
      el.messages.scrollTop = el.messages.scrollHeight;
    }
  }

  async function loadOlderMessages() {
    if (state.loadingMore || !state.hasMore || !state.messages.length) return;
    state.loadingMore = true;
    renderMessages(true);
    try {
      const oldestTs = state.messages[0].createdAt;
      const res = await core.apiJson(
        `/api/chat/history?room=${encodeURIComponent(state.room)}&before=${oldestTs}&limit=50`
      );
      if (res.ok && Array.isArray(res.data.messages)) {
        const added = [];
        for (const m of res.data.messages) {
          if (!state.messagesById.has(m.id)) {
            state.messagesById.set(m.id, m);
            added.push(m);
          }
        }
        state.messages = [...added, ...state.messages];
        state.hasMore = Boolean(res.data.hasMore);
      }
    } finally {
      state.loadingMore = false;
      renderMessages(true);
    }
  }

  function switchRoom(roomId) {
    if (state.room === roomId) return;
    state.room = roomId;
    state.replyTo = null;
    state.typingUsers.clear();
    el.replyBanner.hidden = true;
    el.error.textContent = "";
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("room", roomId);
    window.history.replaceState({}, "", nextUrl.toString());
    renderRooms();
    renderRoomHeader();
    renderTyping();
    socket.join(roomId);
  }

  async function submitMessage() {
    el.error.textContent = "";
    const { user } = core.getState();
    if (!user) {
      core.openAuthModal("login", (d) => socket.syncAuth(d.token));
      return;
    }
    const text = el.input.value.trim();
    if (!text) return;

    if (getActiveRoom().e2ee) {
      if (!state.e2eeKey) {
        el.error.textContent = "Сначала введи и примени общий ключ E2EE сверху.";
        el.e2eeInput.focus();
        return;
      }
      const payload = await core.encryptE2EE(state.e2eeKey, text);
      socket.sendMessage({ payload, replyToId: state.replyTo?.id || null });
    } else {
      if (core.looksLikeLink(text)) {
        el.error.textContent = "Ссылки и домены в чате запрещены.";
        return;
      }
      socket.sendMessage({ text, replyToId: state.replyTo?.id || null });
    }

    el.input.value = "";
    el.input.style.height = "40px";
    el.counter.textContent = "0 / 500";
    setReply(null);
    socket.sendTyping(false);
  }

  /* ---------- WebSocket ---------- */
  const socket = core.createSocketClient({
    initialRoom: state.room,
    onStatus(status) {
      state.connected = status === "connected";
      el.connDot.classList.toggle("is-online", state.connected);
      el.connLabel.textContent = state.connected ? "В сети (WS)" : "Переподключение…";
    },
    onReady(msg) {
      if (Array.isArray(msg.rooms)) {
        state.rooms = msg.rooms;
        renderRooms();
        renderRoomHeader();
      }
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
      state.hasMore = Boolean(msg.hasMore);
      if (msg.roomCounts) state.roomCounts = msg.roomCounts;
      if (msg.global) {
        state.totalOnline = msg.global.totalOnline || 0;
        state.onlineUsers = msg.global.users || [];
      }
      renderRooms();
      renderOnline();
      renderMessages(false);
    },
    onMessage(msg) {
      const m = msg.message;
      if (!m || m.room !== state.room) return;
      if (state.messagesById.has(m.id)) return;
      state.messagesById.set(m.id, m);
      state.messages.push(m);
      renderMessages(false);
    },
    onDelete(msg) {
      if (msg.room !== state.room) return;
      state.messagesById.delete(msg.id);
      state.messages = state.messages.filter((m) => m.id !== msg.id);
      renderMessages(true);
    },
    onPresence(msg) {
      if (msg.roomCounts) state.roomCounts = msg.roomCounts;
      if (msg.global) {
        state.totalOnline = msg.global.totalOnline || 0;
        state.onlineUsers = msg.global.users || [];
      }
      renderRooms();
      renderOnline();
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
      el.error.textContent = msg.error || "Ошибка чата.";
      if (msg.code === "AUTH_REQUIRED") {
        core.openAuthModal("login", (d) => socket.syncAuth(d.token));
      }
    },
  });

  /* ---------- Events ---------- */
  el.e2eeApply.addEventListener("click", async () => {
    const pass = el.e2eeInput.value;
    if (pass.length < 4) {
      el.error.textContent = "Ключ E2EE должен быть минимум 4 символа.";
      return;
    }
    try {
      state.e2eeKey = await core.deriveRoomKey(pass, "e2ee");
      el.error.textContent = "";
      el.e2eeApply.textContent = "Активен ✓";
      renderMessages(false);
    } catch (err) {
      el.error.textContent = err?.message || "Не удалось применить ключ E2EE.";
    }
  });

  el.replyCancel.addEventListener("click", () => setReply(null));
  el.send.addEventListener("click", submitMessage);

  el.input.addEventListener("input", () => {
    el.input.style.height = "40px";
    el.input.style.height = `${Math.min(el.input.scrollHeight, 120)}px`;
    el.counter.textContent = `${el.input.value.length} / 500`;
    if (!getActiveRoom().e2ee && core.looksLikeLink(el.input.value)) {
      el.error.textContent = "Ссылки и домены запрещены.";
    } else if (el.error.textContent === "Ссылки и домены запрещены.") {
      el.error.textContent = "";
    }
    if (socket.isConnected() && core.getState().user) {
      socket.sendTyping(true);
      window.clearTimeout(state.typingTimer);
      state.typingTimer = window.setTimeout(() => socket.sendTyping(false), 1800);
    }
  });

  el.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitMessage();
    }
  });

  core.onAuthChange(() => {
    renderAccount();
    renderMessages(true);
  });

  renderRooms();
  renderRoomHeader();
  renderAccount();
  core.fetchMe();
})();
