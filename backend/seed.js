import 'dotenv/config';
import mongoose from 'mongoose';
import { readFile } from 'node:fs/promises';
import { User, Product } from './src/models.js';
import { hash } from './src/auth.js';

const tastyMixtureImage = await readFile(new URL('../mobile_app/assets/images/tasty-mixture.png', import.meta.url));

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
    {
      name: 'Tasty Mixture', sku: 'NAM-001', category: 'Namkeen',
      description: 'Shiv Special Namkeen crunchy and spicy mixture.',
      imageUrl: `data:image/png;base64,${tastyMixtureImage.toString('base64')}`,
      mrpPaise: 73300, wholesalePricePaise: 73300, initialStockUnits: 3000,
      packaging: [
        { name: '1 bag', units: 30, pricePaise: 2200000, enabled: true },
        { name: '1 packet', units: 12, pricePaise: 73300, enabled: true },
      ],
    },
    {
      name: 'Aloo Bhujia', sku: 'NAM-002', category: 'Namkeen',
      description: 'Crispy potato sev.',
      mrpPaise: 7000, wholesalePricePaise: 5500, initialStockUnits: 12000,
      packaging: [
        { name: '1 bag', units: 30, pricePaise: 165000, enabled: true },
        { name: '1 packet', units: 12, pricePaise: 55000, enabled: true },
      ],
    },
    {
      name: 'Masala Peanuts', sku: 'NAM-003', category: 'Namkeen',
      description: 'Crunchy masala-coated peanuts.',
      mrpPaise: 8000, wholesalePricePaise: 6000, initialStockUnits: 10000,
      packaging: [
        { name: '1 bag', units: 30, pricePaise: 180000, enabled: true },
        { name: '1 packet', units: 12, pricePaise: 60000, enabled: true },
      ],
    },
  ];
  for (const { initialStockUnits, ...product } of products) {
    await Product.findOneAndUpdate(
      { sku: product.sku },
      {
        $set: { ...product, active: true },
        $setOnInsert: { stockUnits: initialStockUnits },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true },
    );
  }
  console.log(`Seeded ${products.length} demo products. NAM-001 has a 30-piece ₹22,000 bag and a 12-piece ₹733 packet.`);
  console.log('Seed complete. Password values were read from environment variables and were not printed.');
} finally {
  await mongoose.disconnect();
}
