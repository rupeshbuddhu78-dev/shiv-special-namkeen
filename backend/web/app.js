const API = ['localhost', '127.0.0.1'].includes(location.hostname)
  ? '/api'
  : 'https://api.shivspecial.in/api';

const state = {
  token: localStorage.getItem('shiv_token'),
  user: JSON.parse(localStorage.getItem('shiv_user') || 'null'),
  products: [],
  categories: [],
  selectedCategory: new URLSearchParams(location.search).get('category') || 'all',
  packs: {},
  resumeCheckout: false,
  cart: JSON.parse(localStorage.getItem('shiv_cart') || '[]'),
  locations: [],
  coupons: [],
  otpRequest: null,
  phoneVerified: false,
  cashfreePrepared: null,
  supportContact: { phone: '9973094964', email: '' },
};

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const money = (p) => `₹${(Number(p || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const idOf = (x) => x?.id || x?._id;
function escW(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
function safeUrl(url) {
  const s = String(url || '').trim();
  return /^https?:\/\//i.test(s) || s.startsWith('/') ? s : '';
}
function telLinkHtml(phone) {
  const raw = String(phone || '').trim();
  if (!raw) return '';
  return `<a class="tel-link" href="tel:${raw.replace(/[^0-9+]/g, '')}">📞 ${escW(raw)}</a>`;
}
function friendlyStatus(status) {
  if (status === 'packing_assigned') return 'Preparing pack';
  return String(status || 'pending').replace(/_/g, ' ');
}
function toast(message, error = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (error ? ' error' : '');
  el.textContent = message;
  // One message at a time, so quick taps on + do not cover the page.
  $('#toast-root')?.replaceChildren(el);
  setTimeout(() => el.classList.add('leaving'), 3200);
  setTimeout(() => el.remove(), 3700);
}
async function api(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
  };
  const r = await fetch(API + path, { ...options, headers: { ...headers, ...(options.headers || {}) } });
  let d = {};
  try {
    d = await r.json();
  } catch {}
  if (!r.ok) throw Error(d.error || d.message || `Request failed (${r.status})`);
  return d;
}
function saveAuth(data) {
  state.token = data.token;
  state.user = data.user;
  localStorage.setItem('shiv_token', state.token);
  localStorage.setItem('shiv_user', JSON.stringify(state.user));
  updateAuthButton();
}
function clearAuth() {
  // Retailer rates must not stay visible to the next person on this device.
  if (state.user?.role === 'retailer') {
    state.cart = [];
    localStorage.removeItem('shiv_cart');
  }
  state.token = null;
  state.user = null;
  localStorage.removeItem('shiv_token');
  localStorage.removeItem('shiv_user');
  updateAuthButton();
}
function redirectForRole(role) {
  if (role === 'admin') {
    location.replace('/admin.html');
    return true;
  }
  if (role === 'supplier') {
    location.replace('/supplier.html');
    return true;
  }
  return false;
}
function updateAuthButton() {
  const authBtn = $('#auth-btn');
  if (authBtn) authBtn.textContent = state.user ? String(state.user.name || 'Account').split(' ')[0] : 'Login';
  const tabLabel = $('#tab-account-label');
  if (tabLabel) tabLabel.textContent = state.user ? 'Account' : 'Login';
  const countEl = $('#cart-count');
  const count = state.cart.reduce((a, x) => a + x.quantity, 0);
  if (countEl) countEl.textContent = count;
  const tabCount = $('#tab-cart-count');
  if (tabCount) tabCount.textContent = count || '';
}
function openModal(id) {
  $('#' + id)?.classList.add('open');
  document.body.classList.add('modal-open');
}
function closeModal(id) {
  $('#' + id)?.classList.remove('open');
  if (!document.querySelector('.modal-backdrop.open')) document.body.classList.remove('modal-open');
}
function imageFor(p) {
  return safeUrl(p.imageUrl || (p.imageUrls && p.imageUrls[0]) || '');
}
function productImages(p) {
  const list = [...(p.imageUrls || [])];
  if (p.imageUrl && !list.includes(p.imageUrl)) list.unshift(p.imageUrl);
  return list.map(safeUrl).filter(Boolean);
}
function dealFor(product) {
  return product?.deals?.[state.user?.role || 'customer'];
}
function dealText(product, applied = false) {
  const rule = dealFor(product);
  if (!rule) return '';
  return applied ? `${money(rule.offPaise)} offer, once per order` : `${money(rule.offPaise)} off on ${money(rule.minPaise)}+ of this product`;
}
// When one pack alone reaches the offer's minimum spend, show the price with
// the offer already taken off, as at checkout.
function buyerPrice(p, pack) {
  const price = Number(pack?.pricePaise || 0);
  const mrp = packMrp(p, pack);
  const rule = dealFor(p);
  if (!rule || price < rule.minPaise || rule.offPaise >= price) return { price, mrp, offer: false };
  return { price: price - rule.offPaise, mrp: Math.max(mrp, price), offer: true };
}
function cartSavings() {
  const grouped = new Map();
  for (const line of state.cart) {
    grouped.set(line.productId, (grouped.get(line.productId) || 0) + line.unitPricePaise * line.quantity);
  }
  let savings = 0;
  for (const [id, total] of grouped) {
    const rule = dealFor(state.products.find((p) => idOf(p) === id));
    if (rule && total >= rule.minPaise) savings += rule.offPaise;
  }
  return savings;
}

/* ---------- Prices ---------- */
const enabledPacks = (p) => (p?.packaging || []).filter((x) => x.enabled !== false);
// Price before discount. Older single-pack products keep it on the product.
function packMrp(p, pack) {
  const price = Number(pack?.pricePaise || 0);
  const own = Number(pack?.mrpPaise || 0);
  const mrp = own || ((p?.packaging || []).length === 1 ? Number(p?.mrpPaise || 0) : 0);
  return mrp > price ? mrp : 0;
}
const percentOff = (mrp, price) => (mrp > price ? Math.floor(((mrp - price) * 100) / mrp) : 0);
function priceHtml(price, mrp, quantity = 1) {
  const off = percentOff(mrp, price);
  return `<div class="price-row"><b>${money(price * quantity)}</b>${mrp > price ? `<s>${money(mrp * quantity)}</s>` : ''}${off ? `<em>${off}% off</em>` : ''}</div>`;
}
const productById = (id) => state.products.find((p) => String(idOf(p)) === String(id));
const cartQuantity = (id, packaging) =>
  state.cart.find((x) => String(x.productId) === String(id) && x.packaging === packaging)?.quantity || 0;
function selectedPack(p) {
  const packs = enabledPacks(p);
  return packs.find((x) => x.name === state.packs[idOf(p)]) || packs[0];
}

/* ---------- Categories ---------- */
function sameCategory(p, name) {
  return String(p.category || '').trim().toLowerCase() === String(name || '').trim().toLowerCase();
}
function setCategory(name) {
  state.selectedCategory = name;
  renderCategoryBar();
  renderProducts();
  $('#catalog')?.scrollIntoView({ block: 'start' });
}
function renderCategoryBar() {
  const el = $('#category-tabs');
  if (!el) return;
  const items = state.categories
    .map((c) => ({ name: String(c.name || '').trim(), first: state.products.find((p) => sameCategory(p, c.name) && imageFor(p)) }))
    .filter((c) => c.name);
  const wanted = String(state.selectedCategory || 'all').toLowerCase();
  state.selectedCategory = items.find((c) => c.name.toLowerCase() === wanted)?.name || 'all';
  const tile = (name, label, image) =>
    `<button type="button" class="cat-tile ${state.selectedCategory === name ? 'active' : ''}" data-cat="${escW(name)}" aria-pressed="${state.selectedCategory === name}"><span class="pic">${image ? `<img src="${escW(image)}" alt="" loading="lazy" />` : escW(label[0].toUpperCase())}</span>${escW(label)}</button>`;
  el.innerHTML = tile('all', 'All', '/brand-logo-small.webp') + items.map((c) => tile(c.name, c.name, c.first ? imageFor(c.first) : '')).join('');
}

/* ---------- Product cards ---------- */
function actionHtml(p, packaging) {
  const id = escW(idOf(p));
  const pack = escW(packaging);
  if (p.inStock === false || !packaging) return '<button type="button" class="add" disabled>Out of stock</button>';
  const quantity = cartQuantity(idOf(p), packaging);
  return quantity
    ? `<div class="stepper"><button type="button" data-step="-1" data-id="${id}" data-pack="${pack}" aria-label="Remove one ${escW(p.name)}">−</button><span aria-live="polite">${quantity}</span><button type="button" data-step="1" data-id="${id}" data-pack="${pack}" aria-label="Add one more ${escW(p.name)}">+</button></div>`
    : `<button type="button" class="add" data-step="1" data-id="${id}" data-pack="${pack}">Add to cart</button>`;
}
function renderProductCard(p) {
  const id = escW(idOf(p));
  const packs = enabledPacks(p);
  const pack = selectedPack(p);
  const image = imageFor(p);
  const { price, mrp, offer } = buyerPrice(p, pack);
  const off = mrp > price ? mrp - price : 0;
  const sold = p.inStock === false || !pack;
  return `<article class="pcard ${sold ? 'sold' : ''}" data-product="${id}">
    <button type="button" class="pcard-img" data-open="${id}" aria-label="View ${escW(p.name)}">
      ${image ? `<img src="${escW(image)}" alt="${escW(p.name)}" loading="lazy" />` : '<span class="no-photo">Photo coming soon</span>'}
      ${off ? `<span class="off-tag">${money(off)} off</span>` : ''}${sold ? '<span class="sold-tag">Out of stock</span>' : ''}
    </button>
    <div class="pcard-body">
      <h3><button type="button" data-open="${id}">${escW(p.name)}</button></h3>
      <p class="pcard-desc">${escW(p.description || 'Freshly packed by Shiv Special, Samastipur.')}</p>
      ${packs.length > 1 ? `<select data-pack-for="${id}" aria-label="Choose pack of ${escW(p.name)}">${packs.map((x) => `<option value="${escW(x.name)}" ${x.name === pack.name ? 'selected' : ''}>${escW(x.name)}</option>`).join('')}</select>` : `<span class="pack-one">${escW(pack?.name || '')}</span>`}
      ${pack ? priceHtml(price, mrp) : ''}
      ${dealText(p) ? `<span class="extra-offer">${dealText(p, offer)}</span>` : ''}
      <div class="pcard-action">${actionHtml(p, pack?.name)}</div>
    </div>
  </article>`;
}
function shelf(title, items, { category = '', grid = false, note = '' } = {}) {
  return `<section class="shelf"><div class="shelf-head"><div><h2>${escW(title)}</h2>${note ? `<small>${escW(note)}</small>` : ''}</div>${category ? `<button type="button" data-cat="${escW(category)}">View all</button>` : ''}</div><div class="${grid ? 'shelf-grid' : 'shelf-row'}">${items.map(renderProductCard).join('')}</div></section>`;
}
function renderProducts() {
  const grid = $('#product-grid');
  if (!grid) return;
  const words = ($('#product-search')?.value || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const cat = state.selectedCategory || 'all';
  const text = (p) => `${p.name} ${p.category || ''} ${p.description || ''}`.toLowerCase();
  const browsing = !words.length && cat === 'all';
  document.querySelectorAll('.banner, .assure').forEach((el) => { el.hidden = !browsing; });
  const list = state.products.filter((p) => words.every((w) => text(p).includes(w)) && (cat === 'all' || sameCategory(p, cat)));
  if (!list.length) {
    grid.innerHTML = `<div class="empty-state">${state.products.length ? 'No product matches this. Try another word or choose All.' : 'No products are available right now. Please check again soon.'}</div>`;
    return;
  }
  if (!browsing) {
    const count = `${list.length} product${list.length === 1 ? '' : 's'}`;
    grid.innerHTML = shelf(words.length ? 'Search results' : cat, list, { grid: true, note: count });
    return;
  }
  const best = (p) => Math.max(0, ...enabledPacks(p).map((x) => percentOff(buyerPrice(p, x).mrp, buyerPrice(p, x).price)));
  const offers = list.filter((p) => p.inStock !== false && best(p) > 0).sort((a, b) => best(b) - best(a)).slice(0, 12);
  const sections = offers.length ? [shelf('Best discounts', offers)] : [];
  const shown = new Set();
  for (const c of state.categories) {
    const group = list.filter((p) => sameCategory(p, c.name));
    if (!group.length) continue;
    group.forEach((p) => shown.add(p));
    sections.push(shelf(c.name, group, { category: c.name, note: c.description }));
  }
  const rest = list.filter((p) => !shown.has(p));
  if (rest.length) sections.push(shelf(shown.size ? 'More products' : 'All products', rest, { grid: true }));
  // Each shelf is separate, so the gap comes from the wrapper.
  grid.innerHTML = `<div class="shelves">${sections.join('')}</div>`;
}
// Update buttons in place so shelves keep their scroll position.
function refreshActions(id) {
  const p = productById(id);
  if (!p) return;
  document.querySelectorAll('[data-product]').forEach((card) => {
    if (card.dataset.product === String(id)) card.querySelector('.pcard-action').innerHTML = actionHtml(p, selectedPack(p)?.name);
  });
  const detail = $('#product-detail');
  if (detail?.dataset.id === String(id)) detail.querySelector('.pd-add').innerHTML = actionHtml(p, selectedPack(p)?.name);
}

/* ---------- Product details ---------- */
function openProduct(id, image = 0) {
  const p = productById(id);
  if (!p) return;
  const pack = selectedPack(p);
  const images = productImages(p);
  const offer = p.scratchOffer;
  const el = $('#product-detail');
  el.dataset.id = String(id);
  el.innerHTML = `<div class="pd">
    <div class="pd-media"><div class="pd-main">${images.length ? `<img src="${escW(images[image] || images[0])}" alt="${escW(p.name)}" />` : '<span class="no-photo">Photo coming soon</span>'}</div>
      ${images.length > 1 ? `<div class="pd-thumbs">${images.map((src, i) => `<button type="button" class="${i === image ? 'active' : ''}" data-photo="${i}" aria-label="Photo ${i + 1}"><img src="${escW(src)}" alt="" /></button>`).join('')}</div>` : ''}</div>
    <div class="pd-info">
      <div><small class="muted">${escW(p.category || '')}</small><h2>${escW(p.name)}</h2></div>
      ${pack ? priceHtml(buyerPrice(p, pack).price, buyerPrice(p, pack).mrp) : ''}
      <div class="pd-packs">${enabledPacks(p).map((x) => `<button type="button" class="${x.name === pack?.name ? 'active' : ''}" data-choose-pack="${escW(x.name)}"><b>${escW(x.name)}</b>${money(buyerPrice(p, x).price)}</button>`).join('')}</div>
      <div class="pd-buy"><div class="pd-add">${actionHtml(p, pack?.name)}</div>${p.inStock === false || !pack ? '' : '<button type="button" class="buy" data-buy>Buy now</button>'}</div>
      ${dealText(p) ? `<div class="offer-box">${dealText(p)}</div>` : ''}
      ${offer?.enabled && Number(offer.rewardPaise) > 0 ? `<div class="offer-box">Pay online and get a ${money(offer.rewardPaise)} scratch coupon after ${[Number(offer.minQuantity) > 0 ? `${offer.minQuantity} packs` : '', Number(offer.minSpendPaise) > 0 ? `${money(offer.minSpendPaise)} spend on this product` : ''].filter(Boolean).join(' or ')}.</div>` : ''}
      ${p.nonRefundable === true ? '<div class="warn-box">No return or refund on this product.</div>' : ''}
      <p class="pd-desc">${escW(p.description || 'Freshly prepared by Shiv Special, Samastipur.')}</p>
    </div></div>`;
  openModal('product-modal');
}

async function loadProducts() {
  const publicCatalogue = () => api('/products/public');
  try {
    // Only approved retailers get the retailer catalogue. Everyone else,
    // including guests, shops from the customer catalogue.
    const buyer = ['customer', 'retailer'].includes(state.user?.role) && (state.user.approvalStatus || 'approved') === 'approved';
    const audience = buyer && state.user.role === 'retailer' ? 'retailer' : 'customer';
    const [d, catData] = await Promise.all([
      buyer && state.token ? api('/products') : publicCatalogue(),
      api(`/categories?audience=${audience}`).catch(() => ({ categories: [] })),
    ]);
    state.products = Array.isArray(d) ? d : d.products || d.items || d.data || [];
    state.categories = Array.isArray(catData?.categories) ? catData.categories : [];
    const note = $('#role-note');
    if (note) {
      const pending = state.user?.role === 'retailer' && !buyer;
      note.hidden = !(audience === 'retailer' || pending);
      note.textContent = pending
        ? 'Your retailer account is waiting for admin approval. Retailer products and rates will show here after approval.'
        : 'You are seeing retailer products and retailer rates.';
    }
    syncCart();
    renderCategoryBar();
    renderProducts();
  } catch (e) {
    $('#product-grid').innerHTML = '<div class="empty-state">Products could not load. Check your internet and refresh the page.</div>';
    toast(e.message, true);
  }
}

/* ---------- Cart ---------- */
// Prices, stock and the catalogue can change after something was added, for
// example when a guest signs in as a retailer.
function syncCart() {
  const before = state.cart.length;
  state.cart = state.cart.flatMap((line) => {
    const p = productById(line.productId);
    const pack = enabledPacks(p).find((x) => x.name === line.packaging);
    if (!p || !pack || p.inStock === false) return [];
    return [{ ...line, name: p.name, image: imageFor(p), unitPricePaise: pack.pricePaise, unitMrpPaise: packMrp(p, pack) }];
  });
  const removed = before - state.cart.length;
  if (removed) toast(`${removed} item${removed === 1 ? ' is' : 's are'} no longer available for this account and left the cart.`);
  persistCart();
  renderCart();
}
function changeCart(id, packaging, change) {
  const p = productById(id);
  const line = state.cart.find((x) => String(x.productId) === String(id) && x.packaging === packaging);
  if (line) {
    line.quantity += change;
    if (line.quantity < 1) state.cart.splice(state.cart.indexOf(line), 1);
  } else if (change > 0) {
    const pack = enabledPacks(p).find((x) => x.name === packaging);
    if (!pack || p.inStock === false) return toast('This item is currently unavailable.', true);
    state.cart.push({ productId: idOf(p), name: p.name, image: imageFor(p), packaging, quantity: 1, unitPricePaise: pack.pricePaise, unitMrpPaise: packMrp(p, pack) });
    toast(`${p.name} added to cart`);
  }
  persistCart();
  renderCart();
  refreshActions(id);
}
function persistCart() {
  localStorage.setItem('shiv_cart', JSON.stringify(state.cart));
  updateAuthButton();
}
function renderCart() {
  const lines = $('#cart-lines');
  if (!lines) return;
  const count = state.cart.reduce((a, x) => a + x.quantity, 0);
  $('#checkout-btn').disabled = !count;
  $('#cart-hint').hidden = Boolean(state.user);
  if (!count) {
    lines.innerHTML = '<div class="empty-state">Your cart is empty. Add a product to start your order.</div>';
    $('#cart-bill').innerHTML = '';
    $('#cart-saved').hidden = true;
    return;
  }
  lines.innerHTML = state.cart
    .map((x) => {
      const id = escW(x.productId);
      const pack = escW(x.packaging);
      const step = (change, label, text) => `<button type="button" data-step="${change}" data-id="${id}" data-pack="${pack}" aria-label="${label} ${escW(x.name)}">${text}</button>`;
      return `<div class="cart-line"><div class="cart-line-img">${safeUrl(x.image) ? `<img src="${escW(safeUrl(x.image))}" alt="" style="width:100%;height:100%;object-fit:contain" />` : ''}</div><div style="flex:1;min-width:0"><h4>${escW(x.name)}</h4><small>${pack}</small>${priceHtml(x.unitPricePaise, Number(x.unitMrpPaise || 0), x.quantity)}<div class="cart-line-foot"><div class="stepper">${step(-1, 'Remove one', '−')}<span>${Number(x.quantity)}</span>${step(1, 'Add one more', '+')}</div><button type="button" class="link-btn" data-step="${-x.quantity}" data-id="${id}" data-pack="${pack}">Remove</button></div></div></div>`;
    })
    .join('');
  const price = state.cart.reduce((a, x) => a + x.unitPricePaise * x.quantity, 0);
  const full = state.cart.reduce((a, x) => a + Math.max(Number(x.unitMrpPaise || 0), x.unitPricePaise) * x.quantity, 0);
  const deal = cartSavings();
  const total = price - deal;
  const row = (label, value, cls = '') => `<div class="${cls}"><dt>${label}</dt><dd>${value}</dd></div>`;
  $('#cart-bill').innerHTML =
    row(`Price (${count} pack${count === 1 ? '' : 's'})`, money(full)) +
    (full > price ? row('Discount', `− ${money(full - price)}`, 'less') : '') +
    (deal ? row('Extra product offer', `− ${money(deal)}`, 'less') : '') +
    row('Total', money(total), 'sum');
  $('#cart-saved').hidden = full <= total;
  $('#cart-saved').textContent = `You save ${money(full - total)} on this order`;
  $('#checkout-total').textContent = money(total);
}
function openCart() {
  $('#cart-drawer').classList.add('open');
  $('#drawer-overlay').classList.add('show');
}

function openLogin(tab = 'login', forCheckout = false) {
  state.resumeCheckout = forCheckout;
  $('#login-title').textContent = forCheckout ? 'Login to place your order' : 'Login to your account';
  document.querySelector(`[data-auth-tab="${tab}"]`).click();
  openModal('auth-modal');
}
function requireLogin(forCheckout = false) {
  if (!state.user) {
    openLogin(forCheckout ? 'register' : 'login', forCheckout);
    return false;
  }
  return true;
}
// After login or sign-up from the cart, continue with the same order.
function resumeCheckout() {
  const resume = state.resumeCheckout && state.cart.length > 0;
  state.resumeCheckout = false;
  const approved = (state.user?.approvalStatus || 'approved') === 'approved';
  if (resume && approved && ['customer', 'retailer'].includes(state.user?.role)) checkout();
}

async function login() {
  try {
    const d = await api('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone: $('#login-phone').value.trim(), password: $('#login-password').value }),
    });
    saveAuth(d);
    if (redirectForRole(d.user?.role)) return;
    await loadProducts();
    closeModal('auth-modal');
    toast(d.pending ? 'Your account is awaiting admin approval.' : 'You are logged in');
    resumeCheckout();
    if (location.hash === '#orders') loadDashboard();
  } catch (e) {
    toast(e.message, true);
  }
}

async function sendOtp() {
  try {
    const d = await api('/auth/otp/send', { method: 'POST', body: JSON.stringify({ destination: $('#reg-phone').value.trim() }) });
    state.otpRequest = d.requestId;
    $('#otp-row').classList.remove('hidden');
    toast('OTP sent to your phone');
  } catch (e) {
    toast(e.message, true);
  }
}

async function verifyOtp() {
  try {
    const d = await api('/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ destination: $('#reg-phone').value.trim(), requestId: state.otpRequest, otp: $('#reg-otp').value.trim() }),
    });
    state.phoneVerified = d.verified;
    state.phoneVerificationToken = d.phoneVerificationToken;
    toast('Phone verified successfully');
  } catch (e) {
    toast(e.message, true);
  }
}

function fillLocations() {
  const states = state.locations || [];
  $('#reg-state').innerHTML = states.map((x) => `<option value="${escW(x.state)}">${escW(x.state)}</option>`).join('');
  const updateDistrict = () => {
    const s = states.find((x) => x.state === $('#reg-state').value);
    $('#reg-district').innerHTML = (s?.districts || []).filter((x) => x.enabled).map((x) => `<option>${escW(x.name)}</option>`).join('');
    updateBlocks();
  };
  const updateBlocks = () => {
    const s = states.find((x) => x.state === $('#reg-state').value);
    const d = s?.districts?.find((x) => x.name === $('#reg-district').value);
    $('#reg-block').innerHTML = (d?.blocks || []).filter((x) => x.enabled).map((x) => `<option>${escW(x.name)}</option>`).join('');
  };
  if ($('#reg-role').value === 'customer') $('#reg-state').insertAdjacentHTML('afterbegin', '<option selected value="">Choose state</option>');
  $('#reg-state').onchange = updateDistrict;
  $('#reg-district').onchange = updateBlocks;
  updateDistrict();
  const areas = [
    'Samastipur', 'Kalyanpur', 'Warisnagar', 'Khanpur', 'Pusa', 'Tajpur', 'Morwa', 'Patori',
    'Mohiuddinagar', 'Vidyapatinagar', 'Dalsinghsarai', 'Ujiarpur', 'Bibhutipur', 'Rosera',
    'Singhia', 'Shivajinagar', 'Hasanpur', 'Bithan', 'Sarairanjan', 'Musri Gharari',
  ];
  $('#reg-area').innerHTML = areas.map((x) => `<option>${escW(x)}</option>`).join('');
}

function updateRegistrationFields() {
  if (state.locations?.length) fillLocations();
  const role = $('#reg-role').value;
  // Customers only need name, phone and address, so sign-up stays short.
  $('#reg-location-fields').classList.toggle('hidden', role === 'customer');
  $('#reg-area').closest('label').hidden = role === 'customer';
  $('#reg-approval-note').textContent =
    role === 'customer'
      ? 'Customer accounts are active immediately. No admin approval is needed.'
      : 'Seller and delivery accounts are created pending admin approval.';
}

async function loadLocations() {
  try {
    const d = await api('/locations');
    state.locations = d.locations || [];
    fillLocations();
  } catch {}
}

async function loadCoupons() {
  if (!state.token || !['retailer', 'customer'].includes(state.user?.role)) return;
  try {
    const d = await api('/coupons/available');
    state.coupons = d.coupons || [];
  } catch {
    state.coupons = [];
  }
}

function couponText(c) {
  const discount = money(c.discountPaise);
  const minimum = c.minOrderPaise ? ` · Min order ${money(c.minOrderPaise)}` : '';
  return `${discount} off${minimum}`;
}

function renderCouponCards(target, clickable = true) {
  const el = $(target);
  if (!el) return;
  if (!state.coupons.length) {
    el.innerHTML = '<div class="empty-state coupon-empty">No active coupons right now. New rewards will appear here.</div>';
    return;
  }
  el.innerHTML = state.coupons
    .map(
      (c) => `<div class="coupon-card"><div><b>${escW(c.code)}</b><span>${escW(c.name || 'Special offer')}</span><small>${couponText(c)}</small></div>${clickable ? `<button type="button" class="btn btn-outline coupon-use" data-coupon="${escW(c.code)}">Use</button>` : ''}</div>`,
    )
    .join('');
  el.querySelectorAll('.coupon-use').forEach((b) => {
    b.onclick = () => {
      const input = $('#coupon-code');
      if (input) {
        input.value = b.dataset.coupon;
        toast(`${b.dataset.coupon} added to your order`);
      }
    };
  });
}

function accountNav(view) {
  $$('[data-account-view]').forEach((b) => b.classList.toggle('active', b.dataset.accountView === view));
  const title = view === 'account' ? 'Account details' : view === 'coupons' ? 'My coupons' : 'My orders';
  $('#dashboard-title').textContent = title;
  history.replaceState(null, '', `#${view === 'orders' ? 'orders' : view}`);
}

async function loadRetailerPage(view = 'orders') {
  await loadCoupons();
  const d = await api('/orders');
  const orders = Array.isArray(d) ? d : d.orders || d.items || [];
  accountNav(view);
  const content = $('#dashboard-content');
  if (view === 'account') {
    content.innerHTML =
      retailerProfile() +
      supportCardHtml() +
      '<div class="dashboard-note">Keep your delivery details updated so every fresh order reaches you smoothly.</div>';
    $('#save-profile').onclick = saveProfile;
    return;
  }
  if (view === 'coupons') {
    content.innerHTML =
      '<div class="page-intro"><span class="eyebrow">Save on every order</span><h3>Coupons &amp; rewards</h3><p>Use an available coupon at checkout. Scratch rewards from eligible online orders also appear here.</p></div><div class="coupon-list" id="account-coupons"></div>';
    renderCouponCards('#account-coupons');
    return;
  }
  content.innerHTML =
    '<div class="page-intro"><span class="eyebrow">Order history</span><h3>Your fresh orders</h3><p>Track every order, payment and return from one simple page. Returns are available for 7 days after delivery.</p></div>' +
    webOrdersHtml(orders);
  bindWebReturnButtons();
}

async function register() {
  if (!state.phoneVerified) return toast('Please verify your phone with OTP first', true);
  try {
    const body = {
      name: $('#reg-name').value.trim(),
      phone: $('#reg-phone').value.trim(),
      phoneVerificationToken: state.phoneVerificationToken,
      password: $('#reg-password').value,
      address: $('#reg-address').value.trim(),
      ...($('#reg-role').value === 'customer' && !$('#reg-state').value
        ? {}
        : {
            ...($('#reg-role').value === 'customer' ? {} : { area: $('#reg-area').value }),
            state: $('#reg-state').value,
            district: $('#reg-district').value,
            block: $('#reg-block').value,
          }),
      role: $('#reg-role').value,
      city: $('#partner-city').value.trim(),
    };
    const d = await api('/auth/register', { method: 'POST', body: JSON.stringify(body) });
    saveAuth(d);
    if (redirectForRole(d.user?.role)) return;
    await loadProducts();
    closeModal('auth-modal');
    toast(
      body.role === 'customer'
        ? 'Customer account created and active. No approval is needed.'
        : `${body.role === 'delivery' ? 'Delivery' : 'Seller / Retailer'} account created. It needs admin approval before becoming active.`,
    );
    resumeCheckout();
  } catch (e) {
    toast(e.message, true);
  }
}

async function saveProfile() {
  try {
    const d = await api('/users/me', {
      method: 'PATCH',
      body: JSON.stringify({ name: $('#profile-name').value.trim(), address: $('#profile-address').value.trim() }),
    });
    state.user = d;
    localStorage.setItem('shiv_user', JSON.stringify(d));
    updateAuthButton();
    toast('Profile updated successfully');
  } catch (e) {
    toast(e.message, true);
  }
}

function retailerProfile() {
  return `<div class="profile-card"><h3>${escW(state.user.name || 'Your account')}</h3><p>${escW(state.user.phone || '')} · ${escW(state.user.role || 'retailer')}</p><div class="profile-grid"><label>Name<input id="profile-name" value="${escW(state.user.name || '')}" /></label><label>Phone<input value="${escW(state.user.phone || '')}" disabled /></label><label class="full-field">Address<input id="profile-address" value="${escW(state.user.address || '')}" placeholder="Your delivery address" /></label></div><div class="account-actions"><button class="btn btn-primary" id="save-profile">Save profile</button><a class="btn btn-outline" href="#catalog">Continue shopping</a></div></div>`;
}

function orderCard(o) {
  return `<div class="order-card"><div><h3>${escW(o.orderNo || 'Order')} <span class="status ${escW(o.status || '')}">${escW(friendlyStatus(o.status))}</span></h3><p>${(o.items || []).map((x) => `${Number(x.quantity)} × ${escW(x.name)}${x.nonRefundable === true ? ' <em class="nr-item">(non-refundable)</em>' : ''}`).join(', ')}</p><small>${new Date(o.createdAt || Date.now()).toLocaleDateString('en-IN')} · ${o.paymentMethod === 'upi' ? 'Cashfree UPI' : 'Cash on delivery'}</small></div><strong>${money(o.totalPaise)}</strong></div>`;
}

async function loadDashboard(view = location.hash === '#account' ? 'account' : location.hash === '#coupons' ? 'coupons' : 'orders') {
  if (!requireLogin()) return;
  if (redirectForRole(state.user.role)) return;
  if (['retailer', 'customer'].includes(state.user.role)) {
    await loadRetailerPage(view);
    $('#orders').style.display = 'block';
    $('#orders').scrollIntoView({ behavior: 'smooth' });
    return;
  }
  $('#orders').style.display = 'block';
  $('#orders').scrollIntoView({ behavior: 'smooth' });
  const content = $('#dashboard-content');
  content.innerHTML = '<div class="loading-card">Loading account…</div>';
  try {
    const d = await api('/orders');
    const orders = Array.isArray(d) ? d : d.orders || d.items || [];
    content.innerHTML =
      retailerProfile() +
      '<div class="dashboard-note" style="margin-bottom:18px">Track every fresh order from here.</div>' +
      `<div class="order-list">${orders.map(orderCard).join('') || '<div class="empty-state">No orders yet. Your next order is one click away.</div>'}</div>`;
    $('#save-profile').onclick = saveProfile;
  } catch (e) {
    content.innerHTML = `<div class="empty-state">${escW(e.message)}</div>`;
  }
}

async function checkout() {
  if (!requireLogin(true)) return;
  renderCart();
  if (!['retailer', 'customer'].includes(state.user.role)) return toast('Please use a customer or seller account to place orders.', true);
  if (!state.cart.length) return toast('Your basket is empty', true);
  const upiCard = $('input[name=payment][value=upi]').closest('.payment-card');
  upiCard.classList.add('checking');
  try {
    const config = await api('/payments/config');
    upiCard.classList.toggle('disabled', !config.enabled);
    upiCard.querySelector('input').disabled = !config.enabled;
    upiCard.querySelector('small').textContent = config.enabled
      ? config.environment === 'production'
        ? 'Live online payment via Cashfree'
        : 'Secure payment via Cashfree'
      : 'Online payment is temporarily unavailable';
    if (!config.enabled && upiCard.querySelector('input').checked) {
      upiCard.querySelector('input').checked = false;
      upiCard.classList.remove('selected');
      const cod = $('input[name=payment][value=cod]');
      cod.checked = true;
      cod.closest('.payment-card').classList.add('selected');
    }
  } catch (e) {
    upiCard.classList.add('disabled');
    upiCard.querySelector('input').disabled = true;
    upiCard.querySelector('small').textContent = 'Could not check payment availability';
    toast(e.message, true);
  } finally {
    upiCard.classList.remove('checking');
  }
  await loadCoupons();
  renderCouponCards('#checkout-coupons');
  $('#checkout-address').value = state.user.address || '';
  syncPaymentAction();
  openModal('checkout-modal');
}

function syncPaymentAction() {
  const online = document.querySelector('input[name=payment]:checked')?.value === 'upi';
  $('#place-order').innerHTML = online
    ? state.cashfreePrepared
      ? 'Open secure payment page'
      : 'Prepare secure payment'
    : 'Place order';
}

async function verifyReturnedCashfree() {
  const params = new URLSearchParams(location.search);
  const returnedOrder = params.get('order_id');
  const isCashfreeReturn = params.get('cashfree_return') === '1' || Boolean(returnedOrder);
  if (returnedOrder) localStorage.setItem('shiv_pending_cashfree_order', returnedOrder);
  const pending = localStorage.getItem('shiv_pending_cashfree_order');
  if ((!isCashfreeReturn && !pending) || !pending || !state.token) return;
  try {
    const order = await api('/payments/cashfree/verify', { method: 'POST', body: JSON.stringify({ orderId: pending }) });
    if (order.paid !== true) throw Error('Payment is still being verified. Please do not pay again.');
    localStorage.removeItem('shiv_pending_cashfree_order');
    state.cashfreePrepared = null;
    state.cart = [];
    persistCart();
    toast(`Payment confirmed for ${order.orderNo || order.order?.orderNo || 'your order'}`);
    loadDashboard();
  } catch (e) {
    const message = e.message || 'Payment status is not confirmed yet';
    if (/not completed yet|ACTIVE|pending/i.test(message)) {
      toast('Payment is not completed yet. Select UPI via Cashfree to retry.');
    } else {
      toast(`Payment verification: ${message}`, true);
    }
  } finally {
    history.replaceState(null, '', location.pathname + location.hash);
  }
}

async function placeOrder() {
  const button = $('#place-order');
  const payment = document.querySelector('input[name="payment"]:checked').value;
  if (button.disabled) return;
  if (payment === 'upi' && state.cashfreePrepared) {
    const prepared = state.cashfreePrepared;
    if (!['production', 'sandbox'].includes(String(prepared.session.environment || '').toLowerCase())) {
      return toast('Cashfree payment mode is unavailable. Please contact support.', true);
    }
    if (typeof window.Cashfree !== 'function') return toast('Cashfree SDK did not load. Refresh the page and try again.', true);
    button.disabled = true;
    button.textContent = 'Opening Cashfree…';
    try {
      const cashfree = Cashfree({ mode: prepared.session.environment === 'sandbox' ? 'sandbox' : 'production' });
      const result = await cashfree.checkout({ paymentSessionId: prepared.session.paymentSessionId, redirectTarget: '_self' });
      if (result?.error) throw Error(result.error.message || 'Cashfree checkout could not open');
      if (result?.redirect) {
        closeModal('checkout-modal');
        toast('Cashfree is handling the payment. Return here after completing it.');
        return;
      }
      if (result?.paymentDetails) {
        const paid = await api('/payments/cashfree/verify', { method: 'POST', body: JSON.stringify({ orderId: prepared.orderId }) });
        if (paid.paid !== true) throw Error('Payment is still being verified. Please do not pay again.');
        localStorage.removeItem('shiv_pending_cashfree_order');
        state.cashfreePrepared = null;
        state.cart = [];
        persistCart();
        renderCart();
        closeModal('checkout-modal');
        toast(`Payment confirmed for ${paid.orderNo || paid.order?.orderNo || 'your order'}`);
        loadDashboard();
      }
    } catch (e) {
      try {
        const cleanup = await api('/payments/cashfree/cancel', { method: 'POST', body: JSON.stringify({ orderId: prepared.orderId }) });
        if (cleanup.ok && !cleanup.paymentPending && !cleanup.paid) {
          localStorage.removeItem('shiv_pending_cashfree_order');
          state.cashfreePrepared = null;
        } else if (cleanup.paymentPending) {
          toast(cleanup.message || 'Payment is still being verified. Do not pay again.', true);
        }
      } catch {}
      toast(e.message, true);
    } finally {
      button.disabled = false;
      syncPaymentAction();
    }
    return;
  }
  const address = $('#checkout-address').value.trim();
  if (address.length < 5) {
    $('#checkout-address').focus();
    return toast('Enter your full delivery address', true);
  }
  button.disabled = true;
  button.textContent = payment === 'upi' ? 'Preparing checkout…' : 'Please wait…';
  let order = null;
  try {
    if (payment === 'upi') {
      if (typeof window.Cashfree !== 'function') throw Error('Cashfree SDK did not load. Refresh and try again.');
      const availability = await api('/payments/config');
      if (!availability.enabled) throw Error('Cashfree online payments are unavailable right now. Please use cash on delivery.');
    }
    const body = {
      paymentMethod: payment,
      items: state.cart.map((x) => ({ productId: x.productId, packaging: x.packaging, quantity: x.quantity })),
      couponCode: $('#coupon-code').value.trim(),
    };
    if (address !== (state.user.address || '')) {
      state.user = await api('/users/me', { method: 'PATCH', body: JSON.stringify({ address }) });
      localStorage.setItem('shiv_user', JSON.stringify(state.user));
    }
    const quote = await api('/orders/quote', { method: 'POST', body: JSON.stringify(body) });
    $('#checkout-total').textContent = money(quote.totalPaise);
    if (!confirm(`Product savings ${money(quote.productDiscountPaise)} · Coupon savings ${money(quote.discountPaise - quote.productDiscountPaise)}\nConfirm order for ${money(quote.totalPaise)}?`)) return;
    body.expectedTotalPaise = quote.totalPaise;
    order = await api('/orders', { method: 'POST', body: JSON.stringify(body) });
    if (payment === 'upi') {
      const orderId = idOf(order);
      localStorage.setItem('shiv_pending_cashfree_order', orderId);
      const returnUrl = `${location.origin}/?cashfree_return=1&order_id=${encodeURIComponent(orderId)}`;
      const session = await api('/payments/cashfree/session', { method: 'POST', body: JSON.stringify({ orderId, returnUrl }) });
      state.cashfreePrepared = { orderId, session };
      syncPaymentAction();
      toast('Secure payment is ready. Tap “Open secure payment page” to continue.');
      return;
    }
    state.cart = [];
    persistCart();
    renderCart();
    closeModal('checkout-modal');
    closeDrawer();
    toast(`Order ${order.orderNo} placed successfully`);
    loadDashboard();
  } catch (e) {
    if (order && payment === 'upi') {
      try {
        const cleanup = await api('/payments/cashfree/cancel', { method: 'POST', body: JSON.stringify({ orderId: idOf(order) }) });
        if (cleanup.ok && !cleanup.paymentPending && !cleanup.paid) localStorage.removeItem('shiv_pending_cashfree_order');
        if (cleanup.paymentPending) toast(cleanup.message || 'Payment is still being verified. Do not pay again.', true);
      } catch {}
    }
    toast(e.message, true);
  } finally {
    button.disabled = false;
    syncPaymentAction();
  }
}

function closeDrawer() {
  $('#cart-drawer')?.classList.remove('open');
  $('#drawer-overlay')?.classList.remove('show');
}

/* Return timeline, support contact, notifications */
function fmtDate(v) {
  return v ? new Date(v).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '—';
}
function isOnlineRefundMethod(m) {
  return m === 'online' || m === 'upi';
}
function returnStatusLabels(rr) {
  const online = isOnlineRefundMethod(rr.refundMethod);
  const steps = online
    ? [['requested', 'Return Requested'], ['accepted', 'Return Approved'], ['picked_up', 'Product Picked Up'], ['received', 'Product Received'], ['refund_pending', 'Refund Initiated'], ['refunded', 'Refund Successful']]
    : [['requested', 'Return Requested'], ['accepted', 'Return Approved'], ['picked_up', 'Product Picked Up'], ['received', 'Product Received'], ['paid', 'Cash Refund Completed']];
  if (rr.status === 'rejected') return [{ key: 'requested', label: 'Return Requested', state: 'done' }, { key: 'rejected', label: 'Return Rejected', state: 'rejected' }];
  steps.splice(2, 0, ['pickup_assigned', 'Pickup Assigned']);
  const current = rr.status === 'accepted' && rr.pickupAgent ? 'pickup_assigned' : rr.status;
  const pos = steps.findIndex(([k]) => k === current);
  return steps.map(([key, label], i) => ({ key, label, state: i < pos ? 'done' : i === pos ? 'current' : 'pending' }));
}
function refundTimelineHtml(o) {
  const rr = o.returnRequest || {};
  if (!rr.status || rr.status === 'none') return '';
  const steps = returnStatusLabels(rr);
  const tl = steps
    .map((s) => {
      const event = (rr.events || []).findLast((e) => e.status === s.key);
      const time = event?.at ? new Date(event.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '';
      return `<div class="tl-step ${s.state}"><span class="tl-dot">${s.state === 'pending' ? '' : s.state === 'rejected' ? '×' : '✓'}</span><span class="tl-label">${escW(s.label)}<small>${escW(time)}</small></span></div>`;
    })
    .join('');
  const info = [
    `Refund amount: <b>${money(rr.refundAmountPaise || o.totalPaise)}</b>`,
    `Refund method: <b>${rr.refundMethod === 'manual_review' ? 'Under manual review' : isOnlineRefundMethod(rr.refundMethod) ? 'Original payment method (automatic)' : 'Cash'}</b>`,
    rr.refundReference ? `Refund reference: <b>${escW(rr.refundReference)}</b>` : '',
    `Status: <b>${escW(String(rr.status).replace(/_/g, ' '))}</b>`,
  ].filter(Boolean).join(' · ');
  return `<div class="return-timeline">${tl}<div class="return-line">${info}</div>${rr.status === 'refund_pending' ? '<div class="return-line muted">Your refund is being processed to your original payment method.</div>' : ''}</div>`;
}
function returnInfoPanel(o) {
  const timeline = refundTimelineHtml(o);
  if (timeline) return timeline;
  if (o.status !== 'delivered') return '';
  if ((o.items || []).some((x) => x.nonRefundable === true)) {
    return '<div class="return-line nr">This order contains non-refundable items. Return and refund are not available for this order.</div>';
  }
  const delivered = new Date(o.deliveredAt || o.updatedAt || o.createdAt || Date.now());
  const age = Date.now() - delivered.getTime();
  if (age > 7 * 864e5) return '<div class="return-line">The 7-day return window has expired.</div>';
  const daysLeft = Math.max(0, 7 - Math.floor(age / 864e5));
  return `<div class="return-line ok"><span>Return window: ${daysLeft} day${daysLeft === 1 ? '' : 's'} left (until ${new Date(delivered.getTime() + 7 * 864e5).toLocaleDateString('en-IN')})</span><button class="btn btn-outline" data-web-return="${escW(String(idOf(o)))}" data-web-return-order="${escW(JSON.stringify({ totalPaise: o.totalPaise, paymentMethod: o.paymentMethod }))}">Return item</button></div>`;
}
function webOrdersHtml(orders) {
  return (
    '<div class="order-list">' +
    (orders
      .map((o) => {
        const panel = returnInfoPanel(o);
        const check =
          o.status === 'payment_pending' && o.paymentMethod === 'upi'
            ? `<div class="account-actions"><button class="btn btn-primary" data-web-check-payment="${escW(idOf(o))}">Check payment status</button></div>`
            : '';
        const inner = orderCard(o) + check;
        return panel || check ? `<div class="order-wrap">${inner}${panel}</div>` : orderCard(o);
      })
      .join('') || '<div class="empty-state">No orders yet. Your next order is one click away.</div>') +
    '</div>'
  );
}
function bindWebReturnButtons() {
  $$('[data-web-return]').forEach((b) => {
    b.onclick = () => {
      let order = null;
      try {
        order = JSON.parse(b.dataset.webReturnOrder || 'null');
      } catch {}
      openWebReturnModal(b.dataset.webReturn, order);
    };
  });
  $$('[data-web-check-payment]').forEach((b) => {
    b.onclick = async () => {
      const btn = b;
      btn.disabled = true;
      const label = btn.textContent;
      btn.textContent = 'Verifying…';
      try {
        const paid = await api('/payments/cashfree/verify', { method: 'POST', body: JSON.stringify({ orderId: btn.dataset.webCheckPayment }) });
        if (paid.paid === true) {
          toast(`Payment confirmed for ${paid.orderNo || 'your order'}`);
          loadRetailerPage('orders');
        } else throw Error('Payment is not confirmed yet.');
      } catch (e) {
        btn.disabled = false;
        btn.textContent = label;
        toast(e.message || 'Payment is still being verified.', true);
      }
    };
  });
}
function closeWebReturnModal() {
  document.getElementById('web-return-modal')?.remove();
}
function openWebReturnModal(orderId, order) {
  closeWebReturnModal();
  const refundAmount = order ? money(order.totalPaise) : 'the paid amount';
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop open';
  wrap.id = 'web-return-modal';
  wrap.innerHTML = `<div class="modal checkout-modal"><button class="close-btn" data-close-web-return>×</button><span class="eyebrow">Return request</span><h2>Return this order?</h2><p class="muted">The return window is open for 7 days after delivery. Admin will review your request.</p><div class="refund-note">Eligible refund amount: <b>${refundAmount}</b></div><div class="refund-note muted">Online refunds return automatically to the original payment method. Cash refunds are confirmed by Admin.</div><label>Reason (optional)<textarea maxlength="500" id="web-return-reason" rows="3" placeholder="Why are you returning this order?"></textarea></label><button class="btn btn-primary full" id="web-return-submit">Send return request</button></div>`;
  document.body.append(wrap);
  wrap.querySelector('[data-close-web-return]').onclick = closeWebReturnModal;
  wrap.addEventListener('click', (e) => { if (e.target === wrap) closeWebReturnModal(); });
  wrap.querySelector('#web-return-submit').onclick = async () => {
    const reason = wrap.querySelector('#web-return-reason').value.trim();
    try {
      await api(`/orders/${encodeURIComponent(orderId)}/return`, { method: 'POST', body: JSON.stringify({ reason }) });
      closeWebReturnModal();
      toast('Return request sent to admin');
      loadDashboard();
    } catch (e) {
      toast(e.message, true);
    }
  };
}
async function loadWebSupportContact() {
  try {
    const d = await api('/support-contact');
    state.supportContact = { phone: d.phone || '9973094964', email: d.email || '' };
  } catch {
    state.supportContact = state.supportContact || { phone: '9973094964', email: '' };
  }
}
function supportCardHtml() {
  const c = state.supportContact || { phone: '9973094964', email: '' };
  return `<div class="profile-card support-card"><h3>Customer support</h3><p>Need help with an order? Call us directly or send an email. Support hours: 9 AM - 7 PM.</p><div class="account-actions"><a class="btn btn-primary" href="tel:${String(c.phone).replace(/[^0-9+]/g, '')}">Call ${escW(c.phone)}</a>${c.email ? `<a class="btn btn-outline" href="mailto:${escW(c.email)}">${escW(c.email)}</a>` : ''}</div></div>`;
}
function renderFooterSupport() {
  const f = $('#footer-support');
  if (!f) return;
  const c = state.supportContact || { phone: '9973094964', email: '' };
  f.innerHTML = `<span>Support:</span><a href="tel:${String(c.phone).replace(/[^0-9+]/g, '')}">📞 ${escW(c.phone)}</a>${c.email ? `<a href="mailto:${escW(c.email)}">✉ ${escW(c.email)}</a>` : ''}`;
}

let webNotificationTimer = null;
async function initWebNotifications() {
  if (!state.token) {
    if (webNotificationTimer) {
      clearInterval(webNotificationTimer);
      webNotificationTimer = null;
    }
    return;
  }
  try {
    const d = await api('/notifications?limit=20');
    const unread = d.unreadCount || 0;
    let badge = document.getElementById('web-notification-badge');
    if (!badge && $('#auth-btn')) {
      badge = document.createElement('span');
      badge.id = 'web-notification-badge';
      badge.className = 'notification-badge';
      $('#auth-btn').parentElement.style.position = 'relative';
      $('#auth-btn').parentElement.append(badge);
    }
    if (badge) {
      badge.textContent = unread > 99 ? '99+' : unread || '';
      badge.style.display = unread ? 'inline-flex' : 'none';
      badge.onclick = toggleWebNotificationPanel;
    }
    window.__webNotifications = d.items || [];
  } catch {}
  if (!webNotificationTimer) webNotificationTimer = setInterval(initWebNotifications, 60000);
}
function toggleWebNotificationPanel() {
  let panel = document.getElementById('web-notification-panel');
  if (panel) {
    panel.remove();
    return;
  }
  panel = document.createElement('div');
  panel.id = 'web-notification-panel';
  panel.className = 'notification-panel';
  const items = window.__webNotifications || [];
  panel.innerHTML =
    `<div class="notification-panel-head"><b>Notifications</b><button class="btn btn-outline" id="web-notif-read-all">Mark all read</button></div>` +
    (items.length
      ? items.map((n) => `<div class="notification-item ${n.readAt ? '' : 'unread'}" data-notif-id="${escW(String(n._id))}"><b>${escW(n.title)}</b><p>${escW(n.body)}</p><small>${fmtDate(n.createdAt)}${n.orderNo ? ` · Order ${escW(n.orderNo)}` : ''}</small></div>`).join('')
      : '<div class="empty-state">All caught up.</div>');
  document.body.append(panel);
  panel.querySelector('#web-notif-read-all').onclick = async () => {
    try {
      await api('/notifications/read-all', { method: 'POST' });
      panel.remove();
      initWebNotifications();
    } catch (e) {
      toast(e.message, true);
    }
  };
  panel.querySelectorAll('[data-notif-id]').forEach((el) => {
    el.onclick = async () => {
      try {
        await api(`/notifications/${el.dataset.notifId}/read`, { method: 'PATCH' });
      } catch {}
      el.classList.remove('unread');
    };
  });
}

async function boot() {
  updateAuthButton();
  renderCart();
  if (state.token) {
    try {
      state.user = await api('/users/me');
      if (redirectForRole(state.user.role)) return;
      localStorage.setItem('shiv_user', JSON.stringify(state.user));
      updateAuthButton();
    } catch {
      clearAuth();
    }
  }
  await Promise.all([loadProducts(), loadLocations(), loadWebSupportContact()]);
  renderFooterSupport();
  await verifyReturnedCashfree();
  initWebNotifications();
}

document.addEventListener('click', (e) => {
  const step = e.target.closest('[data-step]');
  if (step) return changeCart(step.dataset.id, step.dataset.pack, Number(step.dataset.step));
  const cat = e.target.closest('[data-cat]');
  if (cat) {
    $('#product-search').value = '';
    return setCategory(cat.dataset.cat);
  }
  const open = e.target.closest('[data-open]');
  if (open) return openProduct(open.dataset.open);
  const detail = $('#product-detail');
  const photo = e.target.closest('[data-photo]');
  if (photo) return openProduct(detail.dataset.id, Number(photo.dataset.photo));
  const choose = e.target.closest('[data-choose-pack]');
  if (choose) {
    state.packs[detail.dataset.id] = choose.dataset.choosePack;
    openProduct(detail.dataset.id);
    return renderCardsFor(detail.dataset.id);
  }
  if (e.target.closest('[data-buy]')) {
    const p = productById(detail.dataset.id);
    const pack = selectedPack(p);
    if (!cartQuantity(idOf(p), pack.name)) changeCart(idOf(p), pack.name, 1);
    closeModal('product-modal');
    return openCart();
  }
  if (e.target.classList.contains('modal-backdrop') && e.target.id === 'product-modal') closeModal('product-modal');
});
document.addEventListener('change', (e) => {
  const id = e.target.dataset?.packFor;
  if (!id) return;
  state.packs[id] = e.target.value;
  renderCardsFor(id);
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  document.querySelectorAll('.modal-backdrop.open[id]').forEach((m) => closeModal(m.id));
  closeDrawer();
});
function renderCardsFor(id) {
  const p = productById(id);
  document.querySelectorAll('.pcard[data-product]').forEach((card) => {
    if (card.dataset.product === String(id)) card.outerHTML = renderProductCard(p);
  });
}
$('#product-search').oninput = () => {
  if (state.selectedCategory !== 'all') {
    state.selectedCategory = 'all';
    renderCategoryBar();
  }
  renderProducts();
};
$('#search-form').onsubmit = (e) => {
  e.preventDefault();
  $('#product-search').blur();
  $('#catalog').scrollIntoView({ block: 'start' });
};
$('#retailer-link').onclick = () => openLogin('login');
$('#cart-open').onclick = openCart;
$$('[data-tab]').forEach((b) => {
  b.onclick = () => {
    if (b.dataset.tab === 'cart') return openCart();
    if (b.dataset.tab === 'account') return $('#auth-btn').click();
    closeDrawer();
    if (b.dataset.tab === 'categories') return $('#categories').scrollIntoView({ block: 'center' });
    $('#product-search').value = '';
    setCategory('all');
    scrollTo({ top: 0 });
  };
});
$('#drawer-overlay').onclick = closeDrawer;
$('#checkout-btn').onclick = checkout;
$('#place-order').onclick = placeOrder;
$('#auth-btn').onclick = () => {
  if (!state.user) return openLogin();
  if (redirectForRole(state.user.role)) return;
  location.href = '/account.html';
};
$('#reg-role').onchange = () => {
  updateRegistrationFields();
  const label = document.getElementById('city-label');
  if (label) label.hidden = false;
};
updateRegistrationFields();
const cityLabel = document.getElementById('city-label');
if (cityLabel) cityLabel.hidden = false;
$('#login-submit').onclick = login;
$('#send-otp').onclick = sendOtp;
$('#verify-otp').onclick = verifyOtp;
$('#register-submit').onclick = register;
$('#forgot-btn').onclick = () => toast('Please contact the admin to reset your password, or use the app reset flow.');
$$('[data-account-view]').forEach((b) => { b.onclick = () => loadDashboard(b.dataset.accountView); });
$('#apply-coupon').onclick = () => toast($('#coupon-code').value.trim() ? 'Coupon will be checked when you place the order.' : 'Enter or select a coupon first.', $('#coupon-code').value.trim() === '');
$('#logout-btn').onclick = async () => {
  try {
    await api('/auth/logout', { method: 'POST' });
  } catch {}
  clearAuth();
  $('#orders').style.display = 'none';
  toast('Signed out safely');
  loadProducts();
};
$$('[data-close]').forEach((b) => {
  b.onclick = () => {
    if (b.dataset.close === 'cart-drawer') closeDrawer();
    else closeModal(b.dataset.close);
  };
});
$$('[data-auth-tab]').forEach((b) => {
  b.onclick = () => {
    $$('[data-auth-tab]').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    $('#login-form').classList.toggle('hidden', b.dataset.authTab !== 'login');
    $('#register-form').classList.toggle('hidden', b.dataset.authTab !== 'register');
  };
});
$$('.payment-card').forEach((c) => {
  c.onclick = () => {
    if (c.classList.contains('disabled')) return;
    $$('.payment-card').forEach((x) => x.classList.remove('selected'));
    c.classList.add('selected');
    c.querySelector('input').checked = true;
    syncPaymentAction();
  };
});
syncPaymentAction();
window.addEventListener('hashchange', () => {
  if (['#orders', '#account', '#coupons'].includes(location.hash)) loadDashboard();
});
if (location.hash === '#login' && !state.token) openLogin();
boot();
