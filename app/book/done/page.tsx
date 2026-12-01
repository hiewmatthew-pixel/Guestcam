import type { Metadata } from 'next';
import Link from 'next/link';
import Logo from '@/components/Logo';
import QRCode from '@/components/QRCode';
import { getCheckoutSession, type CheckoutSession } from '@/lib/stripe';
import { ensureEventForSession, isSettled, sendBookingConfirmation } from '@/lib/booking';
import { formatPriceCAD, getTier } from '@/lib/tiers';
import { CONTACT_EMAIL } from '@/lib/contact';
import { isEmailConfigured } from '@/lib/email';
import { SITE_URL } from '@/lib/site';
import type { EventRow } from '@/lib/supabase';
import CopyLink from './CopyLink';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const metadata: Metadata = {
  title: 'You’re booked · GlanceCam',
  robots: { index: false, follow: false },
  // the page holds the couple's private portal link
  referrer: 'no-referrer',
};

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen flex flex-col">
      <header className="px-6 pt-8">
        <Link href="/" className="inline-flex items-center gap-3 min-h-11">
          <Logo className="h-5 w-8 text-ink" />
          <span className="text-[11px] tracking-widest uppercase text-ink/70">Golden Glance Studio</span>
        </Link>
      </header>
      <section className="px-6 pt-12 pb-20">
        <div className="max-w-xl mx-auto">{children}</div>
      </section>
    </main>
  );
}

function Problem({ title, body }: { title: string; body: string }) {
  return (
    <Shell>
      <p className="font-serif italic text-4xl text-ink">{title}</p>
      <p className="mt-4 text-ink/70 leading-relaxed">{body}</p>
      <p className="mt-6 text-ink/70">
        Email us at{' '}
        <a className="underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> and we’ll sort it out right away.
      </p>
    </Shell>
  );
}

export default async function BookingDonePage({ searchParams }: { searchParams: { session_id?: string } }) {
  const id = searchParams.session_id ?? '';
  let session: CheckoutSession;
  try {
    session = await getCheckoutSession(id);
  } catch {
    return <Problem title="we couldn’t find that booking" body="This link may be incomplete. If you’ve paid, your booking is safe." />;
  }
  if (!isSettled(session)) {
    return (
      <Problem
        title="your payment is still processing"
        body="Some payment methods take a minute to confirm. Refresh this page shortly; if you were charged, your booking is safe."
      />
    );
  }

  let event: EventRow;
  try {
    event = await ensureEventForSession(session);
    await sendBookingConfirmation(event);
  } catch (e) {
    console.error('[book/done] could not create event', session.id, (e as Error).message);
    return (
      <Problem
        title="payment received, thank you"
        body="We’re finishing your setup by hand and will email your links shortly."
      />
    );
  }

  const tier = getTier(event.tier);
  const guestUrl = `${SITE_URL}/event/${event.slug}`;
  const portalUrl = `${SITE_URL}/event/${event.slug}/portal/${event.manage_token}`;
  const mailBody =
    `Our GlanceCam links (${event.couple_names}, ${event.wedding_date})\n\n` +
    `Guest camera (share this / it's on the QR code):\n${guestUrl}\n\n` +
    `Our private portal (keep this to ourselves):\n${portalUrl}\n`;
  const mailSelf = `mailto:${encodeURIComponent(session.customer_details?.email ?? '')}?subject=${encodeURIComponent('Our GlanceCam links')}&body=${encodeURIComponent(mailBody)}`;

  return (
    <Shell>
      <p className="text-[11px] tracking-widest uppercase text-gold-deep">payment received · thank you</p>
      <h1 className="mt-3 font-serif italic text-5xl text-ink leading-tight">you’re booked, {event.couple_names}</h1>
      <p className="mt-4 text-ink/70 leading-relaxed">
        {tier.label} · {formatPriceCAD(event.amount_paid_cents != null ? event.amount_paid_cents / 100 : tier.price)} · wedding on{' '}
        {new Date(`${event.wedding_date}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}.
        Your camera is ready now{isEmailConfigured() ? ', and we’ve emailed you these links' : ''}.
      </p>

      <div className="mt-10 rounded-sm border border-gold bg-white p-6">
        <p className="text-[10px] uppercase tracking-widest text-ink/70">1 · your private portal</p>
        <p className="mt-2 text-sm text-ink/80">
          Your QR code, live gallery, settings and download-everything button. Keep this link to yourselves; anyone with it can manage your event.
        </p>
        <CopyLink url={portalUrl} label="open my portal" primary />
      </div>

      <div className="mt-6 rounded-sm border border-warm-gray-light bg-cream p-6">
        <p className="text-[10px] uppercase tracking-widest text-ink/70">2 · your guest camera</p>
        <p className="mt-2 text-sm text-ink/80">This is what guests open by scanning. Share it freely.</p>
        <div className="mt-6">
          <QRCode value={guestUrl} size={200} fileName={`glancecam-${event.slug}-qr.png`} />
        </div>
        <CopyLink url={guestUrl} label="open guest camera" />
        <Link href={`/event/${event.slug}/qr`} className="mt-2 inline-flex min-h-11 items-center text-xs uppercase tracking-widest underline underline-offset-4 decoration-gold/60">
          printable table card
        </Link>
      </div>

      <a href={mailSelf} className="mt-8 flex min-h-12 items-center justify-center border border-ink text-xs uppercase tracking-widest text-ink hover:bg-ink hover:text-cream transition-colors">
        email these links to myself
      </a>
      <p className="mt-6 text-sm text-ink/70 leading-relaxed">
        We’ll be in touch about your table cards. Anything to change, like the date or names? Reply to us at{' '}
        <a className="underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
      </p>
    </Shell>
  );
}
