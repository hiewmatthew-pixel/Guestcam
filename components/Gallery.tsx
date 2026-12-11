'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { labelForMediaType, tileImageUrl, type SubmissionRow } from '@/lib/supabase';
import { listFavorites, toggleFavorite } from '@/lib/favorites';
import { shareMedia, type ShareResult } from '@/lib/share';
import {
  canShareFiles,
  currentPlatform,
  downloadFile,
  fileFrom,
  saveMessage,
  saveManyMessage,
  saveManyToPhotos,
  saveOutcome,
  saveToPhotos,
  shareCapture,
  type SaveResult,
} from '@/lib/save-media';
import CommentThread from '@/components/CommentThread';
import { extensionFor } from '@/lib/media';
import { filterLabel } from '@/lib/filters';
import {
  ALL,
  DEFAULT_REFINE,
  SORT_LABELS,
  guestOptions,
  isRefined,
  lookOptions,
  refineItems,
  type Refine,
  type SortKey,
} from '@/lib/gallery-refine';

type Props = {
  items: SubmissionRow[];
  // when omitted, falls back to the first item's event_id (legacy callers)
  eventId?: string;
  coupleNames?: string;
  // when true, the viewer can approve / hide items. Pending items are
  // visible only to these viewers; everyone else's gallery filters them
  // out at the data layer.
  canModerate?: boolean;
  onSetApproved?: (submissionId: string, approved: boolean) => Promise<void> | void;
  // controls per-photo comment thread in the lightbox; defaults true
  // so legacy callers keep their old behaviour.
  showComments?: boolean;
};

type Filter = 'all' | 'photo' | 'video' | 'boomerang' | 'voice' | 'favourites' | 'pending';

const TAB_LABELS: Record<Filter, string> = {
  all: 'all',
  photo: 'photos',
  video: 'films',
  boomerang: 'boomerangs',
  voice: 'voice notes',
  favourites: 'favourites',
  pending: 'pending',
};

const MAX_SELECT = 30;

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), audio[controls], video[controls], [tabindex]:not([tabindex="-1"])';

/** "photo by Aunt May" / "voice note by an anonymous guest" */
function describe(it: SubmissionRow): string {
  return `${labelFor(it.media_type)} by ${it.guest_name ?? 'an anonymous guest'}`;
}

export default function Gallery({
  items,
  eventId,
  coupleNames,
  canModerate = false,
  onSetApproved,
  showComments = true,
}: Props) {
  const ev = eventId ?? items[0]?.event_id ?? '';

  // the open item is tracked by id so realtime updates (approve/hide,
  // new rows) flow into the lightbox; the snapshot keeps it on screen if
  // it drops out of the current tab (e.g. un-favourited on that tab).
  const [openId, setOpenId] = useState<string | null>(null);
  const [openSnapshot, setOpenSnapshot] = useState<SubmissionRow | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [refine, setRefine] = useState<Refine>(DEFAULT_REFINE);
  const [favs, setFavs] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  // downloaded originals, so a second tap (or share after save) is instant
  const fileCache = useRef(new Map<string, File>());
  // "select a few" mode: pick captures, then save them together
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [ready, setReady] = useState<Set<string>>(new Set());
  const [savingMany, setSavingMany] = useState(false);

  useEffect(() => {
    if (ev) setFavs(listFavorites(ev));
  }, [ev]);

  useEffect(
    () => () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  // viewers without moderation power never see unapproved items in any tab
  const visibleItems = useMemo(
    () => (canModerate ? items : items.filter((it) => it.approved)),
    [items, canModerate],
  );

  const counts = useMemo(() => {
    const c = {
      all: 0,
      photo: 0,
      video: 0,
      boomerang: 0,
      voice: 0,
      favourites: 0,
      pending: 0,
    };
    for (const it of visibleItems) {
      // favourites are counted regardless of approval — a moderator who
      // hearts a pending capture shouldn't see the count vanish.
      if (favs.has(it.id)) c.favourites++;
      if (it.approved) {
        c.all++;
        if (it.media_type === 'photo') c.photo++;
        else if (it.media_type === 'video') c.video++;
        else if (it.media_type === 'boomerang') c.boomerang++;
        else if (it.media_type === 'voice') c.voice++;
      } else if (canModerate) {
        c.pending++;
      }
    }
    return c;
  }, [visibleItems, favs, canModerate]);

  const tabbed = useMemo(() => {
    if (filter === 'pending') return visibleItems.filter((it) => !it.approved);
    // Favourites tab shows BOTH approved and pending favourites when the
    // viewer can moderate, otherwise approved-only.
    if (filter === 'favourites') {
      return visibleItems.filter(
        (it) => favs.has(it.id) && (canModerate || it.approved),
      );
    }
    const approved = visibleItems.filter((it) => it.approved);
    if (filter === 'all') return approved;
    return approved.filter((it) => it.media_type === filter);
  }, [visibleItems, filter, favs, canModerate]);

  // sort / guest / film look, applied on top of the tab
  const filtered = useMemo(() => refineItems(tabbed, refine), [tabbed, refine]);
  const guests = useMemo(() => guestOptions(visibleItems), [visibleItems]);
  const looks = useMemo(() => lookOptions(visibleItems), [visibleItems]);

  const openIdx = openId ? filtered.findIndex((it) => it.id === openId) : -1;
  const open: SubmissionRow | null = openId
    ? openIdx >= 0
      ? filtered[openIdx]
      : visibleItems.find((it) => it.id === openId) ?? openSnapshot
    : null;

  const openItem = useCallback((it: SubmissionRow) => {
    setOpenId(it.id);
    setOpenSnapshot(it);
  }, []);

  // phones only open the share sheet straight from a tap, so have the
  // open capture's file ready before the guest taps save / share (voice
  // notes aren't saved to Photos)
  useEffect(() => {
    if (!open || open.media_type === 'voice' || fileCache.current.has(open.id)) return;
    void fileFor(open).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open?.id]);
  const closeLightbox = useCallback(() => {
    setOpenId(null);
    setOpenSnapshot(null);
  }, []);
  const step = useCallback(
    (dir: 1 | -1) => {
      if (openIdx < 0 || filtered.length < 2) return;
      const next = filtered[(openIdx + dir + filtered.length) % filtered.length];
      setOpenId(next.id);
      setOpenSnapshot(next);
    },
    [openIdx, filtered],
  );

  // gallery "save to photos": which capture is saving, and how the last save went
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ id: string; r: SaveResult } | null>(null);

  function flash(msg: string, ms = 1800) {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), ms) as unknown as number;
  }

  // ↓ on a tile: save straight away without opening the capture
  async function onTileSave(it: SubmissionRow) {
    if (saving) return;
    setSaving(it.id);
    if (!fileCache.current.has(it.id)) flash('getting it ready…', 8000);
    let r: SaveResult;
    try {
      r = await saveToPhotos(await fileFor(it));
    } catch {
      r = 'failed';
    }
    setSaving(null);
    const kind = it.media_type === 'photo' ? 'photo' : it.media_type === 'voice' ? 'voice' : 'video';
    const o = saveOutcome(r, kind, currentPlatform());
    flash(`${o.ok ? '✓ ' : ''}${o.title} · ${o.detail}`, 5000);
  }

  // phones only open the share sheet straight from a tap, so each picked
  // capture is fetched as it's picked; save unlocks once all are ready
  function toggleSelect(it: SubmissionRow) {
    setSelected((cur) => {
      if (cur.includes(it.id)) return cur.filter((id) => id !== it.id);
      if (cur.length >= MAX_SELECT) {
        flash(`up to ${MAX_SELECT} at a time`);
        return cur;
      }
      return [...cur, it.id];
    });
    if (!fileCache.current.has(it.id)) {
      void fileFor(it)
        .then(() => setReady((r) => new Set(r).add(it.id)))
        .catch(() => {
          setSelected((cur) => cur.filter((id) => id !== it.id));
          flash('couldn’t load one of those · please pick it again');
        });
    }
  }

  function exitSelect() {
    setSelecting(false);
    setSelected([]);
  }

  async function onSaveSelected() {
    const files = selected.map((id) => fileCache.current.get(id)).filter((f): f is File => !!f);
    if (files.length === 0 || files.length < selected.length || savingMany) return;
    setSavingMany(true);
    let r: SaveResult;
    try {
      r = await saveManyToPhotos(files);
    } catch {
      r = 'failed';
    }
    setSavingMany(false);
    flash(saveManyMessage(r, files.length, currentPlatform()), 5000);
    if (r === 'shared' || r === 'downloaded') exitSelect();
  }

  function onToggleFav(it: SubmissionRow) {
    if (!ev) return;
    const added = toggleFavorite(ev, it.id);
    setFavs((cur) => {
      const next = new Set(cur);
      if (added) next.add(it.id);
      else next.delete(it.id);
      return next;
    });
    flash(added ? 'saved to favourites' : 'removed from favourites');
  }

  async function onModerate(it: SubmissionRow, approve: boolean) {
    if (!onSetApproved) return;
    try {
      await onSetApproved(it.id, approve);
      flash(approve ? 'approved' : 'hidden');
    } catch {
      flash('could not update');
    }
  }

  async function onShare(it: SubmissionRow) {
    const who = it.guest_name ? `by ${it.guest_name}` : '';
    const title = coupleNames ? `${coupleNames} — guest cam ${who}`.trim() : `guest cam ${who}`.trim();
    const r: ShareResult = await shareMedia({
      title,
      text: title,
      url: it.media_url,
    });
    if (r === 'shared') flash('shared');
    else if (r === 'copied') flash('link copied');
    else if (r === 'failed') flash('could not share');
  }

  async function fileFor(it: SubmissionRow): Promise<File> {
    const hit = fileCache.current.get(it.id);
    if (hit) return hit;
    let blob: Blob;
    if (it.media_url.startsWith('data:')) {
      // demo captures live inline; decode them directly (fetching data:
      // URLs is blocked by the page's security policy)
      const [head, b64] = it.media_url.split(',');
      const type = /data:([^;]+)/.exec(head)?.[1] ?? 'application/octet-stream';
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      blob = new Blob([bytes], { type });
    } else {
      const res = await fetch(it.media_url);
      if (!res.ok) throw new Error('fetch failed');
      blob = await res.blob();
    }
    const who = it.guest_name ? `-${it.guest_name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}` : '';
    const file = fileFrom(blob, `glancecam-${it.media_type}${who}-${it.id.slice(0, 6)}.${extensionFor(it)}`);
    fileCache.current.set(it.id, file);
    return file;
  }

  // Save into the phone's photos (iPhone: share sheet → Save Image/Video;
  // Android: download, which Gallery / Photos picks up).
  async function onDownload(it: SubmissionRow) {
    if (saving) return;
    setSaving(it.id);
    let r: SaveResult;
    try {
      r = await saveToPhotos(await fileFor(it));
    } catch {
      // never bounce the guest to a new tab: say so and let them retry
      r = 'failed';
    }
    setSaving(null);
    setSaved({ id: it.id, r });
  }

  // iPhone: keep a copy in the Files app instead of Photos
  async function onSaveFile(it: SubmissionRow) {
    try {
      const r = downloadFile(await fileFor(it));
      flash(r === 'downloaded' ? 'saved to Files › Downloads' : 'that didn’t work · please try again');
    } catch {
      flash('that didn’t work · please try again');
    }
  }

  // Share the actual photo/video to Messages, WhatsApp, Mail…; falls back
  // to sharing the link where files can't be shared.
  async function onShareFile(it: SubmissionRow) {
    if (!canShareFiles()) return onShare(it);
    try {
      const who = it.guest_name ? ` by ${it.guest_name}` : '';
      const r = await shareCapture(await fileFor(it), {
        title: coupleNames ? `${coupleNames} · guest cam${who}` : `guest cam${who}`,
      });
      if (r === 'unsupported') return onShare(it);
      const msg = saveMessage(r, it.media_type === 'photo' ? 'photo' : 'video');
      if (msg) flash(msg);
    } catch {
      return onShare(it);
    }
  }

  // --- empty state ----------------------------------------------------
  if (items.length === 0) {
    return (
      <div className="py-24 text-center">
        <p className="font-serif italic text-2xl text-ink/70">no moments yet</p>
        <p className="mt-2 text-sm text-ink/70">
          the gallery fills as guests capture the night
        </p>
      </div>
    );
  }

  return (
    <>
      {/* Tabs */}
      <div className="sticky top-0 sticky-safe-top z-30 bg-cream/90 backdrop-blur supports-[backdrop-filter]:bg-cream/75 border-b border-ink/10">
        <div
          role="group"
          aria-label="show"
          className="px-3 py-1 flex gap-1 overflow-x-auto no-scrollbar"
        >
          {(Object.keys(TAB_LABELS) as Filter[])
            .filter((f) => f !== 'pending' || canModerate)
            .map((f) => {
              const active = filter === f;
              const n = counts[f];
              const isFavTab = f === 'favourites';
              const isPendingTab = f === 'pending';
              return (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  aria-pressed={active}
                  className={[
                    'shrink-0 min-h-11 px-3 py-1.5 rounded-full text-[10px] uppercase tracking-widest transition-colors',
                    active
                      ? isPendingTab
                        ? 'bg-gold text-ink'
                        : 'bg-ink text-cream'
                      : isPendingTab && n > 0
                        ? 'bg-gold/10 text-ink border border-gold'
                        : 'bg-transparent text-ink/70 hover:text-ink',
                  ].join(' ')}
                >
                  {isFavTab && <span aria-hidden className="mr-1">♥</span>}
                  {isPendingTab && <span aria-hidden className="mr-1">⚑</span>}
                  {TAB_LABELS[f]}
                  <span
                    className={
                      active
                        ? isPendingTab
                          ? 'ml-1.5 text-ink/75'
                          : 'ml-1.5 text-cream/75'
                        : 'ml-1.5 text-ink/70'
                    }
                  >
                    {n}
                  </span>
                </button>
              );
            })}
        </div>
      </div>
      <RefineBar
        refine={refine}
        onChange={setRefine}
        guests={guests}
        looks={looks}
        shown={filtered.length}
        total={tabbed.length}
        trailing={
          filtered.length > 0 && (
            <button
              type="button"
              onClick={() => (selecting ? exitSelect() : setSelecting(true))}
              aria-pressed={selecting}
              className="min-h-11 flex items-center"
            >
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[10px] uppercase tracking-widest leading-none transition-colors ${
                  selecting ? 'bg-ink border-ink text-cream' : 'border-ink/25 text-ink/80 hover:text-ink'
                }`}
              >
                <span aria-hidden>{selecting ? '×' : '✓'}</span>
                {selecting ? 'cancel' : 'select'}
              </span>
            </button>
          )
        }
      />
      {selecting && (
        <p className="px-3 pt-2 text-[11px] text-ink/70">tap the captures you’d like to save</p>
      )}

      {/* Empty state for the active filter */}
      {tabbed.length > 0 && filtered.length === 0 ? (
        <div className="py-24 text-center">
          <p className="font-serif italic text-2xl text-ink/70">nothing matches these filters</p>
          <button
            type="button"
            onClick={() => setRefine(DEFAULT_REFINE)}
            className="mt-4 min-h-11 text-[10px] uppercase tracking-widest"
          >
            <span className="border-b border-gold pb-0.5">clear filters</span>
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-24 text-center">
          <p className="font-serif italic text-2xl text-ink/70">
            {filter === 'favourites' ? 'no favourites yet' : `no ${TAB_LABELS[filter]} yet`}
          </p>
          <p className="mt-2 text-sm text-ink/70">
            {filter === 'favourites'
              ? 'tap the heart on any capture to save it here'
              : 'check back as the night unfolds'}
          </p>
        </div>
      ) : (
        <div className={`columns-2 sm:columns-3 md:columns-4 xl:columns-5 2xl:columns-6 gap-3 px-3 pt-3 max-w-[2200px] mx-auto ${selecting ? 'pb-44' : ''}`}>
          {filtered.map((it) => (
            <Tile
              key={it.id}
              item={it}
              onOpen={() => (selecting ? toggleSelect(it) : openItem(it))}
              favourited={favs.has(it.id)}
              onFavourite={() => onToggleFav(it)}
              onShare={() => onShare(it)}
              onSave={() => onTileSave(it)}
              saving={saving === it.id}
              selecting={selecting}
              selected={selected.includes(it.id)}
              canModerate={canModerate}
              onApprove={() => onModerate(it, true)}
              onHide={() => onModerate(it, false)}
            />
          ))}
        </div>
      )}

      {open && (
        <Lightbox
          item={open}
          index={openIdx}
          total={filtered.length}
          onClose={closeLightbox}
          onStep={step}
          favourited={favs.has(open.id)}
          onFavourite={() => onToggleFav(open)}
          onShare={() => onShareFile(open)}
          onShareLink={() => onShare(open)}
          onDownload={() => onDownload(open)}
          onSaveFile={() => onSaveFile(open)}
          saving={saving === open.id}
          saveResult={saved?.id === open.id ? saved.r : null}
          onDismissSave={() => setSaved(null)}
          eventId={ev}
          showComments={showComments}
        />
      )}

      {selecting && (
        <SelectBar
          count={selected.length}
          readyCount={selected.filter((id) => ready.has(id) || fileCache.current.has(id)).length}
          saving={savingMany}
          canSelectAll={filtered.length > selected.length && selected.length < MAX_SELECT}
          onSelectAll={() =>
            filtered
              .filter((it) => !selected.includes(it.id))
              .slice(0, MAX_SELECT - selected.length)
              .forEach(toggleSelect)
          }
          onSave={onSaveSelected}
          onCancel={exitSelect}
        />
      )}

      {/* Toast — a polite live region that stays mounted so screen
          readers announce each message */}
      <div
        role="status"
        aria-live="polite"
        className={`fixed ${selecting ? 'bottom-[calc(9rem+env(safe-area-inset-bottom,0px))]' : 'bottom-[calc(1.5rem+env(safe-area-inset-bottom,0px))]'} inset-x-0 z-[60] flex justify-center px-4 pointer-events-none`}
      >
        {toast && (
          <div className="max-w-md text-center bg-ink text-cream text-[10px] uppercase tracking-widest leading-relaxed px-4 py-2 rounded-2xl shadow-lg">
            {toast}
          </div>
        )}
      </div>
    </>
  );
}

// --- Sort / filter bar ------------------------------------------------------

const selectClass =
  'min-h-11 w-full sm:w-auto sm:max-w-[11rem] rounded-sm border border-ink/15 bg-cream px-2 text-base text-ink focus:border-gold-deep';

function RefineBar({
  refine,
  onChange,
  guests,
  looks,
  shown,
  total,
  trailing,
}: {
  trailing?: React.ReactNode;
  refine: Refine;
  onChange: (r: Refine) => void;
  guests: { key: string; label: string; count: number }[];
  looks: { key: string; label: string; count: number }[];
  shown: number;
  total: number;
}) {
  const set = (patch: Partial<Refine>) => onChange({ ...refine, ...patch });
  const showGuests = guests.length > 1;
  const showLooks = looks.length > 1;
  // phones: tucked behind a toggle so the controls don't eat the screen
  const [open, setOpen] = useState(false);
  const active = (refine.sort !== 'newest' ? 1 : 0) + (refine.guest !== ALL ? 1 : 0) + (refine.look !== ALL ? 1 : 0);
  return (
    <div className="px-3 pt-2 border-b border-ink/10 grid grid-cols-[1fr_auto] items-start gap-x-3">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="gallery-refine"
        className="sm:hidden justify-self-start col-start-1 row-start-1 min-h-11 text-[10px] uppercase tracking-widest text-ink/80"
      >
        <span className="border-b border-gold pb-0.5">
          sort &amp; filter{active ? ` · ${active} on` : ''}
        </span>
        <span aria-hidden className="ml-1">{open ? '▴' : '▾'}</span>
      </button>
      <div
        id="gallery-refine"
        className={`${open ? 'grid' : 'hidden'} grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 pb-2 col-span-2 sm:col-span-1 sm:col-start-1 sm:row-start-1 sm:flex sm:flex-wrap sm:gap-x-4`}
      >
      <label className="contents sm:flex sm:items-center sm:gap-2 text-[10px] uppercase tracking-widest text-ink/70">
        sort
        <select
          value={refine.sort}
          onChange={(e) => set({ sort: e.target.value as SortKey })}
          className={selectClass}
        >
          {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => (
            <option key={k} value={k}>
              {SORT_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      {showGuests && (
        <label className="contents sm:flex sm:items-center sm:gap-2 text-[10px] uppercase tracking-widest text-ink/70">
          guest
          <select value={refine.guest} onChange={(e) => set({ guest: e.target.value })} className={selectClass}>
            <option value={ALL}>everyone</option>
            {guests.map((g) => (
              <option key={g.key} value={g.key}>
                {g.label} ({g.count})
              </option>
            ))}
          </select>
        </label>
      )}
      {showLooks && (
        <label className="contents sm:flex sm:items-center sm:gap-2 text-[10px] uppercase tracking-widest text-ink/70">
          film look
          <select value={refine.look} onChange={(e) => set({ look: e.target.value })} className={selectClass}>
            <option value={ALL}>all looks</option>
            {looks.map((l) => (
              <option key={l.key} value={l.key}>
                {l.label} ({l.count})
              </option>
            ))}
          </select>
        </label>
      )}
      {isRefined(refine) && (
        <div className="col-span-2 flex items-center gap-4">
          <span role="status" className="text-[11px] text-ink/70">
            showing {shown} of {total}
          </span>
          <button
            type="button"
            onClick={() => onChange(DEFAULT_REFINE)}
            className="min-h-11 text-[10px] uppercase tracking-widest text-ink/70 hover:text-ink"
          >
            <span className="border-b border-ink/40 pb-0.5">clear</span>
          </button>
        </div>
      )}
      </div>
      {trailing && <div className="col-start-2 row-start-1 flex items-center min-h-11">{trailing}</div>}
    </div>
  );
}

// --- Lightbox -------------------------------------------------------------

function Lightbox({
  item,
  index,
  total,
  onClose,
  onStep,
  favourited,
  onFavourite,
  onShare,
  onShareLink,
  onDownload,
  onSaveFile,
  saving,
  saveResult,
  onDismissSave,
  eventId,
  showComments,
}: {
  item: SubmissionRow;
  index: number;
  total: number;
  onClose: () => void;
  onStep: (dir: 1 | -1) => void;
  favourited: boolean;
  onFavourite: () => void;
  onShare: () => void;
  onShareLink: () => void;
  onDownload: () => void;
  onSaveFile: () => void;
  saving: boolean;
  saveResult: SaveResult | null;
  onDismissSave: () => void;
  eventId: string;
  showComments: boolean;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const canStep = index >= 0 && total > 1;
  const filter = filterLabel(item.filter_name);

  // focus moves in on open and back to the opener on close; page scroll
  // is locked behind the dialog
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
      if (opener && opener.isConnected) opener.focus();
    };
  }, []);

  // keyboard: Escape closes, ←/→ step, Tab is trapped inside the dialog
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (!typing && canStep && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        onStep(e.key === 'ArrowRight' ? 1 : -1);
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const root = dialogRef.current;
        const nodes = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
          (n) => n.getClientRects().length > 0,
        );
        if (nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || !root.contains(active))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (active === last || !root.contains(active))) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, onStep, canStep]);

  function onTouchStart(e: React.TouchEvent) {
    if (e.touches.length !== 1) return;
    touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }
  function onTouchEnd(e: React.TouchEvent) {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start || !canStep) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    // a deliberate horizontal swipe, not a vertical scroll
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      onStep(dx < 0 ? 1 : -1);
    }
  }

  const desc = describe(item);
  const mediaClass = 'mx-auto max-w-full w-auto h-auto max-h-[calc(100dvh-170px)]';
  const roundBtn =
    'fixed z-[55] w-11 h-11 rounded-full bg-ink/70 border border-cream/20 text-cream text-xl leading-none grid place-items-center';

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-50 bg-ink/95 overflow-y-auto overscroll-contain"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="lightbox-title"
    >
      {/* always-visible close, clear of the notch */}
      <button
        ref={closeRef}
        type="button"
        onClick={onClose}
        aria-label="close"
        style={{ top: 'calc(0.75rem + env(safe-area-inset-top, 0px))' }}
        className={`${roundBtn} right-3`}
      >
        <span aria-hidden>×</span>
      </button>

      {canStep && (
        <>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onStep(-1);
            }}
            aria-label="previous capture"
            className={`${roundBtn} left-2 top-1/2 -translate-y-1/2`}
          >
            <span aria-hidden>‹</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onStep(1);
            }}
            aria-label="next capture"
            className={`${roundBtn} right-2 top-1/2 -translate-y-1/2`}
          >
            <span aria-hidden>›</span>
          </button>
        </>
      )}

      <div className="min-h-full grid place-items-center px-4 [@media(orientation:landscape)_and_(max-height:500px)]:px-16 pt-16 pb-safe-4">
        <div
          className={[
            'max-w-5xl w-full grid grid-cols-[minmax(0,1fr)] gap-6 md:gap-8 items-start',
            showComments && eventId ? 'md:grid-cols-[minmax(0,1fr)_320px]' : '',
          ].join(' ')}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="min-w-0" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
            {item.media_type === 'photo' ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={item.id}
                src={item.media_url}
                alt={desc}
                className={`${mediaClass} object-contain`}
              />
            ) : item.media_type === 'boomerang' ? (
              <video
                key={item.id}
                src={item.media_url}
                poster={tileImageUrl(item) ?? undefined}
                aria-label={desc}
                className={mediaClass}
                autoPlay
                playsInline
                loop
                muted
              />
            ) : item.media_type === 'voice' ? (
              <div className="bg-warm-gray-light/20 border border-cream/15 rounded-sm p-8 text-center">
                <div
                  aria-hidden
                  className="w-20 h-20 mx-auto rounded-full bg-gold/90 grid place-items-center"
                >
                  <span className="text-ink text-3xl leading-none">♪</span>
                </div>
                <p className="mt-5 font-serif italic text-4xl text-cream">
                  {item.guest_name ?? 'anonymous'}
                </p>
                <p className="mt-2 text-[10px] uppercase tracking-[0.35em] text-cream/65">
                  a voice note
                </p>
                <audio
                  key={item.id}
                  src={item.media_url}
                  controls
                  autoPlay
                  aria-label={desc}
                  className="mt-8 w-full"
                />
              </div>
            ) : (
              <video
                key={item.id}
                src={item.media_url}
                poster={tileImageUrl(item) ?? undefined}
                aria-label={desc}
                className={mediaClass}
                controls
                autoPlay
                playsInline
              />
            )}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <div className="min-w-0 text-cream/80 text-xs tracking-widest uppercase">
                <span
                  id="lightbox-title"
                  className="font-serif italic normal-case tracking-normal text-base text-cream"
                >
                  {item.guest_name ?? 'anonymous'}
                </span>
                {filter && <span className="text-cream/65"> · {filter}</span>}
                <span className="text-cream/65"> · {labelFor(item.media_type)}</span>
                {canStep && (
                  <span className="text-cream/65">
                    {' '}
                    · {index + 1} / {total}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <ActionButton
                  onClick={onFavourite}
                  active={favourited}
                  pressed={favourited}
                  label="favourite"
                  glyph={favourited ? '♥' : '♡'}
                />
                <ActionButton onClick={onShare} label="share" glyph="↗" />
              </div>
            </div>
            <SaveBar
              kind={item.media_type === 'photo' ? 'photo' : item.media_type === 'voice' ? 'voice' : 'video'}
              saving={saving}
              result={saveResult}
              onSave={onDownload}
              onShare={onShare}
              onShareLink={onShareLink}
              onSaveFile={onSaveFile}
              onDismiss={onDismissSave}
            />
          </div>
          {eventId && showComments && (
            <aside className="bg-cream/5 border border-cream/10 rounded-sm p-4 md:max-h-[80vh] md:overflow-y-auto">
              <CommentThread eventId={eventId} submissionId={item.id} />
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}

// --- Tiles ----------------------------------------------------------------

function Tile({
  item,
  onOpen,
  favourited,
  onFavourite,
  onShare,
  onSave,
  saving = false,
  selecting = false,
  selected = false,
  canModerate = false,
  onApprove,
  onHide,
}: {
  item: SubmissionRow;
  onOpen: () => void;
  favourited: boolean;
  onFavourite: () => void;
  onShare: () => void;
  onSave: () => void;
  saving?: boolean;
  selecting?: boolean;
  selected?: boolean;
  canModerate?: boolean;
  onApprove?: () => void;
  onHide?: () => void;
}) {
  const isPending = !item.approved;
  return (
    <div
      className={`mb-3 group relative overflow-hidden rounded-sm bg-warm-gray-light/40 break-inside-avoid ${
        selected ? 'ring-4 ring-gold' : ''
      }`}
    >
      {/* the button is named by its content: "open <type> by <guest>"
          (or "select …" while picking several) */}
      <button
        type="button"
        onClick={onOpen}
        aria-pressed={selecting ? selected : undefined}
        className="block w-full text-left"
      >
        <div className="relative">
          {item.media_type === 'photo' ? (
            // decorative here — the button's text already names the capture
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={tileImageUrl(item) ?? item.media_url}
              alt=""
              className="block w-full h-auto"
              loading="lazy"
              decoding="async"
            />
          ) : item.media_type === 'boomerang' || item.media_type === 'video' ? (
            <TileVideo
              src={item.media_url}
              poster={tileImageUrl(item)}
              loopInView={item.media_type === 'boomerang'}
            />
          ) : (
            <div className="aspect-[3/2] bg-gradient-to-br from-warm-gray-light to-warm-gray-light/60 grid place-items-center px-4 py-6">
              <div className="text-center" aria-hidden>
                <div className="w-14 h-14 mx-auto rounded-full bg-gold/90 grid place-items-center">
                  <span className="text-ink text-2xl leading-none">♪</span>
                </div>
                <p className="mt-3 font-serif italic text-xl text-ink leading-snug">
                  {item.guest_name ?? 'anonymous'}
                </p>
                <p className="mt-1 text-[10px] uppercase tracking-widest text-ink/70">
                  voice note
                </p>
              </div>
            </div>
          )}
          {/* media-type tag (skip on voice — the tile is already self-identifying) */}
          {item.media_type !== 'photo' && item.media_type !== 'voice' && (
            <span
              aria-hidden
              className="absolute top-2 left-2 text-[10px] uppercase tracking-widest text-cream bg-ink/75 px-1.5 py-0.5 rounded-sm"
            >
              {labelFor(item.media_type)}
            </span>
          )}
          {selecting && (
            <span
              aria-hidden
              className={`absolute top-2 right-2 w-7 h-7 grid place-items-center rounded-full border-2 text-sm ${
                selected ? 'bg-gold border-gold text-ink' : 'bg-ink/30 border-cream text-transparent'
              }`}
            >
              ✓
            </span>
          )}
          {isPending && !selecting && (
            <span className="absolute top-2 right-2 text-[10px] uppercase tracking-widest text-ink bg-gold px-1.5 py-0.5 rounded-sm">
              pending
            </span>
          )}
        </div>

        {/* attribution bar (always visible — that was the request) */}
        <div className="flex items-center justify-between px-2 py-2 gap-2">
          <span className="text-[11px] tracking-wider text-ink/75 truncate">
            <span className="sr-only">
              {selecting ? 'select' : 'open'} {labelFor(item.media_type)} by{' '}
            </span>
            <span aria-hidden className="text-ink/70">
              —{' '}
            </span>
            {item.guest_name ?? 'anonymous'}
          </span>
        </div>
      </button>

      {/* tile actions — 44px hit areas around 32px visual chips */}
      {!selecting && (
      <div className="absolute bottom-7 right-0.5 flex">
        {canModerate && isPending && onApprove && (
          <TileIcon onClick={onApprove} label={`approve ${describe(item)}`} glyph="✓" active />
        )}
        {canModerate && !isPending && onHide && (
          <TileIcon onClick={onHide} label={`hide ${describe(item)}`} glyph="⤫" />
        )}
        <TileIcon
          onClick={onFavourite}
          active={favourited}
          pressed={favourited}
          label={`favourite ${describe(item)}`}
          glyph={favourited ? '♥' : '♡'}
        />
        <TileIcon onClick={onShare} label={`share ${describe(item)}`} glyph="↗" />
        <TileIcon
          onClick={onSave}
          label={`save ${describe(item)} to your ${item.media_type === 'voice' ? 'phone' : 'photos'}`}
          glyph={saving ? '…' : '↓'}
        />
      </div>
      )}
    </div>
  );
}

// Bottom bar while picking several captures to save together.
function SelectBar({
  count,
  readyCount,
  saving,
  canSelectAll,
  onSelectAll,
  onSave,
  onCancel,
}: {
  count: number;
  readyCount: number;
  saving: boolean;
  canSelectAll: boolean;
  onSelectAll: () => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const [platform, setPlatform] = useState<'ios' | 'android' | 'other'>('other');
  useEffect(() => setPlatform(currentPlatform()), []);
  const preparing = readyCount < count;
  const label =
    count === 0
      ? 'pick some to save'
      : saving
        ? 'saving…'
        : preparing
          ? `getting ready… ${readyCount}/${count}`
          : `save ${count} to ${platform === 'other' ? 'device' : 'photos'}`;
  return (
    <div
      role="region"
      aria-label="save selected"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-cream/10 bg-ink text-cream px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_20px_rgba(0,0,0,0.15)]"
    >
      <div className="mx-auto max-w-xl">
        <div className="flex items-center justify-between gap-3 text-[10px] uppercase tracking-widest">
          <span role="status" aria-live="polite" className="text-cream/80">
            {count} selected
          </span>
          <div className="flex items-center gap-1">
            {canSelectAll && (
              <button type="button" onClick={onSelectAll} className="min-h-11 px-2 uppercase tracking-widest text-cream/80 hover:text-cream">
                select all
              </button>
            )}
            <button type="button" onClick={onCancel} className="min-h-11 px-2 uppercase tracking-widest text-cream/80 hover:text-cream">
              cancel
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={onSave}
          disabled={count === 0 || preparing || saving}
          className="mt-1 w-full min-h-12 flex items-center justify-center gap-2 rounded-full bg-gold text-ink text-xs uppercase tracking-widest font-medium px-6 py-3 disabled:opacity-60"
        >
          <span aria-hidden className="text-base leading-none">
            ↓
          </span>
          <span>{label}</span>
        </button>
        {platform === 'ios' && count > 1 && !preparing && (
          <p className="mt-2 text-center text-[11px] text-cream/65">then tap “Save {count} Images” (or Items)</p>
        )}
        {platform === 'android' && count > 1 && (
          <p className="mt-2 text-center text-[11px] text-cream/65">
            if Chrome asks, allow multiple downloads · they go to Gallery’s “Download” album
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Boomerang / film tile. Only metadata is fetched up front; boomerangs
 * loop (muted) while at least half on screen and pause when scrolled
 * away; films preview on hover. Saves a lot of bandwidth on a long
 * gallery over venue wifi.
 */
// With a poster preview, a tile downloads nothing until it plays: films
// only on hover (desktop), boomerangs only while on screen. Without one
// (older captures) it falls back to fetching the first frame itself.
function TileVideo({ src, poster, loopInView }: { src: string; poster: string | null; loopInView: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const v = ref.current;
    if (!v || typeof IntersectionObserver === 'undefined') return;
    const reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && loopInView && !reduceMotion) {
          v.play().catch(() => {});
        } else {
          v.pause();
        }
      },
      { threshold: 0.5 },
    );
    io.observe(v);
    return () => io.disconnect();
  }, [loopInView]);

  // a tiny media-fragment offset makes iOS paint the first frame with
  // preload="metadata" (http(s) only — not data:/blob: URLs)
  const withFrame = !poster && /^https?:/i.test(src) && !src.includes('#') ? `${src}#t=0.001` : src;

  return (
    <video
      ref={ref}
      src={withFrame}
      poster={poster ?? undefined}
      className="block w-full h-auto"
      muted
      playsInline
      loop
      preload={poster ? 'none' : 'metadata'}
      aria-hidden
      tabIndex={-1}
      onMouseEnter={loopInView ? undefined : (e) => e.currentTarget.play().catch(() => {})}
      onMouseLeave={loopInView ? undefined : (e) => e.currentTarget.pause()}
    />
  );
}

function TileIcon({
  onClick,
  active,
  pressed,
  label,
  glyph,
}: {
  onClick: () => void;
  active?: boolean;
  pressed?: boolean;
  label: string;
  glyph: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        onClick();
      }}
      className="w-11 h-11 grid place-items-center rounded-full"
    >
      <span
        aria-hidden
        className={[
          'w-8 h-8 grid place-items-center rounded-full border text-base transition-colors',
          active
            ? 'bg-gold text-ink border-gold'
            : 'bg-cream/90 text-ink border-ink/15 hover:bg-cream',
        ].join(' ')}
      >
        {glyph}
      </span>
    </button>
  );
}

// The main way to keep a capture: one tap puts it in the phone's photos
// (iPhone: share sheet → Save Image/Video; Android: Gallery's Download
// album). Once it's done, says where it went, then offers the rest.
function SaveBar({
  kind,
  saving,
  result,
  onSave,
  onShare,
  onShareLink,
  onSaveFile,
  onDismiss,
}: {
  kind: 'photo' | 'video' | 'voice';
  saving: boolean;
  result: SaveResult | null;
  onSave: () => void;
  onShare: () => void;
  onShareLink: () => void;
  onSaveFile: () => void;
  onDismiss: () => void;
}) {
  const [platform, setPlatform] = useState<'ios' | 'android' | 'other'>('other');
  const [shareFiles, setShareFiles] = useState(false);
  useEffect(() => {
    setPlatform(currentPlatform());
    setShareFiles(canShareFiles());
  }, []);
  const where = kind === 'voice' ? 'phone' : platform === 'other' ? 'device' : 'photos';
  const hint =
    kind === 'voice'
      ? ''
      : platform === 'ios'
        ? `tap save, then ${kind === 'photo' ? '“Save Image”' : '“Save Video”'} · it goes straight to Photos`
        : platform === 'android'
          ? 'saves to your Gallery (“Download” album) and Google Photos'
          : '';
  const out = result ? saveOutcome(result, kind, platform) : null;
  return (
    <div className="mt-4">
      <button
        type="button"
        onClick={onSave}
        disabled={saving}
        aria-describedby={hint ? 'save-hint' : undefined}
        className="w-full min-h-12 flex items-center justify-center gap-2 rounded-full bg-gold text-ink text-xs uppercase tracking-widest font-medium px-6 py-3 transition-opacity hover:opacity-90 disabled:opacity-70"
      >
        <span aria-hidden className="text-base leading-none">
          ↓
        </span>
        <span>{saving ? 'saving…' : `save to ${where}`}</span>
      </button>
      {hint && !out && (
        <p id="save-hint" className="mt-2 text-center text-[11px] text-cream/65">
          {hint}
        </p>
      )}
      <div role="status" aria-live="polite">
        {out && (
          <div className="mt-3 rounded-sm border border-cream/15 bg-cream/5 p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className={`text-sm ${out.ok ? 'text-gold' : 'text-cream'}`}>
                  {out.ok && <span aria-hidden>✓ </span>}
                  {out.title}
                </p>
                <p className="mt-1 text-xs text-cream/75">{out.detail}</p>
              </div>
              <button
                type="button"
                onClick={onDismiss}
                className="-mr-2 -mt-2 min-h-11 min-w-11 grid place-items-center text-cream/65 hover:text-cream"
              >
                <span aria-hidden>×</span>
                <span className="sr-only">close save options</span>
              </button>
            </div>
            <p className="mt-3 text-[10px] uppercase tracking-[0.3em] text-cream/55">more options</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {shareFiles && kind !== 'voice' && (
                <ActionButton onClick={onShare} label="send to Messages, WhatsApp, Mail…" glyph="↗" />
              )}
              <ActionButton onClick={onShareLink} label="share link" glyph="⧉" />
              {platform === 'ios' && <ActionButton onClick={onSaveFile} label="save to Files" glyph="▤" />}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function ActionButton({
  onClick,
  active,
  pressed,
  label,
  glyph,
}: {
  onClick: () => void;
  active?: boolean;
  pressed?: boolean;
  label: string;
  glyph: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={[
        'min-h-11 flex items-center gap-1.5 text-[10px] uppercase tracking-widest px-4 py-1.5 rounded-full border transition-colors',
        active
          ? 'bg-gold text-ink border-gold'
          : 'bg-transparent text-cream/85 border-cream/25 hover:text-cream',
      ].join(' ')}
    >
      <span aria-hidden className="text-sm leading-none">
        {glyph}
      </span>
      <span>{label}</span>
    </button>
  );
}

const labelFor = labelForMediaType;
