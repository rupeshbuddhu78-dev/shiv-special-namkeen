const OTP_TTL_SECONDS = 10 * 60;
const MAX_ATTEMPTS = 5;

function doGet() {
  return json_({ ok: true, service: 'shiv-special-namkeen-otp', message: 'OTP provider is online. Use POST for send/verify.' });
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const action = String(body.action || '').toLowerCase();
    const secret = PropertiesService.getScriptProperties().getProperty('API_SECRET');
    if (!secret || body.apiKey !== secret) return json_({ ok: false, error: 'unauthorized' });
    if (action === 'send') return sendOtp_(body);
    if (action === 'verify') return verifyOtp_(body);
    return json_({ ok: false, error: 'unsupported_action' });
  } catch (err) {
    return json_({ ok: false, error: 'bad_request', message: String(err.message || err) });
  }
}

function sendOtp_(body) {
  const channel = String(body.channel || 'email').toLowerCase();
  const destination = String(body.destination || '').trim();
  if (!destination) return json_({ ok: false, error: 'destination_required' });
  if (channel !== 'email' && channel !== 'sms') return json_({ ok: false, error: 'unsupported_channel' });
  const otp = String(Math.floor(100000 + Math.random() * 900000));
  const requestId = Utilities.getUuid();
  CacheService.getScriptCache().put('otp:' + requestId, JSON.stringify({ hash: digest_(otp), attempts: 0, destination: destination, channel: channel }), OTP_TTL_SECONDS);
  const message = 'Your Shiv Special Namkeen verification code is ' + otp + '. It expires in 10 minutes. Do not share this code.';
  if (channel === 'email') {
    MailApp.sendEmail({ to: destination, subject: 'Shiv Special Namkeen verification code', body: message });
  } else {
    const smsWebhook = PropertiesService.getScriptProperties().getProperty('SMS_WEBHOOK_URL');
    if (!smsWebhook) return json_({ ok: false, error: 'sms_provider_not_configured' });
    UrlFetchApp.fetch(smsWebhook, { method: 'post', contentType: 'application/json', payload: JSON.stringify({ to: destination, message: message }), muteHttpExceptions: true });
  }
  return json_({ ok: true, requestId: requestId, expiresInSeconds: OTP_TTL_SECONDS, channel: channel });
}

function verifyOtp_(body) {
  const requestId = String(body.requestId || '');
  const otp = String(body.otp || '');
  if (!requestId || !otp) return json_({ ok: false, error: 'request_id_and_otp_required' });
  const cache = CacheService.getScriptCache();
  const key = 'otp:' + requestId;
  const raw = cache.get(key);
  if (!raw) return json_({ ok: false, error: 'otp_expired_or_not_found' });
  const record = JSON.parse(raw);
  record.attempts = Number(record.attempts || 0) + 1;
  if (record.attempts > MAX_ATTEMPTS) { cache.remove(key); return json_({ ok: false, error: 'too_many_attempts' }); }
  if (digest_(otp) !== record.hash) {
    cache.put(key, JSON.stringify(record), OTP_TTL_SECONDS);
    return json_({ ok: false, error: 'invalid_otp', attemptsRemaining: MAX_ATTEMPTS - record.attempts });
  }
  cache.remove(key);
  return json_({ ok: true, verified: true, destination: record.destination, channel: record.channel });
}

function digest_(value) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8));
}

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

// Run once manually after pasting, after replacing the placeholder with a long random secret.
function setApiSecret() {
  PropertiesService.getScriptProperties().setProperty('API_SECRET', 'REPLACE_WITH_A_LONG_RANDOM_SECRET');
}
