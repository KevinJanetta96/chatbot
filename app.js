const DEFAULT_WEBHOOK = "https://n8n.finestcloud.de/webhook/d4be4df3-d953-4ca7-92c3-848a79a867e1";
const TEST_SUFFIX = "/-test"; // n8n test URL Alternative wird später gebildet

// Simple localStorage-backed store (namespaced per User-ID)
const store = {
  baseKey: "finestcloud_chatbot_v1",
  userKey: "anon",
  themeKey: "theme",
  get key() { return `${this.baseKey}:${this.userKey}`; },
  setUserKey(userId) { this.userKey = userId || "anon"; },
  load() {
    try {
      const raw = localStorage.getItem(this.key);
      if (!raw) return { chats: [], activeId: null, webhook: DEFAULT_WEBHOOK };
      const parsed = JSON.parse(raw);
      if (!parsed.chats) parsed.chats = [];
      if (!parsed.webhook) parsed.webhook = DEFAULT_WEBHOOK;
      if (!parsed[this.themeKey]) parsed[this.themeKey] = "light";
      return parsed;
    } catch (e) {
      console.error("Konnte Speicher nicht laden", e);
      return { chats: [], activeId: null };
    }
  },
  save(state) {
    localStorage.setItem(this.key, JSON.stringify(state));
  },
  clear() { try { localStorage.removeItem(this.key); } catch (_) { /* noop */ } }
};

store.setUserKey("anon");
let state = store.load();

// Chat model helpers
function createChat(title) {
  return {
    id: crypto.randomUUID(),
    title: title || "Neuer Chat",
    createdAt: Date.now(),
    messages: []
  };
}

function ensureActiveChat() {
  if (!state.activeId || !state.chats.find(c => c.id === state.activeId)) {
    state.activeId = state.chats[0]?.id || null;
    store.save(state);
  }
}

// UI Elements
const chatListEl = document.getElementById("chatList");
const messagesEl = document.getElementById("messages");
const newChatBtn = document.getElementById("newChatBtn");
const composerForm = document.getElementById("composerForm");
const promptInput = document.getElementById("promptInput");
const sendBtn = document.getElementById("sendBtn");
const loginBtn = document.getElementById("loginBtn");
const logoutBtn = document.getElementById("logoutBtn");
const userInfo = document.getElementById("userInfo");
const sidebarChats = document.getElementById("sidebarChats");
const sidebarLoginCta = document.getElementById("sidebarLoginCta");
const loginCtaBtn = document.getElementById("loginCtaBtn");
const mainHeader = document.getElementById("mainHeader");
const themeToggle = document.getElementById("themeToggle");
const mainLoginCta = document.getElementById("mainLoginCta");
const loginMainBtn = document.getElementById("loginMainBtn");
const appSidebar = document.getElementById("appSidebar");
const composerBar = document.getElementById("composerBar");
const appShell = document.getElementById("appShell");
// Modal elements
const loginModal = document.getElementById("loginModal");
const loginForm = document.getElementById("loginForm");
const loginEmail = document.getElementById("loginEmail");
const loginPassword = document.getElementById("loginPassword");
const loginSubmit = document.getElementById("loginSubmit");
const loginError = document.getElementById("loginError");
const loginCloseBtn = document.getElementById("loginCloseBtn");

// Supabase Auth & Sync
let supabaseClient = null;
let currentUser = null;
function initSupabase() {
  const cfg = window.__ENV__ || {};
  if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) return null;
  supabaseClient = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  return supabaseClient;
}
initSupabase();

async function refreshSessionUI() {
  if (!supabaseClient) return;
  const { data } = await supabaseClient.auth.getUser();
  const user = data?.user;
  currentUser = user || null;
  // Wechsel des LocalStorage-Namespaces pro User
  const newUserKey = user?.id || "anon";
  if (store.userKey !== newUserKey) {
    store.setUserKey(newUserKey);
    state = store.load();
  }
  if (user) {
    loginBtn?.classList.add("hidden");
    logoutBtn?.classList.remove("hidden");
    userInfo?.classList.remove("hidden");
    if (userInfo) userInfo.textContent = user.email || user.id;
    sidebarChats?.classList.remove("hidden");
    sidebarLoginCta?.classList.add("hidden");
    mainHeader?.classList.remove("hidden");
    messagesEl?.classList.remove("hidden");
    mainLoginCta?.classList.add("hidden");
    appSidebar?.classList.remove("hidden");
    composerBar?.classList.remove("hidden");
    appShell?.classList.remove("no-sidebar");
    // zurück auf legacy syncDown-Flow
  } else {
    loginBtn?.classList.remove("hidden");
    logoutBtn?.classList.add("hidden");
    userInfo?.classList.add("hidden");
    if (userInfo) userInfo.textContent = "";
    sidebarChats?.classList.add("hidden");
    sidebarLoginCta?.classList.add("hidden");
    mainHeader?.classList.add("hidden");
    messagesEl?.classList.add("hidden");
    appSidebar?.classList.add("hidden");
    composerBar?.classList.add("hidden");
    mainLoginCta?.classList.remove("hidden");
    appShell?.classList.add("no-sidebar");
  }
  toggleAuthGates();
}

function openLoginModal() {
  if (!loginModal) return;
  loginError.textContent = "";
  loginEmail.value = "";
  loginPassword.value = "";
  loginModal.classList.remove("hidden");
  setTimeout(() => loginEmail?.focus(), 0);
}

function closeLoginModal() {
  loginModal?.classList.add("hidden");
}

async function signInWithForm(email, password) {
  if (!supabaseClient) { alert("Supabase ist nicht konfiguriert (env.js)"); return; }
  const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

function toggleAuthGates() {
  const authed = !!currentUser;
  if (newChatBtn) newChatBtn.disabled = !authed;
  if (promptInput) {
    promptInput.disabled = !authed;
    promptInput.placeholder = authed ? "Stelle irgendeine Frage" : "Bitte zuerst anmelden";
  }
  if (sendBtn) sendBtn.disabled = !authed;
}

function renderLockedMessage() {
  messagesEl.innerHTML = "";
  const box = document.createElement("div");
  box.className = "bubble";
  const meta = document.createElement("div");
  meta.className = "meta";
  meta.textContent = "Finestcloud · " + new Date().toLocaleTimeString();
  const text = document.createElement("div");
  text.textContent = "Bitte melde dich zuerst an, um einen Chat zu starten.";
  box.append(meta, text);
  const wrap = document.createElement("div");
  wrap.className = "msg assistant";
  const avatar = document.createElement("div");
  avatar.className = "avatar";
  wrap.append(avatar, box);
  messagesEl.appendChild(wrap);
}

async function signOut() {
  if (!supabaseClient) return;
  await supabaseClient.auth.signOut();
  await refreshSessionUI();
}

// Legacy JSON Sync (chat_sessions)
async function syncUp() {
  if (!supabaseClient) return;
  const { data } = await supabaseClient.auth.getUser();
  const user = data?.user; if (!user) return;
  const payload = { chats: state.chats, updated_at: new Date().toISOString() };
  try {
    await supabaseClient.from('chat_sessions').upsert({ id: user.id, data: payload }).select();
  } catch (_) { /* ignore client-side */ }
}

async function syncDown() {
  if (!supabaseClient) return;
  const { data } = await supabaseClient.auth.getUser();
  const user = data?.user; if (!user) return;
  try {
    const { data: row } = await supabaseClient.from('chat_sessions').select('data').eq('id', user.id).maybeSingle();
    if (row?.data?.chats) {
      state.chats = row.data.chats;
      state.activeId = state.chats[0]?.id || null;
      store.save(state);
      render();
    } else {
      state.chats = [];
      state.activeId = null;
      store.save(state);
      render();
    }
  } catch (_) { /* ignore */ }
}

// Rendering
function renderChatList() {
  chatListEl.innerHTML = "";
  state.chats.forEach(chat => {
    const item = document.createElement("div");
    item.className = `chat-item ${chat.id === state.activeId ? "active" : ""}`;
    item.tabIndex = 0;
    item.role = "button";
    item.addEventListener("click", async () => {
      state.activeId = chat.id;
      store.save(state);
      await dbLoadMessages(chat.id);
      render();
    });

    const title = document.createElement("div");
    title.className = "chat-item-title";
    title.textContent = chat.title || "Neuer Chat";

    const right = document.createElement("div");
    right.style.display = "grid";
    right.style.gap = "4px";
    right.style.justifyItems = "end";

    const time = document.createElement("div");
    time.className = "chat-item-time";
    time.textContent = new Date(chat.createdAt).toLocaleDateString();

    const actions = document.createElement("div");
    actions.className = "chat-item-actions";

    const renameBtn = document.createElement("button");
    renameBtn.className = "icon-btn";
    renameBtn.textContent = "✎";
    renameBtn.title = "Umbenennen";
    renameBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const val = prompt("Chattitel:", chat.title);
      if (val) { chat.title = val; store.save(state); syncUp(); renderChatList(); }
    });

    const delBtn = document.createElement("button");
    delBtn.className = "icon-btn";
    delBtn.textContent = "🗑";
    delBtn.title = "Löschen";
    delBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!confirm("Diesen Chat wirklich löschen?")) return;
      state.chats = state.chats.filter(c => c.id !== chat.id);
      if (state.activeId === chat.id) state.activeId = state.chats[0]?.id || null;
      store.save(state);
      syncUp();
      render();
    });

    actions.append(renameBtn, delBtn);
    right.append(time, actions);
    item.append(title, right);
    chatListEl.appendChild(item);
  });
}

function renderMessages() {
  messagesEl.innerHTML = "";
  const chat = state.chats.find(c => c.id === state.activeId);
  if (!chat) return;
  chat.messages.forEach(msg => messagesEl.appendChild(createMessageEl(msg)));
  // stick to bottom
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function createMessageEl(message) {
  const wrapper = document.createElement("div");
  wrapper.className = `msg ${message.role}`;

  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.style.background = message.role === "user"
    ? "linear-gradient(135deg, #6ea8ff, #7bc6ff)"
    : "linear-gradient(135deg, #2dd4bf, #22c55e)";

  const bubble = document.createElement("div");
  bubble.className = `bubble ${message.role === "user" ? "user" : ""}`;

  const meta = document.createElement("div");
  meta.className = "meta";
  meta.textContent = `${message.role === "user" ? "Du" : "Finestcloud"} · ${new Date(message.createdAt).toLocaleTimeString()}`;

  const text = document.createElement("div");
  text.textContent = message.content;

  bubble.append(meta, text);
  wrapper.append(avatar, bubble);
  return wrapper;
}

function render() {
  if (currentUser) ensureActiveChat();
  renderChatList();
  if (!currentUser) {
    renderLockedMessage();
  } else {
    renderMessages();
  }
  // header webhook inputs removed
}

// Theme Management
function applyTheme(theme) {
  const root = document.documentElement;
  const isDark = theme === "dark";
  root.setAttribute("data-theme", isDark ? "dark" : "light");
  if (themeToggle) themeToggle.textContent = isDark ? "🌞" : "🌗";
}

function initTheme() {
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const stored = state?.[store.themeKey];
  const theme = stored || (prefersDark ? "dark" : "light");
  state[store.themeKey] = theme;
  store.save(state);
  applyTheme(theme);
}

themeToggle?.addEventListener("click", () => {
  const next = state[store.themeKey] === "dark" ? "light" : "dark";
  state[store.themeKey] = next;
  store.save(state);
  applyTheme(next);
});

// Actions
newChatBtn.addEventListener("click", () => {
  if (!currentUser) { openLoginModal(); return; }
  const chat = createChat("Neuer Chat");
  state.chats.unshift(chat);
  state.activeId = chat.id;
  store.save(state);
  syncUp();
  render();
});

loginBtn?.addEventListener("click", openLoginModal);
logoutBtn?.addEventListener("click", signOut);

// Modal handlers
loginCloseBtn?.addEventListener("click", closeLoginModal);
loginModal?.addEventListener("click", (e) => { if (e.target === loginModal) closeLoginModal(); });
loginForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginSubmit.disabled = true; loginError.textContent = "";
  try {
    await signInWithForm(loginEmail.value.trim(), loginPassword.value);
    closeLoginModal();
    await refreshSessionUI();
    await syncDown();
  } catch (err) {
    loginError.textContent = err?.message || "Anmeldung fehlgeschlagen";
  } finally {
    loginSubmit.disabled = false;
  }
});
loginCtaBtn?.addEventListener("click", openLoginModal);
loginMainBtn?.addEventListener("click", openLoginModal);

// Auth state change listener
if (supabaseClient) {
  supabaseClient.auth.onAuthStateChange((event, session) => {
    refreshSessionUI();
    if (event === 'SIGNED_IN') syncDown();
  });
}

// kein Import/Export mehr nötig

composerForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser) { openLoginModal(); return; }
  const prompt = promptInput.value.trim();
  if (!prompt) return;

  sendBtn.disabled = true;

  ensureActiveChat();
  const chat = state.chats.find(c => c.id === state.activeId);

  // Add user message
  const userMsg = { id: crypto.randomUUID(), role: "user", content: prompt, createdAt: Date.now() };
  chat.messages.push(userMsg);
  // legacy: nur JSON/Upsert
  if (!chat.title || chat.title === "Neuer Chat") chat.title = prompt.slice(0, 42) + (prompt.length > 42 ? "…" : "");
  store.save(state);
  syncUp();
  promptInput.value = "";
  render();

  // Show temporary assistant placeholder
  const tempId = crypto.randomUUID();
  const tempMsg = { id: tempId, role: "assistant", content: "Denke nach…", createdAt: Date.now() };
  chat.messages.push(tempMsg);
  renderMessages();

  try {
    // Versuch 1: Produktionswebhook (form-urlencoded vermeidet Preflight/CORS häufiger)
    let res = await fetch(state.webhook || DEFAULT_WEBHOOK, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: new URLSearchParams({ prompt }).toString()
    });
    // Wenn Fehlerstatus, optional Test-URL probieren
    if (!res.ok) {
      const testUrl = toTestUrl(state.webhook || DEFAULT_WEBHOOK);
      try {
        const resTest = await fetch(testUrl, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body: new URLSearchParams({ prompt }).toString()
        });
        if (resTest.ok) res = resTest; // nur ersetzen, wenn erfolgreich
      } catch (_) { /* ignore */ }
    }

    let replyText = "";
    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const data = await res.json();
      replyText = extractTextFromResponse(data);
    } else {
      const text = await res.text();
      replyText = tryParseAndExtract(text);
    }

    // Replace temp message
    const idx = chat.messages.findIndex(m => m.id === tempId);
    if (idx >= 0) chat.messages[idx] = { id: crypto.randomUUID(), role: "assistant", content: replyText, createdAt: Date.now() };
    store.save(state);
    syncUp();
    renderMessages();
  } catch (error) {
    console.error(error);
    const idx = chat.messages.findIndex(m => m.id === tempId);
    if (idx >= 0) chat.messages[idx] = { id: crypto.randomUUID(), role: "assistant", content: "Entschuldigung, der Webhook ist gerade nicht erreichbar.", createdAt: Date.now() };
    renderMessages();
  } finally {
    sendBtn.disabled = false;
  }
});

// Auto-resize textarea
function autoResize() {
  promptInput.style.height = "auto";
  promptInput.style.height = Math.min(promptInput.scrollHeight, 200) + "px";
}
promptInput.addEventListener("input", autoResize);

// Enter sendet, Shift+Enter macht Zeilenumbruch
promptInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.isComposing) {
    e.preventDefault();
    composerForm.requestSubmit();
  }
});
window.addEventListener("load", () => { 
  if (currentUser) ensureActiveChat(); 
  render(); 
  autoResize(); 
  initTheme();
  refreshSessionUI(); 
});

// Helpers UI
// status badge removed

function toTestUrl(url) {
  // n8n stellt Test-URLs oft als /webhook-test/<id> bereit. Falls nicht vorhanden, heuristisch wandeln
  try {
    const u = new URL(url);
    if (u.pathname.includes("webhook-test")) return u.toString();
    if (u.pathname.includes("/webhook/")) {
      u.pathname = u.pathname.replace("/webhook/", "/webhook-test/");
      return u.toString();
    }
    return url + TEST_SUFFIX; // Fallback
  } catch {
    return url;
  }
}

function tryParseAndExtract(text) {
  const trimmed = (text || "").trim();
  if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    try { return extractTextFromResponse(JSON.parse(trimmed)); } catch { /* ignore */ }
  }
  return text;
}

function extractTextFromResponse(data) {
  if (data == null) return "";
  if (typeof data === "string" || typeof data === "number" || typeof data === "boolean") return String(data);
  if (Array.isArray(data)) return data.map(extractTextFromResponse).join("\n");

  // Prefer common keys from n8n / LLM responses
  const candidates = ["output", "text", "reply", "message", "result", "response", "data"];
  for (const key of candidates) {
    if (key in data) {
      const val = data[key];
      const extracted = extractTextFromResponse(val);
      if (extracted) return extracted;
    }
  }

  // Fallback: first primitive value or JSON
  for (const k of Object.keys(data)) {
    const v = data[k];
    const extracted = extractTextFromResponse(v);
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return String(extracted);
  }
  return JSON.stringify(data);
}


