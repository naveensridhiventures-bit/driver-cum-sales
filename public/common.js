// Shared helpers
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
// html`` escapes every value, so shop names and remarks can never run as code
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = v => v instanceof Safe ? v.s : Array.isArray(v) ? v.map(esc).join('') : v === null || v === undefined || v === false ? '' : String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const html = (s, ...v) => new Safe(s.reduce((a, p, i) => a + p + (i < v.length ? esc(v[i]) : ''), ''));
const rs = p => '₹' + (p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const thumb = f => f ? html`<img class="thumb" data-f="${f}" alt="">` : html`<span class="thumb"></span>`;
const link = (f, label) => f && html`<button type="button" data-view="${f}">${label}</button>`;
const audio = f => f && html`<div><button type="button" data-sound="${f}">▶ Play audio</button></div>`;
const map = x => x.lat != null && html`<a href="https://www.google.com/maps?q=${x.lat},${x.lng}" target="_blank" rel="noopener">Map</a>`;
const itemText = list => list.map(i => `${i.name} × ${i.qty}`).join(', ');
const statusTag = s => html`<span class="tag ${{ approved: 'green', confirmed: 'green', accepted: 'green', pending: 'amber', new: 'amber', rejected: 'red', blocked: 'red' }[s]}">${s}</span>`;

let ME, TAB;

function toast(msg) {
  const t = $('#toast'), d = $('#dlg');
  (d.open ? d : document.body).appendChild(t);
  t.textContent = msg; t.style.display = 'block';
  clearTimeout(t.timer); t.timer = setTimeout(() => t.style.display = 'none', 4500);
}
let TOKEN = null;
try { TOKEN = localStorage.getItem('vs_token'); } catch {}
function setToken(t) { TOKEN = t; try { t ? localStorage.setItem('vs_token', t) : localStorage.removeItem('vs_token'); } catch {} }

// Screen data is kept in memory, so changing tabs is instant. GEN stops an old answer replacing a newer one.
const DATA = new Map();
let GEN = 0, LOADED = 0, BUSY = 0;
const busy = d => { BUSY += d; document.documentElement.classList.toggle('busy', BUSY > 0); };

function absorb(boot) {
  DATA.clear();
  DATA.set('/me', boot.me);
  const range = `?from=${boot.me.today}&to=${boot.me.today}`;
  for (const [path, value] of Object.entries(boot.data)) DATA.set(/visits|performance/.test(path) ? path + range : path, value);
  ME = boot.me; LOADED = Date.now();
}

// All requests go to the Google Apps Script web app. "text/plain" avoids a browser pre-check that Apps Script cannot answer.
async function send(url, body, quiet) {
  if (!API_URL.startsWith('http')) throw new Error('Backend link is missing. Put your Apps Script URL in public/config.js');
  const [path, query] = url.split('?'), post = body !== undefined;
  let out;
  if (!quiet) busy(1);
  try {
    const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, signal: AbortSignal.timeout ? AbortSignal.timeout(90000) : undefined,
      body: JSON.stringify({ path, method: post ? 'POST' : 'GET', body, boot: post, q: Object.fromEntries(new URLSearchParams(query)), token: TOKEN }) });
    out = await res.json();
  } catch { throw new Error('Cannot reach the server. Check the network and try again.'); }
  finally { if (!quiet) busy(-1); }
  if (out.status === 401 && path !== '/login') { setToken(null); DATA.clear(); showLogin(); }
  if (out.status === 404 && path === '/boot') throw new Error('Apps Script has old code. Paste the new Code.gs and deploy a New version.');
  if (out.status !== 200) throw new Error(out.error || 'Something went wrong');
  return out;
}
async function api(url, body) {
  if (body === undefined) {
    if (DATA.has(url)) return DATA.get(url);
    const gen = GEN, { data } = await send(url);
    if (gen === GEN && !url.startsWith('/file/')) DATA.set(url, data);
    return data;
  }
  GEN++;
  const out = await send(url, body);
  GEN++; DATA.clear();
  if (out.boot) absorb(out.boot);
  return out.data;
}
// Get the latest data behind the screen and redraw only if something changed
let refreshing = false;
async function refresh(force) {
  if (refreshing || !TOKEN || !ME || (!force && Date.now() - LOADED < 30000)) return;
  refreshing = true;
  const gen = GEN;
  try {
    const { data } = await send('/boot', undefined, !force);
    if (gen === GEN) {
      const same = Object.entries(data.data).every(([path, v]) => JSON.stringify(v) === JSON.stringify([...DATA].find(([k]) => k.split('?')[0] === path)?.[1]))
        && JSON.stringify(data.me) === JSON.stringify(DATA.get('/me'));
      absorb(data);
      const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName);
      if (!same && !$('#dlg').open && !typing) await render();
    }
  } catch (e) { if (force) toast(e.message); }
  refreshing = false;
}
setInterval(() => document.visibilityState === 'visible' && refresh(), 60000);
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && refresh());

// Photos and audio are private in Drive, so they are fetched with the login and shown from memory
const FILES = new Map();
async function loadFile(name, keep) {
  const box = keep && window.caches ? await caches.open('vs-files').catch(() => null) : null;
  const hit = await box?.match('/kept/' + name);
  if (hit) return hit.text();
  const { url } = (await send('/file/' + name, undefined, true)).data;
  box?.put('/kept/' + name, new Response(url)).catch(() => {});
  return url;
}
function fileUrl(name, keep) {
  if (!FILES.has(name)) FILES.set(name, loadFile(name, keep).catch(e => { FILES.delete(name); throw e; }));
  return FILES.get(name);
}
new MutationObserver(() => $$('img[data-f]:not([data-done])').forEach(img => { img.dataset.done = 1; fileUrl(img.dataset.f, img.classList.contains('thumb')).then(u => img.src = u).catch(() => {}); }))
  .observe(document.documentElement, { childList: true, subtree: true });
document.addEventListener('click', async e => {
  const view = e.target.closest('[data-view]'), sound = e.target.closest('[data-sound]');
  try {
    if (view) form('Photo', html`<img class="photo" data-f="${view.dataset.view}" alt="Loading photo">`, null);
    if (sound) {
      sound.disabled = true;
      const a = new Audio(await fileUrl(sound.dataset.sound));
      a.controls = a.autoplay = true; sound.replaceWith(a);
    }
  } catch (err) { if (sound) sound.disabled = false; toast(err.message); }
});
function on(el, sel, fn) {
  $$(sel, el).forEach(b => b.onclick = async e => {
    e.preventDefault(); if (b.disabled) return; b.disabled = true;
    try { await fn(b); } catch (err) { toast(err.message); }
    b.disabled = false;
  });
}

// Popup form. submit(values) throws to keep the form open.
function form(title, body, submit, after, okText = 'Save') {
  const d = $('#dlg');
  document.body.appendChild($('#toast'));
  d.innerHTML = html`<form><h1>${title}</h1>${body}<div class="row" style="margin-top:14px"><button type="button" data-close>Close</button>${submit && html`<button class="pri">${okText}</button>`}</div></form>`;
  $('[data-close]', d).onclick = () => d.close();
  const f = $('form', d);
  f.onsubmit = async e => {
    e.preventDefault();
    const btn = $('button.pri', f); if (btn.disabled) return; btn.disabled = true;
    try { await submit(values(f), f); d.close(); toast('Saved'); await render(); }
    catch (err) { toast(err.message); }
    btn.disabled = false;
  };
  d.showModal(); d.scrollTop = 0;
  if (after) after(f);
  return f;
}
const values = f => Object.fromEntries([...new FormData(f)].filter(([, v]) => typeof v === 'string'));
const field = (label, name, attrs = '', value = '') => html`<label>${label}<input name="${name}" value="${value}" ${new Safe(attrs)}></label>`;
const select = (label, name, opts, chosen) => html`<label>${label}<select name="${name}">${opts.map(([v, t]) => html`<option value="${v}" ${String(v) === String(chosen) ? new Safe('selected') : ''}>${t}</option>`)}</select></label>`;

// quantity boxes for a list of products
const qtyRows = (list, info) => list.map(p => html`<div class="qty">${thumb(p.image)}<div>${p.name}<div class="mut">${info(p)}</div></div>
  <input type="number" inputmode="numeric" min="0" step="1" data-pid="${p.product_id ?? p.id}" data-price="${p.price}" placeholder="0" aria-label="${p.name}"></div>`);
const readQty = f => $$('[data-pid]', f).filter(i => Number(i.value)).map(i => ({ product_id: Number(i.dataset.pid), qty: Number(i.value) }));

// Photos are shrunk on the phone before upload to save mobile data
function photo(file, max = 1280) {
  return new Promise((ok, no) => {
    if (!file) return ok(null);
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = img.width * k; c.height = img.height * k;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => no(new Error('This photo cannot be read'));
    img.src = url;
  });
}
const dataUrl = blob => new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob); });

// Audio remark: record in the app, or pick an audio file
const audioBox = () => html`<label>Audio remark<div><button type="button" data-rec>🎙 Record</button></div>
  <input type="file" accept="audio/*" data-audiofile><audio controls hidden data-play></audio></label>`;
function wireAudio(f) {
  const btn = $('[data-rec]', f), play = $('[data-play]', f), file = $('[data-audiofile]', f);
  let rec, data = null;
  const use = async blob => { data = await dataUrl(blob); play.src = data; play.hidden = false; };
  file.onchange = () => file.files[0] && use(file.files[0]);
  btn.onclick = async () => {
    if (rec?.state === 'recording') return rec.stop();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true }), parts = [];
      rec = new MediaRecorder(stream);
      rec.ondataavailable = e => parts.push(e.data);
      rec.onstop = () => { clearTimeout(limit); stream.getTracks().forEach(t => t.stop()); btn.textContent = '🎙 Record again'; use(new Blob(parts, { type: rec.mimeType.split(';')[0] })); };
      const limit = setTimeout(() => rec.state === 'recording' && rec.stop(), 120000);
      rec.start(); btn.textContent = '⏹ Stop recording';
      $('#dlg').addEventListener('close', () => rec.state === 'recording' && rec.stop(), { once: true });
    } catch { toast('Microphone not available. Choose an audio file instead.'); }
  };
  return () => { if (rec?.state === 'recording') throw new Error('Stop the recording first'); return data; };
}

function changePassword() {
  form('Change password', html`${field('Old password', 'old', 'type="password" required autocomplete="current-password"')}${field('New password (6 or more)', 'password', 'type="password" required minlength="6" autocomplete="new-password"')}`, v => api('/password', v));
}
function shell(tabs, content) {
  $('#app').innerHTML = html`<header><b>${ME.business}</b><span><button data-fresh aria-label="Refresh">⟳</button> <button data-pass>${ME.name}</button> <button data-out>Logout</button></span></header>
    ${tabs.length > 1 && html`<nav>${tabs.map(([k, t]) => html`<button data-tab="${k}" class="${k === TAB ? 'on' : ''}">${t}</button>`)}</nav>`}<main>${content}</main>`;
  on($('#app'), '[data-tab]', async b => { TAB = b.dataset.tab; await render(); scrollTo(0, 0); refresh(); });
  on($('#app'), '[data-fresh]', () => refresh(true));
  on($('#app'), '[data-out]', async () => { await api('/logout', {}); setToken(null); FILES.clear(); DATA.clear(); ME = null; window.caches?.delete('vs-files'); showLogin(); });
  on($('#app'), '[data-pass]', changePassword);
}

function showLogin() {
  $('#dlg').close();
  $('#app').innerHTML = html`<form class="card login"><h1>Login</h1>
    ${field('Login ID', 'login', 'required autocapitalize="none" autocomplete="username"')}
    ${field('Password', 'password', 'type="password" required autocomplete="current-password"')}
    <button class="pri wide">Login</button></form>`;
  $('.login').onsubmit = async e => {
    e.preventDefault();
    const btn = $('button', e.target); btn.disabled = true;
    btn.textContent = 'Please wait…';
    try {
      const user = await api('/login', values(e.target)), boot = user && DATA.get('/me');
      setToken(user.token); TAB = null;
      if (!boot) DATA.clear();
      await render();
    } catch (err) { toast(err.message); btn.disabled = false; btn.textContent = 'Login'; }
  };
}
async function render() {
  if (!DATA.has('/me')) {
    const gen = GEN, { data } = await send('/boot');
    if (gen === GEN) absorb(data);
  }
  ME = DATA.get('/me') || ME;
  document.title = ME.business;
  await (ME.role === 'admin' ? adminView() : driverView());
}
// Never leave a blank or stuck screen: show what went wrong
function showError(e) {
  if (!TOKEN) return;
  $('#app').innerHTML = html`<main><div class="card"><h1>Could not open</h1><p>${e.message}</p><button class="pri" data-retry>Try again</button> <button data-out>Logout</button></div></main>`;
  on($('#app'), '[data-retry]', () => start());
  on($('#app'), '[data-out]', async () => { setToken(null); DATA.clear(); showLogin(); });
}
async function start() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  TAB = null;
  if (!TOKEN) return showLogin();
  $('#app').innerHTML = '<main><div class="card">Loading…</div></main>';
  try { await render(); } catch (e) { showError(e); }
}
