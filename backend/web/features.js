/* Storefront badges for scratch offers & non-refundable products. Loaded after app.js. */
(() => {
  const oldRenderProducts = renderProducts;
  renderProducts = function () {
    oldRenderProducts();
    for (const card of document.querySelectorAll('.product-card')) {
      const p = state.products.find((x) => String(idOf(x)) === card.dataset.product);
      if (!p) continue;
      if (p.nonRefundable === true) {
        const badge = document.createElement('div');
        badge.className = 'nonrefundable-badge';
        badge.textContent = 'NON-REFUNDABLE · No return or refund on this product';
        card.querySelector('.product-body')?.append(badge);
      }
      const offer = p.scratchOffer;
      if (!offer?.enabled || !(Number(offer.rewardPaise) > 0)) continue;
      const terms = [];
      if (Number(offer.minQuantity) > 0) terms.push(`${offer.minQuantity} pack${Number(offer.minQuantity) === 1 ? '' : 's'}`);
      if (Number(offer.minSpendPaise) > 0) terms.push(`₹${(Number(offer.minSpendPaise) / 100).toLocaleString('en-IN')} spend on this product`);
      const trigger = terms.join(' OR ');
      const badge = document.createElement('div');
      badge.className = 'scratch-badge';
      badge.textContent = `Pay online & get ${money(offer.rewardPaise)} scratch coupon after ${trigger}`;
      card.querySelector('.product-body')?.append(badge);
    }
  };
  if ($('#product-search')) $('#product-search').oninput = renderProducts;
})();
