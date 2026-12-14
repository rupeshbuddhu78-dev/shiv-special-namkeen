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

export async function registerAdminDevice(userId, token) {
  await User.updateOne({ _id: userId, role: 'admin' }, { $addToSet: { fcmTokens: token } });
}

export async function unregisterAdminDevice(userId, token) {
  await User.updateOne({ _id: userId, role: 'admin' }, { $pull: { fcmTokens: token } });
}

export async function registerDevice(userId, token) {
  await User.updateOne({ _id: userId, role: { $in: ['admin', 'delivery'] } }, { $addToSet: { fcmTokens: token } });
}

export async function unregisterDevice(userId, token) {
  await User.updateOne({ _id: userId, role: { $in: ['admin', 'delivery'] } }, { $pull: { fcmTokens: token } });
}

export async function notifyAdminsOfNewOrder(order, retailerName) {
  const admins = await User.find({ role: 'admin', 'fcmTokens.0': { $exists: true } }).select('_id fcmTokens').lean();
  const devices = admins.flatMap((admin) => admin.fcmTokens.map((token) => ({ userId: admin._id, token })));
  if (!devices.length) return { sent: 0, reason: 'no-admin-devices-registered' };

  const messaging = messagingClient();
  if (!messaging) return { sent: 0, reason: 'firebase-admin-credentials-not-configured' };

  let sent = 0;
  for (let i = 0; i < devices.length; i += 500) {
    const batch = devices.slice(i, i + 500);
    let result;
    try {
      result = await messaging.sendEachForMulticast({
        tokens: batch.map(({ token }) => token),
        notification: {
          title: 'New order placed',
          body: `${retailerName || 'A retailer'} placed order ${order.orderNo}`,
        },
        data: { type: 'new_order', orderId: order._id.toString(), orderNo: order.orderNo },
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


export async function notifyDeliveryAgent(agentId, order, retailerName, address) {
  const agent = await User.findOne({ _id: agentId, role: 'delivery', 'fcmTokens.0': { $exists: true } }).select('_id fcmTokens').lean();
  if (!agent?.fcmTokens?.length) return { sent: 0, reason: 'no-delivery-device-registered' };
  const messaging = messagingClient();
  if (!messaging) return { sent: 0, reason: 'firebase-admin-credentials-not-configured' };
  try {
    const result = await messaging.sendEachForMulticast({
      tokens: agent.fcmTokens,
      notification: {
        title: 'New delivery assigned',
        body: `${retailerName || 'Retailer'} order ${order.orderNo} • ${address || 'Open order for address'}`,
      },
      data: { type: 'delivery_assigned', orderId: order._id.toString(), orderNo: order.orderNo },
      android: { priority: 'high', notification: { sound: 'default' } },
    });
    return { sent: result.successCount };
  } catch (error) {
    console.error('Delivery notification send failed:', error.message);
    return { sent: 0, reason: 'firebase-send-failed' };
  }
}
