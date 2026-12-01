'use server';

import { headers } from 'next/headers';
import { createCheckoutSession, isStripeConfigured } from '@/lib/stripe';
import { isTierId, isValidEmail, isValidWeddingDate } from '@/lib/booking';
import { checkRateLimit } from '@/lib/rate-limit';
import { cleanString, LIMITS } from '@/lib/validate';
import { getTier } from '@/lib/tiers';
import { SITE_URL } from '@/lib/site';

function clientIp(): string {
  const h = headers();
  return h.get('x-forwarded-for')?.split(',')[0].trim() || h.get('x-real-ip') || 'unknown';
}

export type StartCheckoutResult = { ok: true; url: string } | { ok: false; error: string; field?: string };

/** Validate the booking form and open a Stripe Checkout for that package. */
export async function startCheckoutAction(input: {
  tier: string;
  couple_names: string;
  wedding_date: string;
  email: string;
  agree: boolean;
}): Promise<StartCheckoutResult> {
  if (!isStripeConfigured()) return { ok: false, error: 'Online booking isn’t available right now. Please email us instead.' };
  const rl = checkRateLimit(`checkout:${clientIp()}`, 10, 10 * 60_000);
  if (!rl.allowed) return { ok: false, error: 'Too many attempts. Please wait a few minutes and try again.' };

  if (!isTierId(input.tier)) return { ok: false, error: 'Please choose a package.' };
  const couple_names = cleanString(input.couple_names, LIMITS.COUPLE_NAMES);
  const wedding_date = String(input.wedding_date ?? '');
  const email = cleanString(input.email, 200).toLowerCase();
  if (couple_names.length < 3) return { ok: false, field: 'couple_names', error: 'Add both of your names, for example “Sarah & James”.' };
  if (!isValidWeddingDate(wedding_date)) return { ok: false, field: 'wedding_date', error: 'Choose your wedding date (today or later).' };
  if (!isValidEmail(email)) return { ok: false, field: 'email', error: 'Enter an email address we can reach you at.' };
  if (!input.agree) return { ok: false, field: 'agree', error: 'Please agree to the terms to continue.' };

  const tier = getTier(input.tier);
  try {
    const session = await createCheckoutSession({
      mode: 'payment',
      customer_email: email,
      allow_promotion_codes: 'true',
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'cad',
            unit_amount: tier.price * 100,
            product_data: {
              name: `GlanceCam · ${tier.label}`,
              description: `${couple_names} · ${wedding_date} · guest QR camera & live gallery (HST included)`,
            },
          },
        },
      ],
      metadata: { tier: tier.id, couple_names, wedding_date, email },
      payment_intent_data: {
        description: `GlanceCam ${tier.label} · ${couple_names} · ${wedding_date}`,
        metadata: { tier: tier.id, couple_names, wedding_date },
      },
      success_url: `${SITE_URL}/book/done?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${SITE_URL}/book/${tier.id}?cancelled=1`,
    });
    if (!session.url) throw new Error('no checkout url');
    return { ok: true, url: session.url };
  } catch (e) {
    console.error('[book] checkout failed', (e as Error).message);
    return { ok: false, error: 'We couldn’t open the payment page. Please try again in a moment.' };
  }
}
