import mongoose from 'mongoose';
import { app } from './app.js';
import { config } from './config.js';
import { Product } from './models.js';
import { startPaymentReconciliationWorker } from './payments/reconciliation.js';

async function removeLegacyProductSku() {
  const collections = await mongoose.connection.db.listCollections(
    { name: Product.collection.name }, { nameOnly: true },
  ).toArray();
  if (collections.length === 0) return;
  const indexes = await Product.collection.indexes();
  if (indexes.some((index) => index.name === 'sku_1')) {
    await Product.collection.dropIndex('sku_1');
  }
  await Product.collection.updateMany({}, { $unset: { sku: '' } });
}

if (config.mongoUri) {
  mongoose.connect(config.mongoUri)
    .then(async () => {
      await removeLegacyProductSku();
      // Background payment reconciliation: recovers payments whose outcome
      // was never reported back (app closed, UPI app switch, restarts).
      startPaymentReconciliationWorker({ intervalMs: config.payments.reconciliationIntervalMs });
      app.listen(config.port, () => console.log(`API listening on ${config.port}`));
    })
    .catch((error) => { console.error(error); process.exit(1); });
} else {
  app.listen(config.port, () => console.log(`API listening on ${config.port} (MongoDB not configured)`));
}
