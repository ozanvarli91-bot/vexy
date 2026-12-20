const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto');
const express = require('express'), Database = require('better-sqlite3'), bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken'), { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA, { recursive: true });
const SECRET = process.env.JWT_SECRET || (() => {
  const f = path.join(DATA, 'secret.txt');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(48).toString('hex'));
  return fs.readFileSync(f, 'utf8');
})();

const db = new Database(path.join(DATA, 'vexy.db'));
db.pragma('journal_mode = WAL');
db.exec(`
create table if not exists users(id integer primary key, username text unique collate nocase, hash text, created integer);
create table if not exists chat(id integer primary key, uid integer, username text, text text, ts integer);
create table if not exists ai(id integer primary key, uid integer, role text, text text, ts integer);
create index if not exists ai_u on ai(uid, id);`);

// ---------- AI ----------
const MODEL = process.env.AI_MODEL || 'claude-sonnet-5-5';
const OLLAMA = (process.env.OLLAMA_URL || '').replace(/\/$/, '');
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'llama3.1';
const provider = () => process.env.ANTHROPIC_API_KEY ? 'anthropic' : OLLAMA ? 'ollama' : null;
const SYSTEM = 'Sen VEXY\'sin: JARVIS ve ULTRON esintili, soğukkanlı, zeki, net ve kısa konuşan bir yapay zekâ asistanısın. Kullanıcı hangi dilde yazarsa o dilde cevap ver (varsayılan Türkçe). Gerektiğinde adım adım ve pratik yardım et.';
const stats = { ai: 0, aiErr: 0, latency: null, lastErr: null, discover: 0, chat: 0 };
const events = [];
const log = m => { events.unshift({ t: Date.now(), m }); events.length = Math.min(events.length, 40); };
log('Sistem başlatıldı');

async function ask(messages, system, max = 900) {
  const p = provider(), t0 = Date.now();
  let out;
  if (p === 'anthropic') {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: AbortSignal.timeout(60000),
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: MODEL, max_tokens: max, system, messages })
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error?.message || 'API ' + r.status);
    out = j.content.map(c => c.text || '').join('');
  } else if (p === 'ollama') {
    const r = await fetch(OLLAMA + '/api/chat', {
      method: 'POST', signal: AbortSignal.timeout(120000), headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: OLLAMA_MODEL, stream: false, messages: [{ role: 'system', content: system }, ...messages] })
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Ollama ' + r.status);
    out = j.message.content;
  } else throw new Error('AI bağlı değil');
  stats.latency = Date.now() - t0;
  return out;
}

// ---------- helpers ----------
const hits = new Map();
const limit = (k, n, ms) => {
  const now = Date.now(), a = (hits.get(k) || []).filter(t => now - t < ms);
  if (a.length >= n) { hits.set(k, a); return false; }
  a.push(now); hits.set(k, a); return true;
};
setInterval(() => hits.clear(), 600000).unref();

const cookie = (req, n) => (req.headers.cookie || '').split(';').map(s => s.trim().split('=')).find(x => x[0] === n)?.[1];
const authOf = req => { try { return jwt.verify(cookie(req, 'vx'), SECRET); } catch { return null; } };
const need = (req, res, next) => { const u = authOf(req); if (!u) return res.status(401).json({ error: 'Giriş gerekli' }); req.user = u; next(); };
const setAuth = (req, res, u) => res.cookie('vx', jwt.sign({ id: u.id, u: u.username }, SECRET, { expiresIn: '30d' }),
  { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 30 * 864e5 });

// ---------- app ----------
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'"
  });
  next();
});
app.use(express.json({ limit: '20kb' }));
app.get('/healthz', (_, res) => res.send('ok'));

app.post('/api/register', (req, res) => {
  const { username = '', password = '' } = req.body || {};
  if (!limit('r' + req.ip, 8, 3600000)) return res.status(429).json({ error: 'Çok fazla deneme, sonra tekrar dene.' });
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) return res.status(400).json({ error: 'Kullanıcı adı 3-20 karakter olmalı (harf, rakam, _).' });
  if (typeof password !== 'string' || password.length < 6 || password.length > 100) return res.status(400).json({ error: 'Şifre en az 6 karakter olmalı.' });
  if (db.prepare('select 1 from users where username=?').get(username)) return res.status(409).json({ error: 'Bu kullanıcı adı alınmış.' });
  const id = db.prepare('insert into users(username,hash,created) values(?,?,?)').run(username, bcrypt.hashSync(password, 10), Date.now()).lastInsertRowid;
  log('Yeni kullanıcı: ' + username);
  setAuth(req, res, { id, username });
  res.json({ user: { id, username } });
});

app.post('/api/login', (req, res) => {
  const { username = '', password = '' } = req.body || {};
  if (!limit('l' + req.ip, 15, 600000)) return res.status(429).json({ error: 'Çok fazla deneme, sonra tekrar dene.' });
  const u = db.prepare('select * from users where username=?').get(String(username));
  if (!u || !bcrypt.compareSync(String(password), u.hash)) return res.status(401).json({ error: 'Kullanıcı adı veya şifre yanlış.' });
  setAuth(req, res, u);
  res.json({ user: { id: u.id, username: u.username } });
});

app.post('/api/logout', (req, res) => { res.clearCookie('vx'); res.json({ ok: true }); });
app.get('/api/me', need, (req, res) => res.json({ user: { id: req.user.id, username: req.user.u } }));

app.get('/api/ai/history', need, (req, res) =>
  res.json({ messages: db.prepare('select role,text from (select * from ai where uid=? order by id desc limit 60) order by id').all(req.user.id) }));
app.delete('/api/ai/history', need, (req, res) => { db.prepare('delete from ai where uid=?').run(req.user.id); res.json({ ok: true }); });

app.post('/api/ai', need, async (req, res) => {
  const msg = String(req.body?.message || '').trim().slice(0, 4000);
  if (!msg) return res.status(400).json({ error: 'Boş mesaj.' });
  if (!provider()) return res.status(503).json({ code: 'AI_NOT_CONFIGURED', error: 'VEXY AI henüz bağlı değil. Sunucuya ANTHROPIC_API_KEY veya OLLAMA_URL ekle.' });
  if (!limit('a' + req.user.id, 15, 60000)) return res.status(429).json({ error: 'Çok hızlı. Bir dakika bekle.' });
  const hist = db.prepare('select role,text from ai where uid=? order by id desc limit 20').all(req.user.id).reverse();
  while (hist.length && hist[0].role !== 'user') hist.shift();
  const messages = [...hist.map(h => ({ role: h.role, content: h.text })), { role: 'user', content: msg }];
  try {
    const reply = (await ask(messages, SYSTEM)).trim();
    const ins = db.prepare('insert into ai(uid,role,text,ts) values(?,?,?,?)');
    ins.run(req.user.id, 'user', msg, Date.now()); ins.run(req.user.id, 'assistant', reply, Date.now());
    stats.ai++;
    res.json({ reply });
  } catch (e) {
    stats.aiErr++; stats.lastErr = e.message; log('AI hatası: ' + e.message.slice(0, 80));
    res.status(502).json({ error: 'AI yanıt veremedi: ' + e.message });
  }
});

const DEMO = {
  video: [['Cinematic Football Edits', 'Futbol', 'Maç atmosferi, yavaş çekim ve sinematik kurgu.'], ['Car Culture', 'Otomobil', 'Gece sürüşü ve otomobil detayları.'], ['Documentary Picks', 'Belgesel', 'Kısa belgesel ve teknoloji içerikleri.']],
  music: [['Dark Phonk', 'Phonk', 'Sert bass ve karanlık atmosfer.'], ['Brazilian Funk', 'Funk', 'Hızlı ritimler, yüksek tempo.'], ['Cinematic Soundtracks', 'Soundtrack', 'Epik film müzikleri.']],
  game: [['MMORPG', 'MMORPG', 'Karakter gelişimi ve çevrimiçi dünya.'], ['Tactical FPS', 'FPS', 'Takım oyunu ve strateji.'], ['Kingdom Builder', 'Strateji', 'Üs kurma ve kaynak yönetimi.']]
};
app.post('/api/discover', need, async (req, res) => {
  const cat = ['video', 'music', 'game'].includes(req.body?.cat) ? req.body.cat : 'video';
  const q = String(req.body?.q || '').trim().slice(0, 120);
  const demo = () => res.json({ source: 'demo', items: DEMO[cat].map(([title, tag, desc]) => ({ title, tag, desc })) });
  if (!provider()) return demo();
  if (!limit('d' + req.user.id, 10, 60000)) return res.status(429).json({ error: 'Çok hızlı. Biraz bekle.' });
  const kind = { video: 'video/kanal arama konuları', music: 'müzik türü, sanatçı veya parça', game: 'oyun' }[cat];
  const prompt = `Kullanıcı için ${kind} önerileri üret${q ? ` (ilgi alanı: "${q}")` : ''}. SADECE JSON dizisi döndür: 6 nesne, her biri {"title":"","tag":"","desc":""}. title gerçek ve aranabilir bir isim olsun, desc tek kısa Türkçe cümle olsun.`;
  try {
    const out = await ask([{ role: 'user', content: prompt }], 'Yalnızca geçerli JSON döndüren bir öneri motorusun.', 900);
    const arr = JSON.parse(out.match(/\[[\s\S]*\]/)[0]).slice(0, 6)
      .map(x => ({ title: String(x.title).slice(0, 80), tag: String(x.tag || '').slice(0, 30), desc: String(x.desc || '').slice(0, 160) }));
    stats.discover++;
    res.json({ source: 'ai', items: arr });
  } catch (e) { stats.aiErr++; stats.lastErr = e.message; log('Keşfet hatası'); demo(); }
});

app.get('/api/status', need, (req, res) => {
  const p = provider(), count = t => db.prepare(`select count(*) c from ${t}`).get().c;
  const m = process.memoryUsage();
  res.json({
    uptime: process.uptime(), mem: Math.round(m.rss / 1048576), load: os.loadavg()[0], node: process.version,
    counts: { users: count('users'), chat: count('chat'), ai: count('ai') / 2 | 0, online: wss.clients.size },
    stats, provider: p, model: p === 'anthropic' ? MODEL : p === 'ollama' ? OLLAMA_MODEL : null,
    agents: [
      { name: 'VEXY CORE', role: 'Yapay zekâ çekirdeği', state: p ? (stats.lastErr && !stats.ai ? 'error' : 'online') : 'offline', info: p ? `${p} · ${stats.latency ?? '-'} ms` : 'Bağlantı yok' },
      { name: 'CHAT RELAY', role: 'Canlı sohbet', state: 'online', info: `${wss.clients.size} bağlantı` },
      { name: 'DISCOVERY ENGINE', role: 'Öneri motoru', state: p ? 'online' : 'demo', info: p ? `${stats.discover} öneri üretildi` : 'Demo içerik' },
      { name: 'DATABASE', role: 'SQLite', state: 'online', info: `${count('users')} kullanıcı` },
      { name: 'AUTH GUARD', role: 'Giriş ve hız sınırı', state: 'online', info: 'JWT + bcrypt' }
    ],
    events
  });
});

app.use(express.static(path.join(__dirname, 'public')));

// ---------- live chat ----------
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, sock, head) => {
  const u = authOf(req), o = req.headers.origin;
  let sameOrigin = true; try { if (o) sameOrigin = new URL(o).host === req.headers.host; } catch { sameOrigin = false; }
  if (!req.url.startsWith('/ws') || !u || !sameOrigin) { sock.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return sock.destroy(); }
  wss.handleUpgrade(req, sock, head, ws => { ws.user = u; ws.alive = true; wss.emit('connection', ws); });
});
const bc = o => { const s = JSON.stringify(o); wss.clients.forEach(c => c.readyState === 1 && c.send(s)); };
const presence = () => bc({ type: 'presence', users: [...new Set([...wss.clients].map(c => c.user.u))] });
wss.on('connection', ws => {
  const msgs = db.prepare('select id,username u,text,ts from (select * from chat order by id desc limit 50) order by id').all();
  ws.send(JSON.stringify({ type: 'history', msgs }));
  presence();
  ws.on('pong', () => ws.alive = true);
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    const text = String(m.text || '').trim().slice(0, 500);
    if (!text || !limit('c' + ws.user.id, 6, 5000)) return;
    const ts = Date.now();
    const id = db.prepare('insert into chat(uid,username,text,ts) values(?,?,?,?)').run(ws.user.id, ws.user.u, text, ts).lastInsertRowid;
    stats.chat++;
    bc({ type: 'msg', msg: { id, u: ws.user.u, text, ts } });
  });
  ws.on('close', presence);
});
setInterval(() => wss.clients.forEach(c => { if (!c.alive) return c.terminate(); c.alive = false; c.ping(); }), 30000).unref();

server.listen(PORT, () => console.log(`VEXY çalışıyor: http://localhost:${PORT} · AI: ${provider() || 'bağlı değil'}`));
