const API = ['localhost', '127.0.0.1'].includes(location.hostname)
  ? '/api'
  : 'https://api.shivspecial.in/api';

const state = {
  token: localStorage.getItem('shiv_token'),
  user: JSON.parse(localStorage.getItem('shiv_user') || 'null'),
  products: [],
  categories: [],
  selectedCategory: new URLSearchParams(location.search).get('category') || 'all',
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
  $('#toast-root')?.append(el);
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
  if (authBtn) authBtn.textContent = state.user ? `Hi, ${String(state.user.name || 'there').split(' ')[0]}` : 'Sign in';
  const countEl = $('#cart-count');
  if (countEl) countEl.textContent = state.cart.reduce((a, x) => a + x.quantity, 0);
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
function dealLabel(product, compact) {
  const rule = dealFor(product);
  if (!rule) return '';
  const percent = Number(((rule.offPaise * 100) / rule.minPaise).toFixed(1));
  return compact
    ? `<span class="instant-tag">Up to ${percent}% off</span>`
    : `<button class="instant-banner" type="button" data-instant><b>Save ${money(rule.offPaise)}</b> on ${money(rule.minPaise)}+ of this product · Choose pack ↓</button>`;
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

function renderCategoryBar() {
  const tabsEl = $('#category-tabs');
  const selectEl = $('#category-filter');
  const heroPillsEl = $('#hero-category-pills');
  const byName = new Map();
  for (const c of state.categories) {
    const key = String(c.name || '').trim().toLowerCase();
    if (!key) continue;
    byName.set(key, { name: c.name, description: c.description || '', count: 0 });
  }
  for (const p of state.products) {
    const raw = String(p.category || '').trim();
    if (!raw) continue;
    const key = raw.toLowerCase();
    if (byName.has(key)) byName.get(key).count += 1;
  }
  const items = [...byName.values()];
  // Normalize initial selectedCategory against actual casing
  if (state.selectedCategory && state.selectedCategory.toLowerCase() !== 'all') {
    const match = items.find((c) => c.name.toLowerCase() === state.selectedCategory.toLowerCase());
    state.selectedCategory = match ? match.name : 'all';
  } else {
    state.selectedCategory = 'all';
  }
  if (selectEl) {
    selectEl.innerHTML =
      '<option value="all">All categories</option>' +
      items.map((c) => `<option value="${escW(c.name)}" ${state.selectedCategory === c.name ? 'selected' : ''}>${escW(c.name)}</option>`).join('');
    selectEl.value = state.selectedCategory;
  }
  if (heroPillsEl && items.length) {
    heroPillsEl.innerHTML = items
      .map((c) => `<a class="hero-pill" href="#catalog" data-hero-cat="${escW(c.name)}">${escW(c.name)}</a>`)
      .join('');
    heroPillsEl.querySelectorAll('[data-hero-cat]').forEach((link) => {
      link.onclick = () => {
        state.selectedCategory = link.dataset.heroCat;
        if (selectEl) selectEl.value = state.selectedCategory;
        renderCategoryBar();
        renderProducts();
      };
    });
  }
  if (tabsEl) {
    const allPill = `<button type="button" class="category-pill ${state.selectedCategory === 'all' ? 'active' : ''}" data-cat-tab="all" role="tab" aria-selected="${state.selectedCategory === 'all'}">All <small>${state.products.length}</small></button>`;
    const catPills = items
      .map((c) => {
        const active = state.selectedCategory === c.name;
        return `<button type="button" class="category-pill ${active ? 'active' : ''}" data-cat-tab="${escW(c.name)}" role="tab" aria-selected="${active}">${escW(c.name)}${c.count ? ` <small>${c.count}</small>` : ''}</button>`;
      })
      .join('');
    tabsEl.innerHTML = allPill + catPills;
    tabsEl.querySelectorAll('[data-cat-tab]').forEach((btn) => {
      btn.onclick = () => {
        state.selectedCategory = btn.dataset.catTab;
        if (selectEl) selectEl.value = state.selectedCategory;
        renderCategoryBar();
        renderProducts();
      };
    });
  }
}

function renderProductCard(p) {
  const pid = escW(idOf(p));
  const packs = (p.packaging || []).filter((x) => x.enabled !== false);
  const pack = packs[0];
  const images = productImages(p);
  const unavailable = p.inStock === false;
  return `<article class="product-card" data-product="${pid}">
    <div class="product-gallery" data-gallery="${pid}">
      <div class="product-image">
        ${dealLabel(p, true)}
        ${images.length ? images.map((img, i) => `<img class="gallery-image ${i === 0 ? 'active' : ''}" src="${escW(img)}" alt="${escW(p.name)} photo ${i + 1}" loading="lazy" />`).join('') : ''}
        <span class="product-tag">${escW(p.category || 'Shiv Special')}</span>
        ${images.length > 1 ? `<button type="button" class="gallery-arrow gallery-prev" data-gallery-prev="${pid}" aria-label="Previous photo">‹</button><button type="button" class="gallery-arrow gallery-next" data-gallery-next="${pid}" aria-label="Next photo">›</button>` : ''}
      </div>
      ${images.length > 1 ? `<div class="gallery-dots">${images.map((_, i) => `<button type="button" class="gallery-dot ${i === 0 ? 'active' : ''}" data-gallery-dot="${pid}" data-index="${i}" aria-label="Photo ${i + 1}"></button>`).join('')}</div>` : ''}
    </div>
    <div class="product-body">
      <h3>${escW(p.name)}</h3>
      ${dealLabel(p, false)}
      <p>${escW(p.description || 'Freshly prepared by Shiv Special (operated by Shiv Bhujia Bhandar and S.S Food and Company), Samastipur.')}</p>
      <div class="pack-row">${packs.map((x, i) => `<button type="button" class="pack-btn ${i === 0 ? 'active' : ''}" data-pack="${escW(x.name)}" data-price="${Number(x.pricePaise || 0)}">${escW(x.name)}</button>`).join('')}</div>
      <div class="product-bottom">
        <div class="price">${money(pack?.pricePaise)}<small>per ${escW(pack?.name || 'pack')}</small></div>
        <button type="button" class="add-btn" data-add="${pid}" ${unavailable ? 'disabled title="Currently unavailable"' : ''} aria-label="Add ${escW(p.name)}">${unavailable ? '×' : '+'}</button>
      </div>
    </div>
  </article>`;
}

function renderProducts() {
  const q = ($('#product-search')?.value || '').trim().toLowerCase();
  const cat = state.selectedCategory || 'all';
  const ps = state.products.filter(
    (p) =>
      (!q || `${p.name} ${p.category || ''} ${p.description || ''}`.toLowerCase().includes(q)) &&
      (cat === 'all' || String(p.category || '').toLowerCase() === cat.toLowerCase()),
  );
  const grid = $('#product-grid');
  if (!grid) return;
  if (!ps.length) {
    grid.classList.remove('catalog-sections');
    grid.innerHTML = state.products.length
      ? '<div class="empty-state">No products found in this category or search. Try selecting “All” categories.</div>'
      : '<div class="empty-state">The shop catalog is being prepared — fresh items will appear here soon.<br><small>Retailer catalogue items appear after signing in with a seller account.</small></div>';
    return;
  }
  const managedNames = state.categories.map((c) => String(c.name || '').trim()).filter(Boolean);
  if (cat === 'all' && !q && managedNames.length > 0) {
    const matchedIds = new Set();
    const sections = [];
    for (const c of state.categories) {
      const cname = String(c.name || '').trim();
      if (!cname) continue;
      const group = ps.filter((p) => String(p.category || '').trim().toLowerCase() === cname.toLowerCase());
      if (!group.length) continue;
      group.forEach((p) => matchedIds.add(String(idOf(p))));
      sections.push(`<section class="category-showcase">
        <div class="category-showcase-head">
          <div><h3>${escW(cname)}</h3>${c.description ? `<small>${escW(c.description)}</small>` : ''}</div>
          <button type="button" class="category-view-btn" data-open-cat="${escW(cname)}">Show more · ${group.length} item${group.length === 1 ? '' : 's'} →</button>
        </div>
        <div class="category-row">${group.map(renderProductCard).join('')}</div>
      </section>`);
    }
    const remaining = ps.filter((p) => !matchedIds.has(String(idOf(p))));
    if (remaining.length) {
      sections.push(`<section class="category-showcase">
        <div class="category-showcase-head">
          <div><h3>${sections.length ? 'More Products' : 'All Products'}</h3></div>
          <button type="button" class="category-view-btn" data-open-cat="all">Show more · ${remaining.length} item${remaining.length === 1 ? '' : 's'} →</button>
        </div>
        <div class="category-row">${remaining.map(renderProductCard).join('')}</div>
      </section>`);
    }
    grid.classList.add('catalog-sections');
    grid.innerHTML = sections.join('');
    grid.querySelectorAll('[data-open-cat]').forEach((btn) => {
      btn.onclick = () => {
        state.selectedCategory = btn.dataset.openCat;
        const selectEl = $('#category-filter');
        if (selectEl) selectEl.value = state.selectedCategory;
        renderCategoryBar();
        renderProducts();
        document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    });
  } else {
    grid.classList.remove('catalog-sections');
    grid.innerHTML = ps.map(renderProductCard).join('');
  }

  $$('.pack-btn').forEach((b) => {
    b.onclick = () => {
      b.parentElement.querySelectorAll('.pack-btn').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      const card = b.closest('.product-card');
      card.querySelector('.price').innerHTML = `${money(b.dataset.price)}<small>per ${escW(b.dataset.pack)}</small>`;
    };
  });
  $$('[data-add]').forEach((b) => {
    b.onclick = () => {
      const card = b.closest('.product-card');
      const pack = card.querySelector('.pack-btn.active');
      const p = state.products.find((x) => String(idOf(x)) === b.dataset.add);
      if (p && pack) addCart(p, pack.dataset.pack);
    };
  });
  $$('[data-instant]').forEach((b) => {
    b.onclick = () => b.closest('.product-card').querySelector('.pack-btn')?.focus();
  });
  bindGalleries();
}

function bindGalleries() {
  $$('[data-gallery-next],[data-gallery-prev],[data-gallery-dot]').forEach((el) => {
    el.onclick = () => {
      const gallery = el.closest('[data-gallery]');
      const imgs = [...gallery.querySelectorAll('.gallery-image')];
      const dots = [...gallery.querySelectorAll('.gallery-dot')];
      if (!imgs.length) return;
      const current = imgs.findIndex((x) => x.classList.contains('active'));
      let next = el.dataset.galleryNext ? current + 1 : el.dataset.galleryPrev ? current - 1 : Number(el.dataset.index);
      next = (next + imgs.length) % imgs.length;
      imgs.forEach((x, i) => x.classList.toggle('active', i === next));
      dots.forEach((x, i) => x.classList.toggle('active', i === next));
    };
  });
}

async function loadProducts() {
  try {
    const audience = state.user?.role === 'retailer' ? 'retailer' : 'customer';
    const [d, catData] = await Promise.all([
      api(state.token ? '/products' : '/products/public'),
      api(`/categories?audience=${audience}`).catch(() => ({ categories: [] })),
    ]);
    state.products = Array.isArray(d) ? d : d.products || d.items || d.data || [];
    state.categories = Array.isArray(catData?.categories) ? catData.categories : [];
    renderCategoryBar();
    renderProducts();
  } catch (e) {
    $('#product-grid').innerHTML = '<div class="empty-state">Catalog is taking a short break. Please refresh in a moment.</div>';
    toast(e.message, true);
  }
}

function addCart(p, packaging) {
  if (p.inStock === false) return toast('This item is currently unavailable.', true);
  const pack = (p.packaging || []).find((x) => x.name === packaging);
  if (!pack) return;
  const found = state.cart.find((x) => x.productId === idOf(p) && x.packaging === packaging);
  if (found) found.quantity++;
  else state.cart.push({ productId: idOf(p), name: p.name, image: imageFor(p), packaging, quantity: 1, unitPricePaise: pack.pricePaise });
  persistCart();
  renderCart();
  const totalQty = state.cart.reduce((a, x) => a + x.quantity, 0);
  toast(`${p.name} added — basket: ${totalQty} item${totalQty === 1 ? '' : 's'}`);
}
function persistCart() {
  localStorage.setItem('shiv_cart', JSON.stringify(state.cart));
  updateAuthButton();
}
function renderCart() {
  const lines = $('#cart-lines');
  if (!lines) return;
  if (!state.cart.length) {
    lines.innerHTML = '<div class="empty-state">Your basket is waiting for something delicious.</div>';
    $('#cart-total').textContent = '₹0';
    return;
  }
  lines.innerHTML = state.cart
    .map(
      (x, i) => `<div class="cart-line"><div class="cart-line-img">${safeUrl(x.image) ? `<img src="${escW(safeUrl(x.image))}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:12px" />` : ''}</div><div style="flex:1"><h4>${escW(x.name)}</h4><small>${escW(x.packaging)} • ${money(x.unitPricePaise)}</small><div class="qty"><button type="button" data-qty="${i}" data-change="-1">−</button><b>${Number(x.quantity)}</b><button type="button" data-qty="${i}" data-change="1">+</button><button type="button" data-remove="${i}" style="margin-left:auto;color:#b63539;background:transparent">Remove</button></div></div></div>`,
    )
    .join('');
  const saving = cartSavings();
  const total = state.cart.reduce((a, x) => a + x.unitPricePaise * x.quantity, 0) - saving;
  if (saving) lines.insertAdjacentHTML('beforeend', `<div class="instant-banner">Product savings − ${money(saving)}</div>`);
  $('#cart-total').textContent = money(total);
  $('#checkout-total').textContent = money(total);
  $$('[data-qty]').forEach((b) => {
    b.onclick = () => {
      state.cart[+b.dataset.qty].quantity += +b.dataset.change;
      if (state.cart[+b.dataset.qty].quantity < 1) state.cart.splice(+b.dataset.qty, 1);
      persistCart();
      renderCart();
    };
  });
  $$('[data-remove]').forEach((b) => {
    b.onclick = () => {
      state.cart.splice(+b.dataset.remove, 1);
      persistCart();
      renderCart();
    };
  });
}

function requireLogin() {
  if (!state.user) {
    openModal('auth-modal');
    return false;
  }
  return true;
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
    toast(d.pending ? 'Your account is awaiting admin approval.' : 'Welcome back!');
    if (location.hash === '#orders') loadDashboard();
  } catch (e) {
    toast(e.message, true);
  }
}

// Same SMS OTP reset as the app: send the OTP, then OTP + new password.
function setResetRequest(id) {
  state.resetRequest = id;
  $('#forgot-step').classList.toggle('hidden', !id);
  $('#forgot-again').classList.toggle('hidden', !id);
  $('#forgot-phone').readOnly = Boolean(id);
  $('#forgot-submit').textContent = id ? 'Reset password' : 'Send OTP';
  if (!id) {
    $('#forgot-otp').value = '';
    $('#forgot-password').value = '';
  }
}
const resetErrors = {
  invalid_otp: 'Wrong OTP. Please check the SMS and try again.',
  otp_expired_or_not_found: 'This OTP has expired. Please send a new OTP.',
  too_many_attempts: 'Too many wrong attempts. Please send a new OTP.',
  otp_verification_unavailable: 'OTP could not be checked right now. Please try again.',
};
async function submitReset() {
  const phone = $('#forgot-phone').value.trim();
  const otp = $('#forgot-otp').value.trim();
  const newPassword = $('#forgot-password').value;
  const button = $('#forgot-submit');
  if (!phone) return toast('Enter your registered phone number.', true);
  if (state.resetRequest && !/^\d{4,8}$/.test(otp)) return toast('Enter the OTP from the SMS.', true);
  if (state.resetRequest && newPassword.length < 6) return toast('New password must be at least 6 characters.', true);
  button.disabled = true;
  try {
    if (!state.resetRequest) {
      const d = await api('/auth/password/forgot', { method: 'POST', body: JSON.stringify({ phone }) });
      setResetRequest(d.requestId);
      $('#forgot-otp').focus();
      toast('OTP sent to your phone');
    } else {
      await api('/auth/password/reset', { method: 'POST', body: JSON.stringify({ phone, otp, requestId: state.resetRequest, newPassword }) });
      setResetRequest(null);
      $('#forgot-back').click();
      $('#login-phone').value = phone;
      $('#login-password').value = '';
      $('#login-password').focus();
      toast('Password changed. Sign in with your new password.');
    }
  } catch (e) {
    toast(resetErrors[e.message] || e.message, true);
  } finally {
    button.disabled = false;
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
  $('#reg-location-fields').classList.remove('hidden');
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
  if (!requireLogin()) return;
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
  syncPaymentAction();
  openModal('checkout-modal');
}

function syncPaymentAction() {
  const online = document.querySelector('input[name=payment]:checked')?.value === 'upi';
  $('#place-order').innerHTML = online
    ? state.cashfreePrepared
      ? 'Open secure payment page <span>→</span>'
      : 'Prepare secure payment <span>→</span>'
    : 'Place order <span>→</span>';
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

$('#search-btn')?.addEventListener('click', () => {
  $('#catalog')?.scrollIntoView({ behavior: 'smooth' });
  setTimeout(() => $('#product-search')?.focus(), 300);
});
$('#product-search').oninput = renderProducts;
$('#category-filter').onchange = () => {
  state.selectedCategory = $('#category-filter').value;
  renderCategoryBar();
  renderProducts();
};
$('#cart-open').onclick = () => {
  $('#cart-drawer').classList.add('open');
  $('#drawer-overlay').classList.add('show');
};
$('#drawer-overlay').onclick = closeDrawer;
$('#checkout-btn').onclick = checkout;
$('#place-order').onclick = placeOrder;
$('#auth-btn').onclick = () => {
  if (!state.user) return openModal('auth-modal');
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
$('#forgot-btn').onclick = () => {
  $('#forgot-phone').value = $('#login-phone').value.trim();
  setResetRequest(null);
  $('#login-form').classList.add('hidden');
  $('#forgot-form').classList.remove('hidden');
  $('#forgot-phone').focus();
};
$('#forgot-back').onclick = () => document.querySelector('[data-auth-tab="login"]').click();
$('#forgot-again').onclick = () => setResetRequest(null);
$('#forgot-submit').onclick = submitReset;
$$('[data-account-view]').forEach((b) => { b.onclick = () => loadDashboard(b.dataset.accountView); });
$('#apply-coupon').onclick = () => toast($('#coupon-code').value.trim() ? 'Coupon will be checked when you place the order.' : 'Enter or select a coupon first.', $('#coupon-code').value.trim() === '');
$('#logout-btn').onclick = async () => {
  try {
    await api('/auth/logout', { method: 'POST' });
  } catch {}
  clearAuth();
  $('#orders').style.display = 'none';
  toast('Signed out safely');
};
$('#menu-btn').onclick = () => $('#mobile-menu').classList.toggle('open');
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
    $('#forgot-form').classList.add('hidden');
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
if (location.hash === '#login' && !state.token) openModal('auth-modal');
boot();
