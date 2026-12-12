const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const cfg = window.GAME_CONFIG || {};
const db = window.supabase?.createClient(cfg.SUPABASE_URL || "", cfg.SUPABASE_ANON_KEY || "");
let role = null, roomCode = null, clientId = null, channel = null, state = null, refreshTimer = null;

const tokenKey = (code, who) => `sssr:${code}:${who}`;
const saveToken = (code, who, token) => localStorage.setItem(tokenKey(code, who), token);
const getToken = (code, who) => localStorage.getItem(tokenKey(code, who));

function notify(message) {
  let el = $("toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.className = "toast";
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => el.classList.add("hidden"), 3500);
}
function showScreen(id) {
  ["home", "lobby", "game"].forEach(x => $(x)?.classList.add("hidden"));
  $(id)?.classList.remove("hidden");
}
function safe(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
async function rpc(name, args) {
  if (!db) throw new Error("Supabase не загружен. Проверьте подключение к интернету.");
  const { data, error } = await db.rpc(name, args);
  if (error) throw new Error(error.message || "Ошибка Supabase");
  return data;
}
async function refreshState() {
  if (!roomCode || !clientId) return;
  try {
    state = await rpc("get_game_state", { p_code: roomCode, p_token: clientId });
    render();
  } catch (e) { notify("Не удалось обновить комнату: " + e.message); }
}
async function connect() {
  if (!db) throw new Error("Supabase не загружен.");
  if (channel) await db.removeChannel(channel);
  // Realtime is the fast path; polling keeps the lobby in sync if a broadcast is missed.
  if (!refreshTimer) refreshTimer = setInterval(() => {
    if (roomCode && clientId) refreshState();
  }, 2000);
  channel = db.channel("room:" + roomCode);
  channel.on("broadcast", { event: "state_changed" }, () => refreshState());
  channel.subscribe(async status => {
    if (status === "SUBSCRIBED") {
      if (role === "player") {
        try { await rpc("set_game_presence", { p_code: roomCode, p_token: clientId, p_connected: true }); } catch (_) {}
      }
      await refreshState();
    } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
      notify("Связь с комнатой потеряна. Переподключитесь к комнате.");
    }
  });
}
async function send(action, data = {}) {
  if (!roomCode || !clientId) return;
  try {
    state = await rpc("game_action", {
      p_code: roomCode, p_token: clientId, p_action: action, p_data: data
    });
    render();
  } catch (e) { notify("Не удалось выполнить действие: " + e.message); }
}
function inviteUrl(code) {
  const url = new URL(location.href);
  url.search = "";
  url.searchParams.set("room", code);
  return url.toString();
}
function showQr(url) {
  const el = $("qr-container");
  el.innerHTML = "";
  if (window.QRCode) {
    new QRCode(el, { text: url, width: 190, height: 190, correctLevel: QRCode.CorrectLevel.M });
  } else {
    el.textContent = "QR-код недоступен. Скопируйте ссылку или отправьте код комнаты.";
  }
}
function setupInvite(code) {
  const url = inviteUrl(code);
  $("join-link").textContent = url;
  showQr(url);
  $("copy-link").onclick = () => navigator.clipboard.writeText(url)
    .then(() => notify("Ссылка скопирована"))
    .catch(() => notify("Не удалось скопировать ссылку"));
}

$("host-create").onclick = async () => {
  try {
    const data = await rpc("create_game", {});
    roomCode = data.code;
    clientId = data.host_token;
    role = "host";
    saveToken(roomCode, "host", clientId);
    $("room-label").textContent = "КОМНАТА " + roomCode;
    $("room-code-big").textContent = roomCode;
    setupInvite(roomCode);
    showScreen("lobby");
    await connect();
  } catch (e) { notify("Не удалось создать комнату: " + e.message); }
};

$("join-btn").onclick = async () => {
  const code = $("room-code").value.trim();
  const name = $("nickname").value.trim();
  if (!/^\d{4}$/.test(code) || !name) {
    notify("Введите 4-значный код и ник");
    return;
  }
  try {
    const data = await rpc("join_game", { p_code: code, p_name: name });
    roomCode = data.code;
    clientId = data.player_id;
    role = "player";
    saveToken(roomCode, "player", clientId);
    $("room-label").textContent = "КОМНАТА " + roomCode;
    showScreen("lobby");
    await connect();
  } catch (e) { notify("Не удалось войти: " + e.message); }
};

$("start-btn").onclick = () => send("start_game");
$("lobby-end-btn").onclick = () => {
  if (confirm("Завершить игру для всех участников?")) send("end_game");
};
$("game-end-btn").onclick = () => {
  if (confirm("Завершить игру для всех участников?")) send("end_game");
};
$("lobby-leave-btn").onclick = leaveRoom;
$("game-leave-btn").onclick = leaveRoom;
$("finished-home-btn").onclick = leaveRoom;
async function leaveRoom() {
  if (!roomCode || !clientId) return showScreen("home");
  try {
    if (role === "player") {
      const { error } = await db.rpc("game_action", {
        p_code: roomCode, p_token: clientId, p_action: "leave_game", p_data: {}
      });
      if (error) throw error;
    }
    if (channel) { await db.removeChannel(channel); channel = null; }
    if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
    localStorage.removeItem(tokenKey(roomCode, role));
    roomCode = null; clientId = null; role = null; state = null;
    $("room-label").textContent = "";
    showScreen("home");
  } catch (e) { notify("Не удалось выйти: " + (e.message || e)); }
}
$("buzz-btn").onclick = () => { send("buzz"); buzzSound(); };
$("correct-btn").onclick = () => send("judge", { result: "correct" });
$("wrong-btn").onclick = () => send("judge", { result: "wrong" });
$("skip-btn").onclick = () => send("finish_question");
$("bid-btn").onclick = () => {
  const amount = Number($("bid-amount").value);
  if (!Number.isInteger(amount) || amount <= 0) return notify("Введите ставку");
  send("auction_bid", { amount });
};
$("auction-finish-btn").onclick = () => send("auction_finish");

function buzzSound() {
  try {
    const ctx = new AudioContext(), osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = "square"; osc.frequency.value = 740; gain.gain.value = .12;
    osc.connect(gain); gain.connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime + .14);
  } catch (_) {}
}
function nameOf(id) { return state?.players.find(p => p.id === id)?.name || "—"; }

function render() {
  if (!state) return;
  showScreen(state.status === "lobby" ? "lobby" : "game");
  const isLobby = state.status === "lobby";
  const isFinished = state.status === "finished";
  $("lobby-end-btn").classList.toggle("hidden", !state.is_host || !isLobby);
  $("lobby-leave-btn").classList.toggle("hidden", state.is_host || !isLobby);
  $("game-end-btn").classList.toggle("hidden", !state.is_host || isLobby || isFinished);
  $("game-leave-btn").classList.toggle("hidden", state.is_host || isLobby);
  $("finished-panel").classList.toggle("hidden", !isFinished);
  $("game-layout").classList.toggle("hidden", isFinished);
  $("players-list").innerHTML = state.players.map(p =>
    `<div class="player-row"><span>${safe(p.name)}</span><span>${p.connected ? "<span class='online'>● online</span>" : "○ offline"}</span><strong>${p.score}</strong></div>`
  ).join("");
  $("start-btn").classList.toggle("hidden", !state.is_host || state.status !== "lobby" || state.players.length === 0);
  $("scoreboard").innerHTML = [...state.players].sort((a,b) => b.score-a.score).map(p =>
    `<div class="score-card ${p.id === state.current_player_id ? "active" : ""}"><div class="name">${safe(p.name)}</div><div class="score">${p.score}</div></div>`
  ).join("");
  $("turn-label").textContent = state.current_player_id ? "Ход: " + nameOf(state.current_player_id) : "Ожидаем ход";
  $("turn-name").textContent = state.current_player_id ? nameOf(state.current_player_id) : "—";
  $("turn-help").textContent = state.is_host ? "Игрок выбирает клетку. Ведущий следит за вопросом." : "Клетку выбирает игрок, которому передан ход.";
  renderBoard(); renderQuestion(); renderCat(); renderAuction();
}
function renderBoard() {
  let out = `<div class="board-row"><div class="category-cell">ТЕМЫ</div>${[100,200,300,400,500].map(v => `<div class="category-cell">${v}</div>`).join("")}</div>`;
  const canSelect = !state.is_host && state.viewer_id === state.current_player_id && state.status === "playing";
  (state.board || []).forEach(row => {
    out += `<div class="board-row"><div class="category-cell">${safe(row.category)}</div>`;
    row.cells.forEach(c => {
      const label = c.used ? "·" : c.kind === "cat" ? "🐈" : c.kind === "auction" ? "⚖" : c.value;
      out += `<button class="question-cell ${c.kind !== "normal" ? "special" : ""}" ${(!canSelect || c.used) ? "disabled" : ""} onclick="selectCell('${safe(c.question_id)}')">${label}</button>`;
    });
    out += "</div>";
  });
  $("board").innerHTML = out;
}
window.selectCell = id => send("select_cell", { question_id: id });

function renderQuestion() {
  const q = state.question;
  const shown = q && ["question", "cat_answer", "cat_transfer", "auction"].includes(state.status);
  $("question-view").classList.toggle("hidden", !shown);
  if (!shown) return;
  $("question-category").textContent = q.category;
  $("question-value").textContent = q.value + " очков";
  $("question-text").textContent = q.text;
  $("answer-view").textContent = state.is_host ? "Ответ: " + (q.answer || "не задан") : "";
  $("answer-view").classList.toggle("hidden", !state.is_host);
  $("buzzed-label").textContent = state.buzzed_player_id ? "Отвечает: " + nameOf(state.buzzed_player_id) : "";
  const canBuzz = !state.is_host && state.status === "question" && !state.buzz_locked && !state.attempts.includes(state.viewer_id);
  $("buzz-btn").classList.toggle("hidden", !canBuzz);
  $("judge-controls").classList.toggle("hidden", !state.is_host || !state.buzzed_player_id);
  $("skip-btn").classList.toggle("hidden", !state.is_host);
  $("timeout-label").textContent = state.last_error || (state.buzz_locked ? "Баззер закрыт" : "Можно отвечать");
}
function renderCat() {
  const active = state.status === "cat_transfer";
  $("cat-view").classList.toggle("hidden", !active);
  if (!active) return;
  $("cat-targets").innerHTML = state.is_host
    ? state.players.filter(p => p.id !== state.current_player_id).map(p =>
      `<button onclick="catTransfer('${safe(p.id)}')">Передать: ${safe(p.name)}</button>`).join("")
    : "<p>Ведущий выбирает игрока-получателя…</p>";
}
window.catTransfer = id => send("cat_transfer", { target_id: id });
function renderAuction() {
  const active = state.status === "auction";
  $("auction-view").classList.toggle("hidden", !active);
  if (!active) return;
  $("bids-list").innerHTML = Object.entries(state.auction_bids || {}).map(([id,v]) =>
    `<div class="player-row"><span>${safe(nameOf(id))}</span><strong>${v}</strong></div>`
  ).join("");
  $("auction-finish-btn").classList.toggle("hidden", !state.is_host);
}

async function resumeRoom(code) {
  roomCode = code;
  const host = getToken(code, "host");
  const player = getToken(code, "player");
  if (host) { clientId = host; role = "host"; }
  else if (player) { clientId = player; role = "player"; }
  else return;
  $("room-label").textContent = "КОМНАТА " + code;
  $("room-code-big").textContent = code;
  if (role === "host") setupInvite(code);
  showScreen("lobby");
  await connect();
}

window.addEventListener("pagehide", () => {
  if (role === "player" && roomCode && clientId && db) {
    db.rpc("set_game_presence", { p_code: roomCode, p_token: clientId, p_connected: false });
  }
});
const roomFromUrl = params.get("room");
if (roomFromUrl && /^\d{4}$/.test(roomFromUrl)) {
  $("room-code").value = roomFromUrl;
  resumeRoom(roomFromUrl).catch(e => notify("Не удалось вернуться в комнату: " + e.message));
}
