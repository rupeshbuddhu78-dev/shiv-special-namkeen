import 'dotenv/config';
import mongoose from 'mongoose';
import { User, Product } from './src/models.js';
import { hash } from './src/auth.js';

const required = ['MONGODB_URI', 'SEED_ADMIN_PASSWORD', 'SEED_RETAILER_PASSWORD', 'SEED_DELIVERY_PASSWORD'];
const missing = required.filter((key) => !process.env[key]);
if (missing.length) {
  console.error(`Missing required environment variables: ${missing.join(', ')}`);
  process.exit(1);
}

const accounts = [
  {
    name: process.env.SEED_ADMIN_NAME || 'Shiv Admin',
    phone: process.env.SEED_ADMIN_PHONE || '9999900001',
    password: process.env.SEED_ADMIN_PASSWORD,
    role: 'admin',
  },
  {
    name: process.env.SEED_RETAILER_NAME || 'Shiv Retailer',
    phone: process.env.SEED_RETAILER_PHONE || '9999900002',
    password: process.env.SEED_RETAILER_PASSWORD,
    role: 'retailer',
  },
  {
    name: process.env.SEED_DELIVERY_NAME || 'Shiv Delivery',
    phone: process.env.SEED_DELIVERY_PHONE || '9999900003',
    password: process.env.SEED_DELIVERY_PASSWORD,
    role: 'delivery',
  },
];

try {
  await mongoose.connect(process.env.MONGODB_URI);
  for (const account of accounts) {
    const passwordHash = await hash(account.password);
    await User.findOneAndUpdate(
      { phone: account.phone },
      { name: account.name, phone: account.phone, role: account.role, passwordHash },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    console.log(`Seeded ${account.role} account: ${account.phone}`);
  }

  const removed = await Product.deleteMany({ sku: { $in: ['NAM-001', 'NAM-002', 'NAM-003'] } });
  console.log(`Removed ${removed.deletedCount} legacy demo products. New products can be added from the admin app.`);
  console.log('Seed complete. Password values were read from environment variables and were not printed.');
} finally {
  await mongoose.disconnect();
}
