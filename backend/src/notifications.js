import { applicationDefault, cert, getApps, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { User, Notification } from './models.js';
import { config } from './config.js';

let firebaseInitialized = false;

function messagingClient() {
  try {
    if (!firebaseInitialized) {
      if (getApps().length === 0) {
        if (config.firebaseServiceAccountJson) {
          initializeApp({ credential: cert(JSON.parse(config.firebaseServiceAccountJson)) });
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

export async function registerDevice(userId, token) {
  await User.updateOne({ _id: userId, role: { $in: ['admin', 'retailer', 'delivery'] } }, { $addToSet: { fcmTokens: token } });
}

export async function unregisterDevice(userId, token) {
  await User.updateOne({ _id: userId, role: { $in: ['admin', 'retailer', 'delivery'] } }, { $pull: { fcmTokens: token } });
}

const statusLabels = Object.freeze({
  payment_pending: 'Payment is being verified',
  confirmed: 'Order confirmed',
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
  if (!messaging) return { sent: 0, reason: 'firebase-admin-credentials-not-configured' };

  let sent = 0;
  for (let i = 0; i < devices.length; i += 500) {
    const batch = devices.slice(i, i + 500);
    let result;
    try {
      result = await messaging.sendEachForMulticast({
        tokens: batch.map(({ token }) => token),
        notification,
        data: Object.fromEntries(Object.entries(data).map(([key, value]) => [key, String(value ?? '')])),
        android: { priority: 'high', notification: { sound: 'default' } },
      });
    } catch (error) {
      console.error('Firebase notification send failed:', error.message);
      return { sent, reason: 'firebase-send-failed' };
    }
    sent += result.successCount;
    const staleByUser = new Map();
    result.responses.forEach((response, index) => {
      const code = response.error?.code || '';
      if (!response.success && /registration-token-not-registered|invalid-registration-token/.test(code)) {
        const item = batch[index];
        const key = item.userId.toString();
        staleByUser.set(key, [...(staleByUser.get(key) || []), item.token]);
      }
    });
    await Promise.all([...staleByUser].map(([userId, tokens]) =>
      User.updateOne({ _id: userId }, { $pull: { fcmTokens: { $in: tokens } } }),
    ));
  }
  return { sent };
}

async function notifyRole(role, notification, data) {
  const users = await User.find({ role, 'fcmTokens.0': { $exists: true } }).select('_id fcmTokens').lean();
  return sendToUsers(users, notification, data);
}

export async function notifyAdminsOfNewOrder(order, retailerName) {
  return notifyRole('admin', {
    title: 'New order placed',
    body: `${retailerName || 'A retailer'} placed order ${order.orderNo}`,
  }, { type: 'new_order', orderId: order._id, orderNo: order.orderNo });
}

export async function notifyDeliveryAgent(agentId, order, retailerName, address) {
  const agent = await User.findOne({ _id: agentId, role: 'delivery', 'fcmTokens.0': { $exists: true } }).select('_id fcmTokens').lean();
  if (!agent) return { sent: 0, reason: 'no-delivery-device-registered' };
  return sendToUsers([agent], {
    title: 'New delivery assigned',
    body: `${retailerName || 'Retailer'} order ${order.orderNo} • ${address || 'Open order for address'}`,
  }, { type: 'delivery_assigned', orderId: order._id, orderNo: order.orderNo });
}

export async function notifyRetailerOfOrderUpdate(order, status) {
  const retailerId = order.retailer?._id ?? order.retailer;
  if (!retailerId) return { sent: 0, reason: 'retailer-not-found' };
  const retailer = await User.findOne({ _id: retailerId, role: 'retailer', 'fcmTokens.0': { $exists: true } }).select('_id fcmTokens').lean();
  if (!retailer) return { sent: 0, reason: 'no-retailer-device-registered' };
  const label = orderStatusLabel(status);
  return sendToUsers([retailer], {
    title: label,
    body: `Order ${order.orderNo} is now ${label.toLowerCase()}.`,
  }, { type: 'order_status', orderId: order._id, orderNo: order.orderNo, status });
}

export async function notifyAdminsOfOrderUpdate(order, status) {
  const label = orderStatusLabel(status);
  return notifyRole('admin', {
    title: 'Delivery update',
    body: `Order ${order.orderNo} is now ${label.toLowerCase()}.`,
  }, { type: 'order_status', orderId: order._id, orderNo: order.orderNo, status });
}

export async function notifyPickupAgentOfReturn(agentId, order, retailerName, address) {
  const agent = await User.findOne({ _id: agentId, role: 'delivery', 'fcmTokens.0': { $exists: true } }).select('_id fcmTokens').lean();
  if (!agent) return { sent: 0, reason: 'no-delivery-device-registered' };
  return sendToUsers([agent], {
    title: 'Return pickup assigned',
    body: `${retailerName || 'Customer'} • Order ${order.orderNo} • ${address || 'Open order for address'}`,
  }, { type: 'return_assigned', orderId: order._id, orderNo: order.orderNo });
}

export async function notifyAdminsOfReturnUpdate(order, label) {
  return notifyRole('admin', {
    title: 'Return update',
    body: `Order ${order.orderNo}: ${label}.`,
  }, { type: 'return_status', orderId: order._id, orderNo: order.orderNo, status: label });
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
    if (error?.code === 11000) return; // duplicate suppressed
    console.error('In-app notification write failed:', error.message);
  }
}

/** Sends FCM push + persists an in-app notification for a single user. */
export async function notifyUser(userId, { title, body, type = 'general', order = null, amountPaise = 0, refundReference = '', dedupeKey = null }) {
  const [user] = await User.find({ _id: userId, 'fcmTokens.0': { $exists: true } }).select('_id fcmTokens').lean().catch(() => []);
  const push = user
    ? sendToUsers([user], { title: String(title).slice(0, 120), body: String(body).slice(0, 300) }, { type, orderId: order?._id, orderNo: order?.orderNo })
    : Promise.resolve({ sent: 0, reason: 'no-device-registered' });
  await Promise.all([
    push,
    persistNotification({ userId, audience: 'customer', title, body, type, order, amountPaise, refundReference, dedupeKey }),
  ]);
  return push;
}

/** Sends FCM push + persists in-app notifications for every admin. */
export async function notifyAdmins({ title, body, type = 'general', order = null, amountPaise = 0, refundReference = '', dedupeKey = null }) {
  const admins = await User.find({ role: 'admin' }).select('_id fcmTokens').lean().catch(() => []);
  await Promise.all(admins.map((admin) =>
    persistNotification({ userId: admin._id, audience: 'admin', title, body, type, order, amountPaise, refundReference, dedupeKey }),
  ));
  return notifyRole('admin', {
    title: String(title).slice(0, 120),
    body: String(body).slice(0, 300),
  }, { type, orderId: order?._id, orderNo: order?.orderNo });
}

/** Customer-facing return/refund notification (retailer or customer role). */
export async function notifyCustomerOfReturnUpdate(order, { title, body, type = 'return_status', amountPaise = 0, refundReference = '', dedupeKey = null }) {
  const customerId = order?.retailer?._id ?? order?.retailer;
  if (!customerId) return { sent: 0, reason: 'customer-not-found' };
  return notifyUser(customerId, { title, body, type, order, amountPaise, refundReference, dedupeKey });
}

/** Admin-facing refund lifecycle notification. */
export async function notifyAdminsOfRefundEvent(order, { title, body, type = 'refund_status', amountPaise = 0, refundReference = '', dedupeKey = null }) {
  return notifyAdmins({ title, body, type, order, amountPaise, refundReference, dedupeKey });
}
