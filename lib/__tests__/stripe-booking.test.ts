import { createHmac } from 'crypto';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('../supabase-admin', () => ({ getSupabaseAdmin: () => null }));

const { formEncode, verifyWebhookSignature } = await import('../stripe');
const { isValidEmail, isValidWeddingDate, sessionProblem } = await import('../booking');

const sign = (payload: string, secret: string, t: number) =>
  `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex')}`;

describe('verifyWebhookSignature', () => {
  const secret = 'whsec_test';
  const body = '{"type":"checkout.session.completed"}';
  const now = 1_800_000_000_000;
  const t = now / 1000;
  it('accepts a correctly signed, fresh payload', () => {
    expect(verifyWebhookSignature(body, sign(body, secret, t), secret, 300, now)).toBe(true);
  });
  it('rejects a tampered payload, wrong secret, stale timestamp or missing header', () => {
    expect(verifyWebhookSignature(body + ' ', sign(body, secret, t), secret, 300, now)).toBe(false);
    expect(verifyWebhookSignature(body, sign(body, 'whsec_other', t), secret, 300, now)).toBe(false);
    expect(verifyWebhookSignature(body, sign(body, secret, t - 600), secret, 300, now)).toBe(false);
    expect(verifyWebhookSignature(body, null, secret, 300, now)).toBe(false);
  });
});

describe('formEncode', () => {
  it('flattens nested objects and arrays the way Stripe expects', () => {
    const out = formEncode({ mode: 'payment', line_items: [{ quantity: 1, price_data: { currency: 'cad' } }], metadata: { a: 'x & y' } });
    expect(out).toContain('mode=payment');
    expect(out).toContain(`${encodeURIComponent('line_items[0][quantity]')}=1`);
    expect(out).toContain(`${encodeURIComponent('line_items[0][price_data][currency]')}=cad`);
    expect(out).toContain(`${encodeURIComponent('metadata[a]')}=${encodeURIComponent('x & y')}`);
  });
});

describe('booking checks', () => {
  const today = new Date('2026-12-01T15:00:00Z');
  it('accepts upcoming wedding dates only', () => {
    expect(isValidWeddingDate('2027-06-12', today)).toBe(true);
    expect(isValidWeddingDate('2026-12-01', today)).toBe(true);
    expect(isValidWeddingDate('2026-11-01', today)).toBe(false);
    expect(isValidWeddingDate('2027-02-30', today)).toBe(false);
    expect(isValidWeddingDate('2035-01-01', today)).toBe(false);
  });
  it('checks email shape', () => {
    expect(isValidEmail('a@b.co')).toBe(true);
    expect(isValidEmail('nope')).toBe(false);
  });
  const paid = {
    id: 'cs_test_1', url: null, status: 'complete' as const, payment_status: 'paid' as const,
    amount_total: 17900, currency: 'cad', customer_email: 'a@b.co', customer_details: null,
    metadata: { tier: 'signature', couple_names: 'Sarah & James', wedding_date: '2027-06-12' },
  };
  it('only turns paid, matching sessions into events', () => {
    expect(sessionProblem(paid)).toBeNull();
    expect(sessionProblem({ ...paid, amount_total: 9000 })).toBeNull(); // promo code
    expect(sessionProblem({ ...paid, payment_status: 'unpaid' })).toBe('not paid');
    expect(sessionProblem({ ...paid, payment_status: 'no_payment_required', amount_total: 0 })).toBeNull(); // 100% promo
    expect(sessionProblem({ ...paid, payment_status: 'no_payment_required', status: 'open' })).toBe('not paid');
    expect(sessionProblem({ ...paid, amount_total: 99900 })).toBe('unexpected amount');
    expect(sessionProblem({ ...paid, currency: 'usd' })).toBe('wrong currency');
    expect(sessionProblem({ ...paid, metadata: { ...paid.metadata, tier: 'gold' } })).toBe('unknown package');
  });
});
