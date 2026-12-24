import { z } from 'zod';
const amount = z.number().int().positive().max(1000000000);
const rule = z
  .object({ minPaise: amount, offPaise: amount })
  .strict()
  .refine((x) => x.offPaise < x.minPaise, 'Discount must be less than minimum spend')
  .nullable();
export const productDeals = z.object({ customer: rule, retailer: rule }).strict();

// The threshold applies to this product across all packs, once per order.
export function productSavings(products, snapshots, role) {
  const spend = new Map();
  for (const item of snapshots) {
    const id = String(item.product);
    spend.set(id, (spend.get(id) || 0) + item.quantity * item.unitPricePaise);
  }
  return products.reduce((sum, p) => {
    const deal = p.deals?.[role];
    return deal && spend.get(String(p._id)) >= deal.minPaise ? sum + deal.offPaise : sum;
  }, 0);
}
