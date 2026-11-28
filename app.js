// OpenUp Chat — app.js
// A small, dependency-light two-person private chat client.
//
// Backed by Firebase Realtime Database when `firebaseConfig` below is filled
// in with real project credentials. Until then, it runs in a local preview
// mode (BroadcastChannel + in-memory state) so the UI can be tried out by
// opening two browser tabs with ?role=me and ?role=her.

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getDatabase,
  ref,
  onValue,
  push,
  set,
  update,
  remove,
  onDisconnect,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

// ===========================================================================
// Config — edit this block for your own deployment.
// ===========================================================================

const APP_CONFIG = {
  defaultRole: "me",
  roomPath: "openup-rooms/private-room-change-me",

  // SHA-256 of the demo password "openup123". Generate your own with:
  //   node -e "crypto.subtle.digest('SHA-256', new TextEncoder().encode('YOUR_PASSWORD')).then(b=>console.log(Buffer.from(b).toString('hex')))"
  // or see README.md for a browser-console snippet.
  passwordSha256:
    "beebca8aab587ffc8ab6f2d1b86d786c3888f117d74861da4ca82d7d2a3a19ec",

  firebaseConfig: {
    apiKey: "YOUR_FIREBASE_API_KEY",
    authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
    databaseURL: "https://YOUR_PROJECT_ID-default-rtdb.firebaseio.com",
    projectId: "YOUR_PROJECT_ID",
    storageBucket: "YOUR_PROJECT_ID.appspot.com",
    messagingSenderId: "YOUR_SENDER_ID",
    appId: "YOUR_APP_ID",
  },
};

const READ_DELETE_DELAY_MS = 120000; // 2 minutes
const ROLES = ["me", "her"];
const OTHER_ROLE = { me: "her", her: "me" };

// ===========================================================================
// DOM references
// ===========================================================================

const $ = (id) => document.getElementById(id);

const el = {
  lockScreen: $("lock-screen"),
  unlockForm: $("unlock-form"),
  passwordInput: $("password-input"),
  unlockBtn: $("unlock-btn"),
  lockError: $("lock-error"),

  chatApp: $("chat-app"),
  modePill: $("mode-pill"),
  dotMe: $("dot-me"),
  dotHer: $("dot-her"),
  syncStatus: $("sync-status"),
  roleSelect: $("role-select"),
  lockBtn: $("lock-btn"),

  bannerNotice: $("banner-notice"),
  messagesFeed: $("messages-feed"),
  emptyState: $("empty-state"),

  messageForm: $("message-form"),
  messageInput: $("message-input"),
  sendBtn: $("send-btn"),
};

// ===========================================================================
// Utilities
// ===========================================================================

function bufferToHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return bufferToHex(digest);
}

function isPlaceholderFirebaseConfig(config) {
  return (
    !config ||
    config.apiKey === "YOUR_FIREBASE_API_KEY" ||
    config.projectId === "YOUR_PROJECT_ID"
  );
}

function formatClockTime(ts) {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch (err) {
    return "";
  }
}

function getRoleFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const role = params.get("role");
    return ROLES.includes(role) ? role : null;
  } catch (err) {
    return null;
  }
}

function setRoleInUrl(role) {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set("role", role);
    window.history.replaceState({}, "", url);
  } catch (err) {
    /* non-fatal */
  }
}

// ===========================================================================
// Firebase-backed store
// ===========================================================================

class FirebaseStore {
  constructor(firebaseConfig, roomPath) {
    this.roomPath = roomPath;
    this.ready = false;
    this.db = null;

    try {
      const app = initializeApp(firebaseConfig);
      this.db = getDatabase(app);
      this.ready = true;
    } catch (err) {
      console.error("OpenUp Chat: Firebase initialization failed.", err);
      this.ready = false;
    }
  }

  connect() {
    /* Connections are implicit with the Firebase SDK; nothing to do here. */
  }

  subscribeMessages(callback) {
    if (!this.ready) return () => {};
    try {
      const messagesRef = ref(this.db, `${this.roomPath}/messages`);
      const unsubscribe = onValue(
        messagesRef,
        (snapshot) => callback(snapshot.val() || {}),
        (err) => console.error("OpenUp Chat: messages listener error.", err)
      );
      return () => {
        try {
          unsubscribe();
        } catch (err) {
          /* already detached */
        }
      };
    } catch (err) {
      console.error("OpenUp Chat: could not subscribe to messages.", err);
      return () => {};
    }
  }

  subscribePresence(callback) {
    if (!this.ready) return () => {};
    try {
      const presenceRef = ref(this.db, `${this.roomPath}/presence`);
      const unsubscribe = onValue(
        presenceRef,
        (snapshot) => {
          const val = snapshot.val() || {};
          callback({ me: !!val.me, her: !!val.her });
        },
        (err) => console.error("OpenUp Chat: presence listener error.", err)
      );
      return () => {
        try {
          unsubscribe();
        } catch (err) {
          /* already detached */
        }
      };
    } catch (err) {
      console.error("OpenUp Chat: could not subscribe to presence.", err);
      return () => {};
    }
  }

  armPresenceDisconnect(role) {
    if (!this.ready) return;
    try {
      const myPresenceRef = ref(this.db, `${this.roomPath}/presence/${role}`);
      onDisconnect(myPresenceRef)
        .set(false)
        .catch((err) =>
          console.error("OpenUp Chat: onDisconnect setup failed.", err)
        );
    } catch (err) {
      console.error("OpenUp Chat: armPresenceDisconnect failed.", err);
    }
  }

  setPresence(role, online) {
    if (!this.ready) return;
    try {
      const presenceRef = ref(this.db, `${this.roomPath}/presence`);
      update(presenceRef, { [role]: online }).catch((err) =>
        console.error("OpenUp Chat: setPresence failed.", err)
      );
    } catch (err) {
      console.error("OpenUp Chat: setPresence threw.", err);
    }
  }

  sendMessage({ sender, text, createdAt }) {
    if (!this.ready) return;
    try {
      const messagesRef = ref(this.db, `${this.roomPath}/messages`);
      const newMessageRef = push(messagesRef);
      set(newMessageRef, {
        sender,
        text,
        createdAt,
        readBy: {},
        deleteAt: null,
      }).catch((err) => console.error("OpenUp Chat: sendMessage failed.", err));
    } catch (err) {
      console.error("OpenUp Chat: sendMessage threw.", err);
    }
  }

  markRead(id, role, currentMessage) {
    if (!this.ready || !currentMessage) return;
    try {
      const now = Date.now();
      const patch = {
        [`readBy/${role}`]: now,
      };
      if (!currentMessage.deleteAt) {
        patch.deleteAt = now + READ_DELETE_DELAY_MS;
      }
      const msgRef = ref(this.db, `${this.roomPath}/messages/${id}`);
      update(msgRef, patch).catch((err) =>
        console.error("OpenUp Chat: markRead failed.", err)
      );
    } catch (err) {
      console.error("OpenUp Chat: markRead threw.", err);
    }
  }

  deleteMessage(id) {
    if (!this.ready) return;
    try {
      const msgRef = ref(this.db, `${this.roomPath}/messages/${id}`);
      remove(msgRef).catch((err) =>
        console.error("OpenUp Chat: deleteMessage failed.", err)
      );
    } catch (err) {
      console.error("OpenUp Chat: deleteMessage threw.", err);
    }
  }

  destroy() {
    /* onValue listeners are detached via the unsubscribe functions returned above. */
  }
}

// ===========================================================================
// Local preview store (no backend — BroadcastChannel + in-memory state)
// ===========================================================================

class LocalPreviewStore {
  constructor(roomPath) {
    this.roomPath = roomPath;
    this.channel = null;
    this.ready = true;
    this.state = { messages: {}, presence: { me: false, her: false } };
    this.messageListeners = new Set();
    this.presenceListeners = new Set();
  }

  _makeId() {
    return `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  connect() {
    try {
      this.channel = new BroadcastChannel(`openup-chat-preview:${this.roomPath}`);
      this.channel.onmessage = (event) => this._handleIncoming(event.data);
      this.channel.postMessage({ type: "request-state" });
    } catch (err) {
      console.error("OpenUp Chat: local preview channel unavailable.", err);
    }
  }

  _post(payload) {
    try {
      this.channel && this.channel.postMessage(payload);
    } catch (err) {
      console.error("OpenUp Chat: broadcast failed.", err);
    }
  }

  _handleIncoming(data) {
    if (!data || typeof data !== "object") return;
    switch (data.type) {
      case "request-state":
        this._post({ type: "state", state: this.state });
        break;
      case "state":
        this.state.messages = { ...data.state.messages, ...this.state.messages };
        this.state.presence = { ...data.state.presence, ...this.state.presence };
        this._emitMessages();
        this._emitPresence();
        break;
      case "message-added":
        this.state.messages[data.id] = data.message;
        this._emitMessages();
        break;
      case "message-updated":
        if (this.state.messages[data.id]) {
          Object.assign(this.state.messages[data.id], data.patch);
          this._emitMessages();
        }
        break;
      case "message-removed":
        delete this.state.messages[data.id];
        this._emitMessages();
        break;
      case "presence":
        this.state.presence[data.role] = data.online;
        this._emitPresence();
        break;
      default:
        break;
    }
  }

  _emitMessages() {
    const snapshot = { ...this.state.messages };
    this.messageListeners.forEach((cb) => cb(snapshot));
  }

  _emitPresence() {
    const snapshot = { ...this.state.presence };
    this.presenceListeners.forEach((cb) => cb(snapshot));
  }

  subscribeMessages(callback) {
    this.messageListeners.add(callback);
    callback({ ...this.state.messages });
    return () => this.messageListeners.delete(callback);
  }

  subscribePresence(callback) {
    this.presenceListeners.add(callback);
    callback({ ...this.state.presence });
    return () => this.presenceListeners.delete(callback);
  }

  armPresenceDisconnect() {
    /* No real disconnect signal without a server; pagehide/beforeunload cover this. */
  }

  setPresence(role, online) {
    this.state.presence[role] = online;
    this._emitPresence();
    this._post({ type: "presence", role, online });
  }

  sendMessage({ sender, text, createdAt }) {
    const id = this._makeId();
    const message = { sender, text, createdAt, readBy: {}, deleteAt: null };
    this.state.messages[id] = message;
    this._emitMessages();
    this._post({ type: "message-added", id, message });
  }

  markRead(id, role, currentMessage) {
    const msg = this.state.messages[id] || currentMessage;
    if (!msg || msg.readBy[role]) return;
    const now = Date.now();
    const patch = { readBy: { ...msg.readBy, [role]: now } };
    if (!msg.deleteAt) patch.deleteAt = now + READ_DELETE_DELAY_MS;
    if (this.state.messages[id]) Object.assign(this.state.messages[id], patch);
    this._emitMessages();
    this._post({ type: "message-updated", id, patch });
  }

  deleteMessage(id) {
    delete this.state.messages[id];
    this._emitMessages();
    this._post({ type: "message-removed", id });
  }

  destroy() {
    try {
      this.channel && this.channel.close();
    } catch (err) {
      /* ignore */
    }
    this.messageListeners.clear();
    this.presenceListeners.clear();
  }
}

// ===========================================================================
// Application state & controller
// ===========================================================================

const state = {
  role: getRoleFromUrl() || APP_CONFIG.defaultRole,
  isUnlocked: false,
  store: null,
  messages: {},
  presence: { me: false, her: false },
  deleteTimerId: null,
  usingLocalPreview: isPlaceholderFirebaseConfig(APP_CONFIG.firebaseConfig),
};

function areBothOnline() {
  return !!(state.presence.me && state.presence.her);
}

function clearSensitiveFields() {
  el.passwordInput.value = "";
  el.messageInput.value = "";
}

// ---------------------------------------------------------------------------
// Lock / unlock
// ---------------------------------------------------------------------------

async function handleUnlockSubmit(event) {
  event.preventDefault();
  const entered = el.passwordInput.value;
  el.unlockBtn.disabled = true;
  el.lockError.hidden = true;

  try {
    const hashHex = await sha256Hex(entered);
    if (hashHex.toLowerCase() === APP_CONFIG.passwordSha256.toLowerCase()) {
      unlock();
    } else {
      showLockError("Incorrect password. Try again.");
      el.passwordInput.value = "";
      el.passwordInput.focus();
    }
  } catch (err) {
    console.error("OpenUp Chat: password check failed.", err);
    showLockError("Could not verify the password in this browser context.");
  } finally {
    el.unlockBtn.disabled = false;
  }
}

function showLockError(message) {
  el.lockError.textContent = message;
  el.lockError.hidden = false;
}

function unlock() {
  state.isUnlocked = true;

  el.roleSelect.value = state.role;
  setRoleInUrl(state.role);

  state.store = state.usingLocalPreview
    ? new LocalPreviewStore(APP_CONFIG.roomPath)
    : new FirebaseStore(APP_CONFIG.firebaseConfig, APP_CONFIG.roomPath);

  state.store.connect();
  updateModeAndSyncIndicators();

  state._unsubMessages = state.store.subscribeMessages((messages) => {
    state.messages = messages || {};
    render();
  });

  state._unsubPresence = state.store.subscribePresence((presence) => {
    state.presence = presence;
    renderPresenceDots();
    render();
  });

  if (typeof state.store.armPresenceDisconnect === "function") {
    state.store.armPresenceDisconnect(state.role);
  }
  state.store.setPresence(state.role, true);

  state.deleteTimerId = window.setInterval(tick, 1000);

  el.lockScreen.hidden = true;
  el.chatApp.hidden = false;
  clearSensitiveFields();
  el.messageInput.focus();

  markReadIfViewing();
}

function lockAndClearSession() {
  if (state.store) {
    try {
      state.store.setPresence(state.role, false);
    } catch (err) {
      /* best-effort */
    }
    try {
      state.store.destroy();
    } catch (err) {
      /* best-effort */
    }
  }
  if (typeof state._unsubMessages === "function") state._unsubMessages();
  if (typeof state._unsubPresence === "function") state._unsubPresence();
  if (state.deleteTimerId) {
    window.clearInterval(state.deleteTimerId);
    state.deleteTimerId = null;
  }

  state.store = null;
  state.isUnlocked = false;
  state.messages = {};
  state.presence = { me: false, her: false };

  clearSensitiveFields();
  el.lockError.hidden = true;
  el.chatApp.hidden = true;
  el.lockScreen.hidden = false;
  el.passwordInput.focus();
}

// ---------------------------------------------------------------------------
// Role switching
// ---------------------------------------------------------------------------

function handleRoleChange(event) {
  const nextRole = ROLES.includes(event.target.value)
    ? event.target.value
    : APP_CONFIG.defaultRole;
  if (nextRole === state.role) return;

  if (state.isUnlocked && state.store) {
    state.store.setPresence(state.role, false);
  }

  state.role = nextRole;
  setRoleInUrl(state.role);

  if (state.isUnlocked && state.store) {
    if (typeof state.store.armPresenceDisconnect === "function") {
      state.store.armPresenceDisconnect(state.role);
    }
    state.store.setPresence(state.role, true);
  }

  render();
  markReadIfViewing();
}

// ---------------------------------------------------------------------------
// Sending messages
// ---------------------------------------------------------------------------

function handleMessageSubmit(event) {
  event.preventDefault();
  if (!state.isUnlocked || !state.store) return;

  const text = el.messageInput.value.trim();
  if (!text) return;

  state.store.sendMessage({
    sender: state.role,
    text: text.slice(0, 2000),
    createdAt: Date.now(),
  });

  el.messageInput.value = "";
  autoGrowTextarea();
  el.messageInput.focus();
}

function handleComposerKeydown(event) {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    el.messageForm.requestSubmit();
  }
}

function autoGrowTextarea() {
  el.messageInput.style.height = "auto";
  el.messageInput.style.height = `${Math.min(el.messageInput.scrollHeight, 120)}px`;
}

// ---------------------------------------------------------------------------
// Read receipts & auto-delete
// ---------------------------------------------------------------------------

function markReadIfViewing() {
  if (!state.isUnlocked || document.visibilityState !== "visible") return;
  if (!state.store) return;

  const myRole = state.role;
  Object.entries(state.messages).forEach(([id, msg]) => {
    if (msg.sender !== myRole && !(msg.readBy && msg.readBy[myRole])) {
      state.store.markRead(id, myRole, msg);
    }
  });
}

function tick() {
  if (!state.isUnlocked || !state.store) return;

  const now = Date.now();
  const bothOnline = areBothOnline();

  Object.entries(state.messages).forEach(([id, msg]) => {
    if (msg.deleteAt != null && bothOnline && now >= msg.deleteAt) {
      state.store.deleteMessage(id);
    }
  });

  updateBannerNotice();
  renderTimers();
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function updateModeAndSyncIndicators() {
  if (state.usingLocalPreview) {
    el.modePill.textContent = "Local preview";
    el.modePill.classList.remove("live");
    el.syncStatus.textContent = "Synced (this device only)";
  } else if (state.store && state.store.ready) {
    el.modePill.textContent = "Live";
    el.modePill.classList.add("live");
    el.syncStatus.textContent = "Connected";
  } else {
    el.modePill.textContent = "Offline";
    el.modePill.classList.remove("live");
    el.syncStatus.textContent = "Could not reach Firebase";
  }
}

function renderPresenceDots() {
  el.dotMe.classList.toggle("online", !!state.presence.me);
  el.dotMe.classList.toggle("offline", !state.presence.me);
  el.dotHer.classList.toggle("online", !!state.presence.her);
  el.dotHer.classList.toggle("offline", !state.presence.her);
}

function updateBannerNotice() {
  const hasPendingDeletes = Object.values(state.messages).some(
    (msg) => msg.deleteAt != null
  );

  if (hasPendingDeletes && !areBothOnline()) {
    el.bannerNotice.textContent =
      "Auto-delete is paused until both of you are online.";
    el.bannerNotice.hidden = false;
    return;
  }

  if (state.usingLocalPreview) {
    el.bannerNotice.textContent =
      "Local preview mode: open another tab with ?role=her (or ?role=me) to simulate the other person.";
    el.bannerNotice.hidden = false;
    return;
  }

  el.bannerNotice.hidden = true;
}

function buildBadge(className, text) {
  const span = document.createElement("span");
  span.className = className;
  span.textContent = text;
  return span;
}

function renderTimers() {
  // Lightweight re-render of just the timer/paused badges, without rebuilding
  // the whole feed, so typing and scroll position aren't disturbed every second.
  const now = Date.now();
  const bothOnline = areBothOnline();

  el.messagesFeed.querySelectorAll("[data-msg-id]").forEach((rowEl) => {
    const id = rowEl.getAttribute("data-msg-id");
    const msg = state.messages[id];
    const metaEl = rowEl.querySelector(".bubble-meta");
    if (!msg || !metaEl) return;

    const badgeEl = metaEl.querySelector("[data-badge]");
    if (!badgeEl) return;

    if (msg.deleteAt != null) {
      const remaining = Math.max(0, Math.ceil((msg.deleteAt - now) / 1000));
      if (bothOnline) {
        badgeEl.className = "badge-timer";
        badgeEl.textContent = `Deletes in ${remaining}s`;
      } else {
        badgeEl.className = "badge-paused";
        badgeEl.textContent = "Paused";
      }
    }
  });
}

function render() {
  const myRole = state.role;
  const entries = Object.entries(state.messages).sort(
    (a, b) => (a[1].createdAt || 0) - (b[1].createdAt || 0)
  );

  el.messagesFeed.querySelectorAll("[data-msg-id]").forEach((n) => n.remove());
  el.emptyState.hidden = entries.length > 0;

  const frag = document.createDocumentFragment();

  entries.forEach(([id, msg]) => {
    const row = document.createElement("div");
    row.className = `message-row ${msg.sender === myRole ? "self" : "other"}`;
    row.setAttribute("data-msg-id", id);

    const bubble = document.createElement("div");
    bubble.className = "bubble";

    const textEl = document.createElement("span");
    textEl.className = "bubble-text";
    textEl.textContent = msg.text || "";
    bubble.appendChild(textEl);

    const meta = document.createElement("span");
    meta.className = "bubble-meta";

    const timeEl = document.createElement("span");
    timeEl.className = "bubble-time";
    timeEl.textContent = formatClockTime(msg.createdAt);
    meta.appendChild(timeEl);

    let badge;
    const readByOther = !!(msg.readBy && msg.readBy[OTHER_ROLE[msg.sender]]);
    const readByMe = !!(msg.readBy && msg.readBy[myRole]);

    if (msg.deleteAt != null) {
      badge = buildBadge("badge-timer", "Deletes in \u2026s");
    } else if (msg.sender === myRole) {
      badge = buildBadge("badge-read", readByOther ? "Read" : "Sent");
    } else {
      badge = buildBadge(readByMe ? "badge-read" : "badge-unread", readByMe ? "Read" : "Unread");
    }
    badge.setAttribute("data-badge", "true");
    meta.appendChild(badge);

    bubble.appendChild(meta);
    row.appendChild(bubble);
    frag.appendChild(row);
  });

  el.messagesFeed.appendChild(frag);
  el.messagesFeed.scrollTop = el.messagesFeed.scrollHeight;

  renderPresenceDots();
  updateBannerNotice();
  renderTimers();
}

// ===========================================================================
// Wiring
// ===========================================================================

el.unlockForm.addEventListener("submit", handleUnlockSubmit);
el.lockBtn.addEventListener("click", lockAndClearSession);
el.roleSelect.addEventListener("change", handleRoleChange);
el.messageForm.addEventListener("submit", handleMessageSubmit);
el.messageInput.addEventListener("keydown", handleComposerKeydown);
el.messageInput.addEventListener("input", autoGrowTextarea);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    markReadIfViewing();
  }
});

window.addEventListener("pagehide", () => {
  if (state.isUnlocked && state.store) {
    try {
      state.store.setPresence(state.role, false);
    } catch (err) {
      /* best-effort on unload */
    }
  }
  clearSensitiveFields();
});

window.addEventListener("beforeunload", () => {
  if (state.isUnlocked && state.store) {
    try {
      state.store.setPresence(state.role, false);
    } catch (err) {
      /* best-effort on unload */
    }
  }
  clearSensitiveFields();
});

// Initial UI state: locked, with the role select pre-filled from the URL.
el.roleSelect.value = state.role;
el.lockScreen.hidden = false;
el.chatApp.hidden = true;
