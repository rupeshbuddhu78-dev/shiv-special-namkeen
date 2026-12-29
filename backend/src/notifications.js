import { applicationDefault, cert, getApps, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { User, Notification } from './models.js';
import { config } from './config.js';

let firebaseInitialized = false;

// Hosting panels often change the pasted key: extra quotes, escaped quotes,
// base64, or line breaks inside private_key. All of these are accepted.
export function parseServiceAccount(value) {
  let text = String(value || '').trim();
  if (!text) return null;
  if (/^'[\s\S]*'$/.test(text)) text = text.slice(1, -1).trim();
  if (/^[A-Za-z0-9+/=\s]+$/.test(text)) text = Buffer.from(text, 'base64').toString('utf8').trim();
  if (/^"?\{\s*\\"/.test(text)) text = text.replace(/^"|"$/g, '').replaceAll('\\"', '"');
  text = text.replace(/("private_key"\s*:\s*")([^"]*)"/, (_, start, key) => `${start}${key.replace(/\r?\n/g, '\\n')}"`);
  let account;
  try {
    account = JSON.parse(text);
  } catch {
    // JSON.parse errors can quote part of the key, so they are not passed on.
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON');
  }
  if (!account.project_id || !account.client_email || !account.private_key) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not a service account key');
  }
  account.private_key = String(account.private_key).replaceAll('\\n', '\n');
  return account;
}

function messagingClient() {
  try {
    if (!firebaseInitialized) {
      if (getApps().length === 0) {
        if (config.firebaseServiceAccountJson) {
          initializeApp({ credential: cert(parseServiceAccount(config.firebaseServiceAccountJson)) });
        } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
          initializeApp({ credential: applicationDefault() });
        } else {
          return null;
        }
      }
      firebaseInitialized = true;
    }
    return getMessaging(getApps()[0]);
  } catch (error) {
    console.error('Firebase messaging setup failed:', error.message);
    return null;
  }
}

/** True when the server has a usable Firebase key. Never exposes the key. */
export function pushConfigured() {
  return Boolean(messagingClient());
}

export async function registerDevice(userId, token) {
  // A shared phone must stop receiving updates for its previous account.
  await User.updateMany({ _id: { $ne: userId }, fcmTokens: token }, { $pull: { fcmTokens: token } });
  const result = await User.updateOne({ _id: userId, role: { $in: ['admin', 'retailer', 'customer', 'delivery', 'supplier'] } }, { $addToSet: { fcmTokens: token } });
  if (!result.matchedCount) throw new Error('Device account unavailable');
}

export async function unregisterDevice(userId, token) {
  await User.updateOne({ _id: userId, role: { $in: ['admin', 'retailer', 'customer', 'delivery', 'supplier'] } }, { $pull: { fcmTokens: token } });
}

const statusLabels = Object.freeze({
  payment_pending: 'Payment is being verified',
  confirmed: 'Order confirmed',
  packing_assigned: 'Sent to supplier for packing',
  packed: 'Order packed',
  assigned: 'Delivery partner assigned',
  dispatched: 'Out for delivery',
  delivered: 'Order delivered',
  cancelled: 'Order cancelled',
});

export function orderStatusLabel(status) {
  return statusLabels[status] || String(status || 'updated').replaceAll('_', ' ');
}

async function sendToUsers(users, notification, data) {
  const devices = users.flatMap((user) => (user.fcmTokens || []).map((token) => ({ userId: user._id, token })));
  if (!devices.length) return { sent: 0, reason: 'no-device-registered' };

  const messaging = messagingClient();
  if (!messaging) {
    console.warn('Push unavailable: check Firebase Admin credentials');
    return { sent: 0, reason: 'firebase-admin-credentials-not-configured' };
  }

  let sent = 0;
  const codes = new Set();
  for (let i = 0; i < devices.length; i += 500) {
    const batch = devices.slice(i, i + 500);
    let result;
    try {
      result = await messaging.sendEachForMulticast({
        tokens: batch.map(({ token }) => token),
        notification,
        data: Object.fromEntries(Object.entries(data).map(([key, value]) => [key, String(value ?? '')])),
        android: { priority: 'high', notification: { sound: 'default', channelId: 'order_updates' } },
      });
    } catch (error) {
      console.error('Firebase notification send failed:', error.message);
      return { sent, reason: 'firebase-send-failed', codes: [error.code || 'unknown'] };
    }
    sent += result.successCount;
    const staleByUser = new Map();
    result.responses.forEach((response, index) => {
      const code = response.error?.code || '';
      if (!response.success) codes.add(code || 'unknown');
      if (!response.success && /registration-token-not-registered|invalid-registration-token/.test(code)) {
        const item = batch[index];
        const key = item.userId.toString();
        staleByUser.set(key, [...(staleByUser.get(key) || []), item.token]);
      }
    });
    if (result.failureCount) console.warn('FCM failures', result.failureCount,
      [...new Set(result.responses.filter(r => !r.success).map(r => r.error?.code || 'unknown'))]);
    await Promise.all([...staleByUser].map(([userId, tokens]) =>
      User.updateOne({ _id: userId }, { $pull: { fcmTokens: { $in: tokens } } }),
    ));
  }
  return codes.size && !sent ? { sent, reason: 'firebase-send-failed', codes: [...codes] } : { sent };
}

/** Sends a test alert to the signed-in user's own phones and says what failed. */
export async function sendTestPush(userId) {
  const user = await User.findById(userId).select('_id fcmTokens').lean();
  return sendToUsers(user ? [user] : [], {
    title: 'Notifications are working',
    body: 'Order updates will arrive on this phone like this.',
  }, { type: 'test' });
}

export async function notifyAdminsOfNewOrder(order, retailerName) {
  return notifyAdmins({
    title: 'New order placed', order, type: 'new_order',
    body: (retailerName || 'A buyer') + ' placed order ' + order.orderNo,
    dedupeKey: 'new_order:' + order._id,
  });
}

function stageKey(order, stage) {
  return [order._id, stage, order.statusHistory?.length || 0].join(':');
}

export function notifyDeliveryAgent(agentId, order) {
  return notifyUser(agentId, {
    audience: 'delivery', title: 'New delivery assigned', order, type: 'delivery_assigned',
    body: 'Order ' + order.orderNo + ' is assigned to you. Open Deliveries for details.',
    dedupeKey: stageKey(order, 'delivery_assigned'),
  });
}

export function notifyPickupAgentOfReturn(agentId, order) {
  return notifyUser(agentId, {
    audience: 'delivery', title: 'Return pickup assigned', order, type: 'return_assigned',
    body: 'Open Return Orders for pickup details for ' + order.orderNo + '.',
    dedupeKey: 'pickup:' + order._id + ':' + (order.returnRequest?.events?.length || 0),
  });
}

export function notifySupplierOfPackingOrder(supplierId, order, note = '') {
  const suffix = note ? ' Note: ' + note : '';
  return notifyUser(supplierId, {
    audience: 'supplier',
    title: 'New order to pack',
    order,
    status: 'packing_assigned',
    type: 'packing_assigned',
    body: 'Order ' + order.orderNo + ' has been dispatched to you for packing.' + suffix,
    dedupeKey: stageKey(order, 'packing_assigned:' + supplierId),
  });
}

export function notifyAdminsOfSupplierPacked(order, supplierName, note = '') {
  const suffix = note ? ' Note: ' + note : '';
  return notifyAdmins({
    title: 'Order packed by supplier',
    order,
    status: 'packed',
    type: 'supplier_packed',
    body: order.orderNo + ' was packed by ' + (supplierName || 'Supplier') + ' and is ready to dispatch for delivery.' + suffix,
    dedupeKey: stageKey(order, 'supplier_packed'),
  });
}

export async function notifyRetailerOfOrderUpdate(order, status) {
  const online = status === 'confirmed' && order.paymentMethod === 'upi';
  const title = status === 'packing_assigned' ? 'Your order is being packed' : online ? 'Payment received • Order confirmed'
    : status === 'assigned' ? 'Order dispatched' : orderStatusLabel(status);
  return notifyCustomerOfReturnUpdate(order, {
    title, type: 'order_status', status, dedupeKey: stageKey(order, status),
    body: order.orderNo + ' • ' + title + (online ? ' • ₹' + (order.totalPaise / 100).toFixed(2) : ''),
  });
}

export async function notifyCashCollected(order) {
  if (order.paymentMethod !== 'cod' || !order.cashCollection?.confirmed) return;
  const amount = order.cashCollection.amountPaise;
  const event = {
    title: 'Cash payment received', type: 'cash_collected', order,
    body: '₹' + (amount / 100).toFixed(2) + ' collected for order ' + order.orderNo + '.',
    dedupeKey: 'cash_collected:' + order._id,
  };
  await Promise.all([notifyCustomerOfReturnUpdate(order, event), notifyAdmins(event)]);
}

export function notifyAdminsOfOrderUpdate(order, status) {
  return notifyAdmins({ title: 'Delivery update', type: 'order_status', order, status,
    body: order.orderNo + ' • ' + orderStatusLabel(status),
    dedupeKey: stageKey(order, status) });
}

export function notifyAdminsOfReturnUpdate(order, label) {
  return notifyAdmins({ title: 'Return update', type: 'return_status', order,
    body: order.orderNo + ' • ' + label, dedupeKey: 'return:' + order._id + ':' + label });
}

// ---------------------------------------------------------------------------
// Persistent in-app notifications. Every record is durable in MongoDB (the
// web and Android apps render them with read/unread state) while FCM push is
// best-effort — notification failures can never interrupt financial flows.
// ---------------------------------------------------------------------------
async function persistNotification({ userId, audience, title, body, type, order, amountPaise = 0, refundReference = '', dedupeKey = null }) {
  try {
    await Notification.create({
      recipient: userId,
      audience,
      title: String(title).slice(0, 120),
      body: String(body).slice(0, 300),
      type: String(type || 'general'),
      orderId: order?._id || null,
      orderNo: String(order?.orderNo || ''),
      refundReference: String(refundReference || ''),
      amountPaise: Math.max(0, Math.round(Number(amountPaise || 0))),
      ...(dedupeKey ? { dedupeKey: `${dedupeKey}:${userId}` } : {}),
    });
  } catch (error) {
    if (error?.code === 11000) return false; // duplicate suppressed
    console.error('In-app notification write failed:', error.message);
  }
}

async function deliver(user, event) {
  return sendToUsers([user], { title: event.title, body: event.body }, {
    type: event.type || 'general', orderId: event.order?._id,
    orderNo: event.order?.orderNo, status: event.status,
  });
}

export async function notifyUser(userId, event) {
  const audience = event.audience || 'customer';
  const saved = await persistNotification({ ...event, userId, audience });
  if (saved === false) return { sent: 0, reason: 'duplicate' };
  const users = await User.find({ _id: userId, accountStatus: 'active', 'fcmTokens.0': { $exists: true } })
    .select('_id fcmTokens').lean().catch(() => []);
  const deviceOwner = users.find(user => String(user._id) === String(userId));
  return deliver(deviceOwner || { _id: userId }, event);
}

export async function notifyAdmins(event) {
  const admins = await User.find({ role: 'admin', accountStatus: 'active' })
    .select('_id fcmTokens').lean().catch(() => []);
  const results = await Promise.all(admins.map(async user => {
    const saved = await persistNotification({ ...event, userId: user._id, audience: 'admin' });
    if (saved === false) return { sent: 0 };
    return deliver(user, event);
  }));
  return { sent: results.reduce((sum, r) => sum + r.sent, 0) };
}

/** Customer-facing return/refund notification (retailer or customer role). */
export async function notifyCustomerOfReturnUpdate(order, event) {
  const customerId = order?.retailer?._id ?? order?.retailer;
  if (!customerId) return { sent: 0, reason: 'customer-not-found' };
  return notifyUser(customerId, { type: 'return_status', ...event, order });
}

/** Admin-facing refund lifecycle notification. */
export async function notifyAdminsOfRefundEvent(order, { title, body, type = 'refund_status', amountPaise = 0, refundReference = '', dedupeKey = null }) {
  return notifyAdmins({ title, body, type, order, amountPaise, refundReference, dedupeKey });
}
