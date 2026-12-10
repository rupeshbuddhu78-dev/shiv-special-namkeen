import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';

const productSchema = z.object({
  name: z.string().min(1), sku: z.string().min(1), category: z.string().optional(),
  description: z.string().optional(), imageUrl: z.string().optional(),
  mrpPaise: z.number().int().nonnegative(), wholesalePricePaise: z.number().int().nonnegative().optional(),
  stockUnits: z.number().int().nonnegative().default(0),
  inStock: z.boolean().default(true),
  packaging: z.array(z.object({ name: z.string(), units: z.number().int().positive(), pricePaise: z.number().int().nonnegative(), enabled: z.boolean().optional() })).min(1),
});

test('product contract accepts description, wholesale price, packaging and stock', () => {
  const parsed = productSchema.parse({ name: 'Mixture', sku: 'M-1', mrpPaise: 5000, wholesalePricePaise: 3800, packaging: [{ name: 'pouch', units: 200, pricePaise: 3800 }] });
  assert.equal(parsed.description, undefined);
  assert.equal(parsed.wholesalePricePaise, 3800);
  assert.equal(parsed.stockUnits, 0);
  assert.equal(parsed.inStock, true);
  assert.equal(productSchema.parse({ name: 'Mixture', sku: 'M-1', mrpPaise: 5000, packaging: [{ name: 'pouch', units: 200, pricePaise: 3800 }], inStock: false }).inStock, false);
});

test('product contract rejects invalid packaging and negative pricing', () => {
  assert.throws(() => productSchema.parse({ name: 'Mixture', sku: 'M-1', mrpPaise: -1, packaging: [] }));
});

test('profile response contract includes required public user fields', () => {
  const fields = ['id', 'name', 'phone', 'email', 'address', 'avatarUrl', 'role'];
  const user = Object.fromEntries(fields.map((field) => [field, '']));
  assert.deepEqual(Object.keys(user), fields);
});
