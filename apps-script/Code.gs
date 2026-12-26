// Van Sales backend: Google Apps Script + Google Sheet (data) + Google Drive (photos, audio).
// 1) Paste into Extensions > Apps Script of a new Google Sheet.  2) Run "setup" once.  3) Deploy as Web app.

var TABLES = {
  settings: ['id', 'key', 'value'],
  users: ['id', 'login', 'name', 'phone', 'role', 'pass', 'status', 'aadhaar', 'licence', 'note'],
  sessions: ['id', 'token', 'user_id', 'expires'],
  files: ['id', 'name', 'kind', 'owner', 'mime'],
  products: ['id', 'name', 'category', 'unit', 'price', 'image', 'active'],
  vehicles: ['id', 'name', 'number', 'driver_id'],
  moves: ['id', 'product_id', 'qty', 'src', 'dst', 'note', 'user_id', 'at'],
  loads: ['id', 'vehicle_id', 'driver_id', 'status', 'note', 'reason', 'at'],
  load_items: ['id', 'load_id', 'product_id', 'qty'],
  returns: ['id', 'vehicle_id', 'driver_id', 'kind', 'status', 'note', 'audio', 'at'],
  return_items: ['id', 'return_id', 'product_id', 'qty'],
  shops: ['id', 'name', 'phone', 'area', 'lat', 'lng', 'photo', 'opening', 'created_by'],
  visits: ['id', 'uid', 'shop_id', 'driver_id', 'vehicle_id', 'lat', 'lng', 'photo', 'audio', 'remark', 'bill', 'cash', 'upi', 'upi_ref', 'credit', 'old_cash', 'old_upi', 'voided', 'at', 'day'],
  visit_items: ['id', 'visit_id', 'product_id', 'qty', 'price'],
  handovers: ['id', 'driver_id', 'expected', 'received', 'note', 'at', 'day'],
  mismatches: ['id', 'type', 'driver_id', 'visit_id', 'handover_id', 'diff', 'status', 'action', 'note', 'at'],
  cash_adj: ['id', 'driver_id', 'amount', 'mismatch_id', 'at'],
  shop_adj: ['id', 'shop_id', 'amount', 'mismatch_id', 'at']
};
// All money is stored in PAISE (100 = Rs 1).

// ---------- database: read once, change in memory, write only if the whole request succeeds ----------
var CACHE, NEW_FILES, FAST = false;
// Sheet reading is the slow part, so read-only requests use a short-lived copy. Every save gives the changed table a new version.
function readValues(name, sheet) {
  var c = CacheService.getScriptCache(), ver = c.get('v:' + name);
  if (!ver) { ver = Utilities.getUuid(); c.put('v:' + name, ver, 600); }
  var key = 'd:' + name + ':' + ver;
  if (FAST) {
    var n = Number(c.get(key) || 0), s = '', i = 0;
    for (; i < n; i++) { var part = c.get(key + ':' + i); if (part === null || part === undefined) break; s += part; }
    if (n && i === n) return JSON.parse(s);
  }
  var values = sheet.getDataRange().getValues(), json = JSON.stringify(values), parts = Math.ceil(json.length / 30000);
  if (parts <= 20) {
    try {
      for (var j = 0; j < parts; j++) c.put(key + ':' + j, json.slice(j * 30000, (j + 1) * 30000), 600);
      c.put(key, String(parts), 600);
    } catch (e) {} // a full cache only means a slower read next time
  }
  return values;
}
function changed(name) { CacheService.getScriptCache().put('v:' + name, Utilities.getUuid(), 600); }
function book() { return SpreadsheetApp.getActiveSpreadsheet(); }
function table(name) {
  if (CACHE[name]) return CACHE[name];
  var cols = TABLES[name], sheet = book().getSheetByName(name);
  if (!sheet) throw new Error('Run setup() first');
  var values = readValues(name, sheet), rows = [];
  for (var i = 1; i < values.length; i++) {
    if (values[i][0] === '') continue;
    var o = {};
    cols.forEach(function (c, j) { o[c] = values[i][j] === '' || values[i][j] === undefined ? null : values[i][j]; });
    Object.defineProperty(o, '_row', { value: i + 1, writable: true });
    rows.push(o);
  }
  return (CACHE[name] = { sheet: sheet, rows: rows, added: [], changed: [], rewrite: false });
}
function all(name, fn) { var r = table(name).rows; return fn ? r.filter(fn) : r.slice(); }
function find(name, id) { return table(name).rows.filter(function (r) { return r.id === Number(id); })[0]; }
function insert(name, obj) {
  var t = table(name), row = {};
  TABLES[name].forEach(function (c) { row[c] = obj[c] === undefined ? null : obj[c]; });
  row.id = t.rows.reduce(function (m, r) { return Math.max(m, r.id); }, 0) + 1;
  t.rows.push(row); t.added.push(row);
  return row;
}
function update(name, row, patch) {
  Object.keys(patch).forEach(function (k) { row[k] = patch[k]; });
  var t = table(name);
  if (t.added.indexOf(row) < 0 && t.changed.indexOf(row) < 0) t.changed.push(row);
}
function remove(name, fn) {
  var t = table(name), keep = t.rows.filter(function (r) { return !fn(r); });
  if (keep.length !== t.rows.length) { t.rows = keep; t.rewrite = true; }
}
// The leading ' keeps text as text, so a shop name like =SUM() can never run as a formula
function cells(name, row) { return TABLES[name].map(function (c) { var v = row[c]; return v === null || v === undefined ? '' : typeof v === 'string' ? "'" + v : v; }); }
function commit() {
  Object.keys(CACHE).forEach(function (name) {
    var t = CACHE[name], n = TABLES[name].length, toCells = function (r) { return cells(name, r); };
    var dirty = t.rewrite || t.changed.length || t.added.length;
    if (!dirty) return;
    changed(name);
    // a new sheet has only 1000 rows, so add more before writing past the end
    var short = (t.rewrite ? t.rows.length + 1 : t.sheet.getLastRow() + t.added.length) - t.sheet.getMaxRows();
    if (short > 0) t.sheet.insertRowsAfter(t.sheet.getMaxRows(), short + 500);
    if (t.rewrite) {
      var last = t.sheet.getLastRow();
      if (last > 1) t.sheet.getRange(2, 1, last - 1, n).clearContent();
      if (t.rows.length) t.sheet.getRange(2, 1, t.rows.length, n).setValues(t.rows.map(toCells));
      return;
    }
    t.changed.forEach(function (r) { t.sheet.getRange(r._row, 1, 1, n).setValues([toCells(r)]); });
    if (t.added.length) t.sheet.getRange(t.sheet.getLastRow() + 1, 1, t.added.length, n).setValues(t.added.map(toCells));
  });
  SpreadsheetApp.flush();
  Object.keys(CACHE).forEach(function (name) { var t = CACHE[name]; if (t.rewrite || t.changed.length || t.added.length) changed(name); });
}

// Everything the screens need, in one answer, so switching tabs needs no waiting
function bootFor(user) {
  var me = extend(userOut(user), { business: business(), today: today() }), data = {};
  var paths = user.role === 'admin' ? ['/admin/dashboard', '/admin/products', '/admin/vehicles', '/admin/loads', '/admin/returns', '/admin/drivers', '/admin/shops', '/admin/visits', '/admin/mismatches', '/admin/cash', '/admin/performance']
    : user.status === 'approved' ? ['/driver/home'] : [];
  paths.forEach(function (p) {
    var r = ROUTES.filter(function (x) { return x.method === 'GET' && x.re.test(p); })[0];
    data[p] = r.fn({ q: {}, body: {}, user: user });
  });
  return { me: me, data: data };
}

// ---------- values ----------
function fail(msg, code) { var e = new Error(msg); e.code = code || 400; throw e; }
function must(cond, msg, code) { if (!cond) fail(msg, code); }
function now() { return Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm:ss'); }
function today() { return now().slice(0, 10); }
function text(v, max) { return String(v === null || v === undefined ? '' : v).trim().slice(0, max || 200); }
function need(v, label) { var s = text(v); must(s, label + ' is required'); return s; }
function money(v, label) { var n = Number(v || 0); must(isFinite(n) && n >= 0 && n < 1e8, (label || 'Amount') + ' is not a valid amount'); return Math.round(n * 100); }
function qtyOf(v) { var n = Number(v); must(Number.isInteger(n) && n > 0 && n <= 100000, 'Quantity must be a whole number above 0'); return n; }
function coord(v, limit) { var n = Number(v); return v !== null && v !== '' && v !== undefined && isFinite(n) && Math.abs(n) <= limit ? n : null; }
function items(list) {
  must(Array.isArray(list), 'Items missing');
  var sum = {};
  list.forEach(function (i) {
    if (!Number(i.qty)) return;
    var id = Number(i.product_id);
    must(find('products', id), 'Unknown product');
    sum[id] = (sum[id] || 0) + qtyOf(i.qty);
  });
  return Object.keys(sum).map(function (id) { return { product_id: Number(id), qty: sum[id] }; });
}
function total(rows, fn) { return rows.reduce(function (s, r) { return s + (Number(fn(r)) || 0); }, 0); }
function copy(o) { var c = {}; Object.keys(o).forEach(function (k) { c[k] = o[k]; }); return c; }
function extend(o, more) { var c = copy(o); Object.keys(more).forEach(function (k) { c[k] = more[k]; }); return c; }
function newestFirst(a, b) { return b.id - a.id; }

// ---------- passwords and files ----------
function hex(bytes) { return bytes.map(function (b) { return ((b + 256) % 256 + 256).toString(16).slice(1); }).join(''); }
function sha(s) { return hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)); }
function hash(p, salt) { salt = salt || Utilities.getUuid(); var h = p; for (var i = 0; i < 300; i++) h = sha(salt + h + p); return salt + ':' + h; }
function check(p, stored) { return hash(p, String(stored).split(':')[0]) === stored; }
function newPass(p) { must(String(p || '').length >= 6, 'Password must be at least 6 characters'); return hash(String(p)); }
function folder() { return DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER')); }
function save(dataUrl, kind, type, owner) {
  if (!dataUrl) return null;
  var m = /^data:([\w\/+.-]+)(?:;[\w-]+=[^;,]+)*;base64,(.+)$/.exec(dataUrl);
  var ok = ['image/jpeg', 'image/png', 'image/webp', 'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-m4a', 'audio/aac'];
  must(m && ok.indexOf(m[1]) >= 0 && m[1].indexOf(type + '/') === 0, 'Upload a valid ' + type + ' file');
  must(m[2].length <= 11e6, 'File is too large (max 8 MB)');
  var file = folder().createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], kind + '-' + owner + '-' + Date.now()));
  NEW_FILES.push(file);
  insert('files', { name: file.getId(), kind: kind, owner: owner, mime: m[1] });
  return file.getId();
}

// ---------- stock ----------
// Every stock change is one row in "moves": from one place to another. Never edit this sheet by hand.
function bal(acct, pid) { return total(all('moves', function (m) { return m.product_id === pid && (m.src === acct || m.dst === acct); }), function (m) { return m.dst === acct ? m.qty : -m.qty; }); }
function move(pid, qty, src, dst, note, user) {
  if (src === 'warehouse' || /^(vehicle|load|return):/.test(src)) {
    var have = bal(src, pid);
    must(have >= qty, 'Not enough stock of ' + find('products', pid).name + ': have ' + have + ', need ' + qty);
  }
  insert('moves', { product_id: pid, qty: qty, src: src, dst: dst, note: note, user_id: user, at: now() });
}
function byCategory(a, b) { return String(a.category).localeCompare(String(b.category)) || a.id - b.id; }
function stockAt(acct) {
  var q = {};
  all('moves').forEach(function (m) {
    if (m.dst === acct) q[m.product_id] = (q[m.product_id] || 0) + m.qty;
    if (m.src === acct) q[m.product_id] = (q[m.product_id] || 0) - m.qty;
  });
  return all('products', function (p) { return q[p.id]; }).sort(byCategory).map(function (p) {
    return { product_id: p.id, name: p.name, unit: p.unit, price: p.price, image: p.image, category: p.category, qty: q[p.id] };
  });
}
function stockReport() {
  var by = {}, rows = all('products').sort(byCategory).map(function (p) {
    return (by[p.id] = extend(p, { warehouse: 0, vehicles: 0, waiting: 0, sold: 0, damaged: 0, purchased: 0, corrected: 0, at_vehicle: {} }));
  });
  all('moves').forEach(function (m) {
    var r = by[m.product_id];
    [[m.dst, 1], [m.src, -1]].forEach(function (side) {
      var a = side[0], q = side[1] * m.qty;
      if (a === 'supplier') r.purchased -= q;
      else if (a === 'adjust') r.corrected -= q;
      else r[a === 'warehouse' ? a : a.indexOf('vehicle:') === 0 ? 'vehicles' : /^(load|return):/.test(a) ? 'waiting' : a] += q;
      if (a.indexOf('vehicle:') === 0) r.at_vehicle[a.slice(8)] = (r.at_vehicle[a.slice(8)] || 0) + q;
    });
  });
  return rows;
}

// ---------- money ----------
function liveVisits(fn) { return all('visits', function (v) { return !v.voided && (!fn || fn(v)); }); }
function mine(d) { return function (r) { return r.driver_id === d; }; }
function cashInHand(d) {
  return total(liveVisits(mine(d)), function (v) { return v.cash + v.old_cash; })
    - total(all('handovers', mine(d)), function (h) { return h.expected; })
    + total(all('cash_adj', mine(d)), function (a) { return a.amount; });
}
function shopList() {
  return all('shops').sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); }).map(function (s) {
    var v = liveVisits(function (x) { return x.shop_id === s.id; });
    return extend(s, {
      due: s.opening + total(v, function (x) { return x.credit - x.old_cash - x.old_upi; }) + total(all('shop_adj', function (a) { return a.shop_id === s.id; }), function (a) { return a.amount; }),
      last_visit: v.length ? v[v.length - 1].at : null
    });
  });
}
function mismatch(type, driver, visit, handover, diff) {
  if (diff) insert('mismatches', { type: type, driver_id: driver, visit_id: visit, handover_id: handover, diff: diff, status: 'open', at: now() });
}

// ---------- lists ----------
function nameOf(t, id) { var r = find(t, id); return r ? r.name : null; }
function withItems(rows, itemTable, key) {
  return rows.map(function (r) {
    return extend(r, { items: all(itemTable, function (i) { return i[key] === r.id; }).map(function (i) { var p = find('products', i.product_id); return extend(i, { name: p.name, unit: p.unit }); }) });
  });
}
function loadRows(fn) { return withItems(all('loads', fn).sort(newestFirst).slice(0, 100).map(function (l) { return extend(l, { vehicle: nameOf('vehicles', l.vehicle_id), driver: nameOf('users', l.driver_id) }); }), 'load_items', 'load_id'); }
function returnRows(fn) { return withItems(all('returns', fn).sort(newestFirst).slice(0, 100).map(function (r) { return extend(r, { vehicle: nameOf('vehicles', r.vehicle_id), driver: nameOf('users', r.driver_id) }); }), 'return_items', 'return_id'); }
function visitRows(fn) {
  return withItems(all('visits', fn).sort(newestFirst).slice(0, 2000).map(function (x) {
    var shop = find('shops', x.shop_id), open = all('mismatches', function (m) { return m.visit_id === x.id && m.status === 'open'; })[0];
    return extend(x, { 'void': x.voided, shop: shop.name, area: shop.area, driver: nameOf('users', x.driver_id), vehicle: nameOf('vehicles', x.vehicle_id), open_diff: open ? open.diff : null });
  }), 'visit_items', 'visit_id');
}
function range(q) { var d = /^\d{4}-\d\d-\d\d$/; return [d.test(q.from) ? q.from : today(), d.test(q.to) ? q.to : today()]; }
function between(s, r) { var d = String(s).slice(0, 10); return d >= r[0] && d <= r[1]; }

// ---------- routes ----------
var ROUTES = [];
function route(method, pattern, who, fn) { ROUTES.push({ method: method, re: new RegExp('^' + pattern.replace(/:id/g, '(\\d+)') + '$'), who: who, fn: fn }); }
function userOut(u) { return { id: u.id, login: u.login, name: u.name, phone: u.phone, role: u.role, status: u.status, note: u.note, aadhaar: u.aadhaar, licence: u.licence }; }
function vehicleOf(d) { return all('vehicles', mine(d))[0]; }
function business() { var s = all('settings', function (r) { return r.key === 'business'; })[0]; return s ? String(s.value) : 'Van Sales'; }
function driverById(id) { var u = find('users', id); return u && u.role === 'driver' ? u : null; }
function driversSorted() { return all('users', function (u) { return u.role === 'driver'; }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); }); }
function logoutAll(id, keep) { remove('sessions', function (s) { return s.user_id === id && s.token !== keep; }); }

route('POST', '/login', 'public', function (c) {
  var login = text(c.body.login, 40).toLowerCase(), cache = CacheService.getScriptCache(), key = 'fail:' + login, n = Number(cache.get(key) || 0);
  must(n < 5, 'Too many wrong tries. Wait 5 minutes.', 429);
  var u = all('users', function (x) { return String(x.login).toLowerCase() === login; })[0];
  if (!u || !check(String(c.body.password || ''), u.pass)) { cache.put(key, String(n + 1), 300); fail('Wrong login ID or password', 401); }
  must(u.status !== 'blocked', 'This login is blocked. Contact admin.', 403);
  cache.remove(key);
  var token = Utilities.getUuid() + Utilities.getUuid();
  remove('sessions', function (s) { return s.expires < Date.now(); });
  insert('sessions', { token: sha(token), user_id: u.id, expires: Date.now() + 14 * 864e5 });
  return extend(userOut(u), { token: token });
});
route('POST', '/logout', 'any', function (c) { remove('sessions', function (s) { return s.token === c.token; }); });
route('GET', '/boot', 'any', function (c) { return bootFor(c.user); });
route('GET', '/me', 'any', function (c) { return extend(userOut(c.user), { business: business(), today: today() }); });
route('POST', '/password', 'any', function (c) {
  must(check(String(c.body.old || ''), c.user.pass), 'Old password is wrong');
  update('users', c.user, { pass: newPass(c.body.password) });
  logoutAll(c.user.id, c.token);
});
route('GET', '/file/([\\w-]+)', 'any', function (c) {
  var f = all('files', function (x) { return x.name === c.param; })[0], u = c.user;
  // Aadhaar, licence, visit photos and audio: only admin or the person who uploaded
  must(f && (u.role === 'admin' || f.owner === u.id || f.kind === 'product' || (f.kind === 'shop' || f.kind === 'visit') && u.status === 'approved'), 'Not found', 404);
  return { url: 'data:' + f.mime + ';base64,' + Utilities.base64Encode(DriveApp.getFileById(f.name).getBlob().getBytes()) };
});

// --- driver ---
route('POST', '/driver/documents', 'driver', function (c) {
  must(c.user.status === 'new' || c.user.status === 'rejected', 'Documents already submitted');
  must(c.body.aadhaar && c.body.licence, 'Both Aadhaar and licence photos are required');
  must(c.body.consent === true, 'Please tick the consent box');
  update('users', c.user, { aadhaar: save(c.body.aadhaar, 'id', 'image', c.user.id), licence: save(c.body.licence, 'id', 'image', c.user.id), status: 'pending', note: null });
});
route('GET', '/driver/home', 'approved', function (c) {
  var u = c.user, v = vehicleOf(u.id);
  return {
    vehicle: v || null,
    stock: v ? stockAt('vehicle:' + v.id) : [],
    loads: v ? loadRows(function (l) { return l.vehicle_id === v.id && l.status === 'pending'; }) : [],
    returns: returnRows(mine(u.id)).slice(0, 10),
    shops: shopList(),
    visits: visitRows(function (x) { return x.driver_id === u.id && x.day === today(); }),
    cashInHand: cashInHand(u.id)
  };
});
route('POST', '/driver/loads/:id', 'approved', function (c) {
  var l = find('loads', c.id), v = vehicleOf(c.user.id), yes = c.body.accept === true;
  must(l && l.status === 'pending' && v && l.vehicle_id === v.id, 'This loading is not waiting for you');
  if (!yes) need(c.body.reason, 'Reason');
  all('load_items', function (i) { return i.load_id === l.id; }).forEach(function (i) { move(i.product_id, i.qty, 'load:' + l.id, yes ? 'vehicle:' + v.id : 'warehouse', 'Loading #' + l.id, c.user.id); });
  update('loads', l, { status: yes ? 'confirmed' : 'rejected', reason: text(c.body.reason), driver_id: c.user.id });
});
route('POST', '/driver/returns', 'approved', function (c) {
  var v = vehicleOf(c.user.id); must(v, 'No vehicle assigned to you');
  var list = items(c.body.items); must(list.length, 'Enter at least one quantity');
  var r = insert('returns', { vehicle_id: v.id, driver_id: c.user.id, kind: c.body.kind === 'damaged' ? 'damaged' : 'good', status: 'pending', note: text(c.body.note, 500), audio: save(c.body.audio, 'audio', 'audio', c.user.id), at: now() });
  list.forEach(function (i) { insert('return_items', { return_id: r.id, product_id: i.product_id, qty: i.qty }); move(i.product_id, i.qty, 'vehicle:' + v.id, 'return:' + r.id, 'Return #' + r.id, c.user.id); });
  return { id: r.id };
});
function addShop(b, user) {
  return insert('shops', { name: need(b.name, 'Shop name'), phone: text(b.phone, 15), area: text(b.area), lat: coord(b.lat, 90), lng: coord(b.lng, 180),
    photo: save(b.photo, 'shop', 'image', user.id), opening: user.role === 'admin' ? money(b.opening, 'Old balance') : 0, created_by: user.id }).id;
}
route('POST', '/driver/visits', 'approved', function (c) {
  var b = c.body, u = c.user, uid = need(b.uid, 'Visit id');
  var done = all('visits', function (x) { return x.uid === uid; })[0];
  if (done) { must(done.driver_id === u.id, 'Duplicate visit'); return { id: done.id, bill: done.bill }; } // same entry sent twice on a weak network
  var v = vehicleOf(u.id); must(v, 'No vehicle assigned to you');
  must(b.photo, 'Take a photo of the shop visit');
  var lat = coord(b.lat, 90), lng = coord(b.lng, 180); must(lat !== null && lng !== null, 'Location is required. Turn on GPS.');
  var shopId = b.new_shop ? addShop(extend(b.new_shop, { lat: lat, lng: lng }), u) : Number(b.shop_id);
  var shop = find('shops', shopId); must(shop, 'Choose a shop');
  var list = items(b.items || []).map(function (i) {
    var p = find('products', i.product_id);
    must(p.price > 0, 'Admin has not set a price for ' + p.name);
    return extend(i, { price: p.price });
  });
  var bill = total(list, function (i) { return i.qty * i.price; }); // the server calculates the bill, never the phone
  var cash = money(b.cash, 'Cash'), upi = money(b.upi, 'UPI'), credit = money(b.credit, 'Credit'), oc = money(b.old_cash, 'Old balance cash'), ou = money(b.old_upi, 'Old balance UPI');
  must(list.length || cash + upi + credit + oc + ou > 0 || text(b.remark) || b.audio, 'Enter a sale, a collection or a remark');
  var photo = save(b.photo, 'visit', 'image', u.id);
  var x = insert('visits', { uid: uid, shop_id: shopId, driver_id: u.id, vehicle_id: v.id, lat: lat, lng: lng, photo: photo, audio: save(b.audio, 'audio', 'audio', u.id),
    remark: text(b.remark, 500), bill: bill, cash: cash, upi: upi, upi_ref: text(b.upi_ref, 40), credit: credit, old_cash: oc, old_upi: ou, at: now(), day: today() });
  list.forEach(function (i) { insert('visit_items', { visit_id: x.id, product_id: i.product_id, qty: i.qty, price: i.price }); move(i.product_id, i.qty, 'vehicle:' + v.id, 'sold', 'Sale #' + x.id, u.id); });
  update('shops', shop, { lat: shop.lat === null ? lat : shop.lat, lng: shop.lng === null ? lng : shop.lng, photo: shop.photo || photo });
  mismatch('sale', u.id, x.id, null, cash + upi + credit - bill);
  return { id: x.id, bill: bill };
});

// --- admin ---
route('GET', '/admin/dashboard', 'admin', function () {
  var t = today(), v = liveVisits(function (x) { return x.day === t; });
  var add = function (rows, k) { return total(rows, function (x) { return x[k]; }); };
  var count = function (name, fn) { return all(name, fn).length; };
  return {
    today: { visits: v.length, bill: add(v, 'bill'), cash: add(v, 'cash') + add(v, 'old_cash'), upi: add(v, 'upi') + add(v, 'old_upi'), credit: add(v, 'credit') },
    mismatches: count('mismatches', function (m) { return m.status === 'open'; }),
    approvals: count('users', function (u) { return u.status === 'pending'; }),
    returns: count('returns', function (r) { return r.status === 'pending'; }),
    loads: count('loads', function (l) { return (l.status === 'pending' || l.status === 'rejected') && String(l.at).slice(0, 10) === t; }),
    due: total(shopList(), function (s) { return s.due; }),
    low: stockReport().filter(function (p) { return p.active && p.warehouse <= 10; }).map(function (p) { return { name: p.name, qty: p.warehouse, unit: p.unit }; }),
    drivers: driversSorted().filter(function (d) { return d.status === 'approved'; }).map(function (d) {
      var own = v.filter(mine(d.id)), car = vehicleOf(d.id);
      return { id: d.id, name: d.name, vehicle: car && car.name, cashInHand: cashInHand(d.id), visits: own.length, bill: add(own, 'bill') };
    })
  };
});
route('GET', '/admin/products', 'admin', function () { return stockReport(); });
function productSave(c) {
  var b = c.body, vals = { name: need(b.name, 'Product name'), category: need(b.category, 'Category'), unit: need(b.unit, 'Unit'), price: money(b.price, 'Price'), active: b.active === false ? 0 : 1 };
  var p = c.id ? find('products', c.id) : insert('products', vals);
  must(p, 'Product not found', 404);
  if (b.image) vals.image = save(b.image, 'product', 'image', c.user.id);
  update('products', p, vals);
  return { id: p.id };
}
route('POST', '/admin/products', 'admin', productSave);
route('POST', '/admin/products/:id', 'admin', productSave);
route('POST', '/admin/stock', 'admin', function (c) {
  var b = c.body, list = items(b.items); must(list.length, 'Enter at least one quantity');
  var acct = 'warehouse';
  if (b.place !== 'warehouse') { var v = find('vehicles', b.place); must(v, 'Unknown vehicle'); acct = 'vehicle:' + v.id; }
  var ways = { purchase: ['supplier', acct], add: ['adjust', acct], less: [acct, 'adjust'], damaged: [acct, 'damaged'] };
  must(ways.hasOwnProperty(b.type), 'Choose what to do');
  must(b.type !== 'purchase' || acct === 'warehouse', 'New stock can only come into the warehouse');
  var note = b.type === 'purchase' ? text(b.note) || 'New stock' : need(b.note, 'Reason');
  list.forEach(function (i) { move(i.product_id, i.qty, ways[b.type][0], ways[b.type][1], note, c.user.id); });
});
// Bulk entry from the "Paste stock list" box. All rows are saved together, or none.
function key(s) { return String(s).toLowerCase().replace(/[^a-z0-9]/g, ''); }
route('POST', '/admin/stock/paste', 'admin', function (c) {
  var b = c.body, set = b.mode !== 'add', seen = {};
  must(Array.isArray(b.rows) && b.rows.length && b.rows.length <= 200, 'Nothing to save');
  if (b.removeSamples) remove('products', function (p) {
    return /^(Raindrops|Goli Soda) Flavour \d+/.test(p.name) && !all('moves', function (m) { return m.product_id === p.id; }).length;
  });
  b.rows.forEach(function (row) {
    var name = need(row.name, 'Product name'), category = text(row.category) || 'Other', qty = Number(row.qty);
    must(Number.isInteger(qty) && qty >= 0 && qty <= 100000, 'Wrong count for ' + name);
    var same = all('products', function (p) { return key(p.name) === key(name); });
    var p = same.filter(function (x) { return key(x.category) === key(category); })[0] || (category === 'Other' && same.length === 1 ? same[0] : null)
      || insert('products', { name: name, category: category, unit: row.unit === 'packet' ? 'packet' : 'case', price: 0, active: 1 });
    must(!seen[p.id], name + ' is in the list twice');
    seen[p.id] = true;
    var have = bal('warehouse', p.id), used = all('moves', function (m) { return m.product_id === p.id; }).length;
    if (!set) { if (qty) move(p.id, qty, 'supplier', 'warehouse', 'Pasted: new stock', c.user.id); }
    else if (!used) { if (qty) move(p.id, qty, 'supplier', 'warehouse', 'Pasted: opening stock', c.user.id); }
    else if (qty > have) move(p.id, qty - have, 'adjust', 'warehouse', 'Pasted: count correction', c.user.id);
    else if (qty < have) move(p.id, have - qty, 'warehouse', 'adjust', 'Pasted: count correction', c.user.id);
  });
  return { saved: b.rows.length };
});
route('GET', '/admin/history', 'admin', function () {
  var nice = function (a) { return a.indexOf('vehicle:') === 0 ? nameOf('vehicles', a.slice(8)) : a.indexOf('load:') === 0 ? 'waiting for driver' : a.indexOf('return:') === 0 ? 'return waiting' : a; };
  return all('moves').sort(newestFirst).slice(0, 300).map(function (m) { return extend(m, { name: nameOf('products', m.product_id), by_name: nameOf('users', m.user_id), src: nice(m.src), dst: nice(m.dst) }); });
});
route('GET', '/admin/vehicles', 'admin', function () { return all('vehicles').map(function (v) { return extend(v, { driver: v.driver_id ? nameOf('users', v.driver_id) : null, stock: stockAt('vehicle:' + v.id) }); }); });
function vehicleSave(c) {
  var name = need(c.body.name, 'Vehicle name'), d = Number(c.body.driver_id) || null;
  if (d) must(driverById(d) && driverById(d).status === 'approved', 'Only an approved driver can be assigned');
  var v = c.id ? find('vehicles', c.id) : insert('vehicles', { name: name });
  must(v, 'Vehicle not found', 404);
  if (d) all('vehicles', mine(d)).forEach(function (o) { update('vehicles', o, { driver_id: null }); });
  update('vehicles', v, { name: name, number: text(c.body.number, 20), driver_id: d });
  return { id: v.id };
}
route('POST', '/admin/vehicles', 'admin', vehicleSave);
route('POST', '/admin/vehicles/:id', 'admin', vehicleSave);
route('GET', '/admin/loads', 'admin', function () { return loadRows(); });
route('POST', '/admin/loads', 'admin', function (c) {
  var v = find('vehicles', c.body.vehicle_id); must(v, 'Choose a vehicle');
  must(v.driver_id, 'Assign a driver to this vehicle first');
  var list = items(c.body.items); must(list.length, 'Enter at least one quantity');
  var l = insert('loads', { vehicle_id: v.id, driver_id: v.driver_id, status: 'pending', note: text(c.body.note), at: now() });
  list.forEach(function (i) {
    var p = find('products', i.product_id); must(p.price > 0, 'Set a price for ' + p.name + ' before loading');
    insert('load_items', { load_id: l.id, product_id: i.product_id, qty: i.qty }); move(i.product_id, i.qty, 'warehouse', 'load:' + l.id, 'Loading #' + l.id, c.user.id);
  });
  return { id: l.id };
});
route('POST', '/admin/loads/:id/cancel', 'admin', function (c) {
  var l = find('loads', c.id); must(l && l.status === 'pending', 'Only a waiting loading can be cancelled');
  all('load_items', function (i) { return i.load_id === l.id; }).forEach(function (i) { move(i.product_id, i.qty, 'load:' + l.id, 'warehouse', 'Cancel loading #' + l.id, c.user.id); });
  update('loads', l, { status: 'cancelled' });
});
route('GET', '/admin/returns', 'admin', function () { return returnRows(); });
route('POST', '/admin/returns', 'admin', function (c) {
  var v = find('vehicles', c.body.vehicle_id); must(v, 'Choose a vehicle');
  var list = items(c.body.items); must(list.length, 'Enter at least one quantity');
  var kind = c.body.kind === 'damaged' ? 'damaged' : 'good';
  var r = insert('returns', { vehicle_id: v.id, driver_id: v.driver_id, kind: kind, status: 'accepted', note: text(c.body.note, 500), at: now() });
  list.forEach(function (i) { insert('return_items', { return_id: r.id, product_id: i.product_id, qty: i.qty }); move(i.product_id, i.qty, 'vehicle:' + v.id, kind === 'damaged' ? 'damaged' : 'warehouse', 'Return #' + r.id, c.user.id); });
});
route('POST', '/admin/returns/:id', 'admin', function (c) {
  var r = find('returns', c.id); must(r && r.status === 'pending', 'Return is not waiting');
  var yes = c.body.accept === true, to = yes ? (r.kind === 'damaged' ? 'damaged' : 'warehouse') : 'vehicle:' + r.vehicle_id;
  all('return_items', function (i) { return i.return_id === r.id; }).forEach(function (i) { move(i.product_id, i.qty, 'return:' + r.id, to, 'Return #' + r.id, c.user.id); });
  update('returns', r, { status: yes ? 'accepted' : 'rejected' });
});
route('GET', '/admin/drivers', 'admin', function () { return driversSorted().map(function (u) { var v = vehicleOf(u.id); return extend(userOut(u), { vehicle: v && v.name, cashInHand: cashInHand(u.id) }); }); });
route('POST', '/admin/drivers', 'admin', function (c) {
  var login = need(c.body.login, 'Login ID').toLowerCase();
  must(/^[a-z0-9._-]{3,30}$/.test(login), 'Login ID: 3 to 30 letters or numbers, no spaces');
  must(!all('users', function (u) { return String(u.login).toLowerCase() === login; }).length, 'This login ID is already used');
  insert('users', { login: login, name: need(c.body.name, 'Name'), phone: text(c.body.phone, 15), role: 'driver', pass: newPass(c.body.password), status: 'new' });
});
route('POST', '/admin/drivers/:id', 'admin', function (c) {
  var u = driverById(c.id), b = c.body; must(u, 'Driver not found', 404);
  if (b.action === 'approve') { must(u.status === 'pending', 'No documents waiting'); update('users', u, { status: 'approved', note: null }); }
  else if (b.action === 'reject') { must(u.status === 'pending', 'No documents waiting'); update('users', u, { status: 'rejected', note: need(b.note, 'Reason') }); }
  else if (b.action === 'block') { update('users', u, { status: 'blocked' }); logoutAll(u.id); all('vehicles', mine(u.id)).forEach(function (v) { update('vehicles', v, { driver_id: null }); }); }
  else if (b.action === 'unblock') { must(u.status === 'blocked', 'Not blocked'); update('users', u, { status: u.aadhaar ? 'pending' : 'new' }); }
  else if (b.action === 'update') update('users', u, { name: need(b.name, 'Name'), phone: text(b.phone, 15) });
  else if (b.action === 'password') { update('users', u, { pass: newPass(b.password) }); logoutAll(u.id); }
  else fail('Unknown action');
});
route('GET', '/admin/shops', 'admin', function () { return shopList(); });
route('POST', '/admin/shops', 'admin', function (c) { return { id: addShop(c.body, c.user) }; });
route('POST', '/admin/shops/:id', 'admin', function (c) {
  var s = find('shops', c.id); must(s, 'Shop not found', 404);
  update('shops', s, { name: need(c.body.name, 'Shop name'), phone: text(c.body.phone, 15), area: text(c.body.area), opening: money(c.body.opening, 'Old balance') });
});
route('GET', '/admin/visits', 'admin', function (c) { var r = range(c.q); return visitRows(function (x) { return between(x.day, r); }); });
route('POST', '/admin/visits/:id/cancel', 'admin', function (c) {
  var x = find('visits', c.id); must(x && !x.voided, 'Sale not found or already cancelled');
  var reason = need(c.body.reason, 'Reason');
  all('visit_items', function (i) { return i.visit_id === x.id; }).forEach(function (i) { move(i.product_id, i.qty, 'sold', 'vehicle:' + x.vehicle_id, 'Cancel sale #' + x.id + ': ' + reason, c.user.id); });
  update('visits', x, { voided: reason });
  all('mismatches', function (m) { return m.visit_id === x.id; }).forEach(function (m) {
    remove('cash_adj', function (a) { return a.mismatch_id === m.id; }); remove('shop_adj', function (a) { return a.mismatch_id === m.id; });
    update('mismatches', m, { status: 'resolved', action: 'sale cancelled' });
  });
});
route('GET', '/admin/mismatches', 'admin', function () {
  return all('mismatches').sort(function (a, b) { return (b.status === 'open') - (a.status === 'open') || b.id - a.id; }).slice(0, 200).map(function (m) {
    var x = m.visit_id ? find('visits', m.visit_id) : {}, h = m.handover_id ? find('handovers', m.handover_id) : {};
    return extend(m, { driver: nameOf('users', m.driver_id), shop: x.shop_id ? nameOf('shops', x.shop_id) : null, bill: x.bill, cash: x.cash, upi: x.upi, credit: x.credit, remark: x.remark, expected: h.expected, received: h.received });
  });
});
route('POST', '/admin/mismatches/:id', 'admin', function (c) {
  var m = find('mismatches', c.id); must(m && m.status === 'open', 'Already resolved');
  var note = need(c.body.note, 'Note (what did the driver say?)'), amt = Math.abs(m.diff), short = m.diff < 0, a = c.body.action;
  var allowed = short ? (m.type === 'sale' ? ['shop_due', 'driver_pays', 'write_off'] : ['driver_pays', 'write_off']) : (m.type === 'sale' ? ['shop_advance', 'close'] : ['close']);
  must(allowed.indexOf(a) >= 0, 'Choose how to settle it');
  if (a === 'driver_pays') insert('cash_adj', { driver_id: m.driver_id, amount: amt, mismatch_id: m.id, at: now() });
  if (a === 'shop_due' || a === 'shop_advance') insert('shop_adj', { shop_id: find('visits', m.visit_id).shop_id, amount: short ? amt : -amt, mismatch_id: m.id, at: now() });
  update('mismatches', m, { status: 'resolved', action: a, note: note });
});
route('GET', '/admin/cash', 'admin', function () {
  return {
    drivers: driversSorted().map(function (d) { return { id: d.id, name: d.name, cashInHand: cashInHand(d.id) }; }),
    handovers: all('handovers').sort(newestFirst).slice(0, 100).map(function (h) { return extend(h, { driver: nameOf('users', h.driver_id) }); })
  };
});
route('POST', '/admin/cash', 'admin', function (c) {
  var b = c.body, d = driverById(b.driver_id); must(d, 'Choose a driver');
  must(b.received !== '' && b.received !== null && b.received !== undefined, 'Enter the cash you counted');
  var expected = cashInHand(d.id), received = money(b.received, 'Cash received');
  must(Math.round(Number(b.seen) * 100) === expected, 'The driver made new entries. Refresh and count again.', 409);
  var h = insert('handovers', { driver_id: d.id, expected: expected, received: received, note: text(b.note), at: now(), day: today() });
  mismatch('handover', d.id, null, h.id, received - expected);
});
route('GET', '/admin/performance', 'admin', function (c) {
  var r = range(c.q);
  return driversSorted().map(function (d) {
    var v = liveVisits(function (x) { return x.driver_id === d.id && between(x.day, r); });
    var mm = all('mismatches', function (m) { return m.driver_id === d.id && between(m.at, r) && m.action !== 'sale cancelled'; });
    var add = function (k) { return total(v, function (x) { return x[k]; }); };
    var unique = function (k) { return Object.keys(v.reduce(function (o, x) { o[x[k]] = 1; return o; }, {})).length; };
    return { name: d.name, days: unique('day'), visits: v.length, shops: unique('shop_id'), sales: v.filter(function (x) { return x.bill > 0; }).length, bill: add('bill'),
      cash: add('cash') + add('old_cash'), upi: add('upi') + add('old_upi'), credit: add('credit'), mismatches: mm.length, short: total(mm, function (m) { return m.diff < 0 ? -m.diff : 0; }) };
  }).sort(function (a, b) { return b.bill - a.bill; });
});
route('POST', '/admin/settings', 'admin', function (c) {
  var v = need(c.body.business, 'Business name'), s = all('settings', function (r) { return r.key === 'business'; })[0];
  if (s) update('settings', s, { value: v }); else insert('settings', { key: 'business', value: v });
});
route('GET', '/admin/sales.csv', 'admin', function (c) {
  var cell = function (v) { var s = String(v === null || v === undefined ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  var rows = [['Date and time', 'Driver', 'Vehicle', 'Shop', 'Area', 'Items', 'Bill', 'Cash', 'UPI', 'UPI ref', 'Credit', 'Old due cash', 'Old due UPI', 'Difference', 'Remark', 'Cancelled', 'Latitude', 'Longitude']];
  var r = range(c.q);
  visitRows(function (x) { return between(x.day, r); }).forEach(function (x) {
    rows.push([x.at, x.driver, x.vehicle, x.shop, x.area, x.items.map(function (i) { return i.name + ' x ' + i.qty; }).join('; '), x.bill / 100, x.cash / 100, x.upi / 100, x.upi_ref, x.credit / 100, x.old_cash / 100, x.old_upi / 100, (x.cash + x.upi + x.credit - x.bill) / 100, x.remark, x.voided, x.lat, x.lng]);
  });
  return { csv: rows.map(function (row) { return row.map(cell).join(','); }).join('\r\n') };
});

// ---------- web app ----------
function reply(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }
function doGet() { return reply({ status: 200, data: 'Van Sales backend is running' }); }
function doPost(e) {
  var lock = null;
  CACHE = {}; NEW_FILES = []; FAST = false;
  try {
    var req = JSON.parse(e.postData.contents), match = null;
    var r = ROUTES.filter(function (x) { return x.method === req.method && x.re.test(req.path); })[0];
    must(r, 'Not found', 404);
    match = r.re.exec(req.path);
    // Only one change at a time, so two drivers can never take the same stock
    if (r.method === 'POST') { lock = LockService.getScriptLock(); must(lock.tryLock(25000), 'Server is busy. Press save again.', 503); }
    FAST = r.method === 'GET'; // saves always read the real sheet
    var token = req.token ? sha(String(req.token)) : null, user = null;
    if (r.who !== 'public') {
      var s = token && all('sessions', function (x) { return x.token === token && x.expires > Date.now(); })[0];
      user = s ? find('users', s.user_id) : null;
      must(user && user.status !== 'blocked', 'Please log in', 401);
      if (r.who === 'admin') must(user.role === 'admin', 'Admin only', 403);
      if (r.who === 'driver') must(user.role === 'driver', 'Drivers only', 403);
      if (r.who === 'approved') must(user.role === 'driver' && user.status === 'approved', 'Your account is not approved yet', 403);
    }
    var out = r.fn({ body: req.body || {}, q: req.q || {}, user: user, token: token, id: Number(match[1]) || undefined, param: match[1] });
    commit();
    NEW_FILES = [];
    var res = { status: 200, data: out === undefined ? { ok: true } : out };
    if (req.boot && r.method === 'POST' && req.path !== '/logout') {
      // send fresh screens with the answer: saves a second trip. A problem here must not undo the save.
      try { FAST = true; CACHE = {}; res.boot = bootFor(find('users', user ? user.id : out.id)); } catch (e) { console.error(e.stack || e); }
    }
    return reply(res);
  } catch (err) {
    NEW_FILES.forEach(function (f) { f.setTrashed(true); });
    if (!err.code) console.error(err.stack || err);
    return reply({ status: err.code || 500, error: err.code ? err.message : 'Something went wrong: ' + err.message });
  } finally {
    if (lock) lock.releaseLock();
  }
}

// ---------- run once from the Apps Script editor ----------
function setup() {
  Object.keys(TABLES).forEach(function (name) {
    var sheet = book().getSheetByName(name) || book().insertSheet(name);
    sheet.getRange(1, 1, 1, TABLES[name].length).setValues([TABLES[name]]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  });
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('FOLDER')) props.setProperty('FOLDER', DriveApp.createFolder('Van Sales uploads (private)').getId());
  CACHE = {}; NEW_FILES = [];
  if (!all('products').length) {
    var add = function (name, category, unit) { insert('products', { name: name, category: category, unit: unit, price: 0, active: 1 }); };
    for (var i = 1; i <= 10; i++) add('Raindrops Flavour ' + i + ' (Rs 10)', 'Raindrops water', 'case');
    for (var j = 1; j <= 6; j++) add('Goli Soda Flavour ' + j, 'Goli soda', 'case');
    add('Sridhi Idli Batter 1 kg', 'Idli batter', 'packet');
    add('Packet Water', 'Packet water', 'case');
    for (var k = 1; k <= 4; k++) insert('vehicles', { name: 'Vehicle ' + k });
  }
  if (!all('users', function (u) { return u.role === 'admin'; }).length) {
    var p = Utilities.getUuid().replace(/-/g, '').slice(0, 10);
    insert('users', { login: 'admin', name: 'Admin', role: 'admin', pass: newPass(p), status: 'approved' });
    console.log('ADMIN LOGIN  ->  ID: admin   PASSWORD: ' + p);
  }
  commit();
}
// Forgot the admin password? Run this and read the new one in the log.
function resetAdminPassword() {
  CACHE = {}; NEW_FILES = [];
  var p = Utilities.getUuid().replace(/-/g, '').slice(0, 10);
  update('users', all('users', function (u) { return u.role === 'admin'; })[0], { pass: newPass(p) });
  commit();
  console.log('NEW ADMIN PASSWORD: ' + p);
}

// Choose your own admin password: type it between the quotes, Save, Run, then remove it and Save again.
function setMyPassword() {
  var myPassword = '';   // 6 or more characters
  CACHE = {}; NEW_FILES = [];
  var admin = all('users', function (u) { return u.role === 'admin'; })[0];
  update('users', admin, { pass: newPass(myPassword) });
  CacheService.getScriptCache().remove('fail:admin');
  commit();
  console.log('Password changed');
}
