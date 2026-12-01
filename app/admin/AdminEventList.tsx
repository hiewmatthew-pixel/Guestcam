'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  createEvent,
  deleteEvent,
  isDemoMode,
  listEvents,
  setDemoMode,
} from '@/lib/demo-store';
import {
  isSupabaseConfigured,
  type EventRow,
} from '@/lib/supabase';
import { DEFAULT_TIER, TIER_LIST, TierId, formatPriceCAD, getTier } from '@/lib/tiers';
import { LIMITS } from '@/lib/validate';
import { formatWeddingDate } from '@/lib/dates';
import {
  adminListEventsAction,
  createEventAction,
  deleteEventAction,
} from './event-actions';
import { adminLogout } from './actions';

function toSlug(s: string) {
  return s
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export default function AdminEventList() {
  const searchParams = useSearchParams();
  const initialTier = (searchParams?.get('tier') as TierId | null) ?? DEFAULT_TIER;
  const [events, setEvents] = useState<EventRow[]>([]);
  const [demo, setDemo] = useState<boolean>(true);
  const [coupleNames, setCoupleNames] = useState('');
  const [weddingDate, setWeddingDate] = useState('');
  const [welcome, setWelcome] = useState('');
  const [tier, setTier] = useState<TierId>(
    TIER_LIST.some((t) => t.id === initialTier) ? initialTier : DEFAULT_TIER,
  );
  const [revealAt, setRevealAt] = useState('');  // datetime-local string, empty = no reveal lock
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const d = !isSupabaseConfigured || isDemoMode();
    setDemo(d);
    refresh(d);
  }, []);

  async function refresh(useDemo = demo) {
    if (useDemo || !isSupabaseConfigured) {
      setEvents(listEvents());
      return;
    }
    // admin reads go through the service-role action (anon can't read
    // the manage_token column, which the event list needs for links)
    setEvents(await adminListEventsAction());
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!coupleNames.trim() || !weddingDate) {
      setErr('Couple names and date are required.');
      return;
    }
    const slug = `${toSlug(coupleNames)}-${weddingDate.slice(0, 4)}`;
    setBusy(true);
    try {
      const revealIso = revealAt ? new Date(revealAt).toISOString() : null;
      if (demo || !isSupabaseConfigured) {
        createEvent({
          slug,
          couple_names: coupleNames.trim(),
          wedding_date: weddingDate,
          welcome_message: welcome.trim() || null,
          tier,
          reveal_at: getTier(tier).features.revealMode ? revealIso : null,
        });
      } else {
        const res = await createEventAction({
          couple_names: coupleNames,
          wedding_date: weddingDate,
          welcome_message: welcome,
          tier,
          reveal_at: revealIso,
        });
        if (!res.ok) throw new Error(res.error);
      }
      setCoupleNames('');
      setWeddingDate('');
      setWelcome('');
      setRevealAt('');
      setTier(DEFAULT_TIER);
      await refresh();
    } catch (e: any) {
      setErr(e?.message || 'Could not create event.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this event and its submissions?')) return;
    if (demo || !isSupabaseConfigured) {
      deleteEvent(id);
    } else {
      const res = await deleteEventAction(id);
      if (!res.ok) {
        alert(res.error);
        return;
      }
    }
    await refresh();
  }

  async function handleLogout() {
    await adminLogout();
    window.location.reload();
  }

  return (
    <div className="max-w-2xl mx-auto">
      <div className="flex items-center justify-between gap-4">
        <h2 className="font-serif italic text-3xl">events</h2>
        <div className="flex items-center gap-4">
          <label className="flex items-center gap-2 min-h-11 text-[10px] uppercase tracking-widest text-ink/70 cursor-pointer">
            <input
              type="checkbox"
              className="h-5 w-5 accent-gold"
              checked={demo}
              onChange={(e) => {
                setDemo(e.target.checked);
                setDemoMode(e.target.checked);
                refresh(e.target.checked);
              }}
            />
            demo mode
          </label>
          <button
            type="button"
            onClick={handleLogout}
            className="min-h-11 text-[10px] uppercase tracking-widest text-ink/70 hover:text-ink"
          >
            sign out
          </button>
        </div>
      </div>

      {/* Demo mode is sticky (localStorage), so make it impossible to miss:
          events created here never reach the database or other phones. */}
      {demo && (
        <div role="alert" className="mt-6 border border-gold bg-gold/15 p-4 rounded-sm text-sm text-ink">
          <p className="font-medium">Demo mode is on: nothing here is saved online.</p>
          <p className="mt-1 text-ink/70">
            {isSupabaseConfigured
              ? 'Events you create now live only in this browser, and their QR codes won’t work on guests’ phones. Untick “demo mode” above for real events.'
              : 'The server has no database configured, so only demo events are possible.'}
          </p>
        </div>
      )}

      <form onSubmit={handleCreate} className="mt-8 grid gap-4 border border-warm-gray-light p-5 rounded-sm">
        <div>
          <label htmlFor="new-couple-names" className="block text-[10px] uppercase tracking-widest text-ink/70 mb-2">
            couple names
          </label>
          <input
            id="new-couple-names"
            value={coupleNames}
            onChange={(e) => setCoupleNames(e.target.value)}
            maxLength={LIMITS.COUPLE_NAMES}
            placeholder="Sarah & James"
            className="w-full bg-transparent border-b border-warm-gray-light focus:border-gold-deep py-2"
          />
        </div>
        <div>
          <label htmlFor="new-wedding-date" className="block text-[10px] uppercase tracking-widest text-ink/70 mb-2">
            wedding date
          </label>
          <input
            id="new-wedding-date"
            type="date"
            value={weddingDate}
            onChange={(e) => setWeddingDate(e.target.value)}
            className="w-full bg-transparent border-b border-warm-gray-light focus:border-gold-deep py-2"
          />
        </div>
        <div>
          <label htmlFor="new-welcome" className="block text-[10px] uppercase tracking-widest text-ink/70 mb-2">
            welcome message <span className="text-ink/70 lowercase">(optional)</span>
          </label>
          <textarea
            id="new-welcome"
            value={welcome}
            onChange={(e) => setWelcome(e.target.value)}
            maxLength={LIMITS.WELCOME_MESSAGE}
            rows={3}
            placeholder="A short note to your guests…"
            className="w-full bg-transparent border-b border-warm-gray-light focus:border-gold-deep py-2 resize-none"
          />
        </div>
        <div>
          <p id="new-tier-label" className="block text-[10px] uppercase tracking-widest text-ink/70 mb-3">
            tier
          </p>
          <div role="group" aria-labelledby="new-tier-label" className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {TIER_LIST.map((t) => {
              const isActive = tier === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTier(t.id)}
                  className={[
                    'text-left rounded-sm border p-3 transition-colors',
                    isActive
                      ? 'border-gold bg-gold/10'
                      : 'border-warm-gray-light hover:border-ink/30',
                  ].join(' ')}
                  aria-pressed={isActive}
                >
                  <p className="font-serif text-lg text-ink leading-none">{t.label}</p>
                  <p className="font-serif italic text-sm text-ink/70 mt-1">
                    {formatPriceCAD(t.price)}
                  </p>
                  <p className="text-[10px] text-ink/70 mt-2 leading-snug">
                    {t.features.allowVideo ? 'photo + video' : 'photo only'} ·{' '}
                    {t.features.filters.length >= 6
                      ? 'all filters'
                      : `${t.features.filters.length} filters`}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
        {getTier(tier).features.revealMode && (
          <div>
            <label htmlFor="new-reveal-at" className="block text-[10px] uppercase tracking-widest text-ink/70 mb-2">
              reveal at <span className="text-ink/70 lowercase">(optional · disposable-camera mode)</span>
            </label>
            <input
              id="new-reveal-at"
            type="datetime-local"
              value={revealAt}
              onChange={(e) => setRevealAt(e.target.value)}
              className="w-full bg-transparent border-b border-warm-gray-light focus:border-gold-deep py-2"
            />
            <p className="mt-2 max-w-prose text-[11px] text-ink/70 leading-relaxed">
              Until this time the public gallery shows guests a soft countdown
              instead of the photos — like a roll of film developing overnight.
              You and the couple still see everything via the portal at any time.
            </p>
          </div>
        )}
        {err && (
          <p role="alert" className="text-sm text-red-700">
            {err}
          </p>
        )}
        <button
          disabled={busy}
          className="min-h-11 bg-ink text-cream py-3 text-xs uppercase tracking-widest disabled:opacity-60"
        >
          {busy ? 'creating…' : 'create event'}
        </button>
      </form>

      <ul className="mt-10 divide-y divide-warm-gray-light">
        {events.length === 0 && (
          <li className="py-10 text-center text-ink/70 italic font-serif">
            no events yet
          </li>
        )}
        {events.map((ev) => {
          const t = getTier(ev.tier);
          return (
            <li key={ev.id} className="py-4 flex items-center gap-4">
              <div className="flex-1">
                <p className="font-serif italic text-xl">{ev.couple_names}</p>
                <p className="text-[11px] uppercase tracking-widest text-ink/70">
                  {formatWeddingDate(ev.wedding_date, 'long') ?? ev.wedding_date} · /{ev.slug}
                </p>
              </div>
              {ev.paid_at && (
                <span className="text-[10px] uppercase tracking-widest bg-gold/15 text-gold-deep px-2 py-1 rounded-sm">
                  paid online
                </span>
              )}
              <span className="text-[10px] uppercase tracking-widest border border-warm-gray-light text-ink/70 px-2 py-1 rounded-sm">
                {t.label}
              </span>
              <Link
                href={`/admin/${ev.slug}`}
                aria-label={`open ${ev.couple_names}`}
                className="inline-flex items-center min-h-11 text-[10px] uppercase tracking-widest"
              >
                <span className="border-b border-gold pb-0.5">open</span>
              </Link>
              <button
                type="button"
                onClick={() => handleDelete(ev.id)}
                aria-label={`delete ${ev.couple_names}`}
                className="min-h-11 px-1 text-[10px] uppercase tracking-widest text-ink/70 hover:text-ink"
              >
                delete
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
