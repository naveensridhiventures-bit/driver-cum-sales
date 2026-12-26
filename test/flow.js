// End-to-end check of stock and money rules. Run:  node test/flow.js
const { spawn } = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-')), PORT = 3999;
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, DATA_DIR: dir, PORT, ADMIN_PASSWORD: 'admin123' } });
let n = 0;
async function call(who, url, body, status = 200) {
  const r = await fetch(`http://localhost:${PORT}/api${url}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: who.c || '' }, body: JSON.stringify(body) } : { headers: { cookie: who.c || '' } });
  const data = await r.json(); n++;
  assert.strictEqual(r.status, status, `${url} -> ${r.status} ${data.error}`);
  if (url === '/login') who.c = r.headers.get('set-cookie')?.split(';')[0];
  return data;
}
const img = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
(async () => {
  await new Promise(ok => srv.stdout.on('data', d => String(d).includes('running') && ok()));
  const admin = {}, drv = {};
  await call(admin, '/login', { login: 'admin', password: 'admin123' });
  const p = (await call(admin, '/admin/products'))[0];
  await call(admin, '/admin/products/' + p.id, { name: 'Water case', category: 'Water', unit: 'case', price: 10, image: img });
  await call(admin, '/admin/stock', { type: 'purchase', place: 'warehouse', items: [{ product_id: p.id, qty: 100 }] });
  await call(admin, '/admin/drivers', { name: 'Ravi', login: 'ravi', password: 'ravi123' });
  await call(drv, '/login', { login: 'ravi', password: 'ravi123' });
  await call(drv, '/driver/home', null, 403);                    // not approved yet
  await call(drv, '/admin/products', null, 403);                 // driver cannot open admin data
  await call(drv, '/driver/documents', { aadhaar: img, licence: img, consent: true });
  const d = (await call(admin, '/admin/drivers'))[0];
  await call(admin, '/admin/drivers/' + d.id, { action: 'approve' });
  await call(admin, '/admin/vehicles/1', { name: 'Vehicle 1', driver_id: d.id });
  const stock = async () => (await call(admin, '/admin/products')).find(x => x.id === p.id);
  const load = await call(admin, '/admin/loads', { vehicle_id: 1, items: [{ product_id: p.id, qty: 40 }] });
  assert.strictEqual((await stock()).warehouse, 60);
  await call(admin, '/admin/loads', { vehicle_id: 1, items: [{ product_id: p.id, qty: 61 }] }, 400);
  await call(drv, '/driver/loads/' + load.id, { accept: true });
  await call(drv, '/driver/loads/' + load.id, { accept: true }, 400);
  // 10 cases x Rs 10 = Rs 100
  const visit = { uid: 'a1', new_shop: { name: 'Kumar Stores' }, lat: 13.08, lng: 80.27, photo: img, items: [{ product_id: p.id, qty: 10 }], cash: 60, upi: 0, credit: 30 };
  const v = await call(drv, '/driver/visits', visit);
  assert.strictEqual(v.bill, 10000);
  assert.strictEqual((await call(drv, '/driver/visits', visit)).id, v.id);   // double tap = one sale
  await call(drv, '/driver/visits', { ...visit, uid: 'a2', items: [{ product_id: p.id, qty: 31 }] }, 400); // only 30 left
  assert.strictEqual((await call(admin, '/admin/shops')).length, 1);          // failed sale saved no shop
  let mm = await call(admin, '/admin/mismatches');
  assert.strictEqual(mm[0].diff, -1000);                                       // short Rs 10 shown to admin
  await call(admin, '/admin/mismatches/' + mm[0].id, { action: 'driver_pays', note: 'forgot' });
  let cash = (await call(admin, '/admin/cash')).drivers[0].cashInHand;
  assert.strictEqual(cash, 7000);
  await call(admin, '/admin/cash', { driver_id: d.id, received: 50, seen: 70 });
  mm = await call(admin, '/admin/mismatches');
  assert.strictEqual(mm[0].diff, -2000);
  assert.strictEqual((await call(admin, '/admin/cash')).drivers[0].cashInHand, 0);
  const ret = await call(drv, '/driver/returns', { items: [{ product_id: p.id, qty: 20 }] });
  await call(admin, '/admin/returns/' + ret.id, { accept: true });
  await call(admin, '/admin/stock', { type: 'less', place: '1', note: 'count', items: [{ product_id: p.id, qty: 1 }] });
  await call(admin, '/admin/stock', { type: 'less', place: 'warehouse', items: [{ product_id: p.id, qty: 1 }] }, 400); // reason needed
  let s = await stock();
  assert.deepStrictEqual([s.warehouse, s.vehicles, s.sold, s.waiting], [80, 9, 10, 0]);
  assert.strictEqual(s.warehouse + s.vehicles + s.waiting + s.sold + s.damaged, s.purchased + s.corrected);
  await call(admin, `/admin/visits/${v.id}/cancel`, { reason: 'wrong shop' });
  s = await stock();
  assert.deepStrictEqual([s.vehicles, s.sold], [19, 0]);
  assert.strictEqual((await call(admin, '/admin/shops'))[0].due, 0);
  const perf = await call(admin, '/admin/performance');
  assert.strictEqual(perf[0].bill, 0);
  await call(admin, '/admin/dashboard'); await call(admin, '/admin/history'); await call(admin, '/admin/loads'); await call(admin, '/admin/returns'); await call(drv, '/driver/home');
  await call({}, '/admin/dashboard', null, 401);
  const doc = (await call(admin, '/admin/drivers'))[0].aadhaar;
  assert.strictEqual((await fetch(`http://localhost:${PORT}/files/${doc}`)).status, 404); // Aadhaar not public
  console.log(`ALL CHECKS PASSED (${n} requests)`);
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); });
