import fs from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import { z } from 'zod';
import { AppSetting, Category, Product } from './models.js';

export const DEFAULT_BUSINESS_SEO = Object.freeze({
  brandName: 'Shiv Special Namkeen',
  legalName: 'S.S Food and Company',
  fssaiNumber: '20419331000278',
  secondLegalName: 'Shiv Bhujia Bhandar',
  secondFssaiNumber: '10416330000067',
  secondStreetAddress: 'Ahar Road, At-Chak Madhoul, P.O.-Motipur, Via-Tajpur',
  secondBusinessType: 'Manufacturer — Namkeen & Bhujia (Family Mixture)',
  businessType: 'Manufacturer & Food Processing Unit',
  siteUrl: (process.env.SITE_URL || 'https://shivspecial.in').replace(/\/+$/, ''),
  streetAddress: 'Ahar Road, At-Chak Madhoul, P.O.-Motipur, Via-Tajpur',
  locality: 'Samastipur Sadar',
  city: 'Samastipur',
  state: 'Bihar',
  postalCode: '848130',
  country: 'IN',
  latitude: '25.8629',
  longitude: '85.7810',
  phone: '+91-9835638346',
  serviceAreas: 'Samastipur, Tajpur, Motipur, Chak Madhoul, Pusa, Kalyanpur, Warisnagar, Rosera, Dalsinghsarai, Patori, Ujiarpur, Sarairanjan, Musri Gharari, Bihar',
  ogImage: 'https://shivspecial.in/shiv-special-hero.png',
  globalKeywords: 'Shiv Special Namkeen Samastipur, S.S Food and Company Samastipur, Shiv Bhujia Bhandar Tajpur, Namkeen Samastipur Bihar, Sweets Mithai Samastipur, Murabba Moraba Samastipur, Soan Papdi Sompadi Samastipur, Khane wala snacks Samastipur, Wholesale Namkeen Manufacturer Tajpur 848130',
  specialties: 'Namkeen, Sweets (Mithai), Murabba (Moraba), Soan Papdi (Sompadi), Bhujia, Mixture & Fresh Snacks',
});

export const DEFAULT_PAGE_SEO = Object.freeze({
  home: {
    key: 'home',
    label: 'Home & Shop',
    path: '/',
    title: 'Shiv Special Namkeen Samastipur | Namkeen, Sweets, Murabba & Soan Papdi',
    description: 'Buy fresh Namkeen, Sweets (Mithai), Murabba (Moraba), Soan Papdi (Sompadi) & snacks in Samastipur, Bihar. Shiv Special is operated by Shiv Bhujia Bhandar (FSSAI Reg. 10416330000067) and S.S Food and Company (FSSAI Reg. 20419331000278), Tajpur.',
    keywords: 'Namkeen Samastipur, Sweets Mithai Samastipur, Murabba Moraba Samastipur, Soan Papdi Sompadi Samastipur, Khane wala snacks Samastipur, Shiv Special Namkeen, S.S Food and Company Tajpur Bihar 848130, Shiv Bhujia Bhandar Tajpur Samastipur',
    robots: 'index, follow',
    ogImage: '',
  },
  privacy: {
    key: 'privacy',
    label: 'Privacy Policy',
    path: '/privacy.html',
    title: 'Privacy Policy | Shiv Special Namkeen (Shiv Bhujia Bhandar & S.S Food and Company)',
    description: 'Privacy Policy for Shiv Special Namkeen, operated by Shiv Bhujia Bhandar (FSSAI Reg. 10416330000067) and S.S Food and Company (FSSAI Reg. 20419331000278), Ahar Road, At-Chak Madhoul, Tajpur, Samastipur, Bihar - 848130.',
    keywords: 'Shiv Special privacy policy, Shiv Bhujia Bhandar Samastipur, S.S Food and Company Samastipur, FSSAI 10416330000067, FSSAI 20419331000278',
    robots: 'index, follow',
    ogImage: '',
  },
  'account-deletion': {
    key: 'account-deletion',
    label: 'Account Deletion',
    path: '/delete-account',
    title: 'Account Deletion | Shiv Special Namkeen Samastipur',
    description: 'Request deletion of your Shiv Special Namkeen account and personal data from Shiv Bhujia Bhandar and S.S Food and Company, Samastipur, Bihar.',
    keywords: 'Shiv Special account deletion, Shiv Bhujia Bhandar Samastipur, S.S Food and Company Samastipur, data deletion',
    robots: 'index, follow',
    ogImage: '',
  },
  orders: {
    key: 'orders',
    label: 'My Orders',
    path: '/orders.html',
    title: 'My Orders | Shiv Special Namkeen Samastipur',
    description: 'Track your Namkeen, Sweets, Murabba and Soan Papdi orders across Samastipur, Bihar.',
    keywords: 'Shiv Special orders, Samastipur snacks delivery, order tracking',
    robots: 'noindex, nofollow',
    ogImage: '',
  },
  account: {
    key: 'account',
    label: 'Account Details',
    path: '/account.html',
    title: 'Account Details | Shiv Special Namkeen Samastipur',
    description: 'Manage your customer or retailer profile and delivery address on Shiv Special Namkeen, Samastipur.',
    keywords: 'Shiv Special account, Samastipur retailer profile, customer account',
    robots: 'noindex, nofollow',
    ogImage: '',
  },
  coupons: {
    key: 'coupons',
    label: 'My Coupons',
    path: '/coupons.html',
    title: 'Coupons & Rewards | Shiv Special Namkeen Samastipur',
    description: 'View coupons and scratch rewards on Namkeen, Sweets, Murabba & Soan Papdi orders from Shiv Special Namkeen.',
    keywords: 'Shiv Special coupons, Samastipur namkeen discounts, scratch rewards',
    robots: 'noindex, nofollow',
    ogImage: '',
  },
});

const pageSeoItemSchema = z.object({
  title: z.string().trim().min(5).max(120),
  description: z.string().trim().min(10).max(320),
  keywords: z.string().trim().max(400).default(''),
  robots: z.enum(['index, follow', 'noindex, nofollow', 'noindex, follow']).default('index, follow'),
  ogImage: z.string().trim().max(500).default(''),
});

export const seoUpdateSchema = z.object({
  business: z.object({
    brandName: z.string().trim().min(2).max(120).optional(),
    legalName: z.string().trim().min(2).max(160).optional(),
    fssaiNumber: z.string().trim().max(40).optional(),
    secondLegalName: z.string().trim().max(160).optional(),
    secondFssaiNumber: z.string().trim().max(40).optional(),
    secondStreetAddress: z.string().trim().max(240).optional(),
    secondBusinessType: z.string().trim().max(160).optional(),
    businessType: z.string().trim().max(160).optional(),
    siteUrl: z.string().trim().url().optional(),
    streetAddress: z.string().trim().max(240).optional(),
    locality: z.string().trim().max(120).optional(),
    city: z.string().trim().max(100).optional(),
    state: z.string().trim().max(100).optional(),
    postalCode: z.string().trim().max(20).optional(),
    country: z.string().trim().max(10).optional(),
    phone: z.string().trim().max(30).optional(),
    serviceAreas: z.string().trim().max(600).optional(),
    ogImage: z.string().trim().max(500).optional(),
    globalKeywords: z.string().trim().max(600).optional(),
    specialties: z.string().trim().max(400).optional(),
  }).optional(),
  pages: z.record(z.string(), pageSeoItemSchema).optional(),
});

let seoCache = { value: null, expiresAt: 0 };

export function invalidateSeoCache() {
  seoCache = { value: null, expiresAt: 0 };
}

const canQuery = (model, method) => mongoose.connection.readyState === 1 || Object.hasOwn(model, method);

export function mergeSeoSettings(saved) {
  const business = {
    ...DEFAULT_BUSINESS_SEO,
    ...(saved?.business || {}),
  };
  business.siteUrl = String(business.siteUrl || DEFAULT_BUSINESS_SEO.siteUrl).replace(/\/+$/, '');
  business.fullAddress = [
    business.streetAddress,
    `Dist-${business.city}-${business.postalCode}`,
    `${business.locality}, ${business.city} (${business.state}) - ${business.postalCode}`,
  ].filter(Boolean).join(', ');

  const pages = {};
  for (const [key, def] of Object.entries(DEFAULT_PAGE_SEO)) {
    pages[key] = {
      ...def,
      ...(saved?.pages?.[key] || {}),
      key,
      label: def.label,
      path: def.path,
    };
  }
  return { business, pages };
}

export async function getSeoSettings() {
  if (seoCache.value && seoCache.expiresAt > Date.now()) {
    return seoCache.value;
  }
  if (!canQuery(AppSetting, 'findOne')) {
    return mergeSeoSettings(null);
  }
  try {
    const doc = await AppSetting.findOne({ key: 'seo_settings' }).lean();
    const merged = mergeSeoSettings(doc?.seo || null);
    seoCache = { value: merged, expiresAt: Date.now() + 60_000 };
    return merged;
  } catch {
    return mergeSeoSettings(null);
  }
}

export async function saveSeoSettings(payload) {
  const parsed = seoUpdateSchema.parse(payload);
  const current = await getSeoSettings();
  const nextBusiness = { ...current.business, ...(parsed.business || {}) };
  delete nextBusiness.fullAddress;
  const nextPages = { ...current.pages };
  if (parsed.pages) {
    for (const key of Object.keys(DEFAULT_PAGE_SEO)) {
      if (parsed.pages[key]) {
        nextPages[key] = { ...nextPages[key], ...parsed.pages[key] };
      }
    }
  }
  const seo = { business: nextBusiness, pages: nextPages };
  await AppSetting.findOneAndUpdate(
    { key: 'seo_settings' },
    { $set: { seo } },
    { upsert: true, setDefaultsOnInsert: true, returnDocument: 'after' },
  );
  invalidateSeoCache();
  return getSeoSettings();
}

const escAttr = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const safeJsonLd = (obj) => JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

function safeUrl(value, fallback) {
  const s = String(value || '').trim();
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('/')) return `${fallback.replace(/\/+$/, '')}${s}`;
  return fallback;
}

export function buildStructuredData({ business, page, products = [], categories = [], support = {} }) {
  const siteUrl = business.siteUrl;
  const pageUrl = `${siteUrl}${page.path === '/' ? '/' : page.path}`;
  const ogImage = safeUrl(page.ogImage || business.ogImage, `${siteUrl}/shiv-special-hero.png`);
  const phone = support.phone || business.phone;
  const areaServed = String(business.serviceAreas || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((name) => ({ '@type': 'City', name }));

  const localBusiness = {
    '@type': ['LocalBusiness', 'FoodEstablishment', 'Organization'],
    '@id': `${siteUrl}/#business`,
    name: business.brandName,
    legalName: business.legalName,
    alternateName: ['Shiv Special Namkeen', 'S.S Food and Company', 'Shiv Bhujia Bhandar', 'Shiv Special Sweets & Namkeen Samastipur'],
    url: siteUrl,
    logo: `${siteUrl}/brand-logo-small.webp`,
    image: ogImage,
    description: page.description,
    telephone: phone,
    ...(support.email ? { email: support.email } : {}),
    priceRange: '₹₹',
    servesCuisine: ['Indian Snacks', 'Namkeen', 'Indian Sweets', 'Mithai', 'Murabba', 'Soan Papdi'],
    identifier: {
      '@type': 'PropertyValue',
      name: 'FSSAI Registration Number',
      value: business.fssaiNumber,
    },
    address: {
      '@type': 'PostalAddress',
      streetAddress: business.streetAddress,
      addressLocality: `${business.locality}, ${business.city}`,
      addressRegion: business.state,
      postalCode: business.postalCode,
      addressCountry: business.country || 'IN',
    },
    geo: {
      '@type': 'GeoCoordinates',
      latitude: Number(business.latitude || 25.8629),
      longitude: Number(business.longitude || 85.7810),
    },
    areaServed,
    openingHoursSpecification: [{
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
      opens: '09:00',
      closes: '19:00',
    }],
  };

  const graph = [
    localBusiness,
    {
      '@type': ['LocalBusiness', 'FoodEstablishment', 'Organization'],
      '@id': `${siteUrl}/#shiv-bhujia-bhandar`,
      name: business.secondLegalName || 'Shiv Bhujia Bhandar',
      legalName: business.secondLegalName || 'Shiv Bhujia Bhandar',
      description: business.secondBusinessType || 'Manufacturer — Namkeen & Bhujia (Family Mixture)',
      url: siteUrl,
      identifier: {
        '@type': 'PropertyValue',
        name: 'FSSAI Registration Number',
        value: business.secondFssaiNumber || '10416330000067',
      },
      address: {
        '@type': 'PostalAddress',
        streetAddress: business.secondStreetAddress || 'Ahar Road, At-Chak Madhoul, P.O.-Motipur, Via-Tajpur',
        addressLocality: business.city,
        addressRegion: business.state,
        postalCode: business.postalCode,
        addressCountry: business.country || 'IN',
      },
      parentOrganization: { '@id': `${siteUrl}/#business` },
    },
    {
      '@type': 'WebSite',
      '@id': `${siteUrl}/#website`,
      url: siteUrl,
      name: business.brandName,
      publisher: { '@id': `${siteUrl}/#business` },
      potentialAction: {
        '@type': 'SearchAction',
        target: `${siteUrl}/?q={search_term_string}#catalog`,
        'query-input': 'required name=search_term_string',
      },
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${siteUrl}/` },
        ...(page.path !== '/' ? [{ '@type': 'ListItem', position: 2, name: page.label, item: pageUrl }] : []),
      ],
    },
  ];

  if (page.key === 'home') {
    if (products.length) {
      graph.push({
        '@type': 'ItemList',
        name: 'Shiv Special Namkeen, Sweets, Murabba & Soan Papdi Catalogue - Samastipur',
        numberOfItems: products.length,
        itemListElement: products.slice(0, 30).map((p, index) => {
          const prices = (p.packaging || []).filter((x) => x.enabled !== false).map((x) => Number(x.pricePaise || 0)).filter((x) => x > 0);
          const minPrice = prices.length ? Math.min(...prices) : Number(p.mrpPaise || 0);
          return {
            '@type': 'ListItem',
            position: index + 1,
            item: {
              '@type': 'Product',
              name: p.name,
              category: p.category || 'Namkeen',
              description: p.description || `${p.name} manufactured and supplied fresh in Samastipur, Bihar by ${business.legalName}.`,
              image: p.imageUrl || p.imageUrls?.[0] || ogImage,
              brand: { '@type': 'Brand', name: business.brandName },
              offers: {
                '@type': 'Offer',
                priceCurrency: 'INR',
                price: (minPrice / 100).toFixed(2),
                availability: p.inStock === false ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
                seller: { '@id': `${siteUrl}/#business` },
              },
            },
          };
        }),
      });
    }
    graph.push({
      '@type': 'FAQPage',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'Which companies run Shiv Special Namkeen in Samastipur?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: `Shiv Special Namkeen is operated by two FSSAI-registered food businesses in Samastipur, Bihar: ${business.legalName} (FSSAI Reg. No. ${business.fssaiNumber}), ${business.fullAddress}; and ${business.secondLegalName || 'Shiv Bhujia Bhandar'} (FSSAI Reg. No. ${business.secondFssaiNumber || '10416330000067'}), ${business.secondStreetAddress || 'Ahar Road, At-Chak Madhoul, P.O.-Motipur, Via-Tajpur'}, Samastipur-848130.`,
          },
        },
        {
          '@type': 'Question',
          name: 'What food items are available at Shiv Special Namkeen Samastipur?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: `We supply fresh ${categories.length ? categories.map((c) => c.name).join(', ') : business.specialties} for both retail customers and wholesale shopkeepers across Samastipur, Tajpur, Motipur and nearby Bihar blocks.`,
          },
        },
      ],
    });
  }

  return { '@context': 'https://schema.org', '@graph': graph };
}

export function buildSeoHeadTags({ business, page, products = [], categories = [], support = {} }) {
  const siteUrl = business.siteUrl;
  const canonicalUrl = `${siteUrl}${page.path === '/' ? '/' : page.path}`;
  const ogImage = safeUrl(page.ogImage || business.ogImage, `${siteUrl}/shiv-special-hero.png`);
  const keywords = [page.keywords, business.globalKeywords].filter(Boolean).join(', ').slice(0, 500);
  const jsonLd = buildStructuredData({ business, page, products, categories, support });

  return [
    `<title>${escAttr(page.title)}</title>`,
    `<meta name="description" content="${escAttr(page.description)}" />`,
    `<meta name="keywords" content="${escAttr(keywords)}" />`,
    `<meta name="robots" content="${escAttr(page.robots || 'index, follow')}" />`,
    `<meta name="author" content="${escAttr(business.legalName)}" />`,
    `<meta name="geo.region" content="IN-BR" />`,
    `<meta name="geo.placename" content="${escAttr(`${business.city}, ${business.state}`)}" />`,
    `<meta name="geo.position" content="${escAttr(`${business.latitude};${business.longitude}`)}" />`,
    `<meta name="ICBM" content="${escAttr(`${business.latitude}, ${business.longitude}`)}" />`,
    `<link rel="canonical" href="${escAttr(canonicalUrl)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:locale" content="en_IN" />`,
    `<meta property="og:site_name" content="${escAttr(business.brandName)}" />`,
    `<meta property="og:title" content="${escAttr(page.title)}" />`,
    `<meta property="og:description" content="${escAttr(page.description)}" />`,
    `<meta property="og:url" content="${escAttr(canonicalUrl)}" />`,
    `<meta property="og:image" content="${escAttr(ogImage)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escAttr(page.title)}" />`,
    `<meta name="twitter:description" content="${escAttr(page.description)}" />`,
    `<meta name="twitter:image" content="${escAttr(ogImage)}" />`,
    `<script type="application/ld+json">${safeJsonLd(jsonLd)}</script>`,
  ].join('\n  ');
}

function renderSsrCatalogHtml(products = []) {
  if (!products.length) return '';
  return products.slice(0, 24).map((p) => {
    const packs = (p.packaging || []).filter((x) => x.enabled !== false);
    const first = packs[0] || { name: 'Pack', pricePaise: p.mrpPaise || 0 };
    const price = `₹${(Number(first.pricePaise || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
    const img = p.imageUrl || p.imageUrls?.[0] || '';
    const imgTag = img && /^https?:\/\//i.test(img) ? `<img src="${escAttr(img)}" alt="${escAttr(p.name)} - Shiv Special Samastipur" loading="lazy" />` : '';
    return `<article class="product-card ssr-card"><div class="product-image">${imgTag}<span class="product-tag">${escAttr(p.category || 'Namkeen')}</span></div><div class="product-body"><h3>${escAttr(p.name)}</h3><p>${escAttr(p.description || 'Freshly prepared in Samastipur, Bihar.')}</p><div class="product-bottom"><div class="price">${price}<small>${escAttr(first.name)}</small></div></div></div></article>`;
  }).join('');
}

export async function renderSeoPage(webRoot, filename, pageKey) {
  const htmlPath = path.join(webRoot, filename);
  let html = await fs.readFile(htmlPath, 'utf8');
  const { business, pages } = await getSeoSettings();
  const page = pages[pageKey] || DEFAULT_PAGE_SEO.home;
  let products = [];
  let categories = [];
  let support = {};
  if (canQuery(AppSetting, 'findOne')) {
    try {
      const supportDoc = await AppSetting.findOne({ key: 'support_contact' }).lean();
      support = { phone: supportDoc?.supportPhone || '9835638346', email: supportDoc?.supportEmail || '' };
      if (pageKey === 'home' && canQuery(Product, 'find') && canQuery(Category, 'find')) {
        [products, categories] = await Promise.all([
        Product.find({ active: true, audience: { $in: ['customer', 'both'] } })
          .select('name category description imageUrl imageUrls mrpPaise inStock packaging')
          .sort({ name: 1 })
          .limit(30)
          .lean(),
        Category.find({ active: true }).sort({ sortOrder: 1, name: 1 }).lean(),
      ]);
    }
    } catch {
      // Allow static rendering cleanly even when DB is offline in unit tests.
    }
  }

  const headTags = buildSeoHeadTags({ business, page, products, categories, support });
  if (html.includes('<!--SEO_HEAD-->')) {
    html = html.replace('<!--SEO_HEAD-->', headTags);
  } else {
    html = html
      .replace(/<title>[\s\S]*?<\/title>/i, '')
      .replace(/<meta\s+name="description"[^>]*>/i, '')
      .replace('</head>', `  ${headTags}\n</head>`);
  }

  if (pageKey === 'home' && products.length && html.includes('<!--SSR_CATALOG-->')) {
    html = html.replace('<!--SSR_CATALOG-->', renderSsrCatalogHtml(products));
  }
  return html;
}

export async function buildRobotsTxt() {
  const { business } = await getSeoSettings();
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /admin',
    'Disallow: /admin.html',
    'Disallow: /supplier',
    'Disallow: /supplier.html',
    'Disallow: /account.html',
    'Disallow: /orders.html',
    'Disallow: /coupons.html',
    '',
    `Sitemap: ${business.siteUrl}/sitemap.xml`,
    '',
  ].join('\n');
}

export async function buildSitemapXml() {
  const { business, pages } = await getSeoSettings();
  const siteUrl = business.siteUrl;
  const now = new Date().toISOString().slice(0, 10);
  const urls = [
    { loc: `${siteUrl}/`, priority: '1.0', changefreq: 'daily' },
    { loc: `${siteUrl}/privacy.html`, priority: '0.4', changefreq: 'monthly' },
    { loc: `${siteUrl}/delete-account`, priority: '0.3', changefreq: 'monthly' },
  ];
  if (canQuery(Category, 'find')) {
    try {
      const categories = await Category.find({ active: true }).sort({ sortOrder: 1, name: 1 }).lean();
    for (const cat of categories) {
      if (cat.name) {
        urls.push({
          loc: `${siteUrl}/?category=${encodeURIComponent(cat.name)}`,
          priority: '0.8',
          changefreq: 'weekly',
        });
      }
    }
    } catch {
      // Ignore DB errors when offline in unit tests.
    }
  }
  const indexableExtra = Object.values(pages).filter((p) => !p.robots.startsWith('noindex') && !['/', '/privacy.html', '/delete-account'].includes(p.path));
  for (const p of indexableExtra) {
    urls.push({ loc: `${siteUrl}${p.path}`, priority: '0.6', changefreq: 'weekly' });
  }
  const entries = urls.map((u) => `  <url>\n    <loc>${escAttr(u.loc)}</loc>\n    <lastmod>${now}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
}
