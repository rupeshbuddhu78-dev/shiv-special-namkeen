import { buyers, buyerOrders } from './buyers.js';
import mongoose from 'mongoose';
import { z } from 'zod';
import { auth, allow } from './auth.js';
import { Order, User, FinancialTransaction } from './models.js';
import { customRange } from './finance.js';
const Expense = mongoose.model(
  'BusinessExpense',
  new mongoose.Schema(
    {
      key: { type: String, unique: true },
      date: { type: String, index: true },
      category: String,
      amountPaise: Number,
      note: String,
      recordedBy: mongoose.Schema.Types.ObjectId,
      voidedAt: Date,
      voidedBy: mongoose.Schema.Types.ObjectId,
    },
    { timestamps: true },
  ),
);
const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const day = z
  .string()
  .regex(/^\d{4}-\d\d-\d\d$/)
  .refine((s) => Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s);
export const expenseInput = z
  .object({
    key: z.string().uuid(),
    date: day,
    category: z.enum([
      'Goods sold',
      'Delivery commission',
      'Packaging',
      'Gateway fees',
      'Wages',
      'Rent',
      'Other',
    ]),
    amountPaise: z.number().int().positive().max(1e10),
    note: z.string().trim().max(200).default(''),
  })
  .strict();
export function adminWeb(app) {
  const route = (method, path, fn) =>
    app[method]('/api/admin/' + path, auth, allow('admin'), (req, res) =>
      fn(req, res).catch(() => res.status(500).json({ error: 'Unable to complete request' })),
    );
  route('get', 'buyers', buyers);
  route('get', 'buyers/:id/orders', buyerOrders);
  route('get', 'activity', async (req, res) => {
    const end = today(),
      start = new Date(Date.parse(end) - 6 * 86400000).toISOString().slice(0, 10);
    const [days, orders, packing, returns, approvals] = await Promise.all([
      FinancialTransaction.aggregate([
        {
          $match: {
            occurredAt: customRange(start, end),
            transactionType: { $in: ['online_payment_received', 'cod_payment_collected'] },
          },
        },
        {
          $group: {
            _id: { $dateToString: { date: '$occurredAt', timezone: 'Asia/Kolkata', format: '%Y-%m-%d' } },
            amount: { $sum: '$amountPaise' },
          },
        },
      ]),
      Order.countDocuments({ status: { $in: ['confirmed', 'packing_assigned', 'packed'] } }),
      Order.countDocuments({ status: 'packing_assigned' }),
      Order.countDocuments({
        'returnRequest.status': { $in: ['requested', 'accepted', 'picked_up', 'received', 'refund_pending'] },
      }),
      User.countDocuments({
        role: { $in: ['delivery', 'retailer'] },
        approvalStatus: 'pending',
        accountStatus: { $ne: 'deleted' },
      }),
    ]);
    res.json({ days, start, orders, packing, returns, approvals });
  });
  route('post', 'expenses', async (req, res) => {
    const v = expenseInput.safeParse(req.body);
    if (!v.success || v.data.date > today())
      return res
        .status(400)
        .json({ error: 'Check amount, category and date. Future dates are not allowed.' });
    try {
      await Expense.create({ ...v.data, recordedBy: req.user.sub });
      res.status(201).json({ ok: true });
    } catch (e) {
      if (e.code === 11000) return res.status(409).json({ error: 'Already recorded. Refresh report.' });
      throw e;
    }
  });
  route('patch', 'expenses/:id/void', async (req, res) => {
    if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.sendStatus(400);
    const result = await Expense.updateOne(
      { _id: req.params.id, voidedAt: null },
      { $set: { voidedAt: new Date(), voidedBy: req.user.sub } },
    );
    if (!result.modifiedCount) return res.status(409).json({ error: 'Missing or already voided entry' });
    res.json({ ok: true });
  });
  route('get', 'expenses', async (req, res) => {
    const { from, to, page = '1' } = req.query;
    if (
      !day.safeParse(from).success ||
      !day.safeParse(to).success ||
      from > to ||
      !/^[1-9]\d{0,5}$/.test(page)
    )
      return res.status(400).json({ error: 'Choose a valid date range' });
    const [result] = await Expense.aggregate([
      { $match: { date: { $gte: from, $lte: to } } },
      { $sort: { date: -1, _id: -1 } },
      {
        $facet: {
          items: [{ $skip: (page - 1) * 25 }, { $limit: 26 }, { $project: { key: 0 } }],
          totals: [
            { $match: { voidedAt: null } },
            { $group: { _id: '$category', amount: { $sum: '$amountPaise' } } },
          ],
        },
      },
    ]);
    res.json({ items: result.items.slice(0, 25), hasMore: result.items.length > 25, totals: result.totals });
  });
}
