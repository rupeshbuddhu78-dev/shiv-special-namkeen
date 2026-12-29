const $ = (s) => document.querySelector(s);
const view = $('#view');
const modal = $('#modal');
const base = ['localhost', '127.0.0.1'].includes(location.hostname)
  ? '/api'
  : 'https://api.shivspecial.in/api';

let token = localStorage.getItem('shiv_token');
let me = null;
let section = 'queue';
let stageFilter = 'packing_assigned';
let searchText = '';
let timer;
const orderCache = new Map();

const esc = (x) =>
  String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const id = (x) => (typeof x === 'object' ? x?.id || x?._id : x);
const money = (n) => '₹' + (Number(n || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const amount = (n) => (n ? money(n) : '<small class="muted">Rate pending</small>');
const istToday = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
let bill = { from: istToday().slice(0, 8) + '01', to: istToday() };
const date = (d) =>
  d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) : '—';
const picture = (url) =>
  `<img class="thumb" alt="" loading="lazy" src="${String(url || '').startsWith('https://res.cloudinary.com/') ? esc(url) : '/brand-logo-small.webp'}">`;

function statusBadge(s) {
  const label = s === 'packing_assigned' ? 'Pending Packing' : s === 'packed' ? 'Packed (Ready)' : String(s || '').replace(/_/g, ' ');
  const cls = s === 'packing_assigned' ? 'wait' : ['packed', 'assigned', 'dispatched', 'delivered'].includes(s) ? 'good' : s === 'cancelled' ? 'bad' : '';
  return `<span class="pill ${cls}">${esc(label)}</span>`;
}

function notice(msg) {
  clearTimeout(timer);
  $('#toast').textContent = msg;
  $('#toast').hidden = false;
  timer = setTimeout(() => { $('#toast').hidden = true; }, 4000);
}

function logoutLocal() {
  localStorage.removeItem('shiv_token');
  localStorage.removeItem('shiv_user');
  token = null;
  me = null;
  $('#shell').hidden = true;
  $('#gate').hidden = false;
}

async function api(path, method = 'GET', body) {
  const headers = token ? { Authorization: 'Bearer ' + token } : {};
  if (body) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch(base + path, { method, headers, body, cache: 'no-store' });
  if (res.status === 401 && token) {
    logoutLocal();
    throw Error('Session expired. Please sign in again.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null) throw Error(data?.error || 'Request failed');
  return data;
}

const navItems = [
  ['queue', 'Packing Queue'],
  ['packed', 'Packed History'],
  ['bill', 'My Bill'],
  ['inbox', 'Notifications'],
  ['profile', 'Farmhouse Profile'],
];

function renderNav() {
  $('#side-nav').innerHTML =
    '<small>FARMHOUSE WORKSPACE</small>' +
    navItems.map(([k, t]) => `<a href="#${k}" class="${section === k ? 'active' : ''}">${esc(t)}</a>`).join('');
}

async function refreshBell() {
  try {
    const r = await api('/notifications/unread-count');
    $('#bell').innerHTML = '🔔' + (r.unreadCount ? `<b>${Number(r.unreadCount)}</b>` : '');
  } catch {}
}

function renderOrderCard(o) {
  orderCache.set(id(o), o);
  const items = o.items || [];
  const isPending = o.status === 'packing_assigned';
  return `<article class="order-item">
    <div class="between">
      <div>
        <h3>${esc(o.orderNo)}</h3>
        <small class="muted">Assigned: ${date(o.packingAssignedAt || o.createdAt)} · Buyer: ${esc(o.retailer?.name || 'Customer')} (${esc(o.retailer?.area || o.retailer?.city || 'Samastipur')})</small>
      </div>
      ${statusBadge(o.status)}
    </div>
    ${o.packingNote ? `<div class="note-banner">Admin Packing Instructions: ${esc(o.packingNote)}</div>` : ''}
    <div class="stack" style="gap:8px">
      ${items.map((it) => `<div class="item-row">${picture(it.imageUrl || it.product?.imageUrl)}<div style="flex:1"><b>${esc(it.name)}</b><div class="muted">${esc(it.packaging)}${it.product?.category ? ` · ${esc(it.product.category)}` : ''}</div></div><div class="line-money"><b>× ${Number(it.quantity)}</b><span>${amount(it.supplierAmountPaise)}</span></div></div>`).join('')}
    </div>
    <div class="order-money"><span>Your amount</span><strong>${o.missingRateItems ? `${money(o.supplierTotalPaise)} + rate pending` : money(o.supplierTotalPaise)}</strong></div>
    <div class="between">
      <small class="muted">${items.length} item${items.length === 1 ? '' : 's'} · Total packs: ${items.reduce((s, x) => s + Number(x.quantity || 0), 0)}</small>
      <div class="actions">
        <button type="button" data-a="openOrder" data-key="${esc(id(o))}">Details</button>
        ${isPending ? `<button type="button" class="primary" data-a="markPackedQuick" data-key="${esc(id(o))}">Mark Packed ✓</button>` : ''}
      </div>
    </div>
  </article>`;
}

async function renderQueue(forcedStage) {
  if (forcedStage) stageFilter = forcedStage;
  const q = new URLSearchParams();
  if (stageFilter && stageFilter !== 'all') q.set('stage', stageFilter);
  if (searchText) q.set('search', searchText);
  const [summary, list] = await Promise.all([
    api('/orders/summary'),
    api('/orders' + (q.toString() ? '?' + q.toString() : '')),
  ]);
  const rows = Array.isArray(list) ? list : list.items || list.orders || [];
  const cats = (me.categories || []).map((c) => `<span class="chip">${esc(c)}</span>`).join('');
  return `<section class="panel stack">
    <div class="between">
      <div>
        <h2>Welcome, ${esc(me.name)}${me.factoryName ? ` · ${esc(me.factoryName)}` : ''}</h2>
        <p class="muted">${esc(me.address || '')}</p>
      </div>
      <div class="chip-row">${cats || '<span class="chip">All Categories</span>'}</div>
    </div>
  </section>
  <div class="metrics">
    <div class="metric"><small>Pending Packing</small><strong>${Number(summary.pendingPackingCount || 0)}</strong></div>
    <div class="metric"><small>Packed (Ready for Admin)</small><strong>${Number(summary.packedCount || 0)}</strong></div>
    <div class="metric"><small>Dispatched / Delivered</small><strong>${Number(summary.completedCount || 0)}</strong></div>
    <div class="metric"><small>Total Assigned Orders</small><strong>${Number(summary.totalCount || 0)}</strong></div>
  </div>
  <section class="panel stack">
    <div class="between">
      <div class="row">
        <button type="button" class="${stageFilter === 'packing_assigned' ? 'primary' : ''}" data-a="filterStage" data-key="packing_assigned">Pending Packing</button>
        <button type="button" class="${stageFilter === 'packed' ? 'primary' : ''}" data-a="filterStage" data-key="packed">Packed</button>
        <button type="button" class="${stageFilter === 'all' ? 'primary' : ''}" data-a="filterStage" data-key="all">All Assigned</button>
      </div>
      <input id="order-search" type="search" placeholder="Search order # or item…" value="${esc(searchText)}" style="max-width:260px" />
    </div>
    <div class="order-grid">${rows.length ? rows.map(renderOrderCard).join('') : '<div class="empty">No orders in this list right now. When Admin dispatches an order for packing, it will appear here immediately.</div>'}</div>
  </section>`;
}

async function renderBill() {
  const d = await api('/supplier/report?' + new URLSearchParams(bill));
  const t = d.totals;
  const s = d.suppliers[0];
  const rows = (list, cells) => list.map((r) => `<tr>${cells(r).map((c) => `<td>${c}</td>`).join('')}</tr>`).join('');
  return `<section class="panel stack">
    <form id="bill-form" class="row"><label>From<input type="date" name="from" value="${esc(bill.from)}" required /></label><label>To<input type="date" name="to" value="${esc(bill.to)}" required /></label><button class="primary">Show</button></form>
  </section>
  <div class="metrics">
    <div class="metric"><small>Total amount</small><strong>${money(t.amountPaise)}</strong></div>
    <div class="metric"><small>Orders</small><strong>${Number(t.orders)}</strong></div>
    <div class="metric"><small>Packs</small><strong>${Number(t.packs)}</strong></div>
  </div>
  ${t.missingRateLines ? `<div class="note-banner">${Number(t.missingRateLines)} item lines are waiting for a rate from Admin and are not in this total.</div>` : ''}
  ${d.truncated ? '<div class="note-banner">Only the latest 5,000 orders are included. Choose a shorter period.</div>' : ''}
  <section class="panel stack"><h2>Item-wise total</h2>${s ? `<div class="scroll"><table><thead><tr><th>Item</th><th>Pack</th><th>Qty</th><th>Amount</th></tr></thead><tbody>${rows(s.items, (i) => [`<b>${esc(i.name)}</b>`, esc(i.packaging), Number(i.packs), amount(i.amountPaise)])}</tbody></table></div>` : '<div class="empty">No orders in this period.</div>'}</section>
  ${s ? `<section class="panel stack"><h2>Order-wise total</h2><div class="scroll"><table><thead><tr><th>Order</th><th>Status</th><th>Packs</th><th>Amount</th></tr></thead><tbody>${rows(s.orderRows, (o) => [`<b>${esc(o.orderNo)}</b><br><small class="muted">${date(o.assignedAt)}</small>`, statusBadge(o.status), Number(o.packs), amount(o.amountPaise)])}</tbody></table></div></section>` : ''}
  <p class="muted">Cancelled orders are not counted.</p>`;
}

async function renderInbox() {
  const d = await api('/notifications?limit=30');
  const items = d.items || [];
  return `<section class="panel stack">
    <div class="between"><h2>Notifications · ${Number(d.unreadCount || 0)} unread</h2><button type="button" data-a="readAll">Mark all read</button></div>
    ${items.length ? items.map((n) => `<article class="line"><div class="between"><b>${esc(n.title)}</b>${n.readAt ? '' : `<button type="button" data-a="readNotif" data-key="${esc(id(n))}">Mark read</button>`}</div><p class="muted">${esc(n.body)}</p><small class="muted">${date(n.createdAt)}</small></article>`).join('') : '<div class="empty">No notifications yet.</div>'}
  </section>`;
}

async function renderProfile() {
  return `<section class="panel stack">
    <h2>Supplier / Farmhouse Profile</h2>
    <p class="muted">Account created and managed by Shiv Special Admin.</p>
    <div class="stack" style="gap:10px;margin-top:6px">
      <div><small class="muted">Supplier Name</small><br /><b>${esc(me.name)}</b></div>
      ${me.factoryName ? `<div><small class="muted">Factory / Farmhouse Name</small><br /><b>${esc(me.factoryName)}</b></div>` : ''}
      <div><small class="muted">Phone Number</small><br /><b>${esc(me.phone)}</b></div>
      <div><small class="muted">Address</small><br /><b>${esc(me.address || '—')}</b></div>
      <div><small class="muted">Supplied Categories</small><div class="chip-row" style="margin-top:6px">${(me.categories || []).length ? me.categories.map((c) => `<span class="chip">${esc(c)}</span>`).join('') : '<span class="muted">Not tagged to specific categories</span>'}</div></div>
    </div>
  </section>`;
}

async function render() {
  document.body.classList.remove('open');
  const hash = location.hash.slice(1);
  section = navItems.some(([k]) => k === hash) ? hash : 'queue';
  renderNav();
  $('h1').textContent = navItems.find(([k]) => k === section)?.[1] || 'Packing Queue';
  view.innerHTML = '<div class="empty">Loading…</div>';
  try {
    if (section === 'packed') view.innerHTML = await renderQueue('packed');
    else if (section === 'bill') view.innerHTML = await renderBill();
    else if (section === 'inbox') view.innerHTML = await renderInbox();
    else if (section === 'profile') view.innerHTML = await renderProfile();
    else view.innerHTML = await renderQueue();
    const searchEl = $('#order-search');
    if (searchEl) {
      searchEl.onchange = () => {
        searchText = searchEl.value.trim();
        render();
      };
    }
  } catch (e) {
    view.innerHTML = `<div class="panel"><p class="err">${esc(e.message)}</p><button data-a="reload">Retry</button></div>`;
  }
  refreshBell();
}

function openOrderModal(orderId) {
  const o = orderCache.get(orderId);
  if (!o) return;
  const isPending = o.status === 'packing_assigned';
  modal.innerHTML = `<div class="stack">
    <div class="between"><h2>Order ${esc(o.orderNo)}</h2><button type="button" data-a="closeModal">Close</button></div>
    <div class="between">
      <div><b>${esc(o.retailer?.name || 'Buyer')}</b> · ${esc(o.retailer?.role || '')}</div>
      ${statusBadge(o.status)}
    </div>
    ${o.packingNote ? `<div class="note-banner">Admin Packing Instructions: ${esc(o.packingNote)}</div>` : ''}
    <div class="stack" style="gap:8px">
      <h3>Items to Pack</h3>
      ${(o.items || []).map((it) => `<div class="item-row">${picture(it.imageUrl || it.product?.imageUrl)}<div style="flex:1"><b>${esc(it.name)}</b><div class="muted">${esc(it.packaging)}${it.product?.category ? ` · ${esc(it.product.category)}` : ''}</div></div><div class="line-money"><b>Qty ${Number(it.quantity)}</b><span>${it.supplierRatePaise ? `${money(it.supplierRatePaise)} each · ` : ''}${amount(it.supplierAmountPaise)}</span></div></div>`).join('')}
      <div class="order-money"><span>Your amount</span><strong>${o.missingRateItems ? `${money(o.supplierTotalPaise)} + rate pending` : money(o.supplierTotalPaise)}</strong></div>
    </div>
    ${o.supplierPackedAt ? `<small class="muted">Marked packed on ${date(o.supplierPackedAt)}</small>` : ''}
    ${isPending ? `<form id="pack-confirm-form" class="stack" data-order="${esc(id(o))}"><label>Packing note for Admin (optional)<input name="note" maxlength="300" placeholder="e.g. Packed & sealed in 2 boxes, ready for pickup" /></label><button class="primary full" type="submit">Mark Order Packed &amp; Notify Admin ✓</button></form>` : ''}
  </div>`;
  if (!modal.open) modal.showModal();
}

const actions = {
  menu: () => document.body.classList.toggle('open'),
  reload: () => render(),
  closeModal: () => modal.close(),
  filterStage: (k) => {
    stageFilter = k;
    render();
  },
  openOrder: (k) => openOrderModal(k),
  markPackedQuick: (k) => openOrderModal(k),
  readNotif: async (k) => {
    await api(`/notifications/${k}/read`, 'PATCH');
    render();
  },
  readAll: async () => {
    await api('/notifications/read-all', 'POST');
    notice('All notifications marked read');
    render();
  },
  logout: async () => {
    if (!confirm('Sign out from Supplier Portal?')) return;
    try { await api('/auth/logout', 'POST'); } catch {}
    logoutLocal();
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-a]');
  if (!el) return;
  const fn = actions[el.dataset.a];
  if (fn) Promise.resolve(fn(el.dataset.key, el)).catch((err) => notice(err.message));
});

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (e.target.id === 'supplier-login-form') {
    const fd = Object.fromEntries(new FormData(e.target));
    $('#login-error').textContent = '';
    try {
      const d = await api('/auth/login', 'POST', { phone: fd.phone.trim(), password: fd.password });
      if (d.user?.role !== 'supplier') {
        $('#login-error').textContent = 'This portal is only for Supplier / Farmhouse accounts created by Admin.';
        return;
      }
      token = d.token;
      me = d.user;
      localStorage.setItem('shiv_token', token);
      localStorage.setItem('shiv_user', JSON.stringify(me));
      bootAuthenticated();
    } catch (err) {
      $('#login-error').textContent = err.message;
    }
    return;
  }
  if (e.target.id === 'bill-form') {
    const next = Object.fromEntries(new FormData(e.target));
    if (next.from > next.to) return notice('Check the dates');
    bill = next;
    return render();
  }
  if (e.target.id === 'pack-confirm-form') {
    const orderId = e.target.dataset.order;
    const note = new FormData(e.target).get('note')?.toString().trim() || '';
    const btn = e.submitter;
    if (btn) btn.disabled = true;
    try {
      await api(`/orders/${orderId}/supplier-packed`, 'PATCH', { note });
      modal.close();
      notice('Order marked packed! Admin has been notified.');
      await render();
    } catch (err) {
      notice(err.message);
      if (btn) btn.disabled = false;
    }
  }
});

function bootAuthenticated() {
  $('#me').textContent = (me.name || 'S')[0].toUpperCase();
  $('#me').title = me.name || 'Supplier';
  $('#gate').hidden = true;
  $('#shell').hidden = false;
  window.addEventListener('hashchange', render);
  render();
}

async function init() {
  if (!token) return;
  try {
    me = await api('/users/me');
    if (me.role !== 'supplier') {
      if (me.role === 'admin') return location.replace('/admin.html');
      return;
    }
    bootAuthenticated();
  } catch {
    logoutLocal();
  }
}

init();
