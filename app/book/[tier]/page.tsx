import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import Logo from '@/components/Logo';
import { formatPriceCAD, getTier, TIER_LIST } from '@/lib/tiers';
import { isTierId } from '@/lib/booking';
import { isStripeConfigured, isStripeTestMode } from '@/lib/stripe';
import { CONTACT_EMAIL } from '@/lib/contact';
import BookingForm from './BookingForm';

export const dynamic = 'force-dynamic';

export function generateMetadata({ params }: { params: { tier: string } }): Metadata {
  const t = isTierId(params.tier) ? getTier(params.tier) : null;
  return {
    title: t ? `Book ${t.label} · GlanceCam` : 'Book · GlanceCam',
    robots: { index: false, follow: true },
  };
}

export default function BookPage({
  params,
  searchParams,
}: {
  params: { tier: string };
  searchParams: { cancelled?: string };
}) {
  if (!isTierId(params.tier)) notFound();
  const tier = getTier(params.tier);
  const others = TIER_LIST.filter((t) => t.id !== tier.id);
  const online = isStripeConfigured();

  return (
    <main className="min-h-screen flex flex-col">
      <header className="px-6 pt-8 flex items-center justify-between gap-3">
        <Link href="/" className="flex items-center gap-3 min-h-11">
          <Logo className="h-5 w-8 text-ink" />
          <span className="text-[11px] tracking-widest uppercase text-ink/70">Golden Glance Studio</span>
        </Link>
        <Link href="/pricing" className="min-h-11 inline-flex items-center text-[10px] uppercase tracking-widest text-ink/70 hover:text-ink">
          ← packages
        </Link>
      </header>

      <section className="px-6 pt-12 pb-20">
        <div className="max-w-xl mx-auto">
          <h1 className="text-[11px] tracking-widest uppercase text-ink/70">book your GlanceCam</h1>
          <p className="mt-4 font-serif italic text-5xl text-ink leading-tight">{tier.label}</p>
          <p className="mt-2 font-serif italic text-2xl text-ink/80">
            {formatPriceCAD(tier.price)} <span className="not-italic font-sans text-[10px] uppercase tracking-widest text-ink/60">· HST included</span>
          </p>
          <p className="mt-4 text-ink/70 leading-relaxed">{tier.blurb}</p>
          <p className="mt-2 text-[11px] text-ink/60">
            or switch to{' '}
            {others.map((t, i) => (
              <span key={t.id}>
                {i > 0 && ' · '}
                <Link href={`/book/${t.id}`} className="underline underline-offset-2 decoration-ink/30 hover:text-ink">
                  {t.label} {formatPriceCAD(t.price)}
                </Link>
              </span>
            ))}
          </p>

          {searchParams.cancelled && (
            <p role="status" className="mt-8 rounded-sm border border-gold/60 bg-gold/10 px-4 py-3 text-sm text-ink">
              No payment was taken. Your details are below whenever you’re ready.
            </p>
          )}

          {online ? (
            <BookingForm tier={tier.id} price={tier.price} testMode={isStripeTestMode()} />
          ) : (
            <p className="mt-10 text-ink/70">
              Online booking is paused for a moment. Email us at{' '}
              <a className="underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> and we’ll set you up.
            </p>
          )}

          <ol className="mt-12 space-y-3 text-sm text-ink/70">
            <li><span className="text-gold-deep">1 ·</span> Pay securely with card, Apple Pay or Google Pay (via Stripe).</li>
            <li><span className="text-gold-deep">2 ·</span> Your guest camera, QR code and private portal are ready the moment you pay.</li>
            <li><span className="text-gold-deep">3 ·</span> We’ll be in touch to help with your table cards and anything you’d like adjusted.</li>
          </ol>
          <p className="mt-8 text-xs text-ink/60">
            Questions first? <a className="underline underline-offset-2" href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`GlanceCam · ${tier.label}`)}`}>Email us</a>.
          </p>
        </div>
      </section>
    </main>
  );
}
