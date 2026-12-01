// Minimal Stripe client (server only). Talks to the REST API directly so
// the app needs no SDK. The key is a restricted key that can only create
// and read Checkout Sessions; it never reaches the browser.

import 'server-only';
import { createHmac, timingSafeEqual } from 'crypto';

const API = 'https://api.stripe.com/v1';

export const isStripeConfigured = () => Boolean(process.env.STRIPE_SECRET_KEY);
export const isStripeTestMode = () => /^(rk|sk)_test_/.test(process.env.STRIPE_SECRET_KEY ?? '');

export type CheckoutSession = {
  id: string;
  url: string | null;
  status: 'open' | 'complete' | 'expired' | null;
  payment_status: 'paid' | 'unpaid' | 'no_payment_required';
  amount_total: number | null;
  currency: string | null;
  customer_email: string | null;
  customer_details: { email: string | null; name: string | null } | null;
  metadata: Record<string, string>;
};

/** Flatten nested params into Stripe's form encoding (a[b][0][c]=…). */
export function formEncode(obj: Record<string, unknown>, prefix = ''): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        if (item !== null && typeof item === 'object') out.push(...formEncode(item as Record<string, unknown>, `${key}[${i}]`));
        else out.push(`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(item))}`);
      });
    } else if (typeof v === 'object') {
      out.push(...formEncode(v as Record<string, unknown>, key));
    } else {
      out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
    }
  }
  return out;
}

async function stripe<T>(method: 'GET' | 'POST', path: string, params?: Record<string, unknown>, idempotencyKey?: string): Promise<T> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('Stripe is not configured');
  const headers: Record<string, string> = { Authorization: `Bearer ${key}` };
  let body: string | undefined;
  if (method === 'POST') {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = formEncode(params ?? {}).join('&');
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  }
  const res = await fetch(`${API}${path}`, { method, headers, body, cache: 'no-store' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (json as { error?: { message?: string } }).error?.message ?? `Stripe error ${res.status}`;
    throw new Error(msg);
  }
  return json as T;
}

export function createCheckoutSession(params: Record<string, unknown>, idempotencyKey?: string) {
  return stripe<CheckoutSession>('POST', '/checkout/sessions', params, idempotencyKey);
}

export function getCheckoutSession(id: string) {
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(id)) return Promise.reject(new Error('bad session id'));
  return stripe<CheckoutSession>('GET', `/checkout/sessions/${id}`);
}

/**
 * Check a webhook's Stripe-Signature header (HMAC-SHA256 of
 * "timestamp.payload" with the endpoint secret), rejecting old replays.
 */
export function verifyWebhookSignature(payload: string, header: string | null, secret: string, toleranceSec = 300, now = Date.now()): boolean {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(
    header.split(',').map((p) => {
      const i = p.indexOf('=');
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    }),
  ) as Record<string, string>;
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(now / 1000 - t) > toleranceSec) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${payload}`).digest();
  const sigs = header
    .split(',')
    .filter((p) => p.trim().startsWith('v1='))
    .map((p) => p.trim().slice(3));
  return sigs.some((s) => {
    const got = Buffer.from(s, 'hex');
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}
