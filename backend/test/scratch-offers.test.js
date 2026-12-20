import test from 'node:test';
import assert from 'node:assert/strict';
import { qualifyingScratchReward, scratchOfferForPayment } from '../src/scratch-offers.js';

test('qualifies a product scratch offer by pack quantity', () => {
  assert.equal(qualifyingScratchReward([
    { quantity: 3, unitPricePaise: 500, scratchOffer: { enabled: true, minQuantity: 3, rewardPaise: 500 } },
  ]), 500);
});

test('qualifies a product scratch offer by line spend', () => {
  assert.equal(qualifyingScratchReward([
    { quantity: 2, unitPricePaise: 1000, scratchOffer: { enabled: true, minSpendPaise: 2000, rewardPaise: 1000 } },
  ]), 1000);
});

test('uses either configured threshold and returns the highest qualifying reward once', () => {
  assert.equal(qualifyingScratchReward([
    { quantity: 2, unitPricePaise: 100, scratchOffer: { enabled: true, minQuantity: 3, minSpendPaise: 500, rewardPaise: 500 } },
    { quantity: 3, unitPricePaise: 100, scratchOffer: { enabled: true, minQuantity: 3, rewardPaise: 300 } },
    { quantity: 1, unitPricePaise: 100, scratchOffer: { enabled: true, minQuantity: 1, rewardPaise: 700 } },
  ]), 700);
});

test('does not grant a reward for disabled or non-qualifying offers', () => {
  assert.equal(qualifyingScratchReward([
    { quantity: 9, unitPricePaise: 10000, scratchOffer: { enabled: false, minQuantity: 1, rewardPaise: 900 } },
    { quantity: 1, unitPricePaise: 100, scratchOffer: { enabled: true, minQuantity: 2, minSpendPaise: 500, rewardPaise: 800 } },
  ]), 0);
});

test('selects distinct online and COD rewards for each package version', () => {
  const pack = { onlineScratchOffer: { enabled: true, rewardPaise: 200 }, codScratchOffer: { enabled: true, rewardPaise: 500 } };
  assert.equal(scratchOfferForPayment(pack, 'upi').rewardPaise, 200);
  assert.equal(scratchOfferForPayment(pack, 'cod').rewardPaise, 500);
});

test('an explicitly disabled payment-specific offer stays disabled', () => {
  const pack = { onlineScratchOffer: { enabled: false }, codScratchOffer: { enabled: true, rewardPaise: 300 } };
  assert.equal(scratchOfferForPayment(pack, 'upi').enabled, false);
});
