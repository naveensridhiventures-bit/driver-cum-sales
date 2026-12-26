// Van Sales & Stock server. No packages to install. Needs Node.js 22.13 or newer.
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOADS = path.join(DATA, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });
const db = new DatabaseSync(path.join(DATA, 'vansales.db'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, login TEXT UNIQUE COLLATE NOCASE, name TEXT, phone TEXT, role TEXT, pass TEXT,
  status TEXT, aadhaar TEXT, licence TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER, expires INTEGER);
CREATE TABLE IF NOT EXISTS files(name TEXT PRIMARY KEY, kind TEXT, owner INTEGER, mime TEXT);
CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY, name TEXT, category TEXT, unit TEXT, price INTEGER DEFAULT 0, image TEXT, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS vehicles(id INTEGER PRIMARY KEY, name TEXT, number TEXT, driver_id INTEGER);
CREATE TABLE IF NOT EXISTS moves(id INTEGER PRIMARY KEY, product_id INTEGER REFERENCES products(id), qty INTEGER CHECK(qty>0),
  src TEXT, dst TEXT, note TEXT, user_id INTEGER, at TEXT);
CREATE INDEX IF NOT EXISTS moves_p ON moves(product_id);
CREATE TABLE IF NOT EXISTS loads(id INTEGER PRIMARY KEY, vehicle_id INTEGER, driver_id INTEGER, status TEXT, note TEXT, reason TEXT, at TEXT);
CREATE TABLE IF NOT EXISTS load_items(load_id INTEGER, product_id INTEGER, qty INTEGER);
CREATE TABLE IF NOT EXISTS returns(id INTEGER PRIMARY KEY, vehicle_id INTEGER, driver_id INTEGER, kind TEXT, status TEXT, note TEXT, audio TEXT, at TEXT);
CREATE TABLE IF NOT EXISTS return_items(return_id INTEGER, product_id INTEGER, qty INTEGER);
CREATE TABLE IF NOT EXISTS shops(id INTEGER PRIMARY KEY, name TEXT, phone TEXT, area TEXT, lat REAL, lng REAL, photo TEXT, opening INTEGER DEFAULT 0, created_by INTEGER);
CREATE TABLE IF NOT EXISTS visits(id INTEGER PRIMARY KEY, uid TEXT UNIQUE, shop_id INTEGER, driver_id INTEGER, vehicle_id INTEGER,
  lat REAL, lng REAL, photo TEXT, audio TEXT, remark TEXT, bill INTEGER, cash INTEGER, upi INTEGER, upi_ref TEXT, credit INTEGER,
  old_cash INTEGER, old_upi INTEGER, void TEXT, at TEXT, day TEXT);
CREATE TABLE IF NOT EXISTS visit_items(visit_id INTEGER, product_id INTEGER, qty INTEGER, price INTEGER);
CREATE TABLE IF NOT EXISTS handovers(id INTEGER PRIMARY KEY, driver_id INTEGER, expected INTEGER, received INTEGER, note TEXT, at TEXT, day TEXT);
CREATE TABLE IF NOT EXISTS mismatches(id INTEGER PRIMARY KEY, type TEXT, driver_id INTEGER, visit_id INTEGER, handover_id INTEGER,
  diff INTEGER, status TEXT, action TEXT, note TEXT, at TEXT);
CREATE TABLE IF NOT EXISTS cash_adj(id INTEGER PRIMARY KEY, driver_id INTEGER, amount INTEGER, mismatch_id INTEGER, at TEXT);
CREATE TABLE IF NOT EXISTS shop_adj(id INTEGER PRIMARY KEY, shop_id INTEGER, amount INTEGER, mismatch_id INTEGER, at TEXT);
`);

const all = (sql, ...a) => db.prepare(sql).all(...a);
const get = (sql, ...a) => db.prepare(sql).get(...a);
const run = (sql, ...a) => Number(db.prepare(sql).run(...a).lastInsertRowid);
const tx = fn => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };

class Bad extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } }
const must = (cond, msg, code) => { if (!cond) throw new Bad(msg, code); };

// India time for all dates
const now = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
const today = () => now().slice(0, 10);

// ---------- values ----------
const text = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const need = (v, label) => { const s = text(v); must(s, label + ' is required'); return s; };
const money = (v, label = 'Amount') => { const n = Number(v || 0); must(Number.isFinite(n) && n >= 0 && n < 1e8, label + ' is not a valid amount'); return Math.round(n * 100); };
const qtyOf = v => { const n = Number(v); must(Number.isInteger(n) && n > 0 && n <= 100000, 'Quantity must be a whole number above 0'); return n; };
const coord = (v, limit) => { const n = Number(v); return v !== null && v !== '' && v !== undefined && Number.isFinite(n) && Math.abs(n) <= limit ? n : null; };
function items(list) {
  must(Array.isArray(list), 'Items missing');
  const sum = new Map();
  for (const i of list) {
    if (!Number(i.qty)) continue;
    const id = Number(i.product_id);
    must(get('SELECT 1 FROM products WHERE id=?', id), 'Unknown product');
    sum.set(id, (sum.get(id) || 0) + qtyOf(i.qty));
  }
  return [...sum].map(([product_id, qty]) => ({ product_id, qty }));
}

// ---------- passwords ----------
const hash = (p, salt = crypto.randomBytes(16).toString('hex')) => salt + ':' + crypto.scryptSync(p, salt, 32).toString('hex');
const check = (p, stored) => crypto.timingSafeEqual(Buffer.from(hash(p, stored.split(':')[0])), Buffer.from(stored));
const newPass = p => { must(String(p || '').length >= 6, 'Password must be at least 6 characters'); return hash(String(p)); };

if (!get("SELECT 1 FROM users WHERE role='admin'")) {
  const p = process.env.ADMIN_PASSWORD || crypto.randomBytes(6).toString('base64url');
  run("INSERT INTO users(login,name,role,pass,status) VALUES('admin','Admin','admin',?,'approved')", newPass(p));
  console.log(`\n  FIRST RUN - admin login ID: admin   password: ${process.env.ADMIN_PASSWORD ? '(the ADMIN_PASSWORD you set)' : p}\n  Write it down and change it after login.\n`);
}
if (process.env.RESET_ADMIN_PASSWORD) { // forgot password: start once with this set, then remove it
  run("UPDATE users SET pass=? WHERE role='admin'", newPass(process.env.RESET_ADMIN_PASSWORD));
  console.log('Admin password has been reset.');
}
if (!get('SELECT 1 FROM products')) {
  // Starter list. Rename flavours, add photos and set prices in the admin screen.
  const add = (name, category, unit) => run('INSERT INTO products(name,category,unit) VALUES(?,?,?)', name, category, unit);
  for (let i = 1; i <= 10; i++) add(`Raindrops Flavour ${i} (Rs 10)`, 'Raindrops water', 'case');
  for (let i = 1; i <= 6; i++) add(`Goli Soda Flavour ${i}`, 'Goli soda', 'case');
  add('Sridhi Idli Batter 1 kg', 'Idli batter', 'packet');
  add('Packet Water', 'Packet water', 'case');
  for (let i = 1; i <= 4; i++) run('INSERT INTO vehicles(name) VALUES(?)', `Vehicle ${i}`);
}

// ---------- files ----------
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac' };
function save(dataUrl, kind, type, owner) {
  if (!dataUrl) return null;
  const m = /^data:([\w/+.-]+)(?:;[\w-]+=[^;,]+)*;base64,(.+)$/.exec(dataUrl);
  must(m && EXT[m[1]] && m[1].startsWith(type + '/'), `Upload a valid ${type} file`);
  const buf = Buffer.from(m[2], 'base64');
  must(buf.length > 0 && buf.length <= 8e6, 'File is too large (max 8 MB)');
  const name = crypto.randomBytes(16).toString('hex') + '.' + EXT[m[1]];
  fs.writeFileSync(path.join(UPLOADS, name), buf);
  run('INSERT INTO files VALUES(?,?,?,?)', name, kind, owner, m[1]);
  return name;
}

// ---------- stock ----------
// Every stock change is one row in "moves": from one place to another. Nothing is ever edited or deleted.
const bal = (acct, pid) => get('SELECT COALESCE(SUM(CASE WHEN dst=? THEN qty ELSE -qty END),0) n FROM moves WHERE product_id=? AND (src=? OR dst=?)', acct, pid, acct, acct).n;
const real = a => a === 'warehouse' || /^(vehicle|load|return):/.test(a);
function move(pid, qty, src, dst, note, user) {
  if (real(src)) {
    const have = bal(src, pid);
    must(have >= qty, `Not enough stock of ${get('SELECT name FROM products WHERE id=?', pid).name}: have ${have}, need ${qty}`);
  }
  run('INSERT INTO moves(product_id,qty,src,dst,note,user_id,at) VALUES(?,?,?,?,?,?,?)', pid, qty, src, dst, note, user, now());
}
const stockAt = acct => all(`SELECT p.id product_id, p.name, p.unit, p.price, p.image, p.category,
  SUM(CASE WHEN m.dst=? THEN m.qty ELSE -m.qty END) qty FROM moves m JOIN products p ON p.id=m.product_id
  WHERE m.src=? OR m.dst=? GROUP BY p.id HAVING qty<>0 ORDER BY p.category,p.id`, acct, acct, acct);
function stockReport() {
  const rows = all('SELECT * FROM products ORDER BY category,id'), by = {};
  for (const r of rows) by[r.id] = Object.assign(r, { warehouse: 0, vehicles: 0, waiting: 0, sold: 0, damaged: 0, purchased: 0, corrected: 0, at_vehicle: {} });
  const col = a => a === 'warehouse' ? 'warehouse' : a.startsWith('vehicle:') ? 'vehicles' : /^(load|return):/.test(a) ? 'waiting' : a;
  for (const m of all('SELECT product_id p, qty q, src, dst FROM moves')) {
    const r = by[m.p];
    for (const [acct, sign] of [[m.dst, 1], [m.src, -1]]) {
      if (acct === 'supplier') r.purchased -= sign * m.q;
      else if (acct === 'adjust') r.corrected -= sign * m.q;
      else r[col(acct)] += sign * m.q;
      if (acct.startsWith('vehicle:')) r.at_vehicle[acct.slice(8)] = (r.at_vehicle[acct.slice(8)] || 0) + sign * m.q;
    }
  }
  return rows;
}

// ---------- money ----------
const sum = (sql, ...a) => get(sql, ...a).n || 0;
const cashInHand = d => sum('SELECT SUM(cash+old_cash) n FROM visits WHERE driver_id=? AND void IS NULL', d)
  - sum('SELECT SUM(expected) n FROM handovers WHERE driver_id=?', d) + sum('SELECT SUM(amount) n FROM cash_adj WHERE driver_id=?', d);
const SHOP_DUE = `(s.opening
  + COALESCE((SELECT SUM(credit-old_cash-old_upi) FROM visits WHERE shop_id=s.id AND void IS NULL),0)
  + COALESCE((SELECT SUM(amount) FROM shop_adj WHERE shop_id=s.id),0))`;
const shops = () => all(`SELECT s.*, ${SHOP_DUE} due, (SELECT MAX(at) FROM visits WHERE shop_id=s.id AND void IS NULL) last_visit FROM shops s ORDER BY s.name`);

const withItems = (rows, table, key) => rows.map(r => Object.assign(r, { items: all(`SELECT i.*, p.name, p.unit FROM ${table} i JOIN products p ON p.id=i.product_id WHERE ${key}=?`, r.id) }));
const loadRows = (where = '1', ...a) => withItems(all(`SELECT l.*, v.name vehicle, u.name driver FROM loads l JOIN vehicles v ON v.id=l.vehicle_id
  LEFT JOIN users u ON u.id=l.driver_id WHERE ${where} ORDER BY l.id DESC LIMIT 100`, ...a), 'load_items', 'load_id');
const returnRows = (where = '1', ...a) => withItems(all(`SELECT r.*, v.name vehicle, u.name driver FROM returns r JOIN vehicles v ON v.id=r.vehicle_id
  LEFT JOIN users u ON u.id=r.driver_id WHERE ${where} ORDER BY r.id DESC LIMIT 100`, ...a), 'return_items', 'return_id');
const visitRows = (where, ...a) => withItems(all(`SELECT x.*, s.name shop, s.area, u.name driver, v.name vehicle,
  (SELECT diff FROM mismatches WHERE visit_id=x.id AND status='open') open_diff
  FROM visits x JOIN shops s ON s.id=x.shop_id JOIN users u ON u.id=x.driver_id LEFT JOIN vehicles v ON v.id=x.vehicle_id
  WHERE ${where} ORDER BY x.id DESC LIMIT 2000`, ...a), 'visit_items', 'visit_id');
const range = q => [/^\d{4}-\d\d-\d\d$/.test(q.from) ? q.from : today(), /^\d{4}-\d\d-\d\d$/.test(q.to) ? q.to : today()];

function mismatch(type, driver, visit, handover, diff) {
  if (diff) run("INSERT INTO mismatches(type,driver_id,visit_id,handover_id,diff,status,at) VALUES(?,?,?,?,?,'open',?)", type, driver, visit, handover, diff, now());
}

// ---------- routes ----------
const routes = [];
const route = (method, pattern, who, fn) => routes.push({ method, re: new RegExp('^/api' + pattern.replace(/:id/g, '(\\d+)') + '$'), who, fn });
const userOut = u => ({ id: u.id, login: u.login, name: u.name, phone: u.phone, role: u.role, status: u.status, note: u.note, aadhaar: u.aadhaar, licence: u.licence });
const vehicleOf = d => get('SELECT * FROM vehicles WHERE driver_id=?', d);
const business = () => get("SELECT value FROM settings WHERE key='business'")?.value || 'Van Sales';

const fails = new Map();
route('POST', '/login', 'public', ({ body, res, req }) => {
  const login = text(body.login, 40).toLowerCase(), f = fails.get(login) || { n: 0, until: 0 };
  must(f.until < Date.now(), 'Too many wrong tries. Wait 5 minutes.', 429);
  const u = get('SELECT * FROM users WHERE login=?', login);
  if (!u || !check(String(body.password || ''), u.pass)) {
    f.n++; if (f.n >= 5) { f.n = 0; f.until = Date.now() + 300e3; } fails.set(login, f);
    throw new Bad('Wrong login ID or password', 401);
  }
  must(u.status !== 'blocked', 'This login is blocked. Contact admin.', 403);
  fails.delete(login);
  const token = crypto.randomBytes(32).toString('hex');
  run('DELETE FROM sessions WHERE expires<?', Date.now());
  run('INSERT INTO sessions VALUES(?,?,?)', token, u.id, Date.now() + 14 * 864e5);
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=1209600${secure}`);
  return userOut(u);
});
route('POST', '/logout', 'any', ({ token }) => { run('DELETE FROM sessions WHERE token=?', token); });
route('GET', '/me', 'any', ({ user }) => ({ ...userOut(user), business: business(), today: today() }));
route('POST', '/password', 'any', ({ user, body, token }) => {
  must(check(String(body.old || ''), user.pass), 'Old password is wrong');
  run('UPDATE users SET pass=? WHERE id=?', newPass(body.password), user.id);
  run('DELETE FROM sessions WHERE user_id=? AND token<>?', user.id, token);
});

// --- driver ---
route('POST', '/driver/documents', 'driver', ({ user, body }) => {
  must(user.status === 'new' || user.status === 'rejected', 'Documents already submitted');
  must(body.aadhaar && body.licence, 'Both Aadhaar and licence photos are required');
  must(body.consent === true, 'Please tick the consent box');
  run("UPDATE users SET aadhaar=?, licence=?, status='pending', note=NULL WHERE id=?", save(body.aadhaar, 'id', 'image', user.id), save(body.licence, 'id', 'image', user.id), user.id);
});
route('GET', '/driver/home', 'approved', ({ user }) => {
  const v = vehicleOf(user.id);
  return {
    vehicle: v || null,
    stock: v ? stockAt('vehicle:' + v.id) : [],
    loads: v ? loadRows("l.vehicle_id=? AND l.status='pending'", v.id) : [],
    returns: returnRows('r.driver_id=?', user.id).slice(0, 10),
    shops: shops().map(({ opening, created_by, ...s }) => s),
    visits: visitRows('x.driver_id=? AND x.day=?', user.id, today()),
    cashInHand: cashInHand(user.id),
  };
});
route('POST', '/driver/loads/:id', 'approved', ({ user, body, id }) => tx(() => {
  const l = get("SELECT * FROM loads WHERE id=? AND status='pending'", id), v = vehicleOf(user.id);
  must(l && v && l.vehicle_id === v.id, 'This loading is not waiting for you');
  if (body.accept !== true) need(body.reason, 'Reason');
  const to = body.accept === true ? 'vehicle:' + l.vehicle_id : 'warehouse';
  for (const i of all('SELECT * FROM load_items WHERE load_id=?', id)) move(i.product_id, i.qty, 'load:' + id, to, 'Loading #' + id, user.id);
  run('UPDATE loads SET status=?, reason=?, driver_id=? WHERE id=?', body.accept === true ? 'confirmed' : 'rejected', text(body.reason), user.id, id);
}));
route('POST', '/driver/returns', 'approved', ({ user, body }) => tx(() => {
  const v = vehicleOf(user.id); must(v, 'No vehicle assigned to you');
  const list = items(body.items); must(list.length, 'Enter at least one quantity');
  const kind = body.kind === 'damaged' ? 'damaged' : 'good';
  const id = run("INSERT INTO returns(vehicle_id,driver_id,kind,status,note,audio,at) VALUES(?,?,?,'pending',?,?,?)", v.id, user.id, kind, text(body.note, 500), save(body.audio, 'audio', 'audio', user.id), now());
  for (const i of list) { run('INSERT INTO return_items VALUES(?,?,?)', id, i.product_id, i.qty); move(i.product_id, i.qty, 'vehicle:' + v.id, 'return:' + id, 'Return #' + id, user.id); }
  return { id };
}));
function addShop(body, user) {
  return run('INSERT INTO shops(name,phone,area,lat,lng,photo,opening,created_by) VALUES(?,?,?,?,?,?,?,?)', need(body.name, 'Shop name'), text(body.phone, 15), text(body.area),
    coord(body.lat, 90), coord(body.lng, 180), save(body.photo, 'shop', 'image', user.id), user.role === 'admin' ? money(body.opening, 'Old balance') : 0, user.id);
}
route('POST', '/driver/visits', 'approved', ({ user, body }) => tx(() => {
  const uid = need(body.uid, 'Visit id');
  const done = get('SELECT id, driver_id FROM visits WHERE uid=?', uid);
  if (done) { must(done.driver_id === user.id, 'Duplicate visit'); return { id: done.id }; } // same entry sent twice on a weak network
  const v = vehicleOf(user.id); must(v, 'No vehicle assigned to you');
  must(body.photo, 'Take a photo of the shop visit');
  const lat = coord(body.lat, 90), lng = coord(body.lng, 180); must(lat !== null && lng !== null, 'Location is required. Turn on GPS.');
  let shop = Number(body.shop_id);
  if (body.new_shop) shop = addShop({ ...body.new_shop, lat, lng }, user);
  must(get('SELECT 1 FROM shops WHERE id=?', shop), 'Choose a shop');
  const list = items(body.items || []).map(i => {
    const p = get('SELECT name,price FROM products WHERE id=?', i.product_id);
    must(p.price > 0, `Admin has not set a price for ${p.name}`);
    return { ...i, price: p.price };
  });
  const bill = list.reduce((s, i) => s + i.qty * i.price, 0); // the server calculates the bill, never the phone
  const cash = money(body.cash, 'Cash'), upi = money(body.upi, 'UPI'), credit = money(body.credit, 'Credit'), oc = money(body.old_cash, 'Old balance cash'), ou = money(body.old_upi, 'Old balance UPI');
  must(list.length || cash + upi + credit + oc + ou > 0 || text(body.remark) || body.audio, 'Enter a sale, a collection or a remark');
  const photo = save(body.photo, 'visit', 'image', user.id);
  const id = run('INSERT INTO visits(uid,shop_id,driver_id,vehicle_id,lat,lng,photo,audio,remark,bill,cash,upi,upi_ref,credit,old_cash,old_upi,at,day) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    uid, shop, user.id, v.id, lat, lng, photo, save(body.audio, 'audio', 'audio', user.id), text(body.remark, 500), bill, cash, upi, text(body.upi_ref, 40), credit, oc, ou, now(), today());
  for (const i of list) { run('INSERT INTO visit_items VALUES(?,?,?,?)', id, i.product_id, i.qty, i.price); move(i.product_id, i.qty, 'vehicle:' + v.id, 'sold', 'Sale #' + id, user.id); }
  run('UPDATE shops SET lat=COALESCE(lat,?), lng=COALESCE(lng,?), photo=COALESCE(photo,?) WHERE id=?', lat, lng, photo, shop);
  mismatch('sale', user.id, id, null, cash + upi + credit - bill);
  return { id, bill };
}));

// --- admin ---
route('GET', '/admin/dashboard', 'admin', () => {
  const t = today();
  return {
    today: get('SELECT COUNT(*) visits, COALESCE(SUM(bill),0) bill, COALESCE(SUM(cash+old_cash),0) cash, COALESCE(SUM(upi+old_upi),0) upi, COALESCE(SUM(credit),0) credit FROM visits WHERE day=? AND void IS NULL', t),
    mismatches: sum("SELECT COUNT(*) n FROM mismatches WHERE status='open'"),
    approvals: sum("SELECT COUNT(*) n FROM users WHERE status='pending'"),
    returns: sum("SELECT COUNT(*) n FROM returns WHERE status='pending'"),
    loads: sum("SELECT COUNT(*) n FROM loads WHERE status IN ('pending','rejected') AND substr(at,1,10)=?", t),
    due: sum(`SELECT SUM(${SHOP_DUE}) n FROM shops s`),
    low: stockReport().filter(p => p.active && p.warehouse <= 10).map(p => ({ name: p.name, qty: p.warehouse, unit: p.unit })),
    drivers: all("SELECT id,name FROM users WHERE role='driver' AND status='approved' ORDER BY name").map(d => ({
      ...d, vehicle: vehicleOf(d.id)?.name, cashInHand: cashInHand(d.id),
      ...get('SELECT COUNT(*) visits, COALESCE(SUM(bill),0) bill FROM visits WHERE driver_id=? AND day=? AND void IS NULL', d.id, t),
    })),
  };
});
route('GET', '/admin/products', 'admin', () => stockReport());
function productSave({ user, body, id }) {
  const vals = [need(body.name, 'Product name'), need(body.category, 'Category'), need(body.unit, 'Unit'), money(body.price, 'Price'), body.active === false ? 0 : 1];
  return tx(() => {
    if (id) must(get('SELECT 1 FROM products WHERE id=?', id), 'Product not found', 404);
    const pid = id || run('INSERT INTO products(name) VALUES(?)', vals[0]);
    run('UPDATE products SET name=?,category=?,unit=?,price=?,active=? WHERE id=?', ...vals, pid);
    if (body.image) run('UPDATE products SET image=? WHERE id=?', save(body.image, 'product', 'image', user.id), pid);
    return { id: pid };
  });
}
route('POST', '/admin/products', 'admin', productSave);
route('POST', '/admin/products/:id', 'admin', productSave);
route('POST', '/admin/stock', 'admin', ({ user, body }) => tx(() => {
  const list = items(body.items); must(list.length, 'Enter at least one quantity');
  let acct = 'warehouse';
  if (body.place !== 'warehouse') { const v = get('SELECT id FROM vehicles WHERE id=?', Number(body.place)); must(v, 'Unknown vehicle'); acct = 'vehicle:' + v.id; }
  const ways = { purchase: ['supplier', acct], add: ['adjust', acct], less: [acct, 'adjust'], damaged: [acct, 'damaged'] };
  must(ways[body.type], 'Choose what to do');
  must(body.type !== 'purchase' || acct === 'warehouse', 'New stock can only come into the warehouse');
  const note = body.type === 'purchase' ? text(body.note) || 'New stock' : need(body.note, 'Reason');
  for (const i of list) move(i.product_id, i.qty, ...ways[body.type], note, user.id);
}));
route('GET', '/admin/history', 'admin', () => all(`SELECT m.*, p.name, u.name by_name FROM moves m JOIN products p ON p.id=m.product_id LEFT JOIN users u ON u.id=m.user_id ORDER BY m.id DESC LIMIT 300`)
  .map(m => { const nice = a => a.startsWith('vehicle:') ? get('SELECT name FROM vehicles WHERE id=?', Number(a.slice(8))).name : a.startsWith('load:') ? 'waiting for driver' : a.startsWith('return:') ? 'return waiting' : a; return { ...m, src: nice(m.src), dst: nice(m.dst) }; }));
route('GET', '/admin/vehicles', 'admin', () => all('SELECT v.*, u.name driver FROM vehicles v LEFT JOIN users u ON u.id=v.driver_id ORDER BY v.id').map(v => ({ ...v, stock: stockAt('vehicle:' + v.id) })));
function vehicleSave({ body, id }) {
  return tx(() => {
    const name = need(body.name, 'Vehicle name'), d = Number(body.driver_id) || null;
    if (d) must(get("SELECT 1 FROM users WHERE id=? AND role='driver' AND status='approved'", d), 'Only an approved driver can be assigned');
    if (id) must(get('SELECT 1 FROM vehicles WHERE id=?', id), 'Vehicle not found', 404);
    const vid = id || run('INSERT INTO vehicles(name) VALUES(?)', name);
    if (d) run('UPDATE vehicles SET driver_id=NULL WHERE driver_id=?', d);
    run('UPDATE vehicles SET name=?, number=?, driver_id=? WHERE id=?', name, text(body.number, 20), d, vid);
    return { id: vid };
  });
}
route('POST', '/admin/vehicles', 'admin', vehicleSave);
route('POST', '/admin/vehicles/:id', 'admin', vehicleSave);
route('GET', '/admin/loads', 'admin', () => loadRows());
route('POST', '/admin/loads', 'admin', ({ user, body }) => tx(() => {
  const v = get('SELECT * FROM vehicles WHERE id=?', Number(body.vehicle_id)); must(v, 'Choose a vehicle');
  must(v.driver_id, 'Assign a driver to this vehicle first');
  const list = items(body.items); must(list.length, 'Enter at least one quantity');
  const id = run("INSERT INTO loads(vehicle_id,driver_id,status,note,at) VALUES(?,?,'pending',?,?)", v.id, v.driver_id, text(body.note), now());
  for (const i of list) { const pr = get('SELECT name,price FROM products WHERE id=?', i.product_id); must(pr.price > 0, `Set a price for ${pr.name} before loading`); run('INSERT INTO load_items VALUES(?,?,?)', id, i.product_id, i.qty); move(i.product_id, i.qty, 'warehouse', 'load:' + id, 'Loading #' + id, user.id); }
  return { id };
}));
route('POST', '/admin/loads/:id/cancel', 'admin', ({ user, id }) => tx(() => {
  must(get("SELECT 1 FROM loads WHERE id=? AND status='pending'", id), 'Only a waiting loading can be cancelled');
  for (const i of all('SELECT * FROM load_items WHERE load_id=?', id)) move(i.product_id, i.qty, 'load:' + id, 'warehouse', 'Cancel loading #' + id, user.id);
  run("UPDATE loads SET status='cancelled' WHERE id=?", id);
}));
route('GET', '/admin/returns', 'admin', () => returnRows());
route('POST', '/admin/returns', 'admin', ({ user, body }) => tx(() => {
  const v = get('SELECT * FROM vehicles WHERE id=?', Number(body.vehicle_id)); must(v, 'Choose a vehicle');
  const list = items(body.items); must(list.length, 'Enter at least one quantity');
  const kind = body.kind === 'damaged' ? 'damaged' : 'good';
  const id = run("INSERT INTO returns(vehicle_id,driver_id,kind,status,note,at) VALUES(?,?,?,'accepted',?,?)", v.id, v.driver_id, kind, text(body.note, 500), now());
  for (const i of list) { run('INSERT INTO return_items VALUES(?,?,?)', id, i.product_id, i.qty); move(i.product_id, i.qty, 'vehicle:' + v.id, kind === 'damaged' ? 'damaged' : 'warehouse', 'Return #' + id, user.id); }
}));
route('POST', '/admin/returns/:id', 'admin', ({ user, body, id }) => tx(() => {
  const r = get("SELECT * FROM returns WHERE id=? AND status='pending'", id); must(r, 'Return is not waiting');
  const to = body.accept === true ? (r.kind === 'damaged' ? 'damaged' : 'warehouse') : 'vehicle:' + r.vehicle_id;
  for (const i of all('SELECT * FROM return_items WHERE return_id=?', id)) move(i.product_id, i.qty, 'return:' + id, to, 'Return #' + id, user.id);
  run('UPDATE returns SET status=? WHERE id=?', body.accept === true ? 'accepted' : 'rejected', id);
}));
route('GET', '/admin/drivers', 'admin', () => all("SELECT * FROM users WHERE role='driver' ORDER BY name").map(u => ({ ...userOut(u), vehicle: vehicleOf(u.id)?.name, cashInHand: cashInHand(u.id) })));
route('POST', '/admin/drivers', 'admin', ({ body }) => {
  const login = need(body.login, 'Login ID').toLowerCase();
  must(/^[a-z0-9._-]{3,30}$/.test(login), 'Login ID: 3 to 30 letters or numbers, no spaces');
  must(!get('SELECT 1 FROM users WHERE login=?', login), 'This login ID is already used');
  run("INSERT INTO users(login,name,phone,role,pass,status) VALUES(?,?,?,'driver',?,'new')", login, need(body.name, 'Name'), text(body.phone, 15), newPass(body.password));
});
route('POST', '/admin/drivers/:id', 'admin', ({ body, id }) => tx(() => {
  const u = get("SELECT * FROM users WHERE id=? AND role='driver'", id); must(u, 'Driver not found', 404);
  if (body.action === 'approve') { must(u.status === 'pending', 'No documents waiting'); run("UPDATE users SET status='approved', note=NULL WHERE id=?", id); }
  else if (body.action === 'reject') { must(u.status === 'pending', 'No documents waiting'); run("UPDATE users SET status='rejected', note=? WHERE id=?", need(body.note, 'Reason'), id); }
  else if (body.action === 'block') { run("UPDATE users SET status='blocked' WHERE id=?", id); run('DELETE FROM sessions WHERE user_id=?', id); run('UPDATE vehicles SET driver_id=NULL WHERE driver_id=?', id); }
  else if (body.action === 'unblock') { must(u.status === 'blocked', 'Not blocked'); run('UPDATE users SET status=? WHERE id=?', u.aadhaar ? 'pending' : 'new', id); }
  else if (body.action === 'update') run('UPDATE users SET name=?, phone=? WHERE id=?', need(body.name, 'Name'), text(body.phone, 15), id);
  else if (body.action === 'password') { run('UPDATE users SET pass=? WHERE id=?', newPass(body.password), id); run('DELETE FROM sessions WHERE user_id=?', id); }
  else throw new Bad('Unknown action');
}));
route('GET', '/admin/shops', 'admin', () => shops());
route('POST', '/admin/shops', 'admin', ({ user, body }) => tx(() => ({ id: addShop(body, user) })));
route('POST', '/admin/shops/:id', 'admin', ({ user, body, id }) => tx(() => {
  must(get('SELECT 1 FROM shops WHERE id=?', id), 'Shop not found', 404);
  run('UPDATE shops SET name=?, phone=?, area=?, opening=? WHERE id=?', need(body.name, 'Shop name'), text(body.phone, 15), text(body.area), money(body.opening, 'Old balance'), id);
}));
route('GET', '/admin/visits', 'admin', ({ q }) => visitRows('x.day BETWEEN ? AND ?', ...range(q)));
route('POST', '/admin/visits/:id/cancel', 'admin', ({ user, body, id }) => tx(() => {
  const x = get('SELECT * FROM visits WHERE id=? AND void IS NULL', id); must(x, 'Sale not found or already cancelled');
  const reason = need(body.reason, 'Reason');
  for (const i of all('SELECT * FROM visit_items WHERE visit_id=?', id)) move(i.product_id, i.qty, 'sold', 'vehicle:' + x.vehicle_id, `Cancel sale #${id}: ${reason}`, user.id);
  run('UPDATE visits SET void=? WHERE id=?', reason, id);
  for (const m of all('SELECT id FROM mismatches WHERE visit_id=?', id)) {
    run('DELETE FROM cash_adj WHERE mismatch_id=?', m.id); run('DELETE FROM shop_adj WHERE mismatch_id=?', m.id);
    run("UPDATE mismatches SET status='resolved', action='sale cancelled' WHERE id=?", m.id);
  }
}));
route('GET', '/admin/mismatches', 'admin', () => all(`SELECT m.*, u.name driver, s.name shop, x.bill, x.cash, x.upi, x.credit, x.remark, h.expected, h.received FROM mismatches m
  JOIN users u ON u.id=m.driver_id LEFT JOIN visits x ON x.id=m.visit_id LEFT JOIN shops s ON s.id=x.shop_id LEFT JOIN handovers h ON h.id=m.handover_id
  ORDER BY m.status='open' DESC, m.id DESC LIMIT 200`));
route('POST', '/admin/mismatches/:id', 'admin', ({ body, id }) => tx(() => {
  const m = get("SELECT * FROM mismatches WHERE id=? AND status='open'", id); must(m, 'Already resolved');
  const note = need(body.note, 'Note (what did the driver say?)'), amt = Math.abs(m.diff), short = m.diff < 0;
  const allowed = short ? (m.type === 'sale' ? ['shop_due', 'driver_pays', 'write_off'] : ['driver_pays', 'write_off']) : (m.type === 'sale' ? ['shop_advance', 'close'] : ['close']);
  must(allowed.includes(body.action), 'Choose how to settle it');
  if (body.action === 'driver_pays') run('INSERT INTO cash_adj(driver_id,amount,mismatch_id,at) VALUES(?,?,?,?)', m.driver_id, amt, id, now());
  if (body.action === 'shop_due' || body.action === 'shop_advance')
    run('INSERT INTO shop_adj(shop_id,amount,mismatch_id,at) VALUES((SELECT shop_id FROM visits WHERE id=?),?,?,?)', m.visit_id, short ? amt : -amt, id, now());
  run("UPDATE mismatches SET status='resolved', action=?, note=? WHERE id=?", body.action, note, id);
}));
route('GET', '/admin/cash', 'admin', () => ({
  drivers: all("SELECT id,name FROM users WHERE role='driver' ORDER BY name").map(d => ({ ...d, cashInHand: cashInHand(d.id) })),
  handovers: all('SELECT h.*, u.name driver FROM handovers h JOIN users u ON u.id=h.driver_id ORDER BY h.id DESC LIMIT 100'),
}));
route('POST', '/admin/cash', 'admin', ({ body }) => tx(() => {
  const d = get("SELECT id FROM users WHERE id=? AND role='driver'", Number(body.driver_id)); must(d, 'Choose a driver');
  must(body.received !== '' && body.received != null, 'Enter the cash you counted');
  const expected = cashInHand(d.id), received = money(body.received, 'Cash received');
  // If the screen was showing an older amount, stop so admin sees the new one.
  must(Math.round(Number(body.seen) * 100) === expected, 'The driver made new entries. Refresh and count again.', 409);
  const id = run('INSERT INTO handovers(driver_id,expected,received,note,at,day) VALUES(?,?,?,?,?,?)', d.id, expected, received, text(body.note), now(), today());
  mismatch('handover', d.id, null, id, received - expected);
}));
route('GET', '/admin/performance', 'admin', ({ q }) => {
  const [from, to] = range(q);
  return all("SELECT id,name FROM users WHERE role='driver' ORDER BY name").map(d => ({
    name: d.name,
    ...get(`SELECT COUNT(DISTINCT day) days, COUNT(*) visits, COUNT(DISTINCT shop_id) shops, COALESCE(SUM(bill>0),0) sales,
      COALESCE(SUM(bill),0) bill, COALESCE(SUM(cash+old_cash),0) cash, COALESCE(SUM(upi+old_upi),0) upi, COALESCE(SUM(credit),0) credit
      FROM visits WHERE driver_id=? AND void IS NULL AND day BETWEEN ? AND ?`, d.id, from, to),
    mismatches: sum('SELECT COUNT(*) n FROM mismatches WHERE driver_id=? AND substr(at,1,10) BETWEEN ? AND ? AND COALESCE(action,\'\')<>\'sale cancelled\'', d.id, from, to),
    short: sum('SELECT SUM(-diff) n FROM mismatches WHERE driver_id=? AND diff<0 AND substr(at,1,10) BETWEEN ? AND ? AND COALESCE(action,\'\')<>\'sale cancelled\'', d.id, from, to),
  })).sort((a, b) => b.bill - a.bill);
});
route('POST', '/admin/settings', 'admin', ({ body }) => { run("INSERT INTO settings VALUES('business',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", need(body.business, 'Business name')); });
route('GET', '/admin/sales\\.csv', 'admin', ({ q, res }) => {
  const cell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const rows = [['Date and time', 'Driver', 'Vehicle', 'Shop', 'Area', 'Items', 'Bill', 'Cash', 'UPI', 'UPI ref', 'Credit', 'Old due cash', 'Old due UPI', 'Difference', 'Remark', 'Cancelled', 'Latitude', 'Longitude']];
  for (const x of visitRows('x.day BETWEEN ? AND ?', ...range(q)))
    rows.push([x.at, x.driver, x.vehicle, x.shop, x.area, x.items.map(i => `${i.name} x ${i.qty}`).join('; '), x.bill / 100, x.cash / 100, x.upi / 100, x.upi_ref, x.credit / 100, x.old_cash / 100, x.old_upi / 100, (x.cash + x.upi + x.credit - x.bill) / 100, x.remark, x.void, x.lat, x.lng]);
  res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="sales.csv"' });
  res.end('\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n'));
});

// ---------- http ----------
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/manifest+json', '.png': 'image/png' };
const readBody = req => new Promise((ok, no) => {
  const parts = []; let n = 0;
  req.on('data', c => { n += c.length; if (n > 25e6) { no(new Bad('Upload is too large', 413)); req.destroy(); } else parts.push(c); });
  req.on('end', () => { try { ok(n ? JSON.parse(Buffer.concat(parts)) || {} : {}); } catch { no(new Bad('Bad request')); } });
  req.on('error', no);
});

function serveFile(req, res, user, name) {
  const f = get('SELECT * FROM files WHERE name=?', name);
  // Aadhaar, licence, visit photos and audio: only admin or the person who uploaded
  must(f && user && (user.role === 'admin' || f.owner === user.id || f.kind === 'product' || (f.kind === 'shop' || f.kind === 'visit') && user.status === 'approved'), 'Not found', 404);
  const buf = fs.readFileSync(path.join(UPLOADS, f.name));
  const head = { 'Content-Type': f.mime, 'Cache-Control': 'private, max-age=3600', 'Accept-Ranges': 'bytes' };
  const r = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  if (r && +r[1] < buf.length) {
    const start = +r[1], end = Math.min(r[2] ? +r[2] : buf.length - 1, buf.length - 1);
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${buf.length}` });
    return res.end(buf.subarray(start, end + 1));
  }
  res.writeHead(200, head); res.end(buf);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  try {
    const url = new URL(req.url, 'http://x');
    const token = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
    const user = token ? get("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.status<>'blocked'", token, Date.now()) : null;
    if (url.pathname.startsWith('/files/')) return serveFile(req, res, user, url.pathname.slice(7));
    if (!url.pathname.startsWith('/api/')) {
      const name = url.pathname === '/' ? 'index.html' : path.basename(url.pathname);
      const file = path.join(PUBLIC, name);
      must(TYPES[path.extname(name)] && fs.existsSync(file), 'Not found', 404);
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(name)], 'Cache-Control': 'no-cache' });
      return res.end(fs.readFileSync(file));
    }
    let match, r = routes.find(x => x.method === req.method && (match = x.re.exec(url.pathname)));
    must(r, 'Not found', 404);
    if (r.who !== 'public') {
      must(user, 'Please log in', 401);
      if (r.who === 'admin') must(user.role === 'admin', 'Admin only', 403);
      if (r.who === 'driver') must(user.role === 'driver', 'Drivers only', 403);
      if (r.who === 'approved') must(user.role === 'driver' && user.status === 'approved', 'Your account is not approved yet', 403);
    }
    let body = {};
    if (req.method === 'POST') {
      must((req.headers['content-type'] || '').startsWith('application/json'), 'Bad request', 415);
      body = await readBody(req);
    }
    // Re-read the user after the upload, in case admin blocked them meanwhile
    const fresh = user && get('SELECT * FROM users WHERE id=?', user.id);
    must(r.who === 'public' || fresh.status !== 'blocked', 'This login is blocked', 403);
    const out = r.fn({ req, res, user: fresh, body, token, id: match[1] ? Number(match[1]) : undefined, q: Object.fromEntries(url.searchParams) });
    if (!res.headersSent) { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(out ?? { ok: true })); }
  } catch (e) {
    if (!(e instanceof Bad)) console.error(e);
    if (!res.headersSent) { res.writeHead(e.code && e instanceof Bad ? e.code : 500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: e instanceof Bad ? e.message : 'Something went wrong' })); }
  }
});
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Van Sales running: http://localhost:${PORT}`));
