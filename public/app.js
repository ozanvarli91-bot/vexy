const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let me = null;

async function api(url, method = 'GET', body) {
  const r = await fetch(url, { method, credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {}
  if (!r.ok) throw Object.assign(new Error(j.error || 'Hata ' + r.status), { code: j.code, status: r.status });
  return j;
}

// ---------- arka plan ----------
(function () {
  const c = $('#bg'), x = c.getContext('2d'), still = matchMedia('(prefers-reduced-motion:reduce)').matches;
  let w, h, P = [];
  function rs() {
    w = c.width = innerWidth; h = c.height = innerHeight;
    P = Array.from({ length: Math.min(70, (w * h) / 18000 | 0) }, () => ({ x: Math.random() * w, y: Math.random() * h, vx: (Math.random() - .5) * .3, vy: (Math.random() - .5) * .3 }));
  }
  function frame() {
    x.clearRect(0, 0, w, h);
    for (const p of P) { p.x = (p.x + p.vx + w) % w; p.y = (p.y + p.vy + h) % h; x.fillStyle = 'rgba(255,255,255,.35)'; x.fillRect(p.x, p.y, 1.5, 1.5); }
    for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
      const d = Math.hypot(P[i].x - P[j].x, P[i].y - P[j].y);
      if (d < 130) { x.strokeStyle = 'rgba(255,255,255,' + .12 * (1 - d / 130) + ')'; x.beginPath(); x.moveTo(P[i].x, P[i].y); x.lineTo(P[j].x, P[j].y); x.stroke(); }
    }
    if (!still) requestAnimationFrame(frame);
  }
  rs(); addEventListener('resize', () => { rs(); if (still) frame(); }); frame();
})();

// ---------- giriş ----------
let mode = 'login';
function setMode(m) {
  mode = m; $('#authSub').textContent = m === 'login' ? 'Sisteme giriş yap' : 'Yeni hesap oluştur';
  $('#authBtn').textContent = m === 'login' ? 'Giriş yap' : 'Kayıt ol';
  $('#authSwitch').textContent = m === 'login' ? 'Hesabın yok mu? Kayıt ol' : 'Zaten hesabın var mı? Giriş yap';
  $('#p').autocomplete = m === 'login' ? 'current-password' : 'new-password'; $('#authErr').textContent = '';
}
$('#authSwitch').onclick = () => setMode(mode === 'login' ? 'register' : 'login');
$('#authForm').onsubmit = async e => {
  e.preventDefault(); $('#authBtn').disabled = true; $('#authErr').textContent = '';
  try { me = (await api('/api/' + mode, 'POST', { username: $('#u').value.trim(), password: $('#p').value })).user; $('#p').value = ''; enter(); }
  catch (err) { $('#authErr').textContent = err.message; }
  $('#authBtn').disabled = false;
};
$('#logout').onclick = async () => { me = null; try { ws && ws.close(); await api('/api/logout', 'POST'); } catch {} location.reload(); };

async function boot() {
  try { me = (await api('/api/me')).user; enter(); } catch { $('#auth').classList.remove('hidden'); }
}
function enter() {
  $('#auth').classList.add('hidden'); $('#app').classList.remove('hidden');
  $('#who').textContent = me.username; loadAI(); connectWS(); show('home');
}

// ---------- gezinme ----------
const titles = { home: 'Genel Bakış', ai: 'VEXY AI', chat: 'Normal Sohbet', discover: 'Keşfet', social: 'Sosyal Medya', control: 'Kontrol Merkezi' };
let pollT, discoverLoaded = false;
function show(id) {
  $$('.view').forEach(v => v.classList.toggle('active', v.id === id));
  $$('.nav button').forEach(b => b.classList.toggle('active', b.dataset.view === id));
  $('#pageTitle').textContent = titles[id];
  clearInterval(pollT);
  if (id === 'control') { poll(); pollT = setInterval(poll, 5000); }
  if (id === 'discover' && !discoverLoaded) loadDiscover();
  if (id === 'ai' || id === 'chat') { const m = $('#' + (id === 'ai' ? 'aiMsgs' : 'chatMsgs')); m.scrollTop = m.scrollHeight; }
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-view],[data-go]'); if (b) show(b.dataset.view || b.dataset.go);
});
const tick = () => $('#clock').textContent = new Date().toLocaleTimeString('tr-TR'); tick(); setInterval(tick, 1000);

// ---------- VEXY AI ----------
function add(el, text, cls, meta) {
  const d = document.createElement('div'); d.className = 'msg ' + cls;
  if (meta) { const s = document.createElement('small'); s.textContent = meta; d.append(s); }
  d.append(document.createTextNode(text)); el.append(d); el.scrollTop = el.scrollHeight; return d;
}
async function loadAI() {
  const b = $('#aiMsgs'); b.innerHTML = '';
  add(b, 'VEXY çevrimiçi. Bugün ne üzerinde çalışıyoruz?', 'bot');
  try { (await api('/api/ai/history')).messages.forEach(m => add(b, m.text, m.role === 'user' ? 'me' : 'bot')); } catch {}
}
$('#aiForm').onsubmit = async e => {
  e.preventDefault();
  const i = $('#aiInput'), v = i.value.trim(), b = $('#aiMsgs'); if (!v) return;
  i.value = ''; add(b, v, 'me');
  const t = add(b, '', 'bot typing'); t.innerHTML = '<span></span><span></span><span></span>';
  $('#aiForm button').disabled = true;
  try { const r = await api('/api/ai', 'POST', { message: v }); t.className = 'msg bot'; t.textContent = r.reply; }
  catch (err) { t.className = 'msg bot err'; t.textContent = err.message; }
  $('#aiForm button').disabled = false; b.scrollTop = b.scrollHeight; i.focus();
};
$('#aiClear').onclick = async () => { if (confirm('Tüm VEXY AI sohbet geçmişin silinsin mi?')) { await api('/api/ai/history', 'DELETE'); loadAI(); } };

// ---------- canlı sohbet ----------
let ws, wsT;
const chatAdd = m => {
  const b = $('#chatMsgs'), mine = me && m.u === me.username;
  add(b, m.text, mine ? 'me' : 'bot', mine ? null : m.u + ' · ' + new Date(m.ts).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }));
};
function connectWS() {
  clearTimeout(wsT);
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  ws.onopen = () => $('#chatState').textContent = 'CANLI';
  ws.onclose = () => { $('#chatState').textContent = 'YENİDEN BAĞLANIYOR'; if (me) wsT = setTimeout(connectWS, 2000); };
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.type === 'history') { $('#chatMsgs').innerHTML = ''; m.msgs.forEach(chatAdd); }
    else if (m.type === 'msg') chatAdd(m.msg);
    else if (m.type === 'presence') $('#online').textContent = m.users.length + ' kişi çevrimiçi: ' + m.users.join(', ');
  };
}
$('#chatForm').onsubmit = e => {
  e.preventDefault(); const i = $('#chatInput'), v = i.value.trim();
  if (!v || !ws || ws.readyState !== 1) return; ws.send(JSON.stringify({ text: v })); i.value = '';
};

// ---------- keşfet ----------
let cat = 'video';
const searchUrl = {
  video: q => 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q),
  music: q => 'https://open.spotify.com/search/' + encodeURIComponent(q),
  game: q => 'https://store.steampowered.com/search/?term=' + encodeURIComponent(q)
};
async function loadDiscover() {
  discoverLoaded = true;
  const box = $('#recs'); box.innerHTML = '<p class="muted">VEXY analiz ediyor…</p>';
  try {
    const j = await api('/api/discover', 'POST', { cat, q: $('#dq').value.trim() });
    box.innerHTML = j.items.map(x => `<a class="rec" target="_blank" rel="noopener" href="${esc(searchUrl[cat](x.title))}"><small>${esc(x.tag)}</small><h3>${esc(x.title)}</h3><p>${esc(x.desc)}</p></a>`).join('');
    $('#dsrc').textContent = j.source === 'ai' ? 'Öneriler VEXY AI tarafından üretildi.' : 'Demo öneriler. AI bağlanınca kişiselleştirilmiş öneriler üretilir.';
  } catch (err) { box.innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; }
}
$$('[data-cat]').forEach(b => b.onclick = () => { cat = b.dataset.cat; $$('[data-cat]').forEach(x => x.classList.toggle('active', x === b)); loadDiscover(); });
$('#dForm').onsubmit = e => { e.preventDefault(); loadDiscover(); };

// ---------- kontrol merkezi ----------
const fmtUp = s => { s |= 0; const d = s / 86400 | 0, h = s % 86400 / 3600 | 0, m = s % 3600 / 60 | 0; return (d ? d + 'g ' : '') + h + 's ' + m + 'dk'; };
const stLabel = { online: 'ÇEVRİMİÇİ', offline: 'KAPALI', demo: 'DEMO', error: 'HATA' };
async function poll() {
  try {
    const s = await api('/api/status');
    $('#metrics').innerHTML = [['Çalışma süresi', fmtUp(s.uptime)], ['Kullanıcı', s.counts.users], ['Sohbet mesajı', s.counts.chat], ['Çevrimiçi', s.counts.online], ['AI konuşması', s.counts.ai], ['Bellek', s.mem + ' MB']]
      .map(([k, v]) => `<div class="metric"><b>${esc(v)}</b><small>${k}</small></div>`).join('');
    $('#agents').innerHTML = s.agents.map(a => `<div class="agent ${a.state}"><h4><i class="sd"></i>${esc(a.name)}<span class="st">${stLabel[a.state]}</span></h4><p>${esc(a.role)}</p><div class="info">${esc(a.info)}</div></div>`).join('');
    $('#events').innerHTML = s.events.map(e => `<div><span>${new Date(e.t).toLocaleTimeString('tr-TR')}</span>${esc(e.m)}</div>`).join('');
    $('#aiState').textContent = s.provider ? s.provider.toUpperCase() + ' · ' + s.model : 'AI BAĞLI DEĞİL';
  } catch (err) { if (err.status === 401) location.reload(); }
}

boot();
