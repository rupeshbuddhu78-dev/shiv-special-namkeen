// Supplier costing. Pure functions only (no DB, no framework) so the money
// rules can be tested on their own. All amounts are integer paise.
//
//   Supplier amount = supplier rate per pack x packs
//   Gross profit    = selling value after every discount and refund
//                     - supplier amount
// Delivery commission and other expenses are NOT part of this profit; they
// stay in Finance.

const positive = (value) => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const plain = (value) => (typeof value?.toObject === 'function' ? value.toObject() : value);
const idText = (value) => String(value?._id ?? value ?? '');

// Rate for one pack. Older products only have a product-level wholesale price;
// that is unambiguous only when the product has a single pack.
export function packCostPaise(product, pack) {
  const own = positive(pack?.costPaise);
  if (own) return own;
  return (product?.packaging || []).length === 1 ? positive(product?.wholesalePricePaise) : null;
}

// Price before discount, or null when the pack has no discount.
export function packMrpPaise(product, pack) {
  const price = positive(pack?.pricePaise);
  if (!price) return null;
  const own = positive(pack?.mrpPaise);
  if (own) return own > price ? own : null;
  const packs = product?.packaging || [];
  const legacy = packs.length === 1 ? positive(product?.mrpPaise) : null;
  return legacy && legacy > price ? legacy : null;
}

// Older app versions send packs without the new fields. Keep the saved values
// in that case; an explicit 0 clears them.
export function mergePackRates(previous, next) {
  const saved = new Map((previous || []).map((p) => [p.name, plain(p)]));
  return next.map((pack) => {
    const old = saved.get(pack.name);
    const merged = { ...pack };
    for (const key of ['costPaise', 'mrpPaise']) if (merged[key] === undefined) merged[key] = old?.[key];
    if (!positive(merged.costPaise)) delete merged.costPaise;
    if (!(positive(merged.mrpPaise) > merged.pricePaise)) delete merged.mrpPaise;
    return merged;
  });
}

// Only an admin may see what a pack costs. Applied to every JSON response.
const COST_KEYS = new Set(['costPaise', 'unitCostPaise', 'wholesalePricePaise']);
export function stripCosts(body) {
  if (!body || typeof body !== 'object') return body;
  const text = JSON.stringify(body);
  if (text === undefined || ![...COST_KEYS].some((key) => text.includes(`"${key}"`))) return body;
  return JSON.parse(text, (key, value) => (COST_KEYS.has(key) ? undefined : value));
}

// What a supplier sees: what to pack and what they earn for it. Selling
// prices, discounts, profit and the buyer's contact details are left out.
export function supplierOrderView(source) {
  const order = plain(source);
  const cancelled = order.status === 'cancelled';
  const items = (order.items || []).map((item) => {
    const rate = positive(item.unitCostPaise);
    return {
      _id: item._id,
      product: item.product,
      name: item.name,
      imageUrl: item.imageUrl,
      imageUrls: item.imageUrls,
      packaging: item.packaging,
      quantity: item.quantity,
      conversionUnits: item.conversionUnits,
      supplierRatePaise: rate,
      supplierAmountPaise: rate ? rate * item.quantity : null,
    };
  });
  const buyer = order.retailer;
  return {
    _id: order._id,
    orderNo: order.orderNo,
    status: order.status,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    packingAssignedAt: order.packingAssignedAt,
    supplierPackedAt: order.supplierPackedAt,
    packingNote: order.packingNote,
    supplier: order.supplier,
    retailer: buyer?.name ? { name: buyer.name, role: buyer.role, area: buyer.area, city: buyer.city } : null,
    items,
    supplierTotalPaise: cancelled ? 0 : items.reduce((sum, i) => sum + (i.supplierAmountPaise || 0), 0),
    missingRateItems: items.filter((i) => i.supplierRatePaise === null).length,
  };
}

// Splits what the buyer finally paid across the lines, so order-level
// discounts and refunds lower each line in proportion. Shares add up exactly.
export function lineRevenues(order) {
  const items = order.items || [];
  const gross = items.map((i) => (Number(i.unitPricePaise) || 0) * (Number(i.quantity) || 0));
  const grossTotal = gross.reduce((a, b) => a + b, 0);
  const total = Number(order.totalPaise) || 0;
  const ret = order.returnRequest || {};
  const refunded = ['refunded', 'paid'].includes(ret.status) ? Number(ret.refundAmountPaise) || total : 0;
  const net = Math.max(0, total - refunded);
  let left = net;
  return gross.map((value, index) => {
    const share = index === gross.length - 1 ? left : grossTotal ? Math.round((value * net) / grossTotal) : 0;
    left -= share;
    return share;
  });
}

// `amountPaise` is what the supplier earns. It is deliberately not one of the
// COST_KEYS above, so suppliers receive their own totals.
const blank = () => ({ orders: 0, packs: 0, amountPaise: 0, revenuePaise: 0, profitPaise: 0, missingRateLines: 0 });

// Lines without a supplier rate are counted in missingRateLines and kept out
// of the profit, so a missing rate can never show up as extra profit.
export function buildSupplierReport(orders, { includeProfit = false } = {}) {
  const totals = blank();
  const suppliers = new Map();
  for (const source of orders) {
    const order = plain(source);
    if (!order.supplier || ['cancelled', 'payment_pending'].includes(order.status)) continue;
    const key = idText(order.supplier);
    if (!suppliers.has(key)) {
      suppliers.set(key, {
        id: key,
        name: order.supplier.name || 'Supplier',
        factoryName: order.supplier.factoryName || '',
        phone: order.supplier.phone || '',
        ...blank(),
        itemMap: new Map(),
        orderRows: [],
      });
    }
    const supplier = suppliers.get(key);
    const revenues = lineRevenues(order);
    const row = blank();
    row.orders = 1;
    (order.items || []).forEach((item, index) => {
      const rate = positive(item.unitCostPaise);
      const quantity = Number(item.quantity) || 0;
      const cost = rate ? rate * quantity : 0;
      const itemKey = `${idText(item.product)}|${item.name}|${item.packaging}`;
      if (!supplier.itemMap.has(itemKey)) {
        supplier.itemMap.set(itemKey, { name: item.name, packaging: item.packaging, ...blank() });
      }
      const line = supplier.itemMap.get(itemKey);
      line.orders += 1;
      for (const target of [row, line]) {
        target.packs += quantity;
        target.amountPaise += cost;
        target.revenuePaise += revenues[index];
        if (rate) target.profitPaise += revenues[index] - cost;
        else target.missingRateLines += 1;
      }
    });
    supplier.orderRows.push({
      id: idText(order),
      orderNo: order.orderNo,
      status: order.status,
      assignedAt: order.packingAssignedAt || order.createdAt,
      ...row,
    });
    for (const target of [supplier, totals]) for (const field of Object.keys(row)) target[field] += row[field];
  }
  const show = (row) => {
    if (includeProfit) return row;
    const { revenuePaise, profitPaise, ...rest } = row;
    return rest;
  };
  return {
    totals: show(totals),
    suppliers: [...suppliers.values()]
      .sort((a, b) => b.amountPaise - a.amountPaise)
      .map(({ itemMap, orderRows, ...supplier }) => ({
        ...show(supplier),
        items: [...itemMap.values()].sort((a, b) => b.packs - a.packs).map(show),
        orderRows: orderRows.map(show),
      })),
  };
}
