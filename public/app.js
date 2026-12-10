// WortBlitz client
const $ = (id) => document.getElementById(id);
const state = {
  token: localStorage.getItem('wb_token'),
  me: null,
  langs: [],
  lang: localStorage.getItem('wb_lang') || 'de',
  board: [],
  question: null,
  tab: 'play',
  chatWith: null,                 // 'all' or a player id while a thread is open
  inbox: {},                      // otherId -> latest private message
  lastRead: JSON.parse(localStorage.getItem('wb_read') || '{}'),
  roomLatest: null,
};

// ---------- API ----------
async function api(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(state.token ? { 'x-token': state.token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'Something went wrong.'); e.status = res.status; throw e; }
  return data;
}
function toast(text) {
  const t = $('toast');
  t.textContent = text; t.classList.remove('hidden');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.add('hidden'), 2500);
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nameOf = (id) => (state.board.find((p) => p.id === id) || {}).name || 'Player';
const flagOf = (code) => (state.langs.find((l) => l.code === code) || {}).flag || '';

// ---------- language buttons ----------
function renderLangs(container, onPick) {
  container.innerHTML = '';
  for (const l of state.langs) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = `${l.flag} ${l.name}`;
    b.className = l.code === state.lang ? 'on' : '';
    b.onclick = () => { state.lang = l.code; localStorage.setItem('wb_lang', l.code); renderLangs(container, onPick); onPick && onPick(); };
    container.appendChild(b);
  }
}

// ---------- sign up ----------
$('join-form').onsubmit = async (e) => {
  e.preventDefault();
  $('join-error').textContent = '';
  try {
    const { token, me } = await api('/api/join', { name: $('join-name').value, lang: state.lang });
    state.token = token; state.me = me;
    localStorage.setItem('wb_token', token);
    startApp();
  } catch (err) { $('join-error').textContent = err.message; }
};

// ---------- play ----------
async function nextQuestion() {
  $('q-feedback').textContent = ''; $('q-feedback').className = 'feedback';
  try {
    state.question = await api('/api/question', { lang: state.lang });
  } catch (err) { return toast(err.message); }
  const q = state.question;
  $('q-dir').textContent = q.direction;
  $('q-word').textContent = q.prompt;
  const box = $('q-options'); box.innerHTML = '';
  for (const opt of q.options) {
    const b = document.createElement('button');
    b.textContent = opt;
    b.onclick = () => answer(opt, b);
    box.appendChild(b);
  }
}
async function answer(choice, btn) {
  const buttons = [...$('q-options').children];
  buttons.forEach((b) => (b.disabled = true));
  try {
    const r = await api('/api/answer', { qid: state.question.qid, choice });
    buttons.forEach((b) => { if (b.textContent === r.answer) b.classList.add('right'); });
    if (r.correct) {
      $('q-feedback').textContent = `Correct! +${r.gained}`; $('q-feedback').className = 'feedback good';
    } else {
      btn.classList.add('wrong');
      $('q-feedback').textContent = `Answer: ${r.answer}`; $('q-feedback').className = 'feedback bad';
    }
    Object.assign(state.me, { score: r.score, streak: r.streak, answered: state.me.answered + 1, correct: state.me.correct + (r.correct ? 1 : 0) });
    state.me.best = Math.max(state.me.best, r.streak);
    renderMe();
    setTimeout(nextQuestion, r.correct ? 700 : 1600);
  } catch (err) { toast(err.message); setTimeout(nextQuestion, 800); }
}
function renderMe() {
  const m = state.me;
  $('me-score').textContent = `${m.score} pts`;
  $('st-streak').textContent = m.streak || 0;
  $('st-best').textContent = m.best || 0;
  $('st-acc').textContent = m.answered ? Math.round((m.correct / m.answered) * 100) + '%' : '–';
}

// ---------- leaderboard ----------
function renderBoard() {
  const ol = $('board'); ol.innerHTML = '';
  state.board.forEach((p, i) => {
    const li = document.createElement('li');
    const mine = p.id === state.me.id;
    if (mine) li.className = 'me';
    const medal = ['🥇', '🥈', '🥉'][i] || i + 1;
    const acc = p.answered ? Math.round((p.correct / p.answered) * 100) + '%' : '–';
    li.innerHTML = `<span class="rank">${medal}</span>
      <div class="who"><div class="name">${esc(p.name)}${mine ? ' (you)' : ''}${p.online ? '<i class="online" title="online"></i>' : ''}</div>
      <div class="sub">${flagOf(p.lang)} accuracy ${acc} · best streak ${p.best}</div></div>
      <span class="pts">${p.score}</span>`;
    if (!mine) li.onclick = () => { showTab('chat'); openThread(p.id); };
    ol.appendChild(li);
  });
  if (!state.board.length) ol.innerHTML = '<p class="empty">No players yet.</p>';
}

// ---------- chat ----------
function unreadFor(id) {
  if (id === 'all') return state.roomLatest && state.roomLatest.from !== state.me.id && state.roomLatest.ts > (state.lastRead.all || 0);
  const m = state.inbox[id];
  return m && m.from !== state.me.id && m.ts > (state.lastRead[id] || 0);
}
function markRead(id) {
  state.lastRead[id] = Date.now();
  localStorage.setItem('wb_read', JSON.stringify(state.lastRead));
  updateDot();
}
function updateDot() {
  const any = unreadFor('all') || Object.keys(state.inbox).some(unreadFor);
  $('unread-dot').classList.toggle('hidden', !any);
}
function renderConvos() {
  const ul = $('convos'); ul.innerHTML = '';
  const rows = [{ id: 'all', title: '🌍 Everyone', last: state.roomLatest }];
  Object.entries(state.inbox)
    .sort((a, b) => b[1].ts - a[1].ts)
    .forEach(([id, m]) => rows.push({ id, title: nameOf(id), last: m }));
  for (const r of rows) {
    const li = document.createElement('li');
    const preview = r.last ? `${r.last.from === state.me.id ? 'You: ' : ''}${r.last.text}` : 'Say hello to everyone!';
    li.innerHTML = `<div><b>${esc(r.title)}</b><div class="preview">${esc(preview)}</div></div>${unreadFor(r.id) ? '<span class="unread">new</span>' : ''}`;
    li.onclick = () => openThread(r.id);
    ul.appendChild(li);
  }
  if (rows.length === 1) {
    const hint = document.createElement('p');
    hint.className = 'empty';
    hint.textContent = 'To message one player, tap their name in the Ranking tab.';
    ul.appendChild(hint);
  }
}
async function openThread(id) {
  state.chatWith = id;
  $('chat-list-view').classList.add('hidden');
  $('chat-thread-view').classList.remove('hidden');
  $('chat-title').textContent = id === 'all' ? '🌍 Everyone' : nameOf(id);
  $('thread').innerHTML = '<p class="empty">Loading…</p>';
  const msgs = await api('/api/messages?with=' + encodeURIComponent(id)).catch(() => []);
  $('thread').innerHTML = '';
  if (!msgs.length) $('thread').innerHTML = '<p class="empty">No messages yet.</p>';
  msgs.forEach(addBubble);
  markRead(id);
}
function addBubble(m) {
  const t = $('thread');
  const empty = t.querySelector('.empty'); if (empty) empty.remove();
  const mine = m.from === state.me.id;
  const div = document.createElement('div');
  div.className = 'bubble' + (mine ? ' mine' : '');
  const time = new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  div.innerHTML = `${!mine && state.chatWith === 'all' ? `<div class="from">${esc(m.fromName)}</div>` : ''}<div>${esc(m.text)}</div><div class="time">${time}</div>`;
  t.appendChild(div);
  t.scrollTop = t.scrollHeight;
}
function closeThread() {
  state.chatWith = null;
  $('chat-thread-view').classList.add('hidden');
  $('chat-list-view').classList.remove('hidden');
  renderConvos();
}
$('chat-back').onclick = closeThread;
$('chat-form').onsubmit = async (e) => {
  e.preventDefault();
  const input = $('chat-input');
  const text = input.value.trim();
  if (!text) return;
  try {
    await api('/api/messages', { to: state.chatWith, text });
    input.value = '';
  } catch (err) { toast(err.message); }
};
function onMessage(m) {
  const convo = m.to === 'all' ? 'all' : (m.from === state.me.id ? m.to : m.from);
  if (convo === 'all') state.roomLatest = m; else state.inbox[convo] = m;
  const viewing = state.tab === 'chat' && state.chatWith === convo;
  if (viewing) { addBubble(m); markRead(convo); }
  else {
    if (m.from !== state.me.id && convo !== 'all') toast(`💬 ${m.fromName}: ${m.text.slice(0, 60)}`);
    if (state.tab === 'chat' && !state.chatWith) renderConvos();
    updateDot();
  }
}

// ---------- tabs ----------
function showTab(tab) {
  state.tab = tab;
  for (const b of document.querySelectorAll('.tabs button')) b.classList.toggle('active', b.dataset.tab === tab);
  for (const t of ['play', 'board', 'chat']) $('tab-' + t).classList.toggle('hidden', t !== tab);
  if (tab === 'board') renderBoard();
  if (tab === 'chat') { if (state.chatWith) markRead(state.chatWith); else renderConvos(); }
}
for (const b of document.querySelectorAll('.tabs button')) b.onclick = () => { if (b.dataset.tab === 'chat' && state.tab === 'chat') closeThread(); showTab(b.dataset.tab); };

// ---------- live updates ----------
function connectEvents() {
  const es = new EventSource('/api/events?token=' + encodeURIComponent(state.token));
  es.addEventListener('board', (e) => {
    state.board = JSON.parse(e.data);
    const mine = state.board.find((p) => p.id === state.me.id);
    if (mine) Object.assign(state.me, { score: mine.score });
    if (state.tab === 'board') renderBoard();
  });
  es.addEventListener('msg', (e) => onMessage(JSON.parse(e.data)));
}

// ---------- install as an app ----------
// The buttons show only in a normal browser tab, never inside the installed app.
const install = { prompt: null };
const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(ua);

function updateInstallButtons() {
  const show = !isInstalled();
  document.querySelectorAll('.install-btn').forEach((b) => b.classList.toggle('hidden', !show));
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();          // keep Chrome's own banner away; our button uses this prompt instead
  install.prompt = e;
  updateInstallButtons();
});
window.addEventListener('appinstalled', () => {
  install.prompt = null;
  document.querySelectorAll('.install-btn').forEach((b) => b.classList.add('hidden'));
  toast('WortBlitz is installed. Open it from your home screen.');
});

function installSteps() {
  if (isIOS) {
    return `<ol>
      <li>Tap the <b>Share</b> button <span aria-hidden="true">(□↑)</span> in the browser bar.</li>
      <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
      <li>Tap <b>Add</b>. WortBlitz is now on your home screen.</li></ol>
      <p style="margin-top:10px">If you don't see “Add to Home Screen”, open this page in <b>Safari</b>.</p>`;
  }
  if (isAndroid) {
    return `<ol>
      <li>Tap the browser menu <b>⋮</b> (top right).</li>
      <li>Tap <b>Install app</b> or <b>Add to Home screen</b>.</li>
      <li>Confirm. WortBlitz is now on your home screen.</li></ol>`;
  }
  return `<ol>
      <li>In Chrome or Edge, click the install icon <b>⊕</b> at the right end of the address bar,
          or open the browser menu and choose <b>Install WortBlitz</b>.</li>
      <li>Confirm. WortBlitz opens in its own window.</li></ol>
      <p style="margin-top:10px">On a phone it works best: open this same link there.</p>`;
}
async function onInstallClick() {
  if (install.prompt) {
    install.prompt.prompt();   // the browser's own one-tap install dialog
    const { outcome } = await install.prompt.userChoice;
    install.prompt = null;
    if (outcome === 'accepted') return;
  }
  $('install-steps').innerHTML = installSteps();
  $('install-help').classList.remove('hidden');
}
document.querySelectorAll('.install-btn').forEach((b) => (b.onclick = onInstallClick));
$('install-close').onclick = () => $('install-help').classList.add('hidden');
$('install-help').onclick = (e) => { if (e.target.id === 'install-help') $('install-help').classList.add('hidden'); };
updateInstallButtons();

// ---------- start ----------
async function startApp() {
  $('join').classList.add('hidden');
  $('app').classList.remove('hidden');
  renderLangs($('play-langs'), nextQuestion);
  const [board, inbox, room] = await Promise.all([
    api('/api/leaderboard'), api('/api/inbox'), api('/api/messages?with=all'),
  ]);
  state.board = board; state.inbox = inbox; state.roomLatest = room[room.length - 1] || null;
  renderMe(); updateDot();
  connectEvents();
  nextQuestion();
}

(async function init() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  state.langs = await api('/api/languages').catch(() => []);
  if (!state.langs.find((l) => l.code === state.lang) && state.langs[0]) state.lang = state.langs[0].code;
  if (state.token) {
    try {
      const { me } = await api('/api/me');
      state.me = me;
      if (me.lang) state.lang = me.lang;
      return startApp();
    } catch (err) {
      if (err.status === 401) { localStorage.removeItem('wb_token'); state.token = null; }
    }
  }
  $('join').classList.remove('hidden');
  renderLangs($('join-langs'));
})();
