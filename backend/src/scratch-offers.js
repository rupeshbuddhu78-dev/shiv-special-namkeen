export function qualifyingScratchReward(items = []) {
  return items.reduce((best, item) => {
    const offer = item?.scratchOffer;
    if (!offer?.enabled) return best;
    const rewardPaise = Number(offer.rewardPaise || 0);
    if (!Number.isInteger(rewardPaise) || rewardPaise <= 0) return best;

    const quantity = Number(item.quantity || 0);
    const lineTotalPaise = quantity * Number(item.unitPricePaise || 0);
    const minQuantity = Number(offer.minQuantity || 0);
    const minSpendPaise = Number(offer.minSpendPaise || 0);
    const qualifies = (minQuantity > 0 && quantity >= minQuantity)
      || (minSpendPaise > 0 && lineTotalPaise >= minSpendPaise);

    return qualifies ? Math.max(best, rewardPaise) : best;
  }, 0);
}

export function scratchOfferForPayment(packaging, paymentMethod) {
  return packaging?.[paymentMethod === 'cod' ? 'codScratchOffer' : 'onlineScratchOffer'] || { enabled: false };
}
