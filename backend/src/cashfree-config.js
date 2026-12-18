export function normalizeCashfreeEnvironment(value) {
  const environment = String(value ?? 'sandbox').trim().toLowerCase();
  if (['production', 'prod', 'live'].includes(environment)) return 'production';
  if (['', 'sandbox', 'test'].includes(environment)) return 'sandbox';
  return 'invalid';
}

export function cashfreeBaseUrl(environment) {
  if (environment === 'production') return 'https://api.cashfree.com/pg';
  if (environment === 'sandbox') return 'https://sandbox.cashfree.com/pg';
  return null;
}

export function cashfreeCredentialsMatch(environment, appId, secretKey) {
  const prefix = environment === 'production' ? 'PROD_' : environment === 'sandbox' ? 'TEST_' : null;
  return Boolean(prefix && String(appId || '').startsWith(prefix) && String(secretKey || '').startsWith(prefix));
}
