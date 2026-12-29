const $ = (s) => document.querySelector(s),
  view = $('#view'),
  modal = $('dialog'),
  base = ['localhost', '127.0.0.1'].includes(location.hostname)
    ? '/api'
    : 'https://api.shivspecial.in/api',
  token = localStorage.getItem('shiv_token');
let me,
  section,
  version = 0,
  timer,
  F = {};
const esc = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const id = (x) => (typeof x === 'object' ? x?.id || x?._id : x);
const money = (n) => '₹' + (Number(n || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 }),
  paise = (n) => Math.round(Number(n) * 100);
const date = (d) =>
  d
    ? new Date(d).toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Kolkata',
      })
    : '—';
const ist = (d = Date.now()) => new Date(+new Date(d) + 19800000).toISOString().slice(0, 16),
  today = () => ist().slice(0, 10);
const shift = (d, n) => new Date(Date.parse(d) + 86400000 * n).toISOString().slice(0, 10);
const pretty = (x) => esc(x || '—').replaceAll('_', ' ');
const badge = (x) =>
  `<span class="pill ${['approved', 'delivered', 'paid', 'refunded', 'active', 'payment_success', 'completed', 'available', 'packed'].includes(x) ? 'good' : ['cancelled', 'rejected', 'deleted', 'suspended', 'unavailable', 'failed', 'inactive'].includes(x) ? 'bad' : ['requested', 'confirmed', 'pending', 'refund_pending', 'packing_assigned'].includes(x) ? 'wait' : ''}">${x === 'packing_assigned' ? 'Packing Assigned' : pretty(x)}</span>`;
const paths = {
  home: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  orders: 'M4 7h16l1 14H3zM8 10V6a4 4 0 018 0v4',
  returns: 'M9 4L3 10l6 6M3 10h12a6 6 0 010 12h-4',
  products: 'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7 5l10 5',
  categories: 'M4 6h16M4 12h10M4 18h14M18 10l3 3-3 3',
  coupons: 'M3 4h18v5a3 3 0 000 6v5H3v-5a3 3 0 000-6zM14 5v3m0 3v2m0 3v3',
  suppliers: 'M3 21h18M4 21V9l6-4v4l6-4v16M9 21v-4h3v4M14 13h2M14 17h2',
  supplierBills: 'M5 2h14v20l-3-2-2 2-2-2-2 2-2-2-3 2zM9 7h6M9 11h6M9 15h4',
  approvals: 'M3 12l6 6L21 6',
  customers: 'M16 21v-2a7 7 0 00-14 0v2M13 6a4 4 0 11-8 0 4 4 0 018 0M17 3a4 4 0 010 7M18 13q4 1 4 8',
  sellers: 'M3 10l2-7h14l2 7H3zM5 10v11h14V10M9 21v-6h6v6',
  delivery:
    'M2 18V5h12v13M14 9h5l3 5v4h-2M8 18h8M4 18a2 2 0 104 0 2 2 0 10-4 0M16 18a2 2 0 104 0 2 2 0 10-4 0',
  finance: 'M3 6h18v14H3zM3 6l14-4v4M21 11h-7v5h7',
  payments: 'M2 5h20v14H2zM2 10h20M6 15h3',
  reports: 'M3 3v18h18M8 16v-4m5 4V6m5 10V9',
  seo: 'M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-4.35-4.35M8 11h6M11 8v6',
  settings: 'M3 7h9m4 0h5M3 17h3m4 0h11M12 7a2 2 0 104 0 2 2 0 10-4 0M6 17a2 2 0 104 0 2 2 0 10-4 0',
  inbox: 'M3 18h18l-2-4V9a7 7 0 00-14 0v5zM10 21h4',
};
const icon = (k) =>
  `<svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[k] || paths.home}"/></svg>`;
const pages = {
  home: ['Overview', overview],
  orders: ['Orders', orders],
  returns: ['Returns & refunds', refunds],
  products: ['Products', products],
  categories: ['Categories', categoriesPage],
  coupons: ['Coupons', coupons],
  suppliers: ['Suppliers / Farmhouse', suppliersPage],
  supplierBills: ['Supplier Bills & Profit', supplierBills],
  approvals: ['Approvals', approvals],
  customers: ['Customers', buyerReport],
  sellers: ['Sellers', buyerReport],
  delivery: ['Delivery Man', accounts],
  finance: ['Finance', finance],
  payments: ['Payments', payments],
  reports: ['Reports', reports],
  seo: ['Website SEO', seoPage],
  inbox: ['Notifications', inbox],
  settings: ['Settings', settings],
};
const btn = (a, t, key = '', cls = '') =>
  `<button type="button" class="${cls}" data-a="${a}" data-key="${esc(key)}">${esc(t)}</button>`;
const submit = (t = 'Save') => `<button class="primary">${esc(t)}</button>`;
const field = (name, label, value = '', type = 'text', attrs = '') =>
  `<label>${esc(label)}<input name="${name}" type="${type}" value="${esc(value)}" ${attrs}></label>`;
const cash = (name, label, n = 0) =>
  field(name, label + ' (₹)', n / 100, 'number', 'min="0" step=".01" required');
const check = (name, label, on) =>
  `<label class="row"><input name="${name}" type="checkbox" ${on ? 'checked' : ''}>${esc(label)}</label>`;
const select = (name, label, options, value) =>
  `<label>${esc(label)}<select name="${name}">${options
    .map((o) => {
      const [v, t] = Array.isArray(o) ? o : [o, o];
      return `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${pretty(t)}</option>`;
    })
    .join('')}</select></label>`;
const panel = (t, b, x = '') =>
  `<section class="panel stack"><div class="between"><h2>${esc(t)}</h2>${x}</div>${b}</section>`;
const table = (titles, rows) =>
  rows.length
    ? `<div class="scroll"><table><thead><tr>${titles
        .split('|')
        .map((t) => `<th>${t}</th>`)
        .join(
          '',
        )}</tr></thead><tbody>${rows.map((r) => '<tr>' + r.map((cell) => `<td>${cell}</td>`).join('') + '</tr>').join('')}</tbody></table></div>`
    : '<div class="empty">No matching records</div>';
const metrics = (items) =>
  `<div class="metrics">${items.map(([t, n, k, target]) => `<div class="metric">${target ? '<a class="metric-hit" href="#' + target + '" aria-label="' + esc(t) + '"></a>' : ''}<div class="between"><small>${t}</small>${icon(k || 'finance')}</div><strong>${esc(n)}</strong></div>`).join('')}</div>`;
function notice(t) {
  if (modal.open) {
    $('#feedback').textContent = t;
    $('#feedback').scrollIntoView();
    return;
  }
  clearTimeout(timer);
  $('#toast').textContent = t;
  $('#toast').hidden = false;
  timer = setTimeout(() => ($('#toast').hidden = true), 4000);
}
function dialog(title, body) {
  modal.innerHTML = `<div class="between"><h2>${esc(title)}</h2>${btn('close', 'Close')}</div>${body}<p id="feedback" role="alert"></p>`;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
function end() {
  if (localStorage.getItem('shiv_token') === token) {
    localStorage.removeItem('shiv_token');
    localStorage.removeItem('shiv_user');
  }
  location.replace('/#login');
}
async function api(path, method = 'GET', body, download = false) {
  if (!token || token !== localStorage.getItem('shiv_token')) {
    end();
    throw Error('Sign in again');
  }
  const headers = { Authorization: 'Bearer ' + token };
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch(base + path, {
    headers,
    method,
    body,
    cache: 'no-store',
    signal: AbortSignal.timeout(45000),
  });
  if (res.status === 401) {
    end();
    throw Error('Session expired');
  }
  if (download && res.ok) return res.blob();
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null) throw Error(data?.error || 'Request failed. Refresh before retrying.');
  return data;
}
const query = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null));
const A = {
  menu: () => document.body.classList.toggle('open'),
  close: () => modal.close(),
  reload: () => render(),
  logout: () =>
    dialog(
      'Sign out',
      btn('local', 'This browser') + btn('allLogout', 'All devices including app', '', 'danger'),
    ),
  local: end,
  allLogout: async () => {
    await api('/auth/logout', 'POST');
    end();
  },
  print: () => window.print(),
};
async function run(el, fn) {
  if (el?.disabled) return;
  if (el) el.disabled = true;
  try {
    await fn();
  } catch (e) {
    notice(e.message);
  } finally {
    if (el) el.disabled = false;
  }
}
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-a]');
  if (el && A[el.dataset.a]) run(el, () => A[el.dataset.a](el.dataset.key, el));
});
document.addEventListener('submit', (e) => {
  e.preventDefault();
  if (A[e.target.id]) run(e.submitter, () => A[e.target.id](Object.fromEntries(new FormData(e.target)), e.target));
});
async function save(path, method, data) {
  await api(path, method, data);
  modal.close();
  notice('Saved successfully');
  await render();
}
async function render(reset = false) {
  const v = ++version;
  modal.close();
  document.body.classList.remove('open');
  section = Object.hasOwn(pages, location.hash.slice(1)) ? location.hash.slice(1) : 'home';
  if (reset) F = {};
  const [title, load] = pages[section];
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('active', a.hash === '#' + section));
  $('h1').textContent = title;
  document.title = title + ' · Shiv Special';
  view.innerHTML = '<div class="empty">Loading…</div>';
  try {
    const html = await load();
    if (v === version) view.innerHTML = html;
  } catch (e) {
    if (v === version) view.innerHTML = panel('Unable to load', esc(e.message) + btn('reload', 'Retry'));
  }
  api('/notifications/unread-count')
    .then(
      (r) =>
        ($('#bell').innerHTML = icon('inbox') + (r.unreadCount ? `<b>${Number(r.unreadCount)}</b>` : '')),
    )
    .catch(() => {});
}
window.addEventListener('storage', (e) => {
  if (!e.key || e.key === 'shiv_token') location.reload();
});
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});
async function start() {
  if (!token) return end();
  try {
    me = await api('/users/me');
    if (me.role !== 'admin') {
      location.replace(me.role === 'supplier' ? '/supplier.html' : '/account.html');
      return;
    }
    $('nav').innerHTML = Object.entries(pages)
      .map(
        ([k, [t]]) =>
          (['home', 'suppliers', 'finance', 'seo'].includes(k)
            ? `<small>${{ home: 'STORE', suppliers: 'PARTNERS & PEOPLE', finance: 'MONEY', seo: 'WEBSITE & ACCOUNT' }[k]}</small>`
            : '') + `<a href="#${k}">${icon(k)}${t}</a>`,
      )
      .join('');
    $('#me').textContent = me.name?.[0] || 'A';
    $('#me').title = me.name;
    $('#gate').hidden = true;
    $('#shell').hidden = false;
    $('nav').onclick = () => document.body.classList.remove('open');
    window.addEventListener('hashchange', () => render(true));
    await render(true);
  } catch (e) {
    $('#gate').innerHTML = esc(e.message) + btn('retry', 'Retry') + btn('local', 'Sign out');
  }
}
A.retry = () => location.reload();
const link = (k, t) => `<a href="#${k}" class="btn">${t} →</a>`;
const form = (name, b, t = 'Save') =>
  `<form id="${name}" class="stack">${b}<div class="actions">${submit(t)}</div></form>`;
const bar = (b) => `<form id="filter" class="filters">${b}${submit('Apply')}${btn('clear', 'Reset')}</form>`;
A.filter = (v) => {
  if (v.from && v.to && v.from > v.to) throw Error('Check dates');
  if (section === 'finance' && (!v.from || !v.to)) throw Error('Choose both dates');
  F = v;
  return render();
};
A.clear = () => render(true);
const search = () => field('search', 'Search', F.search),
  dates = () => field('from', 'From (IST)', F.from, 'date') + field('to', 'To (IST)', F.to, 'date');
const page = (path, params = {}) => api(path + '?' + query({ ...params, limit: 25, cursor: F.cursor }));
const pager = (d) =>
  `<div class="actions">${F.cursor ? btn('first', 'First page') : ''}${d.hasMore ? btn('more', 'Next page', d.nextCursor) : ''}</div>`;
A.first = () => {
  delete F.cursor;
  return render();
};
A.more = (k) => {
  F.cursor = k;
  return render();
};
const match = (s, ...args) =>
  args
    .join(' ')
    .toLowerCase()
    .includes((s || '').trim().toLowerCase());
const picture = (url) =>
  `<img class="thumb" alt="" loading="lazy" src="${String(url || '').startsWith('https://res.cloudinary.com/') ? esc(url) : '/brand-logo-small.webp'}">`;
const literal = (s) => s?.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
const cache = new Map();

function orderList(rows) {
  return table(
    'Order|Buyer|Status|Total|',
    rows.map((o) => {
      cache.set(id(o), o);
      const supplierTag = o.supplier?.name
        ? `<small>Supplier: ${esc(o.supplier.name)}${o.supplier.factoryName ? ' (' + esc(o.supplier.factoryName) + ')' : ''}</small>`
        : '';
      return [
        `<b>${esc(o.orderNo)}</b><small>${date(o.createdAt)}</small>${supplierTag}`,
        `${esc(o.retailer?.name || 'Guest')}<small>${pretty(o.retailer?.role)}</small><small>${routeText(o.retailer)}</small>`,
        badge(
          o.returnRequest?.status && o.returnRequest.status !== 'none'
            ? 'Return · ' + o.returnRequest.status
            : o.status,
        ),
        money(o.totalPaise),
        btn('order', 'Open', id(o)),
      ];
    }),
  );
}

async function overview() {
  const [s, f, a, o, catRes, supRes] = await Promise.all([
    api('/admin/dashboard-summary'),
    api('/admin/finance-summary?from=' + today() + '&to=' + today()),
    api('/admin/activity'),
    api('/orders?scope=all&limit=6'),
    api('/admin/categories').catch(() => ({ categories: [] })),
    api('/admin/suppliers').catch(() => ({ suppliers: [] })),
  ]);
  const days = Array.from({ length: 7 }, (_, i) => shift(a.start, i)),
    amounts = days.map((day) => a.days.find((x) => x._id === day)?.amount || 0);
  const graph = `<div class="chart">${days.map((d, i) => `<div title="${d} · ${money(amounts[i])}"><b>${money(amounts[i])}</b><i style="height:${Math.round((75 * amounts[i]) / Math.max(...amounts, 1))}%"></i><small>${new Date(d).toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' })}</small></div>`).join('')}</div>`;
  const tasks = [
    ['orders', 'Awaiting packing / dispatch', a.orders],
    ['orders', 'Assigned to Supplier (Packing)', a.packing || 0],
    ['returns', 'Open returns', a.returns],
    ['approvals', 'Pending approvals', a.approvals],
  ]
    .map(
      ([k, t, n]) =>
        `<a class="task" href="#${k}"><span class="tile">${icon(k)}</span>${t}<b>${Number(n)}</b> ›</a>`,
    )
    .join('');
  const quickHub = [
    ['categories', 'Categories', `${(catRes.categories || []).length} active`],
    ['suppliers', 'Suppliers / Farmhouse', `${(supRes.suppliers || []).length} partners`],
    ['seo', 'Website SEO', 'Samastipur & FSSAI'],
    ['customers', 'Customers', 'Sales ranking'],
    ['sellers', 'Retailers', 'Manage sellers'],
    ['delivery', 'Delivery Partners', 'Dispatch team'],
  ]
    .map(
      ([k, t, sub]) =>
        `<a class="quick-tile" href="#${k}"><span class="tile">${icon(k)}</span><div><div>${esc(t)}</div><small>${esc(sub)}</small></div></a>`,
    )
    .join('');
  return (
    `<div class="between"><div><h2>Welcome, ${esc(me.name)}</h2><small>${date(Date.now())} IST · S.S Food and Company, Samastipur</small></div><div class="row">${btn('supplier', '＋ Add supplier', '', '')}${btn('category', '＋ Add category', '', '')}${btn('product', '＋ Add product', '', 'primary')}</div></div>` +
    metrics([
      ['Net collected today', money(f.netCollectedPaise), 'finance', 'finance'],
      ['Orders today', f.orderCount, 'orders', 'orders'],
      ['Products', s.productCount, 'products', 'products'],
      ['Suppliers / Farmhouse', (supRes.suppliers || []).length, 'suppliers', 'suppliers'],
    ]) +
    `<div class="cols">${panel('Collections · 7 days', graph, link('finance', 'Finance'))}<section class="panel"><h2>Needs attention</h2>${tasks}</section></div>` +
    panel('Quick Management Hub', `<div class="quick-grid">${quickHub}</div>`) +
    panel('Recent orders', orderList(o.items), link('orders', 'All orders'))
  );
}

const stages = ['confirmed', 'packing_assigned', 'packed', 'assigned', 'dispatched', 'delivered', 'cancelled'],
  reverse = [
    'requested',
    'accepted',
    'picked_up',
    'received',
    'refund_pending',
    'paid',
    'refunded',
    'rejected',
  ];

async function orders() {
  const routes = await api('/admin/order-locations');
  const changeRegion = (e) => {
    const key = e.target.name;
    if (!locations.includes(key)) return;
    const formEl = e.target.form;
    for (const k of locations.slice(locations.indexOf(key) + 1)) {
      const input = formEl.elements.namedItem(k);
      const prior = locations.slice(0, locations.indexOf(k));
      const choices = routes.filter((r) =>
        prior.every((x) => !formEl.elements.namedItem(x).value || formEl.elements.namedItem(x).value === r[x]),
      );
      input.replaceChildren(
        new Option('All', ''),
        ...[...new Set(choices.map((x) => x[k]).filter(Boolean))].sort().map((x) => new Option(x, x)),
      );
    }
  };
  if (section === 'orders')
    view.onchange = (e) => {
      if (section === 'orders' && e.target.form?.id === 'filter') changeRegion(e);
    };
  if (F.date === undefined) F.date = F.scope === 'returns' ? '' : today();
  const location = Object.fromEntries(locations.map((k) => [k, F[k]]));
  const scope = F.scope || 'all',
    d = await page('/orders', { ...location, scope, stage: F.stage, date: F.date, search: literal(F.search) });
  return (
    `<div class="row">${btn('scope', 'All orders', 'all', scope === 'all' ? 'primary' : '')}${btn('scope', 'Return orders', 'returns', scope === 'returns' ? 'primary' : '')}</div>` +
    panel(
      'Order history',
      bar(
        `<input type="hidden" name="scope" value="${scope}">` +
          field('search', 'Order or product', F.search) +
          field('date', 'Order date', F.date, 'date') +
          locationFilters(routes, F) +
          select('stage', 'Stage', [['', 'All stages'], ...(scope === 'all' ? stages : reverse)], F.stage),
      ) +
        orderList(d.items) +
        pager(d),
    )
  );
}
A.scope = (scope) => A.filter({ scope, ...Object.fromEntries(locations.map((k) => [k, F[k]])) });
const timeline = (events) =>
  (events || [])
    .map((e) => `<div class="line"><b>${e.status === 'packing_assigned' ? 'Packing assigned' : pretty(e.status)}</b> · ${date(e.at)}<p>${esc(e.note)}</p></div>`)
    .join('');

let current;
A.order = (k) => {
  const o = (current = cache.get(k)),
    r = o.returnRequest || {},
    u = o.retailer || {},
    ops = [];
  if (['confirmed', 'packing_assigned'].includes(o.status)) {
    ops.push(
      btn(
        'pickSupplier',
        o.supplier ? 'Change Supplier (Packing)' : 'Dispatch for Packing',
        id(o),
        o.status === 'confirmed' ? 'primary' : '',
      ),
    );
    ops.push(btn('stage', 'Mark packed (Admin)', 'packed'));
  }
  if (['confirmed', 'packing_assigned', 'packed', 'assigned', 'dispatched'].includes(o.status)) {
    ops.push(
      btn(
        'assign',
        o.deliveryAgent ? 'Edit delivery dispatch' : 'Dispatch to Delivery Man',
        'dispatch',
        o.status === 'packed' && !o.deliveryAgent ? 'primary' : o.deliveryAgent ? 'danger' : '',
      ),
      btn('stage', 'Cancel order', 'cancelled', 'danger'),
    );
  }
  if (o.status === 'delivered' && o.paymentMethod === 'cod' && !o.cashCollection?.confirmed)
    ops.push(btn('stage', 'Confirm cash collected', 'collect'));
  if (r.status === 'requested')
    ops.push(
      btn('stage', 'Approve return', 'accepted', 'primary'),
      btn('stage', 'Reject return', 'rejected', 'danger'),
    );
  if (r.status === 'accepted') {
    ops.push(btn('assign', r.pickupAgent ? 'Change pickup partner' : 'Assign pickup', 'pickup'));
    if (r.pickupAgent) ops.push(btn('stage', 'Mark picked up', 'picked_up'));
  }
  if (r.status === 'picked_up') ops.push(btn('stage', 'Product received', 'received', 'primary'));
  if (
    ['received', 'refund_pending'].includes(r.status) &&
    r.refundMethod === 'cash' &&
    o.cashCollection?.confirmed
  )
    ops.push(btn('stage', 'Mark cash refund as paid', 'paid', 'primary'));

  const supplierCard = o.supplier
    ? `<div class="packing-box">
        <div class="between"><b>Supplier / Farmhouse Packing</b>${badge(o.supplierPackedAt ? 'packed' : 'packing_assigned')}</div>
        <div><b>${esc(o.supplier.name)}</b>${o.supplier.factoryName ? ' · ' + esc(o.supplier.factoryName) : ''} · ${esc(o.supplier.phone || '')}</div>
        <small>${esc(o.supplier.address || '')}</small>
        ${o.packingNote ? `<small><b>Packing Note:</b> ${esc(o.packingNote)}</small>` : ''}
        <small>Assigned: ${date(o.packingAssignedAt)}${o.supplierPackedAt ? ' · Packed by supplier: ' + date(o.supplierPackedAt) : ' · Waiting for supplier to mark packed'}</small>
      </div>`
    : '';

  dialog(
    o.orderNo,
    `<div class="stack"><div class="between"><div><b>${esc(u.name)}</b> · ${pretty(u.role)}<p>${esc(u.phone)}</p><p>${routeText(u)}</p>${esc(o.address || u.address)}</div>${badge(o.status)}</div>
 <small>${date(o.createdAt)} · ${pretty(o.paymentMethod)} ${o.cashCollection?.confirmed ? ' · Cash collected ' + money(o.cashCollection.amountPaise) : ''} ${o.deliveryAgent?.name ? ' · Delivery: ' + esc(o.deliveryAgent.name) : ''}</small>
 ${supplierCard}
 ${table(
   'Item|Qty|Selling value|Supplier rate|Supplier amount',
   o.items.map((i) => [
     picture(i.imageUrl || i.product?.imageUrl) + esc(i.name) + ' · ' + esc(i.packaging) + (i.product?.category ? `<small>${esc(i.product.category)}</small>` : ''),
     Number(i.quantity),
     money(i.quantity * i.unitPricePaise),
     i.unitCostPaise ? money(i.unitCostPaise) : '<small>Not set</small>',
     i.unitCostPaise ? money(i.unitCostPaise * i.quantity) : '—',
   ]),
 )}
 ${orderProfit(o)}
 <div class="between">Discount ${money(o.discountPaise)}<h2>Total ${money(o.totalPaise)}</h2></div>
 <div><h3>Order tracking</h3>${timeline(o.statusHistory)}</div>
 ${r.status && r.status !== 'none' ? `<div><h3>Return · ${pretty(r.status)}</h3>${esc(r.reason)}<p>Refund ${money(r.refundAmountPaise ?? o.totalPaise)} · ${pretty(r.refundMethod)} · ${esc(r.refundReference)}</p>${timeline(r.events)}</div>` : ''}
 <div class="actions">${btn('print', 'Print / PDF')}${ops.join('')}</div></div>`,
  );
};

// Same rule as the server: refunds lower the value, and an order with any
// missing supplier rate shows no profit instead of a wrong one.
function orderProfit(o) {
  if (o.status === 'cancelled') return '';
  const cost = o.items.reduce((sum, i) => sum + (i.unitCostPaise || 0) * i.quantity, 0);
  if (!o.items.length || o.items.some((i) => !i.unitCostPaise))
    return `<div class="between"><span>Supplier total ${money(cost)}</span><small>Set the supplier rate on every item to see profit</small></div>`;
  const r = o.returnRequest || {};
  const refund = ['refunded', 'paid'].includes(r.status) ? r.refundAmountPaise || o.totalPaise : 0;
  const profit = o.totalPaise - refund - cost;
  return `<div class="between"><span>Supplier total <b>${money(cost)}</b></span><span>${profit < 0 ? 'Loss' : 'Profit'} <b class="${profit < 0 ? 'loss' : 'gain'}">${money(Math.abs(profit))}</b></span></div>`;
}

A.pickSupplier = async () => {
  const o = current;
  const data = await api('/admin/suppliers');
  const activeSuppliers = (data.suppliers || []).filter((s) => (s.accountStatus || 'active') === 'active');
  if (!modal.open || o !== current) return;
  const orderCats = [...new Set((o.items || []).map((i) => String(i.product?.category || '').trim().toLowerCase()).filter(Boolean))];
  const hasMatch = (s) => (s.categories || []).some((c) => orderCats.includes(String(c).toLowerCase()));
  const sorted = [...activeSuppliers].sort((a, b) => Number(hasMatch(b)) - Number(hasMatch(a)));
  const allCats = [...new Set(sorted.flatMap((s) => s.categories || []))].sort();

  dialog(
    'Dispatch for Packing · Select Supplier',
    `<div class="stack">
      <div><b>${esc(o.orderNo)}</b> · ${(o.items || []).map((i) => `${Number(i.quantity)} × ${esc(i.name)} (${esc(i.packaging)})`).join(', ')}</div>
      <label>Packing Instructions / Note for Supplier (optional)<input id="pack-note-input" maxlength="300" value="${esc(o.packingNote || '')}" placeholder="e.g. Pack fresh batch in airtight carton, urgent order" /></label>
      <div id="findSupplier" class="filters">${field('search', 'Search supplier, factory or phone')}${select('cat', 'Category', [['', 'All categories'], ...allCats], '')}</div>
      <div id="supplier-choices"></div>
      <div class="between">${btn('order', '← Back to order', id(o))}<a class="btn" href="#suppliers">Manage Suppliers</a></div>
    </div>`,
  );

  const update = () => {
    const q = ($('#findSupplier input[name=search]')?.value || '').trim().toLowerCase();
    const cat = $('#findSupplier select[name=cat]')?.value || '';
    const list = sorted.filter(
      (s) =>
        (!q || `${s.name} ${s.factoryName || ''} ${s.phone} ${s.address || ''} ${(s.categories || []).join(' ')}`.toLowerCase().includes(q)) &&
        (!cat || (s.categories || []).some((c) => c.toLowerCase() === cat.toLowerCase())),
    );
    $('#supplier-choices').innerHTML = list.length
      ? table(
          'Supplier / Farmhouse|Categories|Pending|',
          list.map((s) => [
            `<b>${esc(s.name)}</b>${s.factoryName ? '<small>' + esc(s.factoryName) + '</small>' : ''}<small>${esc(s.phone)} · ${esc(s.address || '')}</small>`,
            `<div class="chip-row">${hasMatch(s) ? '<span class="chip match">★ Category Match</span>' : ''}${(s.categories || []).map((c) => `<span class="chip">${esc(c)}</span>`).join('') || '<small>Any category</small>'}</div>`,
            `${Number(s.pendingPacking || 0)} open`,
            btn('assignSupplier', 'Send to Pack', id(s), 'primary'),
          ]),
        )
      : '<div class="empty">No active suppliers found. Create a Supplier / Farmhouse account from the Suppliers menu first.</div>';
  };
  $('#findSupplier').oninput = update;
  update();

  A.assignSupplier = (supplierId) => {
    const sup = sorted.find((s) => id(s) === supplierId);
    const note = $('#pack-note-input')?.value?.trim() || '';
    if (!confirm(`Send order ${o.orderNo} to ${sup?.name || 'supplier'} for packing?`)) return;
    return save(`/orders/${id(o)}/assign-supplier`, 'PATCH', { supplierId, note });
  };
};

A.stage = (stage) => {
  const o = current,
    path = '/orders/' + id(o),
    r = o.returnRequest || {};
  const prompts = {
    paid: 'Have you already refunded ' + money(r.refundAmountPaise ?? o.totalPaise) + ' in cash?',
    collect: 'Have you collected the full ' + money(o.totalPaise) + ' in cash?',
    received: 'Confirm receipt? Verified online payments may be refunded automatically.',
    cancelled:
      o.status === 'dispatched'
        ? 'Cancel this out-for-delivery order? Review payment manually.'
        : 'Cancel this order? A refund may be initiated.',
  };
  if (!confirm(o.orderNo + ' — ' + (prompts[stage] || 'Confirm ' + stage.replaceAll('_', ' ') + '?'))) return;
  if (stage === 'paid') return save(path + '/return/cash-confirm', 'POST', { confirmed: true });
  if (stage === 'collect') return save(path + '/cod-collection', 'PATCH', { collectedPaise: o.totalPaise });
  const suffix = ['accepted', 'rejected'].includes(stage)
    ? '/return/review'
    : reverse.includes(stage)
      ? '/return/status'
      : '/status';
  return save(path + suffix, 'PATCH', {
    status: stage,
    ...(suffix === '/status' ? { expectedStatus: o.status } : {}),
  });
};

const area = (u) => [...new Set([u.state, u.district, u.city, u.block, u.area].filter(Boolean))].join(' · ');
const locations = ['state', 'district', 'city', 'block', 'area'];
const routeText = (u) =>
  locations
    .filter((k) => u?.[k])
    .map((k) => k[0].toUpperCase() + k.slice(1) + ' · ' + esc(u[k]))
    .join(' / ') || 'Location not saved';
const locationFilters = (rows, p) =>
  locations
    .map((k) =>
      select(k, k, [['', 'All'], ...[...new Set(rows.map((u) => u[k]).filter(Boolean))].sort()], p[k]),
    )
    .join('');
const matching = (rows, p) =>
  rows.filter(
    (u) => locations.every((k) => !p[k] || u[k] === p[k]) && match(p.search, u.name, u.phone, area(u)),
  );

A.assign = async (kind) => {
  const o = current,
    prev = id(kind === 'dispatch' ? o.deliveryAgent : o.returnRequest.pickupAgent);
  const rows = (await api('/admin/delivery-accounts')).filter(
    (u) =>
      id(u) !== prev &&
      (u.approvalStatus || 'approved') === 'approved' &&
      (u.accountStatus || 'active') === 'active',
  );
  if (!modal.open || o !== current) return;
  dialog(
    kind === 'dispatch' ? 'Dispatch to Delivery Man' : 'Return pickup',
    `<div class="stack"><b>${esc(o.orderNo)} · ${routeText(o.retailer)}</b><div id="findPartner" class="filters">${field('search', 'Name or phone')}${locationFilters(rows, {})}</div><div id="choices"></div>${btn('order', 'Back', id(o))}</div>`,
  );
  const update = () => {
    const p = Object.fromEntries(
      [...$('#findPartner').querySelectorAll('input,select')].map((el) => [el.name, el.value]),
    );
    $('#choices').innerHTML = table(
      'Partner|Service area|',
      matching(rows, p).map((u) => [
        esc(u.name) + '<small>' + esc(u.phone) + '</small>',
        esc(area(u)),
        btn('choose', 'Assign', id(u), 'primary'),
      ]),
    );
  };
  $('#findPartner').oninput = update;
  update();
  A.choose = (key) => {
    const u = rows.find((a) => id(a) === key);
    if (!confirm('Assign ' + o.orderNo + ' to ' + u.name + '?')) return;
    return save('/orders/' + id(o) + (kind === 'dispatch' ? '/dispatch' : '/return/assign'), 'PATCH', {
      deliveryAgentId: key,
      ...(kind === 'dispatch' ? { previousAgentId: prev || null } : {}),
    });
  };
};

async function refunds() {
  const [d, s] = await Promise.all([
    page('/admin/refunds/records', { ...F, search: literal(F.search) }),
    api('/admin/refunds/summary'),
  ]);
  return (
    metrics([
      ['Refunds today', money(s.todayRefundPaise)],
      ['Refunds this month', money(s.monthRefundPaise)],
      ['Pending · all time', money(s.pendingRefundPaise)],
      ['Failed / review', money(s.failedRefundPaise)],
    ]) +
    panel(
      'Refund records',
      bar(
        search() +
          select(
            'tab',
            'Show',
            [
              'all',
              'pending',
              'online',
              'cash',
              'successful',
              ['failed', 'Rejected'],
              'awaiting_receipt',
              'awaiting_cash',
              'manual_review',
              'history',
            ],
            F.tab,
          ) +
          dates() +
          select('dateBasis', 'Date basis', ['requested', 'initiated', 'completed'], F.dateBasis),
      ) +
        table(
          'Order|Refund|Method|Stage|',
          d.items.map((r) => [
            esc(r.orderNumber) + '<small>' + esc(r.customerName) + '</small>',
            money(r.refundAmountPaise),
            pretty(r.refundMethod),
            badge(r.status),
            btn('refund', 'Details', r.orderId),
          ]),
        ) +
        pager(d),
      link('orders', 'Manage orders'),
    )
  );
}
A.refund = async (k) => {
  const { record: r, gatewayRefunds: g } = await api('/admin/refunds/' + k + '/details');
  dialog(
    r.orderNumber,
    `<div class="stack"><h3>${money(r.refundAmountPaise)} · ${pretty(r.refundMethod)} ${badge(r.status)}</h3><p>${esc(r.customerName)} · ${esc(r.customerPhoneMasked)}<br>${esc(r.returnReason)}<br>${esc(r.refundReference)}</p>${timeline(r.statusEvents)}
 ${g.map((x) => `<p>${esc(x.internalRefundId)} · ${pretty(x.status)} · ${money(x.amountPaise)} ${esc(x.failureReason)}</p>`).join('')}
 ${btn('findOrder', 'Open order', r.orderNumber, 'primary')}</div>`,
  );
};
A.findOrder = async (no) => {
  const data = await api('/orders?scope=all&limit=25&search=' + encodeURIComponent(literal(no)));
  const order = data.items.find((o) => o.orderNo === no);
  if (!order) throw Error('Order not found');
  cache.set(id(order), order);
  A.order(id(order));
};

/* ---------- Dynamic Categories ---------- */
const categoryMap = new Map();
let cachedCategoryNames = [];
async function fetchManagedCategories() {
  const d = await api('/admin/categories');
  const list = d.categories || [];
  categoryMap.clear();
  list.forEach((c) => {
    if (c.id) categoryMap.set(c.id, c);
  });
  cachedCategoryNames = list.filter((c) => c.active !== false).map((c) => c.name);
  return list;
}

async function categoriesPage() {
  const list = await fetchManagedCategories();
  const filtered = list.filter((c) => match(F.search, c.name, c.slug, c.description));
  return (
    panel(
      `Product Categories · ${filtered.length}`,
      '<small>Only categories created here appear on Customer &amp; Retailer Home Page, Shop tabs, Product dropdowns, and Supplier assignment on both Website and Mobile App.</small>' +
        bar(search()) +
        table(
          'Category|Description|Products|Order|Status|Actions',
          filtered.map((c) => [
            `<b>${esc(c.name)}</b><small>/${esc(c.slug || '')}</small>`,
            esc(c.description || '—'),
            Number(c.productCount || 0),
            Number(c.sortOrder || 0),
            badge(c.active === false ? 'inactive' : 'active'),
            btn('category', 'Edit', c.id) + btn('delCategory', 'Delete', c.id, 'danger'),
          ]),
        ),
      btn('category', '＋ Add category', '', 'primary'),
    )
  );
}

A.category = (key) => {
  const prefillName = key && key.startsWith('new:') ? key.slice(4) : '';
  const actualKey = key && !key.startsWith('new:') ? key : '';
  const c = actualKey ? categoryMap.get(actualKey) || {} : { name: prefillName, active: true, sortOrder: 0 };
  dialog(
    actualKey ? 'Edit category' : 'Add category',
    form(
      'saveCategory',
      `<div class="columns">${field('name', 'Category name', c.name || '', 'text', 'required maxlength="80" placeholder="e.g. Sweets, Murabba, Soan Papdi"')}${field('sortOrder', 'Display order (0 = first)', c.sortOrder ?? 0, 'number', 'min="0" max="9999"')}</div>
       <label>Description (optional)<textarea name="description" maxlength="240" placeholder="Short description for SEO &amp; shop">${esc(c.description || '')}</textarea></label>
       ${check('active', 'Show in Customer & Retailer shop', c.active !== false)}`,
      actualKey ? 'Save category' : 'Create category',
    ),
  );
  A.saveCategory = (v) =>
    save('/admin/categories' + (actualKey ? '/' + actualKey : ''), actualKey ? 'PATCH' : 'POST', {
      name: v.name.trim(),
      description: (v.description || '').trim(),
      sortOrder: Number(v.sortOrder || 0),
      active: !!v.active,
    });
};

A.delCategory = (k) => {
  const c = categoryMap.get(k);
  if (!c) return;
  if (!confirm(`Delete category "${c.name}"? Existing products keep their category text.`)) return;
  return save('/admin/categories/' + k, 'DELETE');
};

/* ---------- Products (No Stock Clutter + Dynamic Category Dropdown) ---------- */
const catalog = new Map();
const packSummary = (p) =>
  (p.packaging || [])
    .map((x) => {
      const base = packBase(x, p), cost = packCost(x, p), off = base - x.pricePaise;
      return `<div class="pack-line"><span>${esc(x.name)}</span><span>${off > 0 ? `<s>${money(base)}</s> ` : ''}<b>${money(x.pricePaise)}</b>${off > 0 ? ` <em>${Math.round((off * 100) / base)}% off</em>` : ''}</span></div><small>${cost ? `Supplier rate ${money(cost)} · Profit ${money(x.pricePaise - cost)}` : 'Supplier rate not set'}</small>`;
    })
    .join('');
async function products() {
  const [d, cats] = await Promise.all([
    page('/products', { ...F, search: literal(F.search) }),
    fetchManagedCategories().catch(() => []),
  ]);
  const catNames = [...new Set(cats.map((c) => c.name))];
  const cards = d.items.map((p) => {
    catalog.set(id(p), p);
    const tags = ['customer', 'retailer']
      .filter((role) => p.deals?.[role])
      .map((role) => {
        const deal = p.deals[role];
        return `<small>${role === 'customer' ? 'Customer' : 'Retailer'} · ${money(deal.offPaise)} off on ${money(deal.minPaise)}+</small>`;
      })
      .join('');
    return `<article class="panel product">${picture(p.imageUrl || p.imageUrls?.[0])}<div class="between">${badge(p.inStock ? 'available' : 'unavailable')}<span class="chip">${esc(p.category || 'Uncategorized')}</span></div><h3>${esc(p.name)}</h3><small>Audience: ${pretty(p.audience || 'retailer')}</small>${packSummary(p)}${tags}<div class="actions">${btn('delProduct', 'Delete', id(p), 'danger')}${btn('product', 'Edit', id(p), 'primary')}</div></article>`;
  });
  return (
    panel(
      'Product catalogue',
      bar(
        search() +
          select('category', 'Category', [['', 'All categories'], ...catNames], F.category) +
          select('audience', 'Audience', [['', 'Everyone'], 'customer', 'retailer'], F.audience),
      ),
      `<div class="row">${link('categories', 'Manage categories')}${btn('product', '＋ Add product', '', 'primary')}</div>`,
    ) +
    '<div class="grid">' +
    (cards.join('') || 'No products found') +
    '</div>' +
    pager(d)
  );
}
const offer = (k, title, x = {}) =>
  `<details><summary>${title} scratch reward ${x.enabled ? '· Enabled' : ''}</summary>${check(k + 'On', 'Enabled', x.enabled)}<div class="columns">${field(k + 'Qty', 'Min. quantity', x.minQuantity || 0, 'number', 'min="0"')}${cash(k + 'Spend', 'Min. spend', x.minSpendPaise)}${cash(k + 'Reward', 'Reward', x.rewardPaise)}</div></details>`;
const readOffer = (v, k) => ({
  enabled: !!v[k + 'On'],
  minQuantity: Number(v[k + 'Qty']),
  minSpendPaise: paise(v[k + 'Spend']),
  rewardPaise: paise(v[k + 'Reward']),
});
let packIndex;
// Price before discount and supplier rate. Older single-pack products kept
// these on the product itself, so they are read from there as a fallback.
const packBase = (p, product) => {
  const own = Number(p.mrpPaise || 0) || (product?.packaging?.length === 1 ? Number(product.mrpPaise || 0) : 0);
  return Math.max(own, Number(p.pricePaise || 0));
};
const packCost = (p, product) =>
  Number(p.costPaise || 0) || (product?.packaging?.length === 1 ? Number(product.wholesalePricePaise || 0) : 0);
function packPrice(el) {
  const get = (name) => Number(el.querySelector(`[name="${el.dataset.prefix}${name}"]`)?.value || 0);
  const base = paise(get('Price'));
  const percent = el.querySelector(`[name="${el.dataset.prefix}OffType"]`)?.value === 'percent';
  const off = percent ? Math.round((base * get('Off')) / 100) : paise(get('Off'));
  return { base, off, price: base - off, cost: paise(get('Cost')) };
}
function showPackPrice(el) {
  const { base, off, price, cost } = packPrice(el);
  const out = el.querySelector('.pack-result');
  if (!out) return;
  if (base <= 0) out.textContent = 'Enter a price to see what the buyer pays.';
  else if (off < 0 || price <= 0) out.textContent = 'Discount must be less than the price.';
  else
    out.innerHTML =
      `Buyer pays ${off ? `<s>${money(base)}</s> ` : ''}<b>${money(price)}</b>` +
      (cost > 0
        ? ` · ${price >= cost ? 'Profit' : 'Loss'} <b class="${price >= cost ? 'gain' : 'loss'}">${money(Math.abs(price - cost))}</b> per pack`
        : ' · Add the supplier rate to see profit');
}
document.addEventListener('input', (e) => {
  const el = e.target.closest('.pack');
  if (el) showPackPrice(el);
});
function pack(p = {}, product) {
  const k = 'p' + packIndex++;
  return `<fieldset class="stack pack" data-prefix="${k}"><div class="between">${check(k + 'Enabled', 'Pack enabled', p.enabled !== false)}${btn('removePack', 'Remove pack')}</div><div class="columns">${field(k + 'Name', 'Pack name', p.name, 'text', 'required')}${field(k + 'Units', 'Units', p.units ?? 1, 'number', 'min="1" required')}${cash(k + 'Price', 'Price', packBase(p, product))}${field(k + 'Off', 'Discount', (packBase(p, product) - Number(p.pricePaise || 0)) / 100, 'number', 'min="0" step=".01"')}${select(k + 'OffType', 'Discount in', [['rupees', '₹ Rupees'], ['percent', '% Percent']], 'rupees')}${cash(k + 'Cost', 'Supplier rate per pack', packCost(p, product))}</div><p class="pack-result" aria-live="polite"></p>${offer(k + 'O', 'Online', p.onlineScratchOffer)}${offer(k + 'C', 'COD', p.codScratchOffer)}</fieldset>`;
}
A.addPack = () => {
  $('#packs').insertAdjacentHTML('beforeend', pack());
  document.querySelectorAll('.pack').forEach(showPackPrice);
};
A.removePack = (_, el) => {
  if (document.querySelectorAll('.pack').length > 1) el.closest('fieldset').remove();
  else notice('Keep at least one pack');
};
A.removePhoto = (_, el) => el.parentElement.remove();
A.delProduct = (k) =>
  confirm('Delete ' + catalog.get(k).name + ' and its images permanently?') &&
  save('/products/' + k, 'DELETE');
async function upload(file, folder) {
  if (file.size > 5242880) throw Error('Choose an image under 5 MB');
  const data = new FormData();
  data.append('folder', folder);
  data.append('image', file);
  return (await api('/uploads/image', 'POST', data)).url;
}

A.product = async (key) => {
  const p = catalog.get(key) || {};
  await fetchManagedCategories().catch(() => {});
  const catOptions = [...new Set([...cachedCategoryNames, ...(p.category ? [p.category] : [])])];
  packIndex = 0;
  const urls = p.imageUrls?.length ? p.imageUrls : p.imageUrl ? [p.imageUrl] : [];
  dialog(
    key ? 'Edit product' : 'Add product',
    form(
      'editProduct',
      `<div class="columns">
        ${field('name', 'Product name', p.name, 'text', 'required')}
        ${catOptions.length ? select('category', 'Category', catOptions, p.category || catOptions[0]) : field('category', 'Category', p.category || '', 'text', 'required placeholder="Create categories first or type here"')}
        ${select('audience', 'Sell to', [['customer', 'Customer only'], ['retailer', 'Retailer only'], ['both', 'Both (same price)']], p.audience || (key ? 'retailer' : 'customer'))}
        <div class="stack" style="gap:8px;justify-content:center">${check('stocked', 'Available in shop', p.inStock !== false)}${check('nonRefundable', 'Non-refundable', p.nonRefundable)}</div>
      </div>
 <label>Description<textarea name="description">${esc(p.description)}</textarea></label>
 <div class="row">${urls.map((url) => `<span data-photo="${esc(url)}">${picture(url)}${btn('removePhoto', 'Remove')}</span>`).join('')}</div>
 ${field('photos', 'Product images · up to 3', '', 'file', 'multiple accept="image/png,image/jpeg,image/webp"')}
 <h3>Extra discount on bigger spend</h3><small>Optional. Applies once when the buyer spends the minimum on this product. The normal discount is set on each pack below. Set both values to zero to disable.</small>
 ${['customer', 'retailer'].map((role) => `<div class="columns">${cash(role + 'Min', role + ' minimum', p.deals?.[role]?.minPaise)}${cash(role + 'Off', role + ' flat discount', p.deals?.[role]?.offPaise)}</div>`).join('')}
 ${offer('fallback', 'Product', p.scratchOffer)}
 <h3>Packaging & pricing</h3><div id="packs" class="stack">${(p.packaging?.length ? p.packaging : [{}]).map((x) => pack(x, p)).join('')}</div>${btn('addPack', '＋ Add pack')}`,
      'Save product',
    ),
  );
  document.querySelectorAll('.pack').forEach(showPackPrice);
  A.editProduct = async (v, f) => {
    const imageUrls = [...f.querySelectorAll('[data-photo]')].map((e) => e.dataset.photo);
    const files = f.elements.photos.files;
    if (imageUrls.length + files.length > 3) throw Error('Maximum 3 images');
    const packaging = [...f.querySelectorAll('.pack')].map((el) => {
      const k = el.dataset.prefix;
      const { base, off, price, cost } = packPrice(el);
      if (off < 0 || (off > 0 && price <= 0)) throw Error('Discount must be less than the price');
      return {
        name: v[k + 'Name'],
        units: +v[k + 'Units'],
        pricePaise: price,
        mrpPaise: off > 0 ? base : 0,
        costPaise: cost,
        enabled: !!v[k + 'Enabled'],
        onlineScratchOffer: readOffer(v, k + 'O'),
        codScratchOffer: readOffer(v, k + 'C'),
      };
    });
    if (packaging.some((x) => !x.name.trim() || x.pricePaise <= 0))
      throw Error('Enter a name and positive price for each pack');
    const deals = {};
    for (const role of ['customer', 'retailer']) {
      const minPaise = paise(v[role + 'Min']),
        offPaise = paise(v[role + 'Off']);
      if ((minPaise || offPaise) && !(offPaise > 0 && offPaise < minPaise))
        throw Error(role + ' discount must be positive and below the minimum');
      deals[role] = offPaise ? { minPaise, offPaise } : null;
    }
    for (const file of files) imageUrls.push(await upload(file, 'products'));
    return save('/products' + (key ? '/' + key : ''), key ? 'PATCH' : 'POST', {
      name: v.name,
      category: v.category,
      description: v.description,
      imageUrls,
      ...(!key && imageUrls.length ? { imageUrl: imageUrls[0] } : {}),
      audience: v.audience,
      mrpPaise: packaging[0].mrpPaise || packaging[0].pricePaise,
      wholesalePricePaise: packaging[0].costPaise,
      nonRefundable: !!v.nonRefundable,
      inStock: !!v.stocked,
      deals,
      scratchOffer: readOffer(v, 'fallback'),
      packaging,
    });
  };
};

/* ---------- Suppliers / Farmhouse Management (Admin-only Creation) ---------- */
const supplierMap = new Map();
async function suppliersPage() {
  const [res, cats] = await Promise.all([
    api('/admin/suppliers'),
    fetchManagedCategories().catch(() => []),
  ]);
  const list = res.suppliers || [];
  supplierMap.clear();
  list.forEach((s) => supplierMap.set(id(s), s));
  const catNames = [...new Set([...cats.map((c) => c.name), ...list.flatMap((s) => s.categories || [])])];
  const filtered = list.filter(
    (s) =>
      match(F.search, s.name, s.factoryName, s.phone, s.address, ...(s.categories || [])) &&
      (!F.category || (s.categories || []).some((c) => c.toLowerCase() === F.category.toLowerCase())) &&
      (!F.status || (s.accountStatus || 'active') === F.status),
  );
  return (
    metrics([
      ['Total Suppliers', list.length, 'suppliers'],
      ['Active Suppliers', list.filter((s) => (s.accountStatus || 'active') === 'active').length, 'approvals'],
      ['Pending Packing Orders', list.reduce((acc, s) => acc + Number(s.pendingPacking || 0), 0), 'orders'],
      ['Packed by Suppliers', list.reduce((acc, s) => acc + Number(s.packedCount || 0), 0), 'products'],
    ]) +
    panel(
      `Suppliers / Farmhouse Partners · ${filtered.length}`,
      '<small>Suppliers cannot self-register. Create factory/farmhouse login credentials here and tag what categories they supply. They can sign in on the Mobile App or at <a href="/supplier.html" target="_blank" style="color:var(--teal);font-weight:700">/supplier.html</a>.</small>' +
        bar(
          search() +
            select('category', 'Category', [['', 'All categories'], ...catNames], F.category) +
            select('status', 'Status', [['', 'All'], 'active', 'suspended'], F.status),
        ) +
        table(
          'Supplier / Farmhouse|Address|Supplied Categories|Packing Stats|Status|Actions',
          filtered.map((s) => {
            const k = id(s);
            const active = (s.accountStatus || 'active') === 'active';
            return [
              `<b>${esc(s.name)}</b>${s.factoryName ? '<small>' + esc(s.factoryName) + '</small>' : ''}<small>📞 ${esc(s.phone)}</small>`,
              esc(s.address || '—'),
              `<div class="chip-row">${(s.categories || []).map((c) => `<span class="chip">${esc(c)}</span>`).join('') || '<small>Any</small>'}</div>`,
              `<small>Pending: <b>${Number(s.pendingPacking || 0)}</b> · Packed: <b>${Number(s.packedCount || 0)}</b></small>`,
              badge(active ? 'active' : 'suspended'),
              btn('supplier', 'Edit', k) +
                `<a class="btn" href="#supplierBills">Bill</a>` +
                btn('toggleSupplier', active ? 'Suspend' : 'Activate', k) +
                btn('delSupplier', 'Delete', k, 'danger'),
            ];
          }),
        ),
      btn('supplier', '＋ Add Supplier / Farmhouse', '', 'primary'),
    )
  );
}

A.supplier = async (key) => {
  const s = key ? supplierMap.get(key) || {} : {};
  await fetchManagedCategories().catch(() => {});
  const catChoices = [...new Set([...cachedCategoryNames, ...(s.categories || [])])];
  const selectedLower = new Set((s.categories || []).map((c) => c.toLowerCase()));

  dialog(
    key ? 'Edit Supplier / Farmhouse' : 'Add Supplier / Farmhouse Account',
    form(
      'saveSupplier',
      `<div class="columns">
        ${field('name', 'Supplier Name', s.name || '', 'text', 'required maxlength="120" placeholder="e.g. Ramesh Sweets Factory"')}
        ${field('factoryName', 'Factory / Farmhouse Name (optional)', s.factoryName || '', 'text', 'maxlength="120" placeholder="e.g. Chak Madhaul Farmhouse"')}
        ${field('phone', 'Phone Number (Login ID)', s.phone || '', 'tel', 'required placeholder="10-digit phone"')}
        ${field('password', key ? 'New Password (optional)' : 'Password (min 6 chars)', '', 'password', key ? 'minlength="6" placeholder="Leave blank to keep existing"' : 'required minlength="6" placeholder="Create login password"')}
      </div>
      <label>Full Address<textarea name="address" required maxlength="400" placeholder="Factory / Farmhouse address">${esc(s.address || '')}</textarea></label>
      <div>
        <label style="margin-bottom:6px">Supplied Categories (check all this supplier handles)</label>
        ${catChoices.length
          ? `<div class="cat-checklist">${catChoices
              .map(
                (c) =>
                  `<label><input type="checkbox" name="catPick" value="${esc(c)}" ${selectedLower.has(c.toLowerCase()) ? 'checked' : ''} />${esc(c)}</label>`,
              )
              .join('')}</div>`
          : '<small style="display:block;color:var(--muted);margin-bottom:6px">No managed categories yet. Create them in Categories or enter below.</small>'}
      </div>
      ${field('extraCategories', 'Additional categories (optional, comma-separated)', '', 'text', 'placeholder="Type category name (optional)"')}`,
      key ? 'Save supplier' : 'Create supplier account',
    ),
  );

  A.saveSupplier = (v, formEl) => {
    const picked = [...formEl.querySelectorAll('input[name=catPick]:checked')].map((el) => el.value.trim());
    const extras = (v.extraCategories || '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    const categories = [...new Set([...picked, ...extras])];
    let cleanPhone = String(v.phone || '').replace(/[\s().-]/g, '');
    if (/^0[1-9]\d{9}$/.test(cleanPhone)) cleanPhone = cleanPhone.slice(1);
    const payload = {
      name: v.name.trim(),
      factoryName: (v.factoryName || '').trim(),
      phone: cleanPhone,
      address: v.address.trim(),
      categories,
    };
    if (v.password && v.password.trim()) payload.password = v.password;
    return save('/admin/suppliers' + (key ? '/' + key : ''), key ? 'PATCH' : 'POST', payload);
  };
};

A.toggleSupplier = (k) => {
  const s = supplierMap.get(k);
  if (!s) return;
  const next = (s.accountStatus || 'active') === 'active' ? 'suspended' : 'active';
  if (!confirm(`${next === 'suspended' ? 'Suspend' : 'Activate'} supplier ${s.name}?`)) return;
  return save('/admin/suppliers/' + k + '/status', 'PATCH', { accountStatus: next });
};

A.delSupplier = (k) => {
  const s = supplierMap.get(k);
  if (!s) return;
  if (!confirm(`Delete supplier account "${s.name}" permanently?`)) return;
  return save('/admin/suppliers/' + k, 'DELETE');
};

/* ---------- Website Per-Page SEO Management ---------- */
const seoPagesMeta = [
  ['home', 'Home & Shop (/)', '/'],
  ['privacy', 'Privacy Policy (/privacy.html)', '/privacy.html'],
  ['account-deletion', 'Account Deletion (/delete-account)', '/delete-account'],
  ['orders', 'My Orders (/orders.html)', '/orders.html'],
  ['account', 'My Account (/account.html)', '/account.html'],
  ['coupons', 'Coupons & Offers (/coupons.html)', '/coupons.html'],
];

/* ---------- Supplier bills & profit ---------- */
const profitText = (r) =>
  r.missingRateLines && r.amountPaise === 0
    ? '<small>Rate not set</small>'
    : `<b class="${r.profitPaise < 0 ? 'loss' : 'gain'}">${money(r.profitPaise)}</b>${r.missingRateLines ? `<small>${r.missingRateLines} without rate</small>` : ''}`;
async function supplierBills() {
  const all = (await api('/admin/suppliers')).suppliers || [];
  const [y, m] = today().split('-');
  if (!F.from && !F.to) F = { ...F, from: `${y}-${m}-01`, to: today() };
  const d = await api('/admin/supplier-report?' + query({ from: F.from, to: F.to, supplierId: F.supplierId }));
  const t = d.totals;
  return (
    panel(
      'Period · packing assigned date (IST)',
      bar(dates() + select('supplierId', 'Supplier', [['', 'All suppliers'], ...all.map((s) => [id(s), s.name])], F.supplierId)),
    ) +
    metrics([
      ['Orders sent', t.orders, 'orders'],
      ['Packs ordered', t.packs, 'products'],
      ['Supplier total', money(t.amountPaise), 'supplierBills'],
      [t.profitPaise < 0 ? 'Gross loss' : 'Gross profit', money(Math.abs(t.profitPaise)), 'finance'],
    ]) +
    (t.missingRateLines
      ? `<section class="panel between"><span><b>${t.missingRateLines} item lines have no supplier rate.</b><small>They are left out of the total and the profit. Set the rate in Products, then fill them here.</small></span><div class="row">${link('products', 'Set rates')}${btn('fillRates', 'Fill missing rates', '', 'primary')}</div></section>`
      : '') +
    (d.truncated ? '<section class="panel">Only the latest 5,000 orders are included. Choose a shorter period.</section>' : '') +
    (d.suppliers
      .map((s) =>
        panel(
          s.name + (s.factoryName ? ' · ' + s.factoryName : ''),
          `<div class="bill-total"><span>${s.orders} orders · ${s.packs} packs</span><span>Supplier total <b>${money(s.amountPaise)}</b></span><span>Profit ${profitText(s)}</span></div>` +
            table(
              'Item|Pack|Qty|Supplier amount|Selling value|Profit',
              s.items.map((i) => [`<b>${esc(i.name)}</b>`, esc(i.packaging), i.packs, i.amountPaise ? money(i.amountPaise) : '—', money(i.revenuePaise), profitText(i)]),
            ) +
            `<details><summary>Orders (${s.orderRows.length})</summary>${table(
              'Order|Status|Packs|Supplier amount|Profit',
              s.orderRows.map((o) => [`<b>${esc(o.orderNo)}</b><small>${date(o.assignedAt)}</small>`, badge(o.status), o.packs, o.amountPaise ? money(o.amountPaise) : '—', profitText(o)]),
            )}</details>`,
        ),
      )
      .join('') || panel('No supplier orders', 'Orders appear here after you use “Dispatch for Packing”.')) +
    '<p><small>Gross profit = selling value after discounts and refunds − supplier amount. Delivery and other expenses are in Finance. Cancelled orders are not counted.</small></p>'
  );
}
A.fillRates = async () => {
  const { filled } = await api('/admin/supplier-report/fill-missing', 'POST');
  notice(filled ? `${filled} item lines updated` : 'No matching rate found. Set the supplier rate in Products first.');
  await render();
};

async function seoPage() {
  const d = await api('/admin/seo');
  const b = d.business || {};
  const pgMap = d.pages || {};
  const pageCards = seoPagesMeta
    .map(([key, label, defPath], idx) => {
      const pg = pgMap[key] || {};
      const urlPreview = (b.siteUrl || 'https://shivspecial.in').replace(/\/+$/, '') + (pg.path || defPath);
      return `<details ${idx === 0 ? 'open' : ''} data-seo-page="${key}">
        <summary>${esc(label)} · <small>${esc(pg.robots || 'index, follow')}</small></summary>
        <div class="seo-preview" data-preview="${key}">
          <div class="seo-url">${esc(urlPreview)}</div>
          <div class="seo-title">${esc(pg.title || b.brandName || '')}</div>
          <div class="seo-desc">${esc(pg.description || '')}</div>
        </div>
        <div class="columns">
          ${field('pg_' + key + '_title', 'Meta Title (50-65 chars recommended)', pg.title || '', 'text', 'required minlength="5" maxlength="120"')}
          ${select('pg_' + key + '_robots', 'Search Engine Indexing', ['index, follow', 'noindex, follow', 'noindex, nofollow'], pg.robots || 'index, follow')}
          ${field('pg_' + key + '_ogImage', 'Page OG Image URL (optional)', pg.ogImage || '', 'text', 'maxlength="500" placeholder="Leave blank for default social image"')}
        </div>
        <label>Meta Description (120-160 chars recommended)<textarea name="pg_${key}_description" required minlength="10" maxlength="320" rows="2">${esc(pg.description || '')}</textarea></label>
        <label>Page Keywords (comma-separated)<textarea name="pg_${key}_keywords" maxlength="400" rows="2">${esc(pg.keywords || '')}</textarea></label>
      </details>`;
    })
    .join('');

  setTimeout(() => {
    const formEl = $('#saveSeo');
    if (!formEl) return;
    formEl.addEventListener('input', (e) => {
      const m = e.target.name?.match(/^pg_([a-z-]+)_(title|description)$/);
      if (!m) return;
      const [, key] = m;
      const prev = formEl.querySelector(`[data-preview="${key}"]`);
      if (!prev) return;
      prev.querySelector('.seo-title').textContent = formEl.elements[`pg_${key}_title`]?.value || '';
      prev.querySelector('.seo-desc').textContent = formEl.elements[`pg_${key}_description`]?.value || '';
    });
  }, 50);

  return (
    panel(
      'Local Business & FSSAI SEO Profile (Samastipur, Bihar)',
      `<div class="between">
        <small>Powers Google LocalBusiness / FoodEstablishment JSON-LD schema, OpenGraph tags, dynamic Sitemap, and Samastipur product search visibility for Namkeen, Sweets, Murabba, Soan Papdi &amp; snacks.</small>
        <div class="row">
          <a class="btn" href="/robots.txt" target="_blank">View robots.txt ↗</a>
          <a class="btn" href="/sitemap.xml" target="_blank">View sitemap.xml ↗</a>
        </div>
      </div>` +
        form(
          'saveSeo',
          `<div class="columns">
            ${field('brandName', 'Brand / Website Name', b.brandName || '', 'text', 'required maxlength="120"')}
            ${field('legalName', 'Legal / FBO Name (FSSAI)', b.legalName || '', 'text', 'required maxlength="160"')}
            ${field('fssaiNumber', 'FSSAI Registration Number', b.fssaiNumber || '', 'text', 'required maxlength="40"')}
            ${field('businessType', 'Kind of Business', b.businessType || '', 'text', 'maxlength="160"')}
            ${field('siteUrl', 'Canonical Website URL', b.siteUrl || '', 'url', 'required')}
            ${field('phone', 'Primary Business Phone', b.phone || '', 'tel', 'maxlength="30"')}
            ${field('streetAddress', 'Street / Village / P.O. / Via', b.streetAddress || '', 'text', 'maxlength="240"')}
            ${field('locality', 'Sub-division / Locality', b.locality || 'Samastipur Sadar', 'text', 'maxlength="120"')}
            ${field('city', 'District / City', b.city || 'Samastipur', 'text', 'maxlength="100"')}
            ${field('state', 'State', b.state || 'Bihar', 'text', 'maxlength="100"')}
            ${field('postalCode', 'PIN Code', b.postalCode || '848130', 'text', 'maxlength="20"')}
            ${field('ogImage', 'Default Social Share (OG) Image URL', b.ogImage || '', 'text', 'maxlength="500"')}
          </div>
          <label>Food Specialties (Namkeen, Sweets, Murabba, Soan Papdi…)<textarea name="specialties" maxlength="400" rows="2">${esc(b.specialties || '')}</textarea></label>
          <label>Global Search Keywords (Samastipur local &amp; product keywords)<textarea name="globalKeywords" maxlength="600" rows="2">${esc(b.globalKeywords || '')}</textarea></label>
          <label>Service Areas Served (comma-separated blocks &amp; towns)<textarea name="serviceAreas" maxlength="600" rows="2">${esc(b.serviceAreas || '')}</textarea></label>
          <h3 style="margin-top:8px">Per-Page SEO Settings &amp; Live Google Preview</h3>
          ${pageCards}`,
          'Save All SEO Settings',
        ),
    )
  );
}

A.saveSeo = (v) => {
  const pagesPayload = {};
  for (const [key] of seoPagesMeta) {
    pagesPayload[key] = {
      title: (v[`pg_${key}_title`] || '').trim(),
      description: (v[`pg_${key}_description`] || '').trim(),
      keywords: (v[`pg_${key}_keywords`] || '').trim(),
      robots: v[`pg_${key}_robots`] || 'index, follow',
      ogImage: (v[`pg_${key}_ogImage`] || '').trim(),
    };
  }
  return save('/admin/seo', 'PUT', {
    business: {
      brandName: v.brandName.trim(),
      legalName: v.legalName.trim(),
      fssaiNumber: v.fssaiNumber.trim(),
      businessType: (v.businessType || '').trim(),
      siteUrl: v.siteUrl.trim(),
      phone: (v.phone || '').trim(),
      streetAddress: (v.streetAddress || '').trim(),
      locality: (v.locality || '').trim(),
      city: (v.city || '').trim(),
      state: (v.state || '').trim(),
      postalCode: (v.postalCode || '').trim(),
      ogImage: (v.ogImage || '').trim(),
      specialties: (v.specialties || '').trim(),
      globalKeywords: (v.globalKeywords || '').trim(),
      serviceAreas: (v.serviceAreas || '').trim(),
    },
    pages: pagesPayload,
  });
};

/* ---------- Coupons ---------- */
const codes = new Map();
async function coupons() {
  const scratch = F.kind === 'scratch';
  const d = await api('/admin/' + (scratch ? 'scratch-' : '') + 'coupons');
  return panel(
    'Coupons',
    bar(search() + select('kind', 'Type', ['regular', 'scratch'], F.kind)) +
      table(
        'Code|Discount|Minimum|Status|Actions',
        d.coupons
          .filter((c) => match(F.search, c.code, c.name, c.retailer))
          .map((c) => {
            codes.set(id(c), c);
            return [
              esc(c.code) + '<small>' + esc(c.retailer || c.name) + ' ' + esc(c.sourceOrder) + '</small>',
              money(c.discountPaise),
              money(c.minOrderPaise),
              badge(
                c.usedAt
                  ? 'used'
                  : c.reservedOrder
                    ? 'reserved'
                    : !c.active
                      ? 'inactive'
                      : c.endsAt && new Date(c.endsAt) < new Date()
                        ? 'expired'
                        : c.startsAt && new Date(c.startsAt) > new Date()
                          ? 'scheduled'
                          : 'active',
              ),
              btn('coupon', 'Edit', id(c)) + btn('removeCode', 'Delete', id(c), 'danger'),
            ];
          }),
      ),
    btn('coupon', '＋ Add coupon', '', 'primary'),
  );
}
const codePath = (c) =>
  '/admin/' + (c.type === 'scratch' ? 'scratch-' : '') + 'coupons' + (id(c) ? '/' + id(c) : '');
A.removeCode = (k) =>
  confirm('Delete coupon ' + codes.get(k).code + '?') && save(codePath(codes.get(k)), 'DELETE');
A.coupon = (k) => {
  const c = codes.get(k) || {},
    scratch = c.type === 'scratch';
  dialog(
    k ? 'Edit coupon' : 'New coupon',
    form(
      'editCode',
      (scratch
        ? ''
        : field('name', 'Name', c.name) +
          field('code', 'Code', c.code) +
          field('start', 'Starts (IST)', ist(c.startsAt), 'datetime-local', 'required') +
          field('end', 'Ends (IST)', ist(c.endsAt || Date.now() + 604800000), 'datetime-local', 'required') +
          check('active', 'Active', c.active !== false)) +
        cash('amount', 'Discount', c.discountPaise) +
        cash('minimum', 'Minimum order', c.minOrderPaise),
    ),
  );
  A.editCode = (v) =>
    save(codePath(c), k ? 'PATCH' : 'POST', {
      discountPaise: paise(v.amount),
      minOrderPaise: paise(v.minimum),
      ...(scratch
        ? {}
        : {
            name: v.name,
            code: v.code,
            startsAt: v.start + ':00+05:30',
            endsAt: v.end + ':00+05:30',
            active: !!v.active,
          }),
    });
};

/* ---------- People, Approvals & Buyer Reports ---------- */
const people = new Map();
function peopleTable(rows, mode) {
  return table(
    'Account|Role|Location|Status|Actions',
    rows.map((u) => {
      const k = id(u);
      people.set(k, u);
      return [
        esc(u.name) + '<small>' + esc(u.phone) + '</small>',
        pretty(u.role),
        esc(area(u)),
        mode === 'delete'
          ? date(u.deletionRequest?.requestedAt)
          : badge(u.approvalStatus || 'approved') + ' ' + badge(u.accountStatus || 'active'),
        mode === 'delete'
          ? btn('erase', 'Accept deletion', k, 'danger') + btn('decline', 'Reject', k)
          : btn('person', mode === 'pending' ? 'Review' : 'Profile', k),
      ];
    }),
  );
}
async function approvals() {
  const [pending, del] = await Promise.all([api('/admin/accounts/pending'), api('/admin/deletion-requests')]);
  return (
    panel('Pending approvals · ' + pending.length, peopleTable(pending, 'pending')) +
    panel('Account deletion requests', peopleTable(del.requests, 'delete'))
  );
}
for (const [key, op] of [
  ['erase', 'accept'],
  ['decline', 'reject'],
])
  A[key] = (k) =>
    confirm(
      (key === 'erase'
        ? 'Permanently delete account and personal information for '
        : 'Reject deletion request for ') +
        people.get(k).name +
        '?',
    ) && save('/admin/deletion-requests/' + k + '/' + op, 'PATCH');
async function accounts() {
  const rows =
    section === 'delivery'
      ? await api('/admin/delivery-accounts')
      : (await api('/admin/retailers/list')).retailers;
  const list = matching(rows, F).filter(
    (u) => !F.status || [u.accountStatus || 'active', u.approvalStatus || 'approved'].includes(F.status),
  );
  return panel(
    pages[section][0] + ' · ' + list.length,
    bar(
      (F.manage ? '<input type="hidden" name="manage" value="yes">' : '') +
        search() +
        locationFilters(rows, F) +
        select(
          'status',
          'Status',
          [['', 'All'], 'pending', 'approved', 'rejected', 'active', 'suspended', 'deleted'],
          F.status,
        ),
    ) + peopleTable(list),
  );
}
const personPath = (u) =>
  '/admin/' + (u.role === 'delivery' ? 'delivery-accounts' : 'retailers') + '/' + id(u);
const areas = [
  'Samastipur', 'Kalyanpur', 'Warisnagar', 'Khanpur', 'Pusa', 'Tajpur', 'Morwa', 'Patori',
  'Mohiuddinagar', 'Vidyapatinagar', 'Dalsinghsarai', 'Ujiarpur', 'Bibhutipur', 'Rosera',
  'Singhia', 'Shivajinagar', 'Hasanpur', 'Bithan', 'Sarairanjan', 'Musri Gharari',
];
A.person = (k) => {
  const u = people.get(k),
    d = u.role === 'delivery',
    path = personPath(u),
    deleted = u.accountStatus === 'deleted';
  dialog(
    u.name,
    `<div class="stack"><div class="row">${picture(u.avatarUrl)}${pretty(u.role)} ${badge(u.approvalStatus || 'approved')} ${badge(u.accountStatus || 'active')}</div><p>${esc(u.phone)} · ${esc(area(u))}<br>${esc(u.address)}</p>
 ${u.orderCount != null ? '<small>' + Number(u.orderCount) + ' orders · ' + Number(u.unitsPurchased || 0) + ' units · ' + money(u.totalSpentPaise) + '</small>' : ''}
 ${
   deleted
     ? ''
     : `<div class="row">${u.approvalStatus !== 'approved' ? btn('manage', 'Approve', 'approve', 'primary') : ''}${u.approvalStatus !== 'rejected' ? btn('manage', 'Reject', 'reject') : ''}${u.accountStatus === 'suspended' ? btn('manage', 'Activate', 'active') : btn('manage', 'Suspend', 'suspended')}${btn('manage', d ? 'Remove account' : 'Delete account', 'delete', 'danger')}</div>
 <details><summary>Edit profile</summary>${form('personEdit', field('name', 'Name', u.name) + field('phone', 'Phone', u.phone) + field('address', 'Address', u.address) + select('area', 'Area', [['', 'Keep existing'], ...areas], u.area) + (d ? field('city', 'City', u.city) : '') + field('photo', 'Profile photo', '', 'file', 'accept="image/*"'))}</details>
 ${d ? btn('history', 'Delivery, pickups & commission', k, 'primary') : btn('buyerHistory', 'View order history', k, 'primary')}`
 }</div>`,
  );
  A.manage = (op) => {
    if (
      !confirm(
        (op === 'delete' ? (d ? 'Deactivate and remove' : 'Permanently delete and unlink orders for') : op) +
          ' account for ' +
          u.name +
          '?',
      )
    )
      return;
    if (op === 'delete') return save(path, 'DELETE');
    if (['active', 'suspended'].includes(op)) return save(path + '/status', 'PATCH', { accountStatus: op });
    return save(path + '/' + op, 'PATCH');
  };
  A.personEdit = async ({ photo, ...v }) => {
    if (!v.area || v.area === u.area) delete v.area;
    if (photo?.size) v.avatarUrl = await upload(photo, 'profiles');
    return save(path + (d ? '/profile' : ''), 'PATCH', v);
  };
};
const buyerPeriod = [['all', 'All time'], ['today', 'Today'], ['week', 'This week'], ['month', 'This month']];
A.buyerPage = (k) => { F.page = Number(k); return render(); };
A.sellerMode = (k) => A.filter({ manage: k });
async function buyerReport() {
  const seller = section === 'sellers';
  if (seller && F.manage) return btn('sellerMode', '← Sales ranking') + (await accounts());
  const role = seller ? 'retailer' : 'customer';
  const { items, summary: s, page, size } = await api('/admin/buyers?' + new URLSearchParams({
    role, page: F.page || 1, period: F.period || 'all', search: F.search || '',
  }));
  const cards = items
    .map((u) => {
      const k = id(u);
      people.set(k, u);
      return `<article class="buyer-row">
      <span class="buyer-rank ${u.rank <= 3 && u.sales ? 'top' : ''}">#${u.rank}</span>
      <div><b>${esc(u.name)}</b><small>${esc(u.phone)} · ${esc(area(u))}</small></div>
      <div><b>${money(u.sales)}</b><small>${u.completed} kept / ${u.orders} orders</small></div>
      <div>${badge(u.accountStatus || 'active')} ${seller ? badge(u.approvalStatus || 'approved') : ''}<small>Last order · ${date(u.last)}</small></div>
      <div class="row">${seller ? btn('person', 'Profile', k) : ''}${btn('buyerHistory', 'Order history', k, 'primary')}</div>
    </article>`;
    })
    .join('');
  return (
    metrics([['Accounts', s.count, 'customers'], ['Orders', s.orders, 'orders'], ['Kept deliveries', s.completed, 'delivery'], ['Net sales', money(s.sales)]]) +
    panel(
      'Ranked by net sales',
      bar(field('search', 'Name, phone or area', F.search, 'search', 'maxlength="100"') + select('period', 'Orders placed', buyerPeriod, F.period)) +
        '<small>Order dates in IST. Sales include delivered orders after discounts and exclude goods received back.</small>' +
        (cards || '<div class="empty">No matching accounts</div>') +
        `<div class="between">${page > 1 ? btn('buyerPage', 'Previous', page - 1) : ''}<small>Page ${page}</small>${page * size < s.count ? btn('buyerPage', 'Next', page + 1) : ''}</div>`,
      (seller ? btn('sellerMode', 'Manage sellers', 'yes') : '') + btn('print', 'Print'),
    )
  );
}
A.buyerHistory = async (key) => {
  const [k, p = '1'] = key.split('/');
  const u = people.get(k), periodVal = F.period || 'all';
  const r = await api('/admin/buyers/' + k + '/orders?' + new URLSearchParams({ role: u.role, period: periodVal, page: p }));
  dialog(
    u.name,
    `<div class="stack"><p>${esc(u.phone)} · ${esc(area(u))}<br>${esc(u.address)}</p>
    <div class="between"><b>${buyerPeriod.find((x) => x[0] === periodVal)[1]}</b><b>${u.sales == null ? '' : money(u.sales) + ' net sales'}</b></div>
    ${r.items
      .map((o) => {
        const ret = o.returnRequest?.status;
        return panel(
          o.orderNo,
          `<div class="between"><small>${date(o.createdAt)} · ${pretty(o.paymentMethod)}</small>${badge(ret && ret !== 'none' ? 'Return · ' + ret : o.status)}</div>` +
            o.items.map((i) => `<div class="row">${picture(i.imageUrl)}<div><b>${esc(i.name)}</b><small>${esc(i.packaging)} · ${i.quantity} × ${money(i.unitPricePaise)}</small></div></div>`).join('') +
            `<div class="between"><b>Total ${money(o.totalPaise)}</b>${btn('findOrder', 'Open order', o.orderNo)}</div>`,
        );
      })
      .join('') || '<p>No orders in this period.</p>'}
    <div class="between">${r.page > 1 ? btn('buyerHistory', 'Previous', k + '/' + (r.page - 1)) : ''}${r.more ? btn('buyerHistory', 'Next', k + '/' + (r.page + 1)) : ''}</div></div>`,
  );
};
function period(k) {
  const to = today(),
    from =
      k === 'week'
        ? shift(to, -((new Date(to).getUTCDay() + 6) % 7))
        : k === 'month'
          ? to.slice(0, 8) + '01'
          : k === 'today'
            ? to
            : '';
  return { from, to: from ? to : '' };
}
const periods = (act) =>
  `<div class="row">${btn(act, 'Today', 'today')}${btn(act, 'This week', 'week')}${btn(act, 'This month', 'month')}</div>`;
A.history = (k) => {
  const u = people.get(k);
  let range = period('today'),
    rates = { d: 0, p: 0 },
    seq = 0;
  async function load(pageNum = 1) {
    const num = ++seq;
    const data = await api(personPath(u) + '/history?' + query({ ...range, page: pageNum }));
    if (num !== seq || !modal.open) return;
    const s = data.summary;
    dialog(
      u.name,
      `<div class="stack">${periods('partnerPeriod')}${btn('partnerPeriod', 'All time', 'all')}
 <form class="filters" id="partnerDates">${field('from', 'From', range.from, 'date')}${field('to', 'To', range.to, 'date')}${submit('Apply')}</form>
 ${metrics([['Delivered', s.deliveries, 'delivery'], ['Return pickups', s.pickups, 'returns'], ['Open', s.pending, 'orders'], ['Collected COD', money(s.codPaise)]])}
 <h3>Commission estimate</h3><div class="columns" id="rates">${cash('d', 'Per delivery', rates.d)}${cash('p', 'Per pickup', rates.p)}</div><b id="estimate"></b><small>Only completed work counts. Rates are temporary. No payout is sent.</small>
 ${table(
   'Order|Task|Status|Completed (IST)',
   data.items.map((r) => [
     btn('findOrder', r.orderNo, r.orderNo) + (r.products || []).map((i) => `<div class="row">${picture(i.imageUrl)}<small>${esc(i.name)}<br>${esc(i.packaging)} · Qty ${Number(i.quantity)}</small></div>`).join('') + '<small>Assigned ' + date(r.assigned) + '</small>',
     esc(r.kind),
     badge(r.status),
     date(r.done) + (r.done && !r.completed ? ' (outside period)' : ''),
   ]),
 )}
 <div class="row">${pageNum > 1 ? btn('partnerPage', 'Previous', pageNum - 1) : ''}Page ${pageNum} ${data.hasMore ? btn('partnerPage', 'Next', pageNum + 1) : ''}${btn('print', 'Print')}</div></div>`,
    );
    const calc = () => {
      const [d, p] = $('#rates').querySelectorAll('input');
      if (!d.validity.valid || !p.validity.valid) {
        $('#estimate').textContent = 'Check rates';
        return;
      }
      rates = { d: paise(d.value), p: paise(p.value) };
      $('#estimate').textContent =
        money(rates.d * s.deliveries) + ' + ' + money(rates.p * s.pickups) + ' = ' + money(rates.d * s.deliveries + rates.p * s.pickups);
    };
    $('#rates').oninput = calc;
    calc();
  }
  A.partnerDates = (v) => { range = v; return load(); };
  A.partnerPeriod = (v) => A.partnerDates(period(v));
  A.partnerPage = (n) => load(+n);
  return load();
};
A.range = (k) => A.filter(period(k));

/* ---------- Finance, Payments, Reports, Inbox, Settings ---------- */
async function finance() {
  const { from, to, page: pg = 1 } = F.from && F.to ? F : period('month');
  F = { from, to, page: pg };
  const q = query({ from, to });
  const [s, e, ledger] = await Promise.all([
    api('/admin/finance-summary?' + q),
    api('/admin/expenses?' + q + '&page=' + pg),
    api('/admin/finance/ledger?' + q),
  ]);
  const costs = e.totals.reduce((sum, r) => sum + r.amount, 0),
    result = s.netCollectedPaise - costs;
  return (
    panel('Cash basis · IST', periods('range') + bar(dates()), btn('expense', '＋ Record expense', '', 'primary')) +
    metrics([
      ['Net collected', money(s.netCollectedPaise)],
      ['Completed refunds', money(s.totalCompletedRefundsPaise), 'returns'],
      ['Expenses', money(costs), 'payments'],
      [result < 0 ? 'Estimated loss' : 'Estimated profit', money(Math.abs(result)), 'reports'],
    ]) +
    `<div class="columns">${panel(
      'Collections',
      table('Source|Amount', [
        ['Online', money(s.onlineCollectedPaise)],
        ['Cash', money(s.cashCollectedPaise)],
        ['Online refunded', money(s.successfulOnlineRefundPaise)],
        ['Cash refunded', money(s.completedCashRefundPaise)],
      ]),
    )}${panel(
      'Profit & loss estimate',
      `<p>Collections − completed refunds − recorded expenses. Include the cost of goods sold and commissions manually. Unrecorded costs are excluded.</p>` +
        table('Category|Amount', e.totals.map((r) => [esc(r._id), money(r.amount)])),
    )}</div>` +
    panel(
      'Expense history',
      table(
        'Date|Category|Note|Amount|',
        e.items.map((r) => [
          esc(r.date),
          esc(r.category),
          esc(r.note),
          money(r.amountPaise),
          r.voidedAt ? badge('voided') : btn('void', 'Void', id(r), 'danger'),
        ]),
      ) + `<div class="actions">${pg > 1 ? btn('costPage', 'Previous', pg - 1) : ''}${e.hasMore ? btn('costPage', 'Next', pg + 1) : ''}</div>`,
    ) +
    panel(
      'Ledger · latest 100',
      table(
        'Order|Date|Transaction|Status|Amount',
        ledger.map((r) => [esc(r.orderNumber), date(r.occurredAt), pretty(r.transactionType), badge(r.transactionStatus), money(r.amountPaise)]),
      ),
      link('reports', 'Exports'),
    )
  );
}
A.costPage = (k) => { F.page = +k; return render(); };
A.void = (k) =>
  confirm('Void this expense? It will remain in history and stop counting toward expenses.') &&
  save('/admin/expenses/' + k + '/void', 'PATCH');
A.expense = () => {
  const key = crypto.randomUUID();
  dialog(
    'Record an expense',
    form(
      'recordExpense',
      select('category', 'Category', ['Goods sold', 'Delivery commission', 'Packaging', 'Gateway fees', 'Wages', 'Rent', 'Other']) +
        field('date', 'Date (IST)', today(), 'date', 'required max="' + today() + '"') +
        cash('amount', 'Amount') +
        field('note', 'Note', '', 'text', 'maxlength="200"') +
        '<small>Records a cost only. No money is transferred.</small>',
    ),
  );
  A.recordExpense = async ({ amount, ...v }) => {
    if (paise(amount) <= 0) throw Error('Enter an amount above zero');
    await api('/admin/expenses', 'POST', { key, amountPaise: paise(amount), ...v });
    if (v.date < F.from || v.date > F.to) F = { from: v.date, to: v.date };
    F.page = 1;
    modal.close();
    notice('Expense recorded');
    return render();
  };
};
async function payments() {
  const kind = F.kind || 'payments',
    d = await page('/admin/' + kind, { date: F.date, search: literal(F.search) });
  return panel(
    'Gateway transactions',
    bar(select('kind', 'Type', ['payments', 'refunds'], kind) + search() + field('date', 'Date', F.date, 'date')) +
      table(
        'Order|Date|Amount|Status|',
        d.items.map((t) => [
          esc(t.orderNumber) + '<small>' + esc(t.cashfreePaymentId || t.cashfreeRefundId) + '</small>',
          date(t.createdAt),
          money(t.amountPaise),
          badge(t.paymentStatus || t.status),
          btn('refreshTxn', 'Check status', id(t)),
        ]),
      ) +
      pager(d),
  );
}
A.refreshTxn = (k) =>
  confirm('Sync this transaction with Cashfree? This can update the order status.') &&
  save('/admin/' + (F.kind || 'payments') + '/' + k + '/refresh', 'POST');
async function reports() {
  const { routes } = await api('/admin/reports/routes');
  return (
    metrics([
      ['Orders', routes.reduce((s, r) => s + r.orders, 0), 'orders'],
      ['Order value incl. cancelled', money(routes.reduce((s, r) => s + r.valuePaise, 0))],
    ]) +
    panel(
      'Download report',
      form(
        'exportReport',
        `<div class="columns">${select('type', 'Report', ['collections', 'net-collection', 'refunds', 'pending-refunds', 'completed-refunds'])}${select('format', 'File', ['csv', 'xls', 'pdf'])}${dates()}</div><small>Leave dates blank for all time. Refund reports include up to 5,000 records.</small>`,
        'Download',
      ),
    ) +
    panel(
      'Route breakdown · all time',
      table(
        'Area|Status|Orders|Value',
        routes.map((r) => [esc(r.area), badge(r.status), Number(r.orders), money(r.valuePaise)]),
      ),
      btn('print', 'Print'),
    )
  );
}
A.exportReport = async (v) => {
  const blob = await api('/admin/reports/export?' + query(v), 'GET', null, true);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = v.type + '.' + v.format;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
};
async function inbox() {
  const d = await page('/notifications');
  return panel(
    'Unread · ' + d.unreadCount,
    d.items
      .map(
        (n) =>
          `<article class="line"><b>${esc(n.title)}</b><p>${esc(n.body)}</p><small>${date(n.createdAt)}</small> ${n.readAt ? '' : btn('read', 'Mark read', id(n))}</article>`,
      )
      .join('') + pager(d),
    btn('readAll', 'Read all'),
  );
}
A.read = (k) => save('/notifications/' + k + '/read', 'PATCH');
A.readAll = () => save('/notifications/read-all', 'POST');
async function settings() {
  const [u, c, loc] = await Promise.all([api('/users/me'), api('/support-contact'), api('/locations')]);
  A.storeLocations = (_, f) => {
    const on = (k) => f.elements[k].checked;
    const locationsPayload = loc.locations.map((s, i) => ({
      state: s.state,
      enabled: on('s' + i),
      districts: s.districts.map((d, j) => ({
        name: d.name,
        enabled: on('d' + i + '-' + j),
        blocks: d.blocks.map((b, k) => ({ name: b.name, enabled: on('b' + i + '-' + j + '-' + k) })),
      })),
    }));
    if (confirm('Save availability changes for all service areas?'))
      return save('/admin/locations', 'PUT', { locations: locationsPayload });
  };
  return (
    `<div class="columns">${panel('My profile', form('myProfile', picture(u.avatarUrl) + field('photo', 'Photo', '', 'file', 'accept="image/*"') + field('name', 'Name', u.name) + field('phone', 'Phone', u.phone) + field('address', 'Address', u.address)))}${panel('Customer support', form('support', field('phone', 'Support phone', c.phone) + field('email', 'Support email', c.email, 'email')))}</div>` +
    panel(
      'Service locations',
      form(
        'storeLocations',
        loc.locations
          .map(
            (s, i) => `<details><summary>${esc(s.state)}</summary>${check('s' + i, 'Enable state', s.enabled)}
 ${s.districts.map((d, j) => `<details><summary>${esc(d.name)}</summary>${check('d' + i + '-' + j, 'Enable district', d.enabled)}<div class="columns">${d.blocks.map((b, k) => check('b' + i + '-' + j + '-' + k, b.name, b.enabled)).join('')}</div></details>`).join('')}</details>`,
          )
          .join(''),
        'Save service areas',
      ),
    )
  );
}
A.support = (v) => save('/admin/support-contact', 'PUT', v);
A.myProfile = async ({ photo, ...v }) => {
  if (photo?.size) v.avatarUrl = await upload(photo, 'profiles');
  me = await api('/users/me', 'PATCH', v);
  localStorage.setItem('shiv_user', JSON.stringify(me));
  $('#me').textContent = me.name[0];
  notice('Profile saved');
  return render();
};
start();
