import { z } from 'zod';
import { Order, User } from './models.js';
import { customRange } from './finance.js';

const query = z.object({
  role: z.enum(['customer', 'retailer']),
  search: z.string().trim().max(100).default(''),
  period: z.enum(['all', 'today', 'week', 'month']).default('all'),
  page: z.coerce.number().int().min(1).max(100000).default(1),
});
const size = 20;
const profile = {
  name: 1,
  phone: 1,
  role: 1,
  city: 1,
  area: 1,
  district: 1,
  state: 1,
  block: 1,
  avatarUrl: 1,
  address: 1,
  accountStatus: 1,
  approvalStatus: 1,
};
function orderDates(period) {
  if (period === 'all') return {};
  const now = new Date(Date.now() + 19800000);
  const today = now.toISOString().slice(0, 10);
  if (period === 'week') now.setUTCDate(now.getUTCDate() - ((now.getUTCDay() + 6) % 7));
  if (period === 'month') now.setUTCDate(1);
  return { createdAt: customRange(now.toISOString().slice(0, 10), today) };
}

// Full-order returns leave sales when goods are received, even if settlement is pending.
export const kept = {
  $and: [
    { $eq: ['$status', 'delivered'] },
    {
      $not: [
        {
          $in: [
            { $ifNull: ['$returnRequest.status', 'none'] },
            ['received', 'refund_pending', 'refunded', 'paid'],
          ],
        },
      ],
    },
  ],
};
export async function buyers(req, res) {
  const parsed = query.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid report filters' });
  const { role, search, period, page } = parsed.data;
  const filter = { role };
  if (search) {
    const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = ['name', 'phone', 'area', 'city', 'district', 'block', 'state'].map((k) => ({ [k]: regex }));
  }
  const [result] = await User.aggregate([
    { $match: filter },
    { $project: profile },
    {
      $lookup: {
        from: Order.collection.name,
        let: { buyer: '$_id' },
        pipeline: [
          { $match: { ...orderDates(period), $expr: { $eq: ['$retailer', '$$buyer'] } } },
          {
            $group: {
              _id: null,
              orders: { $sum: 1 },
              last: { $max: '$createdAt' },
              sales: { $sum: { $cond: [kept, '$totalPaise', 0] } },
              completed: { $sum: { $cond: [kept, 1, 0] } },
            },
          },
        ],
        as: 'stats',
      },
    },
    {
      $set: {
        sales: { $ifNull: [{ $first: '$stats.sales' }, 0] },
        orders: { $ifNull: [{ $first: '$stats.orders' }, 0] },
        completed: { $ifNull: [{ $first: '$stats.completed' }, 0] },
        last: { $first: '$stats.last' },
      },
    },
    { $unset: 'stats' },
    { $sort: { sales: -1, completed: -1, name: 1, _id: 1 } },
    {
      $facet: {
        items: [{ $skip: (page - 1) * size }, { $limit: size }],
        totals: [
          {
            $group: {
              _id: null,
              count: { $sum: 1 },
              orders: { $sum: '$orders' },
              sales: { $sum: '$sales' },
              completed: { $sum: '$completed' },
            },
          },
        ],
      },
    },
  ]).allowDiskUse(true);
  res.json({
    items: result.items.map((u, i) => ({ ...u, rank: (page - 1) * size + i + 1 })),
    summary: result.totals[0] || { count: 0, orders: 0, sales: 0, completed: 0 },
    page,
    size,
  });
}
export async function buyerOrders(req, res) {
  const parsed = query.safeParse(req.query);
  if (!parsed.success || !/^[a-f0-9]{24}$/i.test(req.params.id))
    return res.status(400).json({ error: 'Invalid buyer or filters' });
  const { role, page, period } = parsed.data;
  const buyer = await User.findOne({ _id: req.params.id, role }, profile).lean();
  if (!buyer) return res.status(404).json({ error: 'Buyer not found' });
  const rows = await Order.find(
    { retailer: buyer._id, ...orderDates(period) },
    'orderNo createdAt totalPaise status paymentMethod returnRequest.status items.name items.quantity items.packaging items.imageUrl items.imageUrls items.unitPricePaise items.product',
  )
    .sort({ createdAt: -1, _id: -1 })
    .skip((page - 1) * size)
    .limit(size + 1)
    .populate('items.product', 'imageUrl imageUrls')
    .lean();
  const items = rows.slice(0, size);
  for (const order of items)
    for (const item of order.items) {
      item.imageUrl =
        item.imageUrl || item.imageUrls?.[0] || item.product?.imageUrl || item.product?.imageUrls?.[0] || '';
      delete item.product;
      delete item.imageUrls;
    }
  res.json({ buyer, items, page, more: rows.length > size });
}
