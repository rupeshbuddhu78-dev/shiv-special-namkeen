const API = ['localhost', '127.0.0.1'].includes(location.hostname)
  ? '/api'
  : 'https://api.shivspecial.in/api';
const token = localStorage.getItem('shiv_token');
let user = JSON.parse(localStorage.getItem('shiv_user') || 'null');
let support = { phone: '9973094964', email: '' };
const $ = (s) => document.querySelector(s);
const money = (p) => `₹${(Number(p || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const idOf = (x) => x?.id || x?._id;
const telHref = (p) => `tel:${String(p || '').replace(/[^0-9+]/g, '')}`;

async function api(path, options = {}) {
  const r = await fetch(API + path, {
    ...options,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  });
  let d = {};
  try {
    d = await r.json();
  } catch {}
  if (!r.ok) throw Error(d.error || d.message || `Request failed (${r.status})`);
  return d;
}
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
function statusLabel(s) {
  if (s === 'packing_assigned') return 'Preparing pack';
  return String(s || 'pending').replace(/_/g, ' ');
}
function returnWindow(o) {
  if (o.status !== 'delivered') return null;
  const delivered = new Date(o.deliveredAt || o.updatedAt || o.createdAt || Date.now());
  const age = Date.now() - delivered.getTime();
  return { delivered, age, open: age <= 7 * 864e5, daysLeft: Math.max(0, 7 - Math.floor(age / 864e5)) };
}
function returnTimeline(o) {
  const rr = o.returnRequest || {};
  if (!rr.status || rr.status === 'none') return '';
  const online = rr.refundMethod === 'online' || rr.refundMethod === 'upi';
  const steps = online
    ? [['requested', 'Return Requested'], ['accepted', 'Return Approved'], ['picked_up', 'Product Picked Up'], ['received', 'Product Received'], ['refund_pending', 'Refund Initiated'], ['refunded', 'Refund Successful']]
    : [['requested', 'Return Requested'], ['accepted', 'Return Approved'], ['picked_up', 'Product Picked Up'], ['received', 'Product Received'], ['paid', 'Cash Refund Completed']];
  const pos = steps.findIndex(([k]) => k === rr.status);
  return `<div class="return-timeline">${steps.map(([key, label], i) => `<div class="tl-step ${rr.status === 'rejected' ? 'rejected' : i < pos ? 'done' : i === pos ? 'current' : ''}"><span class="tl-dot">${i <= pos ? '✓' : ''}</span><span class="tl-label">${esc(label)}</span></div>`).join('')}</div><div class="return-line">Refund amount: <b>${money(rr.refundAmountPaise || o.totalPaise)}</b> · Method: <b>${rr.refundMethod === 'manual_review' ? 'Under manual review' : online ? 'Original payment method (automatic)' : 'Cash'}</b>${rr.refundReference ? ` · Ref: <b>${esc(rr.refundReference)}</b>` : ''} · Status: <b>${esc(String(rr.status).replace(/_/g, ' '))}</b></div>${rr.status === 'refund_pending' ? '<div class="return-line">Your refund is being processed to your original payment method.</div>' : ''}`;
}
function returnPanel(o) {
  const timeline = returnTimeline(o);
  if (timeline) return timeline;
  if (o.status !== 'delivered') return '';
  if ((o.items || []).some((x) => x.nonRefundable === true)) {
    return '<div class="return-line nr">This order contains non-refundable items. Return and refund are not available for this order.</div>';
  }
  const w = returnWindow(o);
  if (!w) return '';
  if (!w.open) return '<div class="return-line">The 7-day return window has expired.</div>';
  return `<div class="return-line ok"><span>Return window: ${w.daysLeft} day${w.daysLeft === 1 ? '' : 's'} left (until ${new Date(w.delivered.getTime() + 7 * 864e5).toLocaleDateString('en-IN')})</span><button class="btn btn-outline" data-return-order="${esc(String(idOf(o)))}" data-return-order-info="${esc(JSON.stringify({ totalPaise: o.totalPaise, paymentMethod: o.paymentMethod }))}">Return item</button></div>`;
}
function orderCard(o) {
  return `<article class="order-card"><div><h3>${esc(o.orderNo || 'Order')} <span class="status ${esc(o.status || '')}">${esc(statusLabel(o.status))}</span></h3><p>${(o.items || []).map((x) => `${Number(x.quantity)} × ${esc(x.name)}${x.nonRefundable === true ? ' <em class="nr-item">(non-refundable)</em>' : ''}`).join(', ')}</p><small>${new Date(o.createdAt || Date.now()).toLocaleDateString('en-IN')} · ${o.paymentMethod === 'upi' ? 'Cashfree UPI' : 'Cash on delivery'}</small>${returnPanel(o)}</div><strong>${money(o.totalPaise)}</strong></article>`;
}
function nav() {
  document.querySelectorAll('[data-page-link]').forEach((a) => a.classList.toggle('active', a.dataset.pageLink === document.body.dataset.page));
}
function shell(title, eyebrow) {
  $('#page-title').textContent = title;
  $('#page-eyebrow').textContent = eyebrow;
  nav();
  $('#account-user').textContent = user?.name ? `Hi, ${user.name.split(' ')[0]}` : 'Your account';
}
function supportCard() {
  return `<div class="profile-card support-card"><h3>Customer support</h3><p>Need help with an order? Call us directly or send an email. Support hours: 9 AM - 7 PM.</p><div class="account-actions"><a class="btn btn-primary" href="${telHref(support.phone)}">Call ${esc(support.phone)}</a>${support.email ? `<a class="btn btn-outline" href="mailto:${esc(support.email)}">${esc(support.email)}</a>` : ''}</div></div>`;
}
function bindReturnButtons(scope = document) {
  scope.querySelectorAll('[data-return-order]').forEach((b) => {
    b.onclick = () => {
      let order = null;
      try {
        order = JSON.parse(b.dataset.returnOrderInfo || 'null');
      } catch {}
      openReturnModal(b.dataset.returnOrder, order);
    };
  });
}
async function ordersPage() {
  shell('My orders', 'Order history');
  const d = await api('/orders');
  const rows = Array.isArray(d) ? d : d.orders || d.items || [];
  $('#page-content').innerHTML = `<div class="page-intro"><h3>Your fresh orders</h3><p>Track every order and payment from this page. Returns are available for 7 days after delivery.</p></div><div class="order-list">${rows.map(orderCard).join('') || '<div class="empty-state">No orders yet. Your next order is one click away.</div>'}</div>${supportCard()}`;
  bindReturnButtons();
}
async function accountPage() {
  shell('Account details', 'Your profile');
  const deletion = user?.deletionRequest;
  const canRequestDeletion = ['retailer', 'customer', 'delivery'].includes(user?.role);
  const deletionSection = !canRequestDeletion
    ? ''
    : deletion && ['pending', 'processing'].includes(deletion.status)
      ? `<div class="profile-card"><h3>Account deletion</h3><p>Deletion request ${esc(deletion.status)} on ${new Date(deletion.requestedAt || Date.now()).toLocaleDateString('en-IN')}. Admin will review it soon.</p></div>`
      : '<div class="profile-card"><h3>Account deletion</h3><p>You can request deletion of your account and eligible personal data. Order and business records may be retained where legally required.</p><div class="account-actions"><button class="btn btn-outline" id="request-deletion" style="color:#b63539;border-color:#f4c7cb">Request account deletion</button></div></div>';
  $('#page-content').innerHTML = `<div class="profile-card"><h3>${esc(user?.name || 'Your account')}</h3><p>${esc(user?.phone || '')} · ${esc(user?.role || 'retailer')}</p><div class="profile-grid"><label>Name<input id="profile-name" value="${esc(user?.name || '')}" /></label><label>Phone<input value="${esc(user?.phone || '')}" disabled /></label><label>City / town<input id="profile-city" maxlength="100" value="${esc(user?.city || '')}" /></label><label class="full-field">Address<input id="profile-address" value="${esc(user?.address || '')}" placeholder="Your delivery address" /></label></div><div class="account-actions"><button class="btn btn-primary" id="save-profile">Save profile</button><a class="btn btn-outline" href="/">Continue shopping</a></div></div>${deletionSection}${supportCard()}`;
  $('#save-profile').onclick = async () => {
    try {
      const d = await api('/users/me', {
        method: 'PATCH',
        body: JSON.stringify({
          name: $('#profile-name').value.trim(),
          city: $('#profile-city').value.trim(),
          address: $('#profile-address').value.trim(),
        }),
      });
      user = d;
      localStorage.setItem('shiv_user', JSON.stringify(d));
      alert('Profile updated successfully');
    } catch (e) {
      alert(e.message);
    }
  };
  const deletionBtn = $('#request-deletion');
  if (deletionBtn) {
    deletionBtn.onclick = async () => {
      if (!confirm('Send an account deletion request? Admin will review it and permanently delete your account after approval.')) return;
      try {
        const d = await api('/users/deletion-request', { method: 'POST' });
        user = { ...user, deletionRequest: d.deletionRequest };
        localStorage.setItem('shiv_user', JSON.stringify(user));
        accountPage();
      } catch (e) {
        alert(e.message);
      }
    };
  }
}
async function couponsPage() {
  shell('My coupons', 'Savings & rewards');
  const d = await api('/coupons/available');
  const coupons = d.coupons || [];
  $('#page-content').innerHTML = `<div class="page-intro"><h3>Coupons &amp; rewards</h3><p>Copy any active coupon and apply it during checkout.</p></div><div class="coupon-list">${coupons.map((c) => `<article class="coupon-card"><div><b>${esc(c.code)}</b><span>${esc(c.name || 'Special offer')}</span><small>${money(c.discountPaise)} off${c.minOrderPaise ? ` · Min order ${money(c.minOrderPaise)}` : ''}</small></div><button class="btn btn-outline" data-copy="${esc(c.code)}">Copy code</button></article>`).join('') || '<div class="empty-state">No active coupons right now. New rewards will appear here.</div>'}</div>${supportCard()}`;
  document.querySelectorAll('[data-copy]').forEach((b) => {
    b.onclick = async () => {
      try {
        await navigator.clipboard.writeText(b.dataset.copy);
        b.textContent = 'Copied';
      } catch {
        b.textContent = b.dataset.copy;
      }
    };
  });
}
function closeReturnModal() {
  document.getElementById('return-modal')?.remove();
}
function openReturnModal(orderId, order) {
  closeReturnModal();
  const refundAmount = order ? money(order.totalPaise) : 'the paid amount';
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop open';
  wrap.id = 'return-modal';
  wrap.innerHTML = `<div class="modal checkout-modal"><button class="close-btn" data-close-return>×</button><span class="eyebrow">Return request</span><h2>Return this order?</h2><p class="muted">The return window is open for 7 days after delivery. Admin will review your request.</p><div class="refund-note">Eligible refund amount: <b>${refundAmount}</b></div><div class="refund-note muted">Online refunds go back to the original payment method. Cash refunds are confirmed by Admin.</div><label>Reason (optional)<textarea maxlength="500" id="return-reason" rows="3" placeholder="Why are you returning this order?"></textarea></label><button class="btn btn-primary full" id="return-submit">Send return request</button></div>`;
  document.body.append(wrap);
  wrap.querySelector('[data-close-return]').onclick = closeReturnModal;
  wrap.addEventListener('click', (e) => { if (e.target === wrap) closeReturnModal(); });
  wrap.querySelector('#return-submit').onclick = async () => {
    const reason = wrap.querySelector('#return-reason').value.trim();
    try {
      await api(`/orders/${encodeURIComponent(orderId)}/return`, { method: 'POST', body: JSON.stringify({ reason }) });
      closeReturnModal();
      alert('Return request sent to admin');
      ordersPage();
    } catch (e) {
      alert(e.message);
    }
  };
}
async function loadSupport() {
  try {
    const d = await api('/support-contact');
    support = { phone: d.phone || '9973094964', email: d.email || '' };
  } catch {}
}
async function boot() {
  if (!token) {
    location.href = '/';
    return;
  }
  try {
    user = await api('/users/me');
    if (user.role === 'admin') return location.replace('/admin.html');
    if (user.role === 'supplier') return location.replace('/supplier.html');
    localStorage.setItem('shiv_user', JSON.stringify(user));
    await loadSupport();
    const page = document.body.dataset.page;
    if (page === 'account') await accountPage();
    else if (page === 'coupons') await couponsPage();
    else await ordersPage();
  } catch (e) {
    $('#page-content').innerHTML = `<div class="empty-state">${esc(e.message)}</div>`;
  }
}
$('#logout-btn').onclick = async () => {
  try {
    await api('/auth/logout', { method: 'POST' });
  } catch {}
  // Retailer rates must not stay visible to the next person on this device.
  if (user?.role === 'retailer') localStorage.removeItem('shiv_cart');
  localStorage.removeItem('shiv_token');
  localStorage.removeItem('shiv_user');
  location.href = '/';
};
boot();
