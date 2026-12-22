export const APPROVED_OTP_TEMPLATE = 'OTP1';

const TWO_FACTOR_BASE = 'https://2factor.in/API/V1';

export function createTwoFactorSmsSender({ apiKey, template = APPROVED_OTP_TEMPLATE, fetchImpl = fetch }) {
  if (!apiKey) throw new Error('2Factor API key is required');
  const configuredTemplate = String(template || APPROVED_OTP_TEMPLATE).trim() || APPROVED_OTP_TEMPLATE;

  const normalizePhone = (destination) => destination.startsWith('+91')
    ? destination.slice(3)
    : destination.replace(/^91(?=\d{10}$)/, '');

  async function request(url) {
    const response = await fetchImpl(url);
    const text = await response.text();
    let payload;
    try { payload = JSON.parse(text); } catch { payload = {}; }
    const status = String(payload.Status || payload.status || '').toLowerCase();
    if (!response.ok || (status && status !== 'success')) {
      const error = new Error(payload.Details || payload.details || '2Factor rejected the OTP request');
      error.status = response.status || 502;
      error.details = payload.Details || payload.details || '';
      throw error;
    }
    return payload;
  }

  return {
    // Sends the OTP over SMS using 2Factor AUTOGEN: /SMS/{phone}/AUTOGEN/{template}
    // Returns the 2Factor session id needed to verify the OTP later.
    async sendOtp(destination) {
      const phone = normalizePhone(destination);
      const payload = await request(`${TWO_FACTOR_BASE}/${encodeURIComponent(apiKey)}/SMS/${encodeURIComponent(phone)}/AUTOGEN/${encodeURIComponent(configuredTemplate)}`);
      const sessionId = String(payload.Details || payload.details || '').trim();
      if (!sessionId) {
        const error = new Error('2Factor did not return an OTP session id');
        error.status = 502;
        throw error;
      }
      return { sessionId };
    },

    // Verifies the user-entered OTP against the 2Factor session:
    // /SMS/VERIFY/{sessionId}/{otp}. Resolves on match, throws on mismatch.
    async verifyOtp(sessionId, otp) {
      await request(`${TWO_FACTOR_BASE}/${encodeURIComponent(apiKey)}/SMS/VERIFY/${encodeURIComponent(String(sessionId))}/${encodeURIComponent(String(otp))}`);
      return true;
    },
  };
}
