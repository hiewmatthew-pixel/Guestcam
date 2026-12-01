import { NextResponse } from 'next/server';
import { getCheckoutSession, verifyWebhookSignature, type CheckoutSession } from '@/lib/stripe';
import { ensureEventForSession, isSettled, sendBookingConfirmation } from '@/lib/booking';

// Stripe → "checkout.session.completed": create the paid event even if
// the couple closed the tab before reaching the thank-you page.
export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return new NextResponse('webhook not configured', { status: 503 });
  const payload = await req.text();
  if (!verifyWebhookSignature(payload, req.headers.get('stripe-signature'), secret)) {
    return new NextResponse('bad signature', { status: 400 });
  }
  let event: { type?: string; data?: { object?: CheckoutSession } };
  try {
    event = JSON.parse(payload);
  } catch {
    return new NextResponse('bad payload', { status: 400 });
  }
  if (event.type !== 'checkout.session.completed' && event.type !== 'checkout.session.async_payment_succeeded') {
    return NextResponse.json({ received: true });
  }
  const id = event.data?.object?.id;
  if (!id) return new NextResponse('no session', { status: 400 });
  try {
    // re-read from Stripe rather than trusting the payload body
    const session = await getCheckoutSession(id);
    if (!isSettled(session)) return NextResponse.json({ received: true, pending: true });
    const ev = await ensureEventForSession(session);
    await sendBookingConfirmation(ev);
    console.log('[stripe] booked', ev.slug, ev.tier);
    return NextResponse.json({ received: true });
  } catch (e) {
    console.error('[stripe] webhook failed', id, (e as Error).message);
    // 500 makes Stripe retry later
    return new NextResponse('error', { status: 500 });
  }
}
