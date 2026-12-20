import 'dotenv/config';
import mongoose from 'mongoose';
import { User } from './src/models.js';
import { hash } from './src/auth.js';

const required = ['MONGODB_URI', 'SEED_ADMIN_PASSWORD', 'SEED_RETAILER_PASSWORD', 'SEED_DELIVERY_PASSWORD'];
const missing = required.filter((key) => !process.env[key]);
if (missing.length) {
  console.error(`Missing required environment variables: ${missing.join(', ')}`);
  process.exit(1);
}

const customerSeed = process.env.SEED_CUSTOMER_PASSWORD ? {
  name: process.env.SEED_CUSTOMER_NAME || 'Shiv Test Customer',
  phone: process.env.SEED_CUSTOMER_PHONE || '9999900004',
  address: process.env.SEED_CUSTOMER_ADDRESS || '',
  password: process.env.SEED_CUSTOMER_PASSWORD,
  role: 'customer',
} : null;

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
  ...(customerSeed ? [customerSeed] : []),
];

try {
  await mongoose.connect(process.env.MONGODB_URI);
  for (const account of accounts) {
    const passwordHash = await hash(account.password);

    if (account.role === 'customer') {
      // Never overwrite a real/existing user's password just because the seed runs on startup.
      const existing = await User.findOne({ phone: account.phone }).select('_id').lean();
      if (existing) {
        console.log(`Customer seed skipped; phone ${account.phone} already belongs to an account.`);
        continue;
      }
      await User.create({
        name: account.name,
        phone: account.phone,
        address: account.address,
        role: 'customer',
        passwordHash,
        approvalStatus: 'approved',
        accountStatus: 'active',
      });
    } else {
      await User.findOneAndUpdate(
        { phone: account.phone },
        { name: account.name, phone: account.phone, role: account.role, passwordHash },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      );
    }
    console.log(`Seeded ${account.role} account: ${account.phone}`);
  }

  if (!customerSeed) console.log('Customer seed is disabled; set SEED_CUSTOMER_PASSWORD to enable it.');
  console.log('Product identifiers are managed internally; no SKU values are required. Add products from the admin app.');
  console.log('Seed complete. Password values were read from environment variables and were not printed.');
} finally {
  await mongoose.disconnect();
}
