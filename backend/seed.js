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
  const products = [
    { name: 'Classic Mixture', sku: 'NAM-001', category: 'Namkeen', description: 'Traditional spicy mixture', mrpPaise: 5000, wholesalePricePaise: 3800, stockUnits: 12000, packaging: [{ name: '200g pouch', units: 200, pricePaise: 3800 }, { name: '1kg pack', units: 1000, pricePaise: 18000 }] },
    { name: 'Aloo Bhujia', sku: 'NAM-002', category: 'Namkeen', description: 'Crispy potato sev', mrpPaise: 4500, wholesalePricePaise: 3400, stockUnits: 10000, packaging: [{ name: '200g pouch', units: 200, pricePaise: 3400 }, { name: '1kg pack', units: 1000, pricePaise: 16000 }] },
    { name: 'Masala Peanuts', sku: 'NAM-003', category: 'Namkeen', description: 'Crunchy masala-coated peanuts', mrpPaise: 6000, wholesalePricePaise: 4500, stockUnits: 8000, packaging: [{ name: '200g pouch', units: 200, pricePaise: 4500 }, { name: '1kg pack', units: 1000, pricePaise: 21000 }] },
  ];
  for (const product of products) {
    await Product.findOneAndUpdate({ sku: product.sku }, { $set: product }, { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true });
  }
  console.log(`Seeded ${products.length} demo products.`);
  console.log('Seed complete. Password values were read from environment variables and were not printed.');
} finally {
  await mongoose.disconnect();
}
