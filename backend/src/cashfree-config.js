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

export function cashfreeCredentialsPresent(environment, appId, secretKey) {
  return Boolean(
    ['production', 'sandbox'].includes(environment)
    && String(appId || '').trim()
    && String(secretKey || '').trim(),
  );
}
