// Driver cum sales screens
const DTABS = [['sell', 'Shop visit'], ['load', 'My stock'], ['today', 'Today']];

async function driverView() {
  if (ME.status !== 'approved') return onboarding();
  if (!DTABS.some(t => t[0] === TAB)) TAB = 'sell';
  const d = await api('/driver/home');
  const loads = d.loads.map(l => html`<div class="card" style="border-color:var(--brand)"><b>New loading to confirm</b><p class="mut">Count the goods in your vehicle first.</p>
    ${l.items.map(i => html`<div class="row"><span>${i.name}</span><b>${i.qty} ${i.unit}</b></div>`)}<div class="mut">${l.note}</div>
    <div class="row" style="margin-top:10px"><button class="bad" data-wrong="${l.id}">Count is wrong</button><button class="pri" data-confirm="${l.id}">Count is correct</button></div></div>`);
  let body;
  if (!d.vehicle) body = html`<div class="card">No vehicle is assigned to you yet. Please ask admin.</div>`;
  else if (TAB === 'sell') body = html`${loads}<button class="pri wide" data-visit>+ New shop visit</button>
    <h2>Visited today: ${d.visits.filter(v => !v.void).length}</h2>${d.visits.map(x => visitCard(x, false))}`;
  else if (TAB === 'load') body = html`${loads}<h1>${d.vehicle.name} stock</h1><div class="card">${d.stock.length ? d.stock.map(s => html`<div class="qty">${thumb(s.image)}<div>${s.name}</div><b>${s.qty} ${s.unit}</b></div>`) : 'No stock in vehicle'}</div>
    ${d.stock.length > 0 && html`<button class="pri wide" data-return>Return stock to warehouse</button>`}
    <h2>My returns</h2>${d.returns.map(r => html`<div class="card"><div class="row"><span>${itemText(r.items)}</span>${statusTag(r.status)}</div><div class="mut">${r.at.slice(5, 16)} · ${r.kind} ${r.note}</div></div>`)}`;
  else {
    const ok = d.visits.filter(v => !v.void), add = k => ok.reduce((s, v) => s + v[k], 0);
    body = html`<h1>Today</h1><div class="grid">${stat('Cash to hand over', rs(d.cashInHand))}${stat('Sales', rs(add('bill')))}${stat('Cash', rs(add('cash') + add('old_cash')))}${stat('UPI', rs(add('upi') + add('old_upi')))}${stat('Credit given', rs(add('credit')))}${stat('Visits', ok.length)}</div>`;
  }
  shell(DTABS, body);
  const main = $('main');
  on(main, '[data-confirm]', async b => { if (!confirm('Confirm: the count in your vehicle is correct?')) return; await api('/driver/loads/' + b.dataset.confirm, { accept: true }); await render(); });
  on(main, '[data-wrong]', b => form('Count is wrong', field('What is wrong? (admin will load again)', 'reason', 'required'), v => api('/driver/loads/' + b.dataset.wrong, { accept: false, ...v }), null, 'Send to admin'));
  on(main, '[data-visit]', () => visitForm(d));
  on(main, '[data-return]', () => {
    let sound;
    form('Return stock', html`${select('Type', 'kind', [['good', 'Good stock'], ['damaged', 'Damaged']])}${qtyRows(d.stock, s => `you have ${s.qty} ${s.unit}`)}${field('Remark', 'note')}${audioBox()}`,
      (v, f) => api('/driver/returns', { ...v, items: readQty(f), audio: sound() }), f => sound = wireAudio(f), 'Send return');
  });
}

function onboarding() {
  if (ME.status === 'pending') {
    shell([], html`<div class="card"><h1>Waiting for approval</h1><p>Admin is checking your Aadhaar and licence.</p><button class="pri" data-check>Check again</button></div>`);
    return on($('main'), '[data-check]', () => refresh(true));
  }
  shell([], html`<form class="card" data-docs><h1>Upload your documents</h1>
    ${ME.note && html`<div class="total red">Admin rejected: ${ME.note}</div>`}
    <label>Aadhaar card photo (hide the first 8 digits)<input type="file" accept="image/*" data-a required></label>
    <label>Driving licence photo<input type="file" accept="image/*" data-l required></label>
    <label><input type="checkbox" data-c required>I agree that the company may store these to verify me.</label>
    <button class="pri wide">Send for approval</button></form>`);
  $('[data-docs]').onsubmit = async e => {
    e.preventDefault();
    const f = e.target, btn = $('button', f); btn.disabled = true;
    try {
      await api('/driver/documents', { aadhaar: await photo($('[data-a]', f).files[0]), licence: await photo($('[data-l]', f).files[0]), consent: $('[data-c]', f).checked });
      await render();
    } catch (err) { toast(err.message); btn.disabled = false; }
  };
}

const here = () => new Promise((ok, no) => navigator.geolocation
  ? navigator.geolocation.getCurrentPosition(p => ok(p.coords), () => no(new Error('Allow location and turn on GPS')), { enableHighAccuracy: true, timeout: 20000 })
  : no(new Error('This phone has no location support')));
const metres = (a, b) => Math.hypot(a.latitude - b.lat, (a.longitude - b.lng) * Math.cos(b.lat * Math.PI / 180)) * 111320;

function visitForm(d) {
  // One id per visit: pressing Save again on a weak network never creates a second sale
  const uid = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  let pos = null, sound;
  const num = (label, name) => field(label, name, 'type="number" inputmode="decimal" min="0" step="0.01" placeholder="0"');
  const f = form('New shop visit', html`
    <div class="total" data-gps>Getting location…</div><button type="button" data-again hidden>Try location again</button>
    ${select('Shop', 'shop_id', [['', 'Choose shop'], ['new', '+ New shop'], ...d.shops.map(s => [s.id, `${s.name} ${s.area ? '- ' + s.area : ''}`])])}
    <div data-newshop hidden>${field('Shop name', 'sname')}${field('Shop phone', 'sphone', 'inputmode="tel"')}${field('Area', 'sarea')}</div>
    <div class="total" data-due hidden></div>
    <label>Photo of the shop visit (required)<input type="file" accept="image/*" capture="environment" data-photo></label>
    <h2>Sale</h2>${d.stock.length ? qtyRows(d.stock, s => `${s.price ? rs(s.price) : 'No price set'} · you have ${s.qty}`) : html`<p class="mut">No stock in vehicle</p>`}
    <div class="total" data-bill>Bill ₹0</div>
    <h2>Money for this bill</h2>${num('Cash ₹', 'cash')}${num('UPI ₹', 'upi')}${field('UPI reference (last 4 digits)', 'upi_ref', 'inputmode="numeric"')}${num('Credit (shop will pay later) ₹', 'credit')}
    <div class="total" data-match>Enter the sale and money</div>
    <details><summary>Shop paid an old balance</summary>${num('Old balance by cash ₹', 'old_cash')}${num('Old balance by UPI ₹', 'old_upi')}</details>
    <label>Remark<textarea name="remark" rows="2"></textarea></label>${audioBox()}`,
    async (v, f) => {
      if (!pos) throw new Error('Location is not ready yet');
      if (!v.shop_id) throw new Error('Choose a shop');
      const file = $('[data-photo]', f).files[0];
      if (!file) throw new Error('Take a photo of the shop visit');
      const diff = total(f);
      if (diff && !confirm(`Money is ${diff < 0 ? 'SHORT' : 'EXTRA'} by ${rs(Math.abs(diff))}. Admin will be told. Save anyway?`)) throw new Error('Not saved. Correct the amounts.');
      await api('/driver/visits', { ...v, uid, items: readQty(f), lat: pos.latitude, lng: pos.longitude, photo: await photo(file), audio: sound(),
        new_shop: v.shop_id === 'new' ? { name: v.sname, phone: v.sphone, area: v.sarea } : null });
    }, f => sound = wireAudio(f), 'Save visit');

  const bill = f => $$('[data-pid]', f).reduce((s, i) => s + Number(i.value || 0) * Number(i.dataset.price), 0);
  function total(f) {
    const b = bill(f), paid = ['cash', 'upi', 'credit'].reduce((s, n) => s + Math.round(Number(f.elements[n].value || 0) * 100), 0), diff = paid - b;
    $('[data-bill]', f).textContent = 'Bill ' + rs(b);
    const m = $('[data-match]', f);
    m.className = 'total ' + (diff ? 'red' : b ? 'green' : '');
    m.textContent = diff ? `${diff < 0 ? 'Short' : 'Extra'} ${rs(Math.abs(diff))}` : b ? 'Money matches the bill' : 'Enter the sale and money';
    return diff;
  }
  f.addEventListener('input', () => total(f));
  f.elements.shop_id.onchange = () => {
    const s = d.shops.find(x => x.id == f.elements.shop_id.value), due = $('[data-due]', f);
    $('[data-newshop]', f).hidden = f.elements.shop_id.value !== 'new';
    due.hidden = !s;
    if (s) due.textContent = `Old balance ${rs(s.due)}` + (pos && s.lat != null ? ` · you are ${Math.round(metres(pos, s))} m from the saved location` : '');
  };
  const locate = async () => {
    const box = $('[data-gps]', f), again = $('[data-again]', f);
    again.hidden = true; box.className = 'total'; box.textContent = 'Getting location…';
    try { pos = await here(); box.className = 'total green'; box.textContent = `Location captured (within ${Math.round(pos.accuracy)} m)`; }
    catch (e) { box.className = 'total red'; box.textContent = e.message; again.hidden = false; }
  };
  $('[data-again]', f).onclick = locate;
  locate();
}
