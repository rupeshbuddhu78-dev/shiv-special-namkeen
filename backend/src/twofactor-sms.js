export const APPROVED_OTP_TEMPLATE = 'Shiv Special';

export function createTwoFactorSmsSender({ apiKey, template = APPROVED_OTP_TEMPLATE, fetchImpl = fetch }) {
  if (!apiKey) throw new Error('2Factor API key is required');
  const configuredTemplate = String(template || APPROVED_OTP_TEMPLATE).trim() || APPROVED_OTP_TEMPLATE;

  return async function sendTwoFactorSms(destination, otp) {
    const phone = destination.startsWith('+91')
      ? destination.slice(3)
      : destination.replace(/^91(?=\d{10}$)/, '');
    const url = `https://2factor.in/API/V1/${encodeURIComponent(apiKey)}/SMS/${encodeURIComponent(phone)}/${encodeURIComponent(otp)}/${encodeURIComponent(configuredTemplate)}`;
    const response = await fetchImpl(url);
    const text = await response.text();
    let payload;
    try { payload = JSON.parse(text); } catch { payload = {}; }
    const status = String(payload.Status || payload.status || '').toLowerCase();
    if (!response.ok || (status && status !== 'success')) {
      const error = new Error(payload.Details || payload.details || '2Factor rejected the OTP request');
      error.status = response.status || 502;
      throw error;
    }
  };
}
