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

// All requests go to the Google Apps Script web app. "text/plain" avoids a browser pre-check that Apps Script cannot answer.
async function api(url, body) {
  if (!API_URL.startsWith('http')) throw new Error('Backend link is missing. Put your Apps Script URL in public/config.js');
  const [path, query] = url.split('?');
  let out;
  try {
    const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ path, method: body === undefined ? 'GET' : 'POST', body, q: Object.fromEntries(new URLSearchParams(query)), token: TOKEN }) });
    out = await res.json();
  } catch { throw new Error('Cannot reach the server. Check the network and try again.'); }
  if (out.status === 401 && path !== '/login') { setToken(null); showLogin(); }
  if (out.status !== 200) throw new Error(out.error || 'Something went wrong');
  return out.data;
}

// Photos and audio are private in Drive, so they are fetched with the login and shown from memory
const FILES = new Map();
function fileUrl(name) {
  if (!FILES.has(name)) FILES.set(name, api('/file/' + name).then(d => d.url).catch(e => { FILES.delete(name); throw e; }));
  return FILES.get(name);
}
new MutationObserver(() => $$('img[data-f]:not([data-done])').forEach(img => { img.dataset.done = 1; fileUrl(img.dataset.f).then(u => img.src = u).catch(() => {}); }))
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
function photo(file) {
  return new Promise((ok, no) => {
    if (!file) return ok(null);
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1400 / Math.max(img.width, img.height)), c = document.createElement('canvas');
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
  $('#app').innerHTML = html`<header><b>${ME.business}</b><span><button data-pass>${ME.name}</button> <button data-out>Logout</button></span></header>
    ${tabs.length > 1 && html`<nav>${tabs.map(([k, t]) => html`<button data-tab="${k}" class="${k === TAB ? 'on' : ''}">${t}</button>`)}</nav>`}<main>${content}</main>`;
  on($('#app'), '[data-tab]', async b => { TAB = b.dataset.tab; await render(); scrollTo(0, 0); });
  on($('#app'), '[data-out]', async () => { await api('/logout', {}); setToken(null); FILES.clear(); ME = null; showLogin(); });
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
    try { setToken((await api('/login', values(e.target))).token); await start(); } catch (err) { toast(err.message); btn.disabled = false; }
  };
}
async function render() {
  ME = await api('/me');
  document.title = ME.business;
  try { await (ME.role === 'admin' ? adminView() : driverView()); } catch (e) { toast(e.message); }
}
async function start() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  TAB = null;
  if (!TOKEN) return showLogin();
  try { await render(); } catch (e) { showLogin(); toast(e.message); }
}
