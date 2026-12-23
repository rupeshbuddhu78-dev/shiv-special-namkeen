import { AppSetting, ScratchCoupon } from './models.js';
import { qualifyingScratchReward } from './scratch-offers.js';

// Creates the per-order scratch coupon. Upsert keyed on the source order so
// payment confirmations from different paths (verify, webhook, reconciliation)
// can never mint a duplicate reward.
export async function createScratchCouponForOrder(order) {
  const productRewardPaise = qualifyingScratchReward(order.items);
  const legacyRule = productRewardPaise > 0 ? null : await AppSetting.findOne({ key: 'scratch_coupon_rule', enabled: true }).lean();
  const rewardPaise = productRewardPaise || (legacyRule && order.totalPaise >= legacyRule.minOrderPaise ? legacyRule.discountPaise : 0);
  if (!rewardPaise) return null;
  const code = `SCRATCH-${order.orderNo}`;
  await ScratchCoupon.updateOne(
    { sourceOrder: order._id },
    { $setOnInsert: { code, retailer: order.retailer, sourceOrder: order._id, discountPaise: rewardPaise, minOrderPaise: 0 } },
    { upsert: true },
  );
  return { code, discountPaise: rewardPaise };
}
