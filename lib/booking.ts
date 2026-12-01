// Online booking: turn a paid Stripe Checkout Session into a GlanceCam
// event. Safe to call more than once for the same session (the thank-you
// page and the webhook both do): the session id is unique on events.

import 'server-only';
import { getSupabaseAdmin } from './supabase-admin';
import { generateManageToken } from './tokens';
import { toSlug } from './validate';
import { getTier, TIER_LIST, type TierId } from './tiers';
import type { CheckoutSession } from './stripe';
import type { EventRow } from './supabase';

/** Paid, or nothing to pay (a 100%-off promo code). */
export const isSettled = (s: { status?: string | null; payment_status: string }) =>
  s.payment_status === 'paid' || (s.payment_status === 'no_payment_required' && s.status === 'complete');

export const isTierId = (t: unknown): t is TierId => TIER_LIST.some((x) => x.id === t);

export function isValidWeddingDate(s: string, today = new Date()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T12:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return false;
  const max = new Date(today.getTime() + 3 * 365 * 86400_000).toISOString().slice(0, 10);
  // a day of slack for time zones west of UTC
  const min = new Date(today.getTime() - 86400_000).toISOString().slice(0, 10);
  return s >= min && s <= max;
}

export function isValidEmail(s: string): boolean {
  return s.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
}

/** Why a session can't become an event, or null when it's good. */
export function sessionProblem(s: CheckoutSession): string | null {
  if (!isSettled(s)) return 'not paid';
  const m = s.metadata ?? {};
  if (!isTierId(m.tier)) return 'unknown package';
  if (!m.couple_names || !isValidWeddingDateLoose(m.wedding_date)) return 'missing details';
  if ((s.currency ?? '').toLowerCase() !== 'cad') return 'wrong currency';
  // a promotion code can lower the total; it can never be above the price
  if ((s.amount_total ?? -1) < 0 || (s.amount_total ?? 0) > getTier(m.tier).price * 100) return 'unexpected amount';
  return null;
}

const isValidWeddingDateLoose = (s: string | undefined) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Create (or find) the event for a paid session. */
export async function ensureEventForSession(s: CheckoutSession): Promise<EventRow> {
  const problem = sessionProblem(s);
  if (problem) throw new Error(`cannot create event: ${problem}`);
  const sb = getSupabaseAdmin();
  if (!sb) throw new Error('database not configured');

  const existing = await sb.from('events').select('*').eq('stripe_session_id', s.id).maybeSingle();
  if (existing.data) return existing.data as EventRow;

  const m = s.metadata;
  const tier = m.tier as TierId;
  const base = toSlug(m.couple_names, m.wedding_date.slice(0, 4));
  const email = s.customer_details?.email ?? s.customer_email ?? m.email ?? null;

  for (let attempt = 0; attempt < 6; attempt++) {
    const slug =
      attempt === 0 ? base : attempt < 5 ? `${base}-${attempt + 1}` : `${base}-${generateManageToken().slice(0, 4)}`;
    const { data, error } = await sb
      .from('events')
      .insert({
        slug,
        couple_names: m.couple_names,
        wedding_date: m.wedding_date,
        tier,
        manage_token: generateManageToken(),
        // same default as events made in Admin; the couple can switch
        // on approvals from their portal
        auto_approve: true,
        stripe_session_id: s.id,
        customer_email: email,
        amount_paid_cents: s.amount_total,
        paid_at: new Date().toISOString(),
      })
      .select('*')
      .single();
    if (data) return data as EventRow;
    if (error?.code !== '23505') throw new Error('could not create event');
    // unique clash: either the slug is taken, or another request just
    // created this session's event (thank-you page + webhook racing)
    const raced = await sb.from('events').select('*').eq('stripe_session_id', s.id).maybeSingle();
    if (raced.data) return raced.data as EventRow;
  }
  throw new Error('could not find a free event address');
}
