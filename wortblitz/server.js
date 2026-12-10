// WortBlitz: a tiny online vocabulary game with a leaderboard and chat.
// No dependencies: plain Node.js (18+). Run with `node server.js`.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const WORDS = require('./words');

const PORT = process.env.PORT || 3100;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_MESSAGES = 3000;

// ---------- storage ----------
let db = { players: {}, messages: [] };
try {
  db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
} catch (_) { /* first run */ }
let dirty = false;
function save() {
  if (!dirty) return;
  dirty = false;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DATA_FILE);
}
setInterval(save, 5000);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { dirty = true; save(); process.exit(0); });

const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
const newId = (n = 8) => crypto.randomBytes(n).toString('hex');

// ---------- live connections (Server-Sent Events) ----------
const streams = new Map(); // playerId -> Set(res)
const pending = new Map(); // playerId -> { qid, answer }
const lastMsgAt = new Map();

function push(playerId, event, data) {
  const set = streams.get(playerId);
  if (!set) return;
  const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of set) res.write(line);
}
function pushAll(event, data) {
  for (const id of streams.keys()) push(id, event, data);
}
let boardTimer = null;
function boardChanged() {
  if (boardTimer) return;
  boardTimer = setTimeout(() => { boardTimer = null; pushAll('board', leaderboard()); }, 500);
}

function publicPlayer(p) {
  return {
    id: p.id, name: p.name, score: p.score, lang: p.lang,
    correct: p.correct, answered: p.answered, best: p.best,
    online: streams.has(p.id),
  };
}
function leaderboard() {
  return Object.values(db.players)
    .sort((a, b) => b.score - a.score || a.created - b.created)
    .slice(0, 100)
    .map(publicPlayer);
}

// ---------- helpers ----------
function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 10000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (_) { resolve({}); } });
  });
}
function auth(req, url) {
  const token = req.headers['x-token'] || url.searchParams.get('token');
  if (!token) return null;
  const h = hash(String(token));
  return Object.values(db.players).find((p) => p.tokenHash === h) || null;
}
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

function makeQuestion(lang) {
  const list = WORDS[lang].words;
  const pick = shuffle(list.slice()).slice(0, 4);
  const target = pick[0];
  const toEnglish = Math.random() < 0.5; // show foreign word, choose English (or the reverse)
  const options = shuffle(pick.map((w) => (toEnglish ? w[1] : w[0])));
  return {
    qid: newId(4),
    prompt: toEnglish ? target[0] : target[1],
    direction: toEnglish ? `${WORDS[lang].name} → English` : `English → ${WORDS[lang].name}`,
    options,
    answer: toEnglish ? target[1] : target[0],
  };
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png',
};
function serveStatic(req, res, url) {
  let file = decodeURIComponent(url.pathname);
  if (file === '/') file = '/index.html';
  const full = path.normalize(path.join(PUBLIC_DIR, file));
  if (!full.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(full, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

// ---------- API ----------
async function api(req, res, url) {
  const route = `${req.method} ${url.pathname}`;

  if (route === 'GET /api/languages') {
    return send(res, 200, Object.entries(WORDS).map(([code, l]) => ({ code, name: l.name, flag: l.flag })));
  }

  if (route === 'POST /api/join') {
    const body = await readBody(req);
    const name = String(body.name || '').trim().replace(/\s+/g, ' ').slice(0, 20);
    if (name.length < 2) return send(res, 400, { error: 'Name must be at least 2 characters.' });
    const taken = Object.values(db.players).some((p) => p.name.toLowerCase() === name.toLowerCase());
    if (taken) return send(res, 409, { error: 'That name is taken. Try another one.' });
    const token = newId(16);
    const lang = WORDS[body.lang] ? body.lang : Object.keys(WORDS)[0];
    const p = { id: newId(6), name, tokenHash: hash(token), score: 0, correct: 0, answered: 0, best: 0, streak: 0, lang, created: Date.now() };
    db.players[p.id] = p;
    dirty = true;
    boardChanged();
    return send(res, 200, { token, me: publicPlayer(p) });
  }

  const me = auth(req, url);
  if (!me) return send(res, 401, { error: 'Not signed in.' });

  if (route === 'GET /api/me') return send(res, 200, { me: { ...publicPlayer(me), streak: me.streak } });

  if (route === 'GET /api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n\n');
    if (!streams.has(me.id)) streams.set(me.id, new Set());
    streams.get(me.id).add(res);
    boardChanged();
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(ping);
      const set = streams.get(me.id);
      if (set) { set.delete(res); if (!set.size) streams.delete(me.id); }
      boardChanged();
    });
    return;
  }

  if (route === 'POST /api/question') {
    const body = await readBody(req);
    if (WORDS[body.lang] && body.lang !== me.lang) { me.lang = body.lang; dirty = true; boardChanged(); }
    const q = makeQuestion(me.lang);
    pending.set(me.id, { qid: q.qid, answer: q.answer });
    const { answer, ...visible } = q;
    return send(res, 200, visible);
  }

  if (route === 'POST /api/answer') {
    const body = await readBody(req);
    const q = pending.get(me.id);
    if (!q || q.qid !== body.qid) return send(res, 400, { error: 'Question expired.' });
    pending.delete(me.id);
    const correct = body.choice === q.answer;
    me.answered++;
    let gained = 0;
    if (correct) {
      me.correct++;
      me.streak++;
      gained = 10 + Math.min(me.streak - 1, 10) * 2; // streak bonus up to +20
      me.score += gained;
      me.best = Math.max(me.best, me.streak);
    } else {
      me.streak = 0;
    }
    dirty = true;
    boardChanged();
    return send(res, 200, { correct, answer: q.answer, gained, score: me.score, streak: me.streak });
  }

  if (route === 'GET /api/leaderboard') return send(res, 200, leaderboard());

  if (route === 'GET /api/messages') {
    // with = "all" for the public room, or a player id for a private conversation
    const withId = url.searchParams.get('with') || 'all';
    const list = db.messages.filter((m) =>
      withId === 'all' ? m.to === 'all'
        : (m.from === me.id && m.to === withId) || (m.from === withId && m.to === me.id));
    return send(res, 200, list.slice(-100));
  }

  if (route === 'GET /api/inbox') {
    // latest private message per conversation, so the client can show unread markers
    const latest = {};
    for (const m of db.messages) {
      if (m.to === 'all') continue;
      if (m.to !== me.id && m.from !== me.id) continue;
      const other = m.from === me.id ? m.to : m.from;
      latest[other] = m;
    }
    return send(res, 200, latest);
  }

  if (route === 'POST /api/messages') {
    const body = await readBody(req);
    const text = String(body.text || '').trim().slice(0, 300);
    const to = String(body.to || 'all');
    if (!text) return send(res, 400, { error: 'Empty message.' });
    if (to !== 'all' && !db.players[to]) return send(res, 404, { error: 'Player not found.' });
    if (Date.now() - (lastMsgAt.get(me.id) || 0) < 700) return send(res, 429, { error: 'Slow down a little.' });
    lastMsgAt.set(me.id, Date.now());
    const msg = { id: newId(6), from: me.id, fromName: me.name, to, text, ts: Date.now() };
    db.messages.push(msg);
    if (db.messages.length > MAX_MESSAGES) db.messages.splice(0, db.messages.length - MAX_MESSAGES);
    dirty = true;
    if (to === 'all') pushAll('msg', msg);
    else { push(to, 'msg', msg); if (to !== me.id) push(me.id, 'msg', msg); }
    return send(res, 200, msg);
  }

  return send(res, 404, { error: 'Unknown endpoint.' });
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/healthz') { res.writeHead(200); return res.end('ok'); }
  if (url.pathname.startsWith('/api/')) {
    return api(req, res, url).catch((e) => { console.error(e); send(res, 500, { error: 'Server error.' }); });
  }
  serveStatic(req, res, url);
}).listen(PORT, () => console.log(`WortBlitz running on http://localhost:${PORT}`));
