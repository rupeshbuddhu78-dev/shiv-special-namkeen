# Refund Notifications

Persistent in-app + Firebase Cloud Messaging notifications for the return and
refund lifecycle. FCM push stays best-effort; the `Notification` MongoDB
collection is the durable source of truth, so a notification failure can
never interrupt a financial operation (all sends are `.catch()`-guarded).

## Events and messages

| Event | Customer message | Admin message |
|---|---|---|
| Return requested | "Your return request for order #12345 has been submitted." | "New return request needs review." |
| Return approved | "Your return request for order #12345 has been approved." | — |
| Return rejected | "Your return request for order #12345 was rejected." | — |
| Pickup assigned | "A delivery partner will pick up your return for order #12345." | Pickup partner push (existing) |
| Product picked up | "Your return for order #12345 has been picked up." | "Return picked up, waiting to be marked received." |
| Product received | "We have received your returned product for order #12345." | COD: "Product received. Cash refund of ₹500 is pending." |
| Online refund initiated | "Your refund of ₹500 has been initiated to your original payment method." | "Automatic refund of ₹500 initiated for order #12345." |
| Refund successful | "Your refund of ₹500 for order #12345 has been successfully processed. Bank credit time may vary." | "Cashfree confirmed a successful refund of ₹500 for order #12345." |
| Refund failed / needs attention | "Your refund is under review. Our team will update you shortly." | "Refund for order #12345 requires reconciliation." |
| Cash refund completed | "Your cash refund of ₹500 has been marked as paid." | "Cash refund of ₹500 for order #12345 was marked as paid." |
| Pre-dispatch cancellation refund | Refund initiated message for the cancelled order | Cancellation refund initiated message |

## Deduplication

Every lifecycle notification carries a `dedupeKey` (e.g.
`refund_success:RETxxxx`); the collection has a sparse unique index on it, so
webhook + reconciliation + admin refresh can fire the same event multiple
times without creating duplicate notifications (Mongo `11000` is swallowed).

## API (authenticated user scope)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/notifications?limit=&cursor=&unread=1` | Own notifications + `unreadCount` |
| GET | `/api/notifications/unread-count` | Badge counter |
| PATCH | `/api/notifications/:id/read` | Mark one read |
| POST | `/api/notifications/read-all` | Mark all read |

Records include `orderId`/`orderNo`/`refundReference`/`amountPaise` so a
client can deep-link to the relevant order; read state is `readAt`.

## Clients

- **Website:** unread badge next to the account button with bounded polling
  (60 s) plus a notifications panel (mark all read / mark one read).
- **Android:** the NotificationsPage now renders the `/api/notifications`
  feed (refund/return icons, unread highlighting, amount, IST timestamps,
  mark-all-read) instead of the old order-list stand-in.
- FCM device registration (`/api/notifications/token`) is unchanged.

## Firebase requirements

Same as the existing integration: `FIREBASE_SERVICE_ACCOUNT_JSON` (Coolify
env) or `GOOGLE_APPLICATION_CREDENTIALS`. No project or key changes are
needed — notification payloads reuse the existing `notifyRole`/`sendToUsers`
multicast path.
