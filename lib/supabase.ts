import { createClient, SupabaseClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export const isSupabaseConfigured = Boolean(url && key);

let _client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  if (!_client) {
    _client = createClient(url!, key!, {
      auth: { persistSession: false },
      realtime: { params: { eventsPerSecond: 5 } },
      // always read live data (Next.js would otherwise cache server reads)
      global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }) },
    });
  }
  return _client;
}

export type EventRow = {
  id: string;
  slug: string;
  couple_names: string;
  wedding_date: string;
  welcome_message: string | null;
  tier: string;
  manage_token: string;
  reveal_at: string | null;
  auto_approve: boolean;
  created_at: string;
  // online bookings (admin-only columns)
  stripe_session_id?: string | null;
  customer_email?: string | null;
  amount_paid_cents?: number | null;
  paid_at?: string | null;
  confirmation_sent_at?: string | null;
};

// Columns that are safe to expose to the anon (guest) client. The
// manage_token is the couple's portal credential and MUST NOT be
// selected from the browser — the database also revokes anon SELECT on
// that column (see README), so `select('*')` from anon would error.
// Use this constant for every guest-facing events read.
export const PUBLIC_EVENT_COLUMNS =
  'id, slug, couple_names, wedding_date, welcome_message, tier, reveal_at, auto_approve, created_at';

// A public event read never carries the manage_token; we fill it with an
// empty string so the shape still satisfies EventRow for components that
// only read display fields.
export type PublicEvent = Omit<EventRow, 'manage_token'>;

export function toEventRow(pub: PublicEvent): EventRow {
  return { ...pub, manage_token: '' };
}

/**
 * Fetch a single event by slug using only guest-safe columns. Returns
 * an EventRow with an empty manage_token. Use on every public page.
 */
export async function fetchPublicEventBySlug(
  sb: SupabaseClient,
  slug: string,
): Promise<EventRow | null> {
  // One event by its exact slug via a SECURITY DEFINER function. The anon
  // key has no SELECT on events, so nobody can list the studio's clients
  // and wedding dates; you have to already know the slug (from the QR).
  // retry transient failures (venue Wi-Fi) so a blip doesn't read as
  // "event not found"; a genuine miss returns null straight away
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await sb.rpc('get_public_event', { p_slug: slug }).maybeSingle();
    if (!error) return data ? toEventRow(data as PublicEvent) : null;
    await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
  }
  return null;
}

export type MediaType = 'photo' | 'video' | 'boomerang' | 'voice';

export function labelForMediaType(t: MediaType): string {
  if (t === 'photo') return 'photo';
  if (t === 'boomerang') return 'boomerang';
  if (t === 'voice') return 'voice note';
  return 'film';
}

export type SubmissionRow = {
  id: string;
  event_id: string;
  media_url: string;
  // small JPEG preview for gallery tiles / video posters (null on voice
  // notes and older captures: fall back to media_url)
  thumb_url?: string | null;
  media_type: MediaType;
  filter_name: string;
  guest_name: string | null;
  approved: boolean;
  created_at: string;
};

export type CommentRow = {
  id: string;
  submission_id: string;
  event_id: string;
  guest_name: string | null;
  body: string;
  created_at: string;
};

const MEDIA_PREFIX = url ? `${url.replace(/\/+$/, '')}/storage/v1/object/public/submissions/` : '';

/**
 * True when a submission's media_url points at this project's own
 * submissions bucket, inside that event's folder. Rows are inserted by
 * guests with the anon key, so never render, share or fetch a URL that
 * fails this check. Demo-mode data: URLs are local and always allowed.
 */
export function isTrustedMediaUrl(row: Pick<SubmissionRow, 'media_url' | 'event_id'>): boolean {
  if (row.media_url.startsWith('data:')) return true;
  return !!MEDIA_PREFIX && row.media_url.startsWith(`${MEDIA_PREFIX}${row.event_id}/`);
}

/** What a gallery tile should load: the preview when there's a trusted one. */
export function tileImageUrl(row: Pick<SubmissionRow, 'media_url' | 'thumb_url' | 'event_id'>): string | null {
  const t = row.thumb_url;
  if (t && !!MEDIA_PREFIX && t.startsWith(`${MEDIA_PREFIX}${row.event_id}/`)) return t;
  return null;
}

/** Broadcast channel the server pings after a moderation change. */
export function moderationChannelName(eventId: string): string {
  return `moderation-${eventId}`;
}
