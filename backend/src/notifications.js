import { applicationDefault, cert, getApps, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { User } from './models.js';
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
