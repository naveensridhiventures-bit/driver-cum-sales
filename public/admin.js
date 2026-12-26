// Admin screens
const TABS = [['home', 'Dashboard'], ['stock', 'Products & stock'], ['vehicles', 'Vehicles & loading'], ['returns', 'Returns'], ['sales', 'Sales'], ['money', 'Cash & mismatch'], ['shops', 'Shops'], ['drivers', 'Drivers'], ['perf', 'Performance']];
let FROM, TO;
const table = (heads, rows) => html`<div class="table"><table><tr>${heads.map(h => html`<th class="${h.startsWith('#') ? 'n' : ''}">${h.replace('#', '')}</th>`)}</tr>${rows.length ? rows : html`<tr><td colspan="${heads.length}" class="mut">Nothing here yet</td></tr>`}</table></div>`;
const stat = (label, value, alert, tab) => html`<div class="card stat ${alert ? 'alert' : ''}" ${tab ? new Safe(`data-tab="${tab}"`) : ''}><small>${label}</small><b>${value}</b></div>`;
const dates = () => html`<div class="row card"><label>From<input type="date" data-from value="${FROM}"></label><label>To<input type="date" data-to value="${TO}"></label></div>`;
const wireDates = () => $$('[data-from],[data-to]').forEach(i => i.onchange = () => { FROM = $('[data-from]').value || ME.today; TO = $('[data-to]').value || ME.today; render(); });

async function adminView() {
  TAB ||= 'home'; FROM ||= ME.today; TO ||= ME.today;
  const views = { home, stock, vehicles, returns, sales, money: moneyView, shops: shopsView, drivers, perf };
  await views[TAB]();
}
const page = (content) => shell(TABS, content);
const act = (sel, fn) => on($('main'), sel, fn);

async function home() {
  const d = await api('/admin/dashboard'), t = d.today;
  page(html`<h1>Today, ${ME.today}</h1>
  <div class="grid">${stat('Sales amount', rs(t.bill), 0, 'sales')}${stat('Cash collected', rs(t.cash), 0, 'money')}${stat('UPI collected', rs(t.upi))}${stat('New credit', rs(t.credit))}${stat('Shop visits', t.visits, 0, 'sales')}${stat('Total shop balance', rs(d.due), 0, 'shops')}</div>
  <h2>Needs your action</h2>
  <div class="grid">${stat('Money mismatches', d.mismatches, d.mismatches, 'money')}${stat('Drivers to approve', d.approvals, d.approvals, 'drivers')}${stat('Returns to accept', d.returns, d.returns, 'returns')}${stat('Loadings not confirmed', d.loads, d.loads, 'vehicles')}</div>
  <h2>Drivers today</h2>
  ${table(['Driver', 'Vehicle', '#Visits', '#Sales', '#Cash in hand'], d.drivers.map(x => html`<tr><td>${x.name}</td><td>${x.vehicle || '-'}</td><td class="n">${x.visits}</td><td class="n">${rs(x.bill)}</td><td class="n">${rs(x.cashInHand)}</td></tr>`))}
  <h2>Low stock in warehouse (10 or less)</h2>
  <div class="card">${d.low.length ? d.low.map(p => html`<div class="row"><span>${p.name}</span><span class="tag ${p.qty ? 'amber' : 'red'}">${p.qty} ${p.unit}</span></div>`) : 'All products have enough stock.'}</div>
  <p><button data-settings>Change business name</button></p>`);
  act('[data-tab]', async b => { TAB = b.dataset.tab; await render(); });
  act('[data-settings]', () => form('Business name', field('Name shown on top', 'business', 'required', ME.business), v => api('/admin/settings', v)));
}

async function stock() {
  const products = await api('/admin/products'), vehicleList = await api('/admin/vehicles');
  page(html`<div class="row"><h1>Products & stock</h1><span><button data-paste>📋 Paste stock list</button> <button data-new>+ Product</button> <button class="pri" data-move>Add / less stock</button> <button data-history>History</button></span></div>
  ${table(['Product', '#Price', '#Warehouse', '#In vehicles', '#Waiting', '#Sold', '#Damaged', 'Check', ''], products.map(p => {
    const have = p.warehouse + p.vehicles + p.waiting + p.sold + p.damaged, should = p.purchased + p.corrected;
    return html`<tr><td><div class="row" style="justify-content:flex-start;flex-wrap:nowrap">${thumb(p.image)}<div>${p.name}<div class="mut">${p.category} · per ${p.unit}${!p.active && ' · stopped'}</div></div></div></td>
    <td class="n">${p.price ? rs(p.price) : html`<span class="tag red">set price</span>`}</td><td class="n"><b>${p.warehouse}</b></td><td class="n">${p.vehicles}</td><td class="n">${p.waiting}</td><td class="n">${p.sold}</td><td class="n">${p.damaged}</td>
    <td><span class="tag ${have === should ? 'green' : 'red'}">${have === should ? 'Tallied' : 'Differs ' + (have - should)}</span></td><td><button data-edit="${p.id}">Edit</button></td></tr>`;
  }))}
  <p class="mut">Tallied means warehouse + vehicles + waiting + sold + damaged equals stock received plus your corrections.</p>`);
  const edit = p => form(p.id ? 'Edit product' : 'New product', html`${field('Name', 'name', 'required', p.name)}
    ${field('Category', 'category', 'required list="cats"', p.category)}<datalist id="cats">${[...new Set(products.map(x => x.category))].map(c => html`<option value="${c}">`)}</datalist>
    ${select('Counted in', 'unit', [['case', 'case'], ['packet', 'packet'], ['piece', 'piece'], ['bottle', 'bottle']], p.unit)}
    ${field('Price in ₹ for one case / packet', 'price', 'type="number" min="0" step="0.01" required', p.price ? p.price / 100 : '')}
    ${p.image && html`<img class="photo" data-f="${p.image}" alt="">`}<label>Product image<input type="file" accept="image/*" data-img></label>
    <label><input type="checkbox" data-active ${p.active === 0 ? '' : new Safe('checked')}>Selling now</label>`,
    async (v, f) => api('/admin/products' + (p.id ? '/' + p.id : ''), { ...v, active: $('[data-active]', f).checked, image: await photo($('[data-img]', f).files[0], 500) }));
  act('[data-paste]', () => pasteForm(products));
  act('[data-new]', () => edit({}));
  act('[data-edit]', b => edit(products.find(p => p.id == b.dataset.edit)));
  act('[data-move]', () => {
    const f = form('Add / less stock', html`${select('What happened?', 'type', [['purchase', 'New stock came to warehouse'], ['add', 'Correction: add'], ['less', 'Correction: less'], ['damaged', 'Damaged / expired']])}
      ${select('Where?', 'place', [['warehouse', 'Warehouse'], ...vehicleList.map(v => [v.id, v.name])])}${field('Reason (needed for correction and damage)', 'note')}
      ${qtyRows(products, p => `warehouse ${p.warehouse} ${p.unit}`)}`, (v, f) => api('/admin/stock', { ...v, items: readQty(f) }));
    const info = () => $$('.qty', f).forEach((row, i) => { const p = products[i], place = f.elements.place.value; $('.mut', row).textContent = place === 'warehouse' ? `warehouse ${p.warehouse} ${p.unit}` : `in vehicle ${p.at_vehicle[place] || 0} ${p.unit}`; });
    f.elements.place.onchange = info;
  });
  act('[data-history]', async () => {
    const h = await api('/admin/history');
    form('Stock history (latest 300)', html`${table(['When', 'Product', '#Qty', 'From → To', 'Note'], h.map(m => html`<tr><td>${m.at.slice(5, 16)}</td><td>${m.name}</td><td class="n">${m.qty}</td><td>${m.src} → ${m.dst}</td><td>${m.note}<div class="mut">${m.by_name}</div></td></tr>`))}`);
  });
}

// Reads lines like "Mango 175". A line without a number is a heading (Juice, Soda...). "Total 950" lines are only checked.
function parseStock(input) {
  const rows = [], checks = [], bad = [];
  let category = 'Other', sum = 0;
  for (const line of input.split('\n').map(l => l.trim()).filter(Boolean)) {
    const totalLine = /^total\D*([\d,]+)/i.exec(line);
    if (totalLine) { checks.push({ category, said: Number(totalLine[1].replace(/,/g, '')), got: sum }); continue; }
    const m = /^(.*?[^\d\s:=-])[\s:=-]+(\d+)\s*(cases?|packets?|pkts?)?\.?$/i.exec(line);
    if (m) {
      const qty = Number(m[2]); sum += qty;
      rows.push({ name: m[1].trim(), category, qty, unit: /packet|pkt/i.test(m[3] || '') || /batter/i.test(category + m[1]) ? 'packet' : 'case' });
    } else if (/\d/.test(line)) bad.push(line);
    else { category = line.replace(/[:\-]+$/, '').trim(); sum = 0; }
  }
  return { rows, checks, bad };
}

function pasteForm(products) {
  const same = (a, b) => a.toLowerCase().replace(/[^a-z0-9]/g, '') === b.toLowerCase().replace(/[^a-z0-9]/g, '');
  const match = r => { const n = products.filter(p => same(p.name, r.name)); return n.find(p => same(p.category, r.category)) || (r.category === 'Other' && n.length === 1 ? n[0] : null); };
  const f = form('Paste stock list', html`<p class="mut">One product on each line: name, then count. Put a heading line such as Juice or Soda above each group.</p>
    <label>Stock list<textarea name="list" rows="10" placeholder="Juice&#10;Mango 175&#10;Apple 50"></textarea></label>
    ${select('What do these numbers mean?', 'mode', [['set', 'This is the stock in warehouse now'], ['add', 'New stock received, add to existing']])}
    <label><input type="checkbox" data-samples checked>Remove unused sample products (Flavour 1, 2…)</label>
    <div data-preview></div>`,
    async (v, f) => {
      const { rows, bad } = parseStock(v.list);
      if (bad.length) throw new Error('Correct this line: ' + bad[0]);
      if (!rows.length) throw new Error('Paste your list first');
      await api('/admin/stock/paste', { mode: v.mode, rows, removeSamples: $('[data-samples]', f).checked });
    }, null, 'Save stock');
  const preview = () => {
    const { rows, checks, bad } = parseStock(f.elements.list.value), add = f.elements.mode.value === 'add';
    $('[data-preview]', f).innerHTML = !rows.length && !bad.length ? '' : html`
      ${bad.map(l => html`<div class="total red">Cannot read: ${l}</div>`)}
      ${checks.map(c => html`<div class="total ${c.said === c.got ? 'green' : 'red'}">${c.category}: your total ${c.said}, lines add to ${c.got}</div>`)}
      <div class="total">${rows.length} products · ${rows.reduce((s, r) => s + r.qty, 0)} in total</div>
      ${table(['Product', 'Group', '#Now', '#After'], rows.map(r => { const p = match(r), now = p ? p.warehouse : 0; return html`<tr><td>${r.name} ${!p && html`<span class="tag amber">new</span>`}</td><td>${r.category}</td><td class="n">${now}</td><td class="n"><b>${add ? now + r.qty : r.qty}</b> ${r.unit}</td></tr>`; }))}`.toString();
  };
  f.addEventListener('input', preview);
  f.addEventListener('change', preview);
}

async function vehicles() {
  const [list, loads, driverList, products] = await Promise.all(['/admin/vehicles', '/admin/loads', '/admin/drivers', '/admin/products'].map(u => api(u)));
  page(html`<div class="row"><h1>Vehicles & loading</h1><button data-new>+ Vehicle</button></div>
  <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(260px,1fr))">${list.map(v => html`<div class="card"><div class="row"><b>${v.name}</b><button data-edit="${v.id}">Edit</button></div>
    <div class="mut">${v.number || 'No number'} · ${v.driver || 'No driver'}</div>
    <div>${v.stock.length ? v.stock.map(s => html`<div class="row"><span>${s.name}</span><b>${s.qty}</b></div>`) : html`<p class="mut">Empty</p>`}</div>
    <button class="pri wide" data-load="${v.id}">Load vehicle</button></div>`)}</div>
  <h2>Loading records</h2>
  ${table(['When', 'Vehicle / driver', 'Items', 'Status', ''], loads.map(l => html`<tr><td>${l.at.slice(5, 16)}</td><td>${l.vehicle}<div class="mut">${l.driver}</div></td><td>${itemText(l.items)}<div class="mut">${l.note}</div></td>
    <td>${statusTag(l.status)}${l.reason && html`<div class="mut">${l.reason}</div>`}</td><td>${l.status === 'pending' && html`<button class="bad" data-cancel="${l.id}">Cancel</button>`}</td></tr>`))}`);
  const edit = v => form(v.id ? 'Edit vehicle' : 'New vehicle', html`${field('Name', 'name', 'required', v.name || `Vehicle ${list.length + 1}`)}${field('Registration number', 'number', '', v.number)}
    ${select('Driver (approved drivers only)', 'driver_id', [['', 'No driver'], ...driverList.filter(d => d.status === 'approved').map(d => [d.id, d.name])], v.driver_id || '')}`,
    x => api('/admin/vehicles' + (v.id ? '/' + v.id : ''), x));
  act('[data-new]', () => edit({}));
  act('[data-edit]', b => edit(list.find(v => v.id == b.dataset.edit)));
  act('[data-load]', b => {
    const v = list.find(x => x.id == b.dataset.load);
    form('Load ' + v.name, html`<p class="mut">Warehouse stock reduces now. The driver must confirm the count in their app.</p>${field('Note', 'note')}
      ${qtyRows(products.filter(p => p.active), p => `warehouse ${p.warehouse} ${p.unit}`)}`,
      (x, f) => api('/admin/loads', { ...x, vehicle_id: v.id, items: readQty(f) }), null, 'Load');
  });
  act('[data-cancel]', async b => { if (!confirm('Cancel this loading? Stock goes back to warehouse.')) return; await api(`/admin/loads/${b.dataset.cancel}/cancel`, {}); await render(); });
}

async function returns() {
  const [list, vehicleList] = await Promise.all([api('/admin/returns'), api('/admin/vehicles')]);
  page(html`<div class="row"><h1>Returns</h1><button class="pri" data-new>Enter a return</button></div>
  ${table(['When', 'Vehicle / driver', 'Items', 'Type', 'Status', ''], list.map(r => html`<tr><td>${r.at.slice(5, 16)}</td><td>${r.vehicle}<div class="mut">${r.driver}</div></td><td>${itemText(r.items)}<div class="mut">${r.note}</div>${audio(r.audio)}</td><td>${r.kind}</td><td>${statusTag(r.status)}</td>
    <td>${r.status === 'pending' && html`<button class="pri" data-ok="${r.id}">Accept</button> <button class="bad" data-no="${r.id}">Reject</button>`}</td></tr>`))}`);
  act('[data-ok]', async b => { if (!confirm('Have you counted the goods? Accept this return?')) return; await api('/admin/returns/' + b.dataset.ok, { accept: true }); await render(); });
  act('[data-no]', async b => { if (!confirm('Reject? Stock goes back into the vehicle count.')) return; await api('/admin/returns/' + b.dataset.no, { accept: false }); await render(); });
  act('[data-new]', () => {
    const full = vehicleList.filter(v => v.stock.length);
    if (!full.length) return toast('No vehicle has stock');
    form('Vehicle to choose', select('Vehicle', 'v', full.map(v => [v.id, v.name])), null);
    const next = document.createElement('button'); next.type = 'button'; next.className = 'pri'; next.textContent = 'Next'; $('#dlg .row').append(next);
    next.onclick = () => {
      const v = full.find(x => x.id == $('#dlg select').value); $('#dlg').close();
      form('Return from ' + v.name, html`${select('Type', 'kind', [['good', 'Good stock, back to warehouse'], ['damaged', 'Damaged']])}${field('Note', 'note')}${qtyRows(v.stock, s => `in vehicle ${s.qty} ${s.unit}`)}`,
        (x, f) => api('/admin/returns', { ...x, vehicle_id: v.id, items: readQty(f) }));
    };
  });
}

const visitCard = (x, admin) => html`<div class="card"><div class="row"><b>${x.shop}</b><span>${x.void ? html`<span class="tag red">cancelled</span>` : x.open_diff ? html`<span class="tag red">${x.open_diff < 0 ? 'Short ' : 'Extra '}${rs(Math.abs(x.open_diff))}</span>` : ''} <b>${rs(x.bill)}</b></span></div>
  <div class="mut">${x.at.slice(5, 16)} · ${x.area} ${admin && html`· ${x.driver} · ${x.vehicle}`}</div>
  <div>${itemText(x.items) || 'No sale'}</div>
  <div class="mut">Cash ${rs(x.cash)} · UPI ${rs(x.upi)} ${x.upi_ref} · Credit ${rs(x.credit)}${x.old_cash + x.old_upi ? ` · Old balance received: cash ${rs(x.old_cash)}, UPI ${rs(x.old_upi)}` : ''}</div>
  ${x.remark && html`<div>“${x.remark}”</div>`}${x.void && html`<div class="mut">Cancelled: ${x.void}</div>`}${audio(x.audio)}
  <div class="row"><span>${link(x.photo, 'Shop photo')} · ${map(x)}</span>${admin && !x.void && html`<button class="bad" data-void="${x.id}">Cancel sale</button>`}</div></div>`;

async function sales() {
  const list = await api(`/admin/visits?from=${FROM}&to=${TO}`);
  page(html`<div class="row"><h1>Sales & visits</h1><button data-csv>Download Excel (CSV)</button></div>${dates()}
  ${list.length ? list.map(x => visitCard(x, true)) : html`<div class="card mut">No visits in these dates</div>`}`);
  wireDates();
  act('[data-csv]', async () => {
    const { csv } = await api(`/admin/sales.csv?from=${FROM}&to=${TO}`), link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' })); link.download = `sales ${FROM} to ${TO}.csv`; link.click();
  });
  act('[data-void]', b => form('Cancel this sale', html`<p class="mut">Stock goes back to the vehicle and the money is removed from the accounts.</p>${field('Reason', 'reason', 'required')}`, v => api(`/admin/visits/${b.dataset.void}/cancel`, v), null, 'Cancel sale'));
}

const ACTIONS = { shop_due: 'Shop still has to pay (add to shop balance)', driver_pays: 'Driver has to pay (add to driver cash in hand)', write_off: 'Accept the loss', shop_advance: 'Keep extra as shop advance', close: 'Close (entry mistake or explained)' };
async function moneyView() {
  const [list, cash] = await Promise.all([api('/admin/mismatches'), api('/admin/cash')]);
  page(html`<h1>Cash with drivers</h1>
  ${table(['Driver', '#Cash to hand over', ''], cash.drivers.map(d => html`<tr><td>${d.name}</td><td class="n"><b>${rs(d.cashInHand)}</b></td><td><button class="pri" data-take="${d.id}">Receive cash</button></td></tr>`))}
  <h2>Mismatches</h2>
  ${list.length ? list.map(m => html`<div class="card"><div class="row"><b>${m.driver} · ${m.type === 'sale' ? m.shop : 'Cash handover'}</b><span class="tag ${m.status === 'open' ? 'red' : 'green'}">${m.diff < 0 ? 'Short ' : 'Extra '}${rs(Math.abs(m.diff))}</span></div>
    <div class="mut">${m.at.slice(5, 16)} · ${m.type === 'sale' ? `Bill ${rs(m.bill)}, cash ${rs(m.cash)}, UPI ${rs(m.upi)}, credit ${rs(m.credit)}` : `Should give ${rs(m.expected)}, gave ${rs(m.received)}`}</div>
    ${m.remark && html`<div>Driver remark: ${m.remark}</div>`}
    ${m.status === 'open' ? html`<button class="pri" data-fix="${m.id}">Settle</button>` : html`<div class="mut">Settled: ${ACTIONS[m.action] || m.action}. ${m.note}</div>`}</div>`) : html`<div class="card mut">No mismatches</div>`}
  <h2>Cash received</h2>
  ${table(['When', 'Driver', '#Should give', '#Received', 'Note'], cash.handovers.map(h => html`<tr><td>${h.at.slice(5, 16)}</td><td>${h.driver}</td><td class="n">${rs(h.expected)}</td><td class="n">${rs(h.received)}</td><td>${h.note}</td></tr>`))}`);
  act('[data-take]', b => {
    const d = cash.drivers.find(x => x.id == b.dataset.take);
    form('Receive cash from ' + d.name, html`<div class="total">Should give ${rs(d.cashInHand)}</div>${field('Cash you counted (₹)', 'received', 'type="number" min="0" step="0.01" required')}${field('Note', 'note')}`,
      v => api('/admin/cash', { ...v, driver_id: d.id, seen: d.cashInHand / 100 }));
  });
  act('[data-fix]', b => {
    const m = list.find(x => x.id == b.dataset.fix);
    const opts = m.diff < 0 ? (m.type === 'sale' ? ['shop_due', 'driver_pays', 'write_off'] : ['driver_pays', 'write_off']) : (m.type === 'sale' ? ['shop_advance', 'close'] : ['close']);
    form(`${m.diff < 0 ? 'Short' : 'Extra'} ${rs(Math.abs(m.diff))}`, html`<p class="mut">Talk to ${m.driver}, then record the result.</p>${select('How to settle', 'action', opts.map(o => [o, ACTIONS[o]]))}${field('What did the driver say?', 'note', 'required')}`,
      v => api('/admin/mismatches/' + m.id, v));
  });
}

async function shopsView() {
  const list = await api('/admin/shops');
  page(html`<div class="row"><h1>Shops / customers</h1><button class="pri" data-new>+ Shop</button></div>
  ${table(['Shop', 'Area', 'Phone', '#Balance to pay', 'Last visit', ''], list.map(s => html`<tr><td><div class="row" style="justify-content:flex-start">${thumb(s.photo)}${s.name}</div></td><td>${s.area} ${map(s)}</td><td>${s.phone}</td><td class="n">${rs(s.due)}</td><td>${s.last_visit?.slice(0, 10) || '-'}</td><td><button data-edit="${s.id}">Edit</button></td></tr>`))}`);
  const edit = s => form(s.id ? 'Edit shop' : 'New shop', html`${field('Shop name', 'name', 'required', s.name)}${field('Phone', 'phone', 'inputmode="tel"', s.phone)}${field('Area', 'area', '', s.area)}${field('Old balance before using this app (₹)', 'opening', 'type="number" min="0" step="0.01"', (s.opening || 0) / 100)}`,
    v => api('/admin/shops' + (s.id ? '/' + s.id : ''), v));
  act('[data-new]', () => edit({}));
  act('[data-edit]', b => edit(list.find(s => s.id == b.dataset.edit)));
}

async function drivers() {
  const list = await api('/admin/drivers');
  page(html`<div class="row"><h1>Drivers cum sales</h1><button class="pri" data-new>+ Driver login</button></div>
  ${list.length ? list.map(d => html`<div class="card"><div class="row"><b>${d.name}</b>${statusTag(d.status)}</div>
    <div class="mut">Login ID: ${d.login} · ${d.phone} · ${d.vehicle || 'No vehicle'}</div>
    ${d.status === 'new' && html`<div class="mut">Waiting for the driver to upload Aadhaar and licence</div>`}
    <div>${link(d.aadhaar, 'View Aadhaar')} ${link(d.licence, 'View licence')}</div>
    <div class="row" style="justify-content:flex-start;margin-top:8px">
    ${d.status === 'pending' && html`<button class="pri" data-ok="${d.id}">Approve</button><button class="bad" data-no="${d.id}">Reject</button>`}
    <button data-edit="${d.id}">Edit</button><button data-pw="${d.id}">New password</button>
    ${d.status === 'blocked' ? html`<button data-unblock="${d.id}">Unblock</button>` : html`<button class="bad" data-block="${d.id}">Block</button>`}</div></div>`) : html`<div class="card mut">Create a login for each driver.</div>`}`);
  const send = async (id, action, extra) => { await api('/admin/drivers/' + id, { action, ...extra }); await render(); };
  act('[data-new]', () => form('New driver login', html`${field('Full name', 'name', 'required')}${field('Phone', 'phone', 'inputmode="tel"')}${field('Login ID', 'login', 'required autocapitalize="none" autocomplete="off"')}${field('Password (6 or more)', 'password', 'required minlength="6" autocomplete="off"')}`, v => api('/admin/drivers', v)));
  act('[data-ok]', b => confirm('Did you check the Aadhaar and licence (name, photo, expiry date)?') && send(b.dataset.ok, 'approve'));
  act('[data-no]', b => form('Reject documents', field('Reason shown to driver', 'note', 'required'), v => api('/admin/drivers/' + b.dataset.no, { action: 'reject', ...v }), null, 'Reject'));
  act('[data-edit]', b => { const d = list.find(x => x.id == b.dataset.edit); form('Edit driver', html`${field('Name', 'name', 'required', d.name)}${field('Phone', 'phone', '', d.phone)}`, v => api('/admin/drivers/' + d.id, { action: 'update', ...v })); });
  act('[data-pw]', b => form('New password', field('Password (6 or more)', 'password', 'required minlength="6" autocomplete="off"'), v => api('/admin/drivers/' + b.dataset.pw, { action: 'password', ...v })));
  act('[data-block]', b => confirm('Block this driver? They are logged out and removed from the vehicle.') && send(b.dataset.block, 'block'));
  act('[data-unblock]', b => send(b.dataset.unblock, 'unblock'));
}

async function perf() {
  const list = await api(`/admin/performance?from=${FROM}&to=${TO}`);
  page(html`<h1>Driver performance</h1>${dates()}
  ${table(['Driver', '#Days', '#Visits', '#Shops', '#Visits with sale', '#Sales', '#Cash', '#UPI', '#Credit', '#Mismatches', '#Short'], list.map(d => html`<tr><td>${d.name}</td><td class="n">${d.days}</td><td class="n">${d.visits}</td><td class="n">${d.shops}</td><td class="n">${d.sales}</td><td class="n"><b>${rs(d.bill)}</b></td><td class="n">${rs(d.cash)}</td><td class="n">${rs(d.upi)}</td><td class="n">${rs(d.credit)}</td><td class="n">${d.mismatches}</td><td class="n">${rs(d.short)}</td></tr>`))}`);
  wireDates();
}
