import { config } from '../config.js';
import { cashfreeBaseUrl } from '../cashfree-config.js';

// Structured Cashfree API errors. `kind` drives retry and reconciliation
// decisions. Secrets are never included in messages or logs.
const KINDS = Object.freeze(['timeout', 'network', 'auth', 'invalid', 'not-found', 'rate-limit', 'gateway']);
export class CashfreeError extends Error {
  constructor(message, { status = 0, kind = 'gateway', code = '' } = {}) {
    super(message);
    this.name = 'CashfreeError';
    this.status = status;
    this.kind = KINDS.includes(kind) ? kind : 'gateway';
    this.code = String(code || '');
  }
  get uncertain() {
    // An uncertain outcome must never be treated as a failed payment.
    return this.kind === 'timeout' || this.kind === 'network' || (this.kind === 'gateway' && this.status >= 500) || this.kind === 'rate-limit';
  }
}

const DEFAULT_TIMEOUT_MS = 12_000;
const GET_RETRIES = 2;

function classify(status, data) {
  if ([401, 403].includes(status)) return 'auth';
  if (status === 404) return 'not-found';
  if (status === 429) return 'rate-limit';
  if (status >= 400 && status < 500) return 'invalid';
  return 'gateway';
}

function base() {
  const url = cashfreeBaseUrl(config.cashfree.environment);
  if (!url) throw new CashfreeError('Cashfree environment is not configured', { kind: 'invalid' });
  return url;
}

function headers() {
  return {
    'Content-Type': 'application/json',
    'x-api-version': '2023-08-01',
    'x-client-id': config.cashfree.appId,
    'x-client-secret': config.cashfree.secretKey,
  };
}

async function singleRequest(path, { method = 'GET', body, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${base()}${path}`, {
      method,
      headers: headers(),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
    if (!response.ok) {
      throw new CashfreeError(data.message || data.error?.message || `Cashfree responded with ${response.status}`, {
        status: response.status,
        kind: classify(response.status, data),
        code: data.code || data.error?.code || '',
      });
    }
    return data;
  } catch (error) {
    if (error instanceof CashfreeError) throw error;
    if (error?.name === 'AbortError') throw new CashfreeError('Cashfree request timed out', { kind: 'timeout' });
    throw new CashfreeError(error?.cause?.code || error?.message || 'Cashfree request failed', { kind: 'network' });
  } finally {
    clearTimeout(timer);
  }
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

// Centralized Cashfree API client. GET requests are idempotent and retried on
// transient failures with backoff; POST requests (payments creation, refunds)
// are never blindly retried because a prior attempt may have succeeded.
export function createCashfreeClient({ fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  async function request(path, options = {}) {
    const { method = 'GET' } = options;
    let lastError;
    const attempts = method === 'GET' ? GET_RETRIES + 1 : 1;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        return await singleRequest(path, { ...options, method, timeoutMs, fetchImpl });
      } catch (error) {
        lastError = error;
        const retryable = error instanceof CashfreeError && (error.kind === 'timeout' || error.kind === 'network');
        if (!retryable || attempt === attempts - 1) throw error;
        await sleep(500 * 2 ** attempt + Math.floor(Math.random() * 250));
      }
    }
    throw lastError;
  }

  return {
    request,
    createOrder(payload) { return request('/orders', { method: 'POST', body: payload }); },
    getOrder(orderId) { return request(`/orders/${encodeURIComponent(orderId)}`); },
    createRefund(orderId, payload) { return request(`/orders/${encodeURIComponent(orderId)}/refunds`, { method: 'POST', body: payload }); },
    // Official Cashfree endpoint: GET /orders/{order_id}/refunds/{refund_id}.
    // `orderId` is the merchant order id and `refundId` is the MERCHANT refund
    // id we chose at creation time — not the Cashfree-generated cf_refund_id.
    getRefund(orderId, refundId) { return request(`/orders/${encodeURIComponent(orderId)}/refunds/${encodeURIComponent(refundId)}`); },
  };
}

export const cashfreeClient = createCashfreeClient();
