'use client';

import Link from 'next/link';
import { useState } from 'react';
import { startCheckoutAction } from '../actions';
import { formatPriceCAD } from '@/lib/tiers';
import { REFUND_SUMMARY } from '@/lib/policy';

const inputClass =
  'mt-1 w-full min-h-12 rounded-sm border border-ink/20 bg-white px-3 text-base text-ink focus:border-gold-deep focus:outline-none focus:ring-2 focus:ring-gold/40 aria-[invalid=true]:border-red-700';

export default function BookingForm({ tier, price, testMode }: { tier: string; price: number; testMode: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ msg: string; field?: string } | null>(null);
  const today = new Date().toISOString().slice(0, 10);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const r = await startCheckoutAction({
        tier,
        couple_names: String(f.get('couple_names') ?? ''),
        wedding_date: String(f.get('wedding_date') ?? ''),
        email: String(f.get('email') ?? ''),
        agree: f.get('agree') === 'on',
      });
      if (r.ok) {
        window.location.assign(r.url);
        return; // stay "busy" while the payment page loads
      }
      setError({ msg: r.error, field: r.field });
      if (r.field) document.getElementById(r.field)?.focus();
    } catch {
      setError({ msg: 'Something went wrong. Please try again.' });
    }
    setBusy(false);
  }

  const invalid = (name: string) => (error?.field === name ? true : undefined);
  const described = (name: string) => (error?.field === name ? 'booking-error' : undefined);

  return (
    <form onSubmit={onSubmit} noValidate className="mt-10 space-y-5">
      <div>
        <label htmlFor="couple_names" className="text-[10px] uppercase tracking-widest text-ink/70">
          your names
        </label>
        <input id="couple_names" name="couple_names" required maxLength={100} autoComplete="off" placeholder="Sarah & James"
          aria-invalid={invalid('couple_names')} aria-describedby={described('couple_names')} className={inputClass} />
        <p className="mt-1 text-[11px] text-ink/60">shown on your guest camera and gallery</p>
      </div>
      <div>
        <label htmlFor="wedding_date" className="text-[10px] uppercase tracking-widest text-ink/70">
          wedding date
        </label>
        <input id="wedding_date" name="wedding_date" type="date" required min={today}
          aria-invalid={invalid('wedding_date')} aria-describedby={described('wedding_date')} className={inputClass} />
        <p className="mt-1 text-[11px] text-ink/60">you can change this later if plans move</p>
      </div>
      <div>
        <label htmlFor="email" className="text-[10px] uppercase tracking-widest text-ink/70">
          email
        </label>
        <input id="email" name="email" type="email" required autoComplete="email" inputMode="email" maxLength={200}
          aria-invalid={invalid('email')} aria-describedby={described('email')} className={inputClass} />
        <p className="mt-1 text-[11px] text-ink/60">for your receipt and your links</p>
      </div>
      <label className="flex items-start gap-3 text-sm text-ink/80">
        <input id="agree" name="agree" type="checkbox" required aria-invalid={invalid('agree')} aria-describedby={described('agree')}
          className="mt-0.5 h-5 w-5 shrink-0 accent-[#1A1A1A]" />
        <span>
          I agree to the{' '}
          <Link href="/terms" target="_blank" className="underline underline-offset-2">terms</Link> and{' '}
          <Link href="/privacy" target="_blank" className="underline underline-offset-2">privacy policy</Link>.
        </span>
      </label>

      {error && (
        <p id="booking-error" role="alert" className="rounded-sm border border-red-700/40 bg-red-50 px-4 py-3 text-sm text-red-900">
          {error.msg}
        </p>
      )}

      <button type="submit" disabled={busy}
        className="w-full min-h-12 bg-ink text-cream text-xs uppercase tracking-widest disabled:opacity-70">
        {busy ? 'opening secure payment…' : `continue to payment · ${formatPriceCAD(price)}`}
      </button>
      <p className="text-center text-[11px] text-ink/60">
        {REFUND_SUMMARY}{' '}
        <Link href="/terms#refunds" target="_blank" className="underline underline-offset-2">details</Link>
        <span className="block mt-1">Secure checkout by Stripe · card, Apple Pay, Google Pay</span>
        {testMode && <span className="block mt-1 text-gold-deep">test mode: use card 4242 4242 4242 4242, any future date, any CVC</span>}
      </p>
    </form>
  );
}
