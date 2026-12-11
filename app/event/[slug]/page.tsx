'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import Logo from '@/components/Logo';
import FilteredCamera, { type BoomerangState, type CaptureMode } from '@/components/FilteredCamera';
import FilterSelector from '@/components/FilterSelector';
import CaptureButton from '@/components/CaptureButton';
import StickerEditor, { type PlacedSticker } from '@/components/StickerEditor';
import CoupleOverlay from '@/components/CoupleOverlay';
import VoiceRecorder from '@/components/VoiceRecorder';
import { FILTERS, FilterId } from '@/lib/filters';
import { extForBlob } from '@/lib/media';
import UploadQueueStatus from '@/components/UploadQueueStatus';
import { enqueueCapture } from '@/lib/upload-queue';
import { readStoredGuestName, storeGuestName } from '@/lib/comments';
import { addSubmission, getEventBySlug } from '@/lib/demo-store';
import { DEMO_EVENT_ID, makeDemoEvent } from '@/lib/demo-store';
import {
  fetchPublicEventBySlug,
  getSupabase,
  isSupabaseConfigured,
  type EventRow,
} from '@/lib/supabase';
import { getTier } from '@/lib/tiers';
import { formatWeddingDate } from '@/lib/dates';
import { cleanString, LIMITS } from '@/lib/validate';
import { compositePhoto } from '@/lib/composite';
import { BOOMERANG_SECONDS, type BoomerangSeconds } from '@/lib/boomerang';
import { ASPECTS, DEFAULT_ASPECT, aspectLabel, type AspectKey } from '@/lib/aspect';
import { canShareFiles, fileFrom, isIOS, saveMessage, saveToPhotos, shareCapture, type SaveResult } from '@/lib/save-media';
import { FRAMES, getFrame, composeFrame, type FrameId } from '@/lib/frames';

type Stage = 'welcome' | 'capture' | 'review';
// page-level capture mode adds 'booth' on top of the camera's modes
type PageMode = CaptureMode | 'booth';

export default function EventCapturePage() {
  const params = useParams<{ slug: string }>();
  const router = useRouter();
  const slug = params?.slug ?? '';

  const [event, setEvent] = useState<EventRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [stage, setStage] = useState<Stage>('welcome');
  const [guestName, setGuestName] = useState('');
  const [filter, setFilter] = useState<FilterId>('portra-400');
  const [filterStrength, setFilterStrength] = useState<number>(1);
  const [facing, setFacing] = useState<'user' | 'environment'>('environment');
  const [mode, setMode] = useState<PageMode>('photo');
  const [recording, setRecording] = useState(false);
  // photobooth
  const [boothLayout, setBoothLayout] = useState<FrameId>('strip');
  const [boothTimer, setBoothTimer] = useState(3); // countdown seconds per shot
  const [boothRunning, setBoothRunning] = useState(false);
  const [boothCountdown, setBoothCountdown] = useState<number | null>(null);
  const [boothShotIndex, setBoothShotIndex] = useState(0); // 0-based, done shots
  const [boothFlash, setBoothFlash] = useState(false);
  // the pending capture is a booth collage (already branded with names)
  const [pendingIsCollage, setPendingIsCollage] = useState(false);
  // camera only understands photo/video/boomerang; booth captures stills
  const cameraMode: CaptureMode = mode === 'booth' ? 'photo' : mode;
  const [pendingBlob, setPendingBlob] = useState<Blob | null>(null);
  const [pendingType, setPendingType] = useState<'photo' | 'video' | 'boomerang'>('photo');
  const [pendingUrl, setPendingUrl] = useState<string | null>(null);
  const [stickers, setStickers] = useState<PlacedSticker[]>([]);
  const [submitting, setSubmitting] = useState(false);
  // inline error on the review screen (replaces browser alert() popups)
  const [sendError, setSendError] = useState<string | null>(null);
  // shown once if the mic is blocked when recording video
  const [micNotice, setMicNotice] = useState(false);
  const [submittedOk, setSubmittedOk] = useState(false);
  const [savingLocal, setSavingLocal] = useState(false);
  // boomerang: burst length and live progress (capturing / developing)
  const [boomerangSeconds, setBoomerangSeconds] = useState<BoomerangSeconds>(2);
  const [boomerang, setBoomerang] = useState<BoomerangState | null>(null);
  // photo / video shape; remembered on this phone
  const [aspect, setAspect] = useState<AspectKey>(DEFAULT_ASPECT);
  const [framePortrait, setFramePortrait] = useState(true);
  useEffect(() => {
    try {
      const saved = localStorage.getItem('ggc:aspect') as AspectKey | null;
      if (saved && (ASPECTS as readonly string[]).includes(saved)) setAspect(saved);
    } catch {
      /* private mode */
    }
  }, []);
  const [aspectOpen, setAspectOpen] = useState(false);
  // advanced shutter options, remembered on this phone
  const [advOpen, setAdvOpen] = useState(false);
  const [tapToShoot, setTapToShoot] = useState(false);
  const [selfTimer, setSelfTimer] = useState<0 | 3 | 10>(0);
  const [timerCount, setTimerCount] = useState<number | null>(null);
  const timerRef = useRef<number | null>(null);
  useEffect(() => {
    try {
      setTapToShoot(localStorage.getItem('ggc:tap-to-shoot') === '1');
      const t = Number(localStorage.getItem('ggc:self-timer'));
      if (t === 3 || t === 10) setSelfTimer(t);
    } catch {
      /* private mode */
    }
  }, []);
  function saveOption(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* private mode */
    }
  }
  function cancelTimer() {
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = null;
    setTimerCount(null);
  }
  useEffect(() => cancelTimer, []);
  useEffect(() => {
    if (!aspectOpen && !advOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && (setAspectOpen(false), setAdvOpen(false));
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [aspectOpen, advOpen]);
  function chooseAspect(next: AspectKey) {
    setAspect(next);
    setAspectOpen(false);
    try {
      localStorage.setItem('ggc:aspect', next);
    } catch {
      /* private mode */
    }
  }
  // save / share on the review screen
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [canShare, setCanShare] = useState(false);
  const preparedRef = useRef<{ key: string; file: File } | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voiceSent, setVoiceSent] = useState(false);
  const [demo, setDemo] = useState<boolean>(false);
  const [inIframe, setInIframe] = useState(false);

  useEffect(() => {
    try {
      setInIframe(window.self !== window.top);
    } catch {
      setInIframe(true);
    }
  }, []);

  // remember the guest's name across camera reloads / revisits
  useEffect(() => {
    const saved = readStoredGuestName();
    if (saved) setGuestName(saved);
  }, []);

  // `demo` = this event lives only in this browser (the /event/demo
  // sandbox, or a studio test event made in admin demo mode). It is decided
  // by where the event was found, never by a sticky browser flag, so a real
  // guest at a real event can't end up saving photos only to their phone.

  // load event (demo store first, then Supabase)
  useEffect(() => {
    let cancelled = false;
    async function load() {
      // demo special-case: /event/demo always works
      if (slug === 'demo') {
        if (!cancelled) {
          setDemo(true);
          setEvent(makeDemoEvent());
          setLoading(false);
        }
        return;
      }

      // real events first: a real slug always saves to the server
      if (isSupabaseConfigured) {
        const ev = await fetchPublicEventBySlug(getSupabase()!, slug).catch(() => null);
        if (cancelled) return;
        if (ev) {
          setDemo(false);
          setEvent(ev);
          setLoading(false);
          return;
        }
      }

      const local = getEventBySlug(slug);
      if (!cancelled) {
        setDemo(!!local);
        setEvent(local);
        setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [slug]);

  // pendingUrl is revoked explicitly in retake() / submitPending(); a
  // generic effect cleanup here would revoke the URL on every change
  // and (worse) on the StrictMode double-mount of the just-set URL.

  const dateLabel = useMemo(
    () => (event ? formatWeddingDate(event.wedding_date, 'long') ?? event.wedding_date : ''),
    [event],
  );

  const tier = useMemo(() => getTier(event?.tier), [event]);

  // keep filter/mode within the tier's allowed feature set
  useEffect(() => {
    if (!event) return;
    if (!tier.features.filters.includes(filter)) {
      setFilter(tier.features.filters[0]);
    }
    if (mode === 'video' && !tier.features.allowVideo) {
      setMode('photo');
      setRecording(false);
    }
    if (mode === 'boomerang' && !tier.features.allowBoomerang) {
      setMode(tier.features.allowVideo ? 'video' : 'photo');
      setRecording(false);
    }
    if (mode === 'booth' && !tier.features.photobooth) {
      setMode('photo');
    }
  }, [event, tier, filter, mode]);

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // Run the photobooth: count down, flash, capture N stills, then
  // composite them into the chosen frame and go to review.
  async function runBooth() {
    if (boothRunning) return;
    const frame = getFrame(boothLayout);
    const captureRaw = (window as any).__ggcCaptureRaw as
      | (() => Promise<Blob | null>)
      | undefined;
    if (typeof captureRaw !== 'function') return;

    setBoothRunning(true);
    setBoothShotIndex(0);
    const shots: Blob[] = [];
    try {
      for (let i = 0; i < frame.shots; i++) {
        // 3-2-1 countdown
        for (let n = boothTimer; n >= 1; n--) {
          setBoothCountdown(n);
          await sleep(1000);
        }
        setBoothCountdown(null);
        // flash + capture
        setBoothFlash(true);
        const blob = await captureRaw();
        await sleep(140);
        setBoothFlash(false);
        if (blob) shots.push(blob);
        setBoothShotIndex(i + 1);
        // brief beat between shots (skip after the last)
        if (i < frame.shots - 1) await sleep(700);
      }

      if (shots.length === 0) return;
      const collage = await composeFrame(boothLayout, shots, {
        couple_names: event?.couple_names,
        wedding_date: event?.wedding_date,
      });
      const url = URL.createObjectURL(collage);
      setPendingBlob(collage);
      setPendingType('photo');
      setPendingIsCollage(true);
      setPendingUrl(url);
      setStickers([]);
      setStage('review');
    } catch (e: any) {
      alert(e?.message || 'The photobooth hit a snag — please try again.');
    } finally {
      setBoothRunning(false);
      setBoothCountdown(null);
      setBoothFlash(false);
      setBoothShotIndex(0);
    }
  }

  // Hardware shutter: Bluetooth selfie remotes and keyboards. Most phones
  // keep the volume keys for themselves, but where the browser passes one
  // through it works too. Space/Enter only when no button has focus, so
  // they don't also press whatever was tapped last.
  const captureTapRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (stage !== 'capture') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = document.activeElement as HTMLElement | null;
      const typing = !!el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
      const onControl = !!el && el !== document.body && /^(BUTTON|A)$/.test(el.tagName);
      const hardware = ['AudioVolumeUp', 'VolumeUp', 'AudioVolumeDown', 'VolumeDown', 'Camera'].includes(e.key);
      const keyboard = (e.key === ' ' || e.key === 'Enter') && !typing && !onControl;
      if (!hardware && !keyboard) return;
      if (typing) return;
      e.preventDefault();
      captureTapRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stage]);

  function onCaptureTap() {
    const starting = mode === 'photo' || ((mode === 'video' || mode === 'boomerang') && !recording);
    if (selfTimer && starting) {
      // a second press during the countdown cancels it
      if (timerCount !== null) return cancelTimer();
      let n = selfTimer;
      setTimerCount(n);
      timerRef.current = window.setInterval(() => {
        n -= 1;
        if (n > 0) return setTimerCount(n);
        cancelTimer();
        shoot();
      }, 1000);
      return;
    }
    shoot();
  }

  function shoot() {
    if (mode === 'booth') {
      runBooth();
    } else if (mode === 'photo') {
      const fn = (window as any).__ggcCapturePhoto;
      if (typeof fn === 'function') fn();
    } else {
      if (boomerang?.phase === 'developing') return;
      setRecording((r) => !r);
    }
  }

  captureTapRef.current = () => {
    // a remote or key press counts as tapping the shutter (not while busy)
    if (submitting || boomerang?.phase === 'developing' || (mode === 'booth' && boothRunning)) return;
    setAspectOpen(false);
    setAdvOpen(false);
    onCaptureTap();
  };

  function handlePhoto(blob: Blob) {
    setShareNote(null);
    const url = URL.createObjectURL(blob);
    setPendingBlob(blob);
    setPendingType('photo');
    setPendingIsCollage(false);
    setPendingUrl(url);
    setStickers([]);
    setStage('review');
  }

  function handleVideo(blob: Blob, kind: 'video' | 'boomerang') {
    setShareNote(null);
    const url = URL.createObjectURL(blob);
    setPendingBlob(blob);
    setPendingType(kind);
    setPendingUrl(url);
    setRecording(false);
    setStickers([]);
    setStage('review');
  }

  function slugifyName(s: string) {
    return s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 40) || 'glance';
  }

  /** The capture as the guest will keep it: stickers and names burned in. */
  async function buildKeepFile(): Promise<File | null> {
    if (!pendingBlob || !event) return null;
    let outBlob = pendingBlob;
    const ext = extForBlob(pendingBlob, pendingType);
    if (pendingType === 'photo') {
      try {
        outBlob = await compositePhoto(
          pendingBlob,
          stickers,
          { couple_names: event.couple_names, wedding_date: event.wedding_date },
          { burnCoupleOverlay: tier.features.customCoupleOverlay && !pendingIsCollage },
        );
      } catch {
        // fall back to the raw capture if compositing fails
      }
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    return fileFrom(outBlob, `glancecam-${slugifyName(event.couple_names)}-${stamp}.${ext}`);
  }

  // Phones only open the share sheet straight from a tap, so the file is
  // prepared ahead of time (and again after sticker edits).
  const keepKey = `${pendingUrl}|${JSON.stringify(stickers)}`;
  useEffect(() => {
    if (stage !== 'review' || !pendingBlob) return;
    let live = true;
    const t = setTimeout(async () => {
      const file = await buildKeepFile();
      if (live && file) {
        preparedRef.current = { key: keepKey, file };
        setCanShare(canShareFiles(file));
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, keepKey]);

  async function keepFile(): Promise<File | null> {
    const ready = preparedRef.current;
    if (ready && ready.key === keepKey) return ready.file;
    const file = await buildKeepFile();
    if (file) preparedRef.current = { key: keepKey, file };
    return file;
  }

  function noteFor(r: SaveResult) {
    const msg = saveMessage(r, pendingType === 'photo' ? 'photo' : 'video');
    setShareNote(msg || null);
    if (msg && r !== 'needs-tap') setTimeout(() => setShareNote((n) => (n === msg ? null : n)), 5000);
  }

  async function saveToPhone() {
    setSavingLocal(true);
    try {
      const file = await keepFile();
      if (file) noteFor(await saveToPhotos(file));
    } finally {
      setSavingLocal(false);
    }
  }

  async function shareToApps() {
    const file = await keepFile();
    if (!file || !event) return;
    noteFor(await shareCapture(file, { title: `${event.couple_names} · GlanceCam` }));
  }

  // Shared upload+insert path for every capture kind. Uploads with
  // progress + retry, inserts the row, and deletes the orphaned storage
  // object if the insert fails so we never leave a file with no record.
  async function storeSubmission(args: {
    blob: Blob;
    mediaType: 'photo' | 'video' | 'boomerang' | 'voice';
    filterName: string;
    ext: string;
    contentType: string;
    guestName: string | null;
  }) {
    if (!event) return;
    const approved = event.auto_approve !== false;
    const useSupabase = isSupabaseConfigured && !demo && event.id !== DEMO_EVENT_ID;

    if (!useSupabase) {
      await addSubmission({
        event_id: event.id,
        blob: args.blob,
        media_type: args.mediaType,
        filter_name: args.filterName,
        guest_name: args.guestName,
        approved,
      });
      return;
    }

    // Saved to the on-device queue first, then sent in the background with
    // retries, so a weak signal or a locked phone never loses a capture.
    await enqueueCapture({
      slug,
      mediaType: args.mediaType,
      blob: args.blob,
      contentType: args.contentType,
      ext: args.ext,
      filterName: args.filterName,
      guestName: args.guestName,
    });
  }

  async function submitVoice(blob: Blob, _durationSec: number) {
    if (!event) return;
    const cleanGuest = cleanString(guestName, LIMITS.GUEST_NAME) || null;
    await storeSubmission({
      blob,
      mediaType: 'voice',
      filterName: '—',
      ext: extForBlob(blob, 'voice'),
      contentType: blob.type || 'audio/webm',
      guestName: cleanGuest,
    });

    setVoiceOpen(false);
    setVoiceSent(true);
    setTimeout(() => setVoiceSent(false), 2400);
  }

  async function submitPending() {
    if (!pendingBlob || !event) return;

    // Defensive upload guards (matches expected client output; the bucket
    // policy in the README also enforces these limits server-side).
    const MAX_BYTES = pendingType === 'photo' ? 8 * 1024 * 1024 : 30 * 1024 * 1024;
    const ALLOWED = pendingType === 'photo'
      ? ['image/jpeg', 'image/png', 'image/webp']
      : ['video/webm', 'video/mp4'];
    setSendError(null);
    if (pendingBlob.size > MAX_BYTES) {
      setSendError('That file is too large. Try a shorter clip or a single photo.');
      return;
    }
    if (pendingBlob.type && !ALLOWED.some((a) => pendingBlob.type.startsWith(a))) {
      setSendError('That file type is not supported.');
      return;
    }

    const cleanGuest = cleanString(guestName, LIMITS.GUEST_NAME) || null;

    setSubmitting(true);
    try {
      // Bake stickers + (Studio) couple overlay into photos.
      // Videos/boomerangs in V1 are uploaded raw.
      let uploadBlob = pendingBlob;
      const burnOverlay = tier.features.customCoupleOverlay && !pendingIsCollage;
      const needsComposite =
        pendingType === 'photo' && (stickers.length > 0 || burnOverlay);
      if (needsComposite) {
        try {
          uploadBlob = await compositePhoto(
            pendingBlob,
            stickers,
            {
              couple_names: event.couple_names,
              wedding_date: event.wedding_date,
            },
            { burnCoupleOverlay: burnOverlay },
          );
        } catch (e) {
          console.warn('photo composite failed, uploading raw:', e);
        }
      }

      await storeSubmission({
        blob: uploadBlob,
        mediaType: pendingType,
        filterName: filter,
        ext: extForBlob(uploadBlob, pendingType),
        contentType:
          uploadBlob.type || (pendingType === 'photo' ? 'image/jpeg' : 'video/webm'),
        guestName: cleanGuest,
      });
      setSubmittedOk(true);
      setPendingBlob(null);
      if (pendingUrl) URL.revokeObjectURL(pendingUrl);
      setPendingUrl(null);
      setTimeout(() => {
        setSubmittedOk(false);
        setStage('capture');
      }, 2600);
    } catch (e: any) {
      setSendError(
        (e?.message || 'Could not save your capture.') +
          ' Try again, or save it to your phone.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  function retake() {
    setSendError(null);
    setPendingBlob(null);
    if (pendingUrl) URL.revokeObjectURL(pendingUrl);
    setPendingUrl(null);
    setStage('capture');
  }

  // --- render ----------------------------------------------------

  if (loading) {
    return (
      <main className="min-h-screen grid place-items-center">
        <p className="font-serif italic text-ink/70">loading…</p>
      </main>
    );
  }

  if (!event) {
    return (
      <main className="min-h-screen grid place-items-center px-6">
        <div className="text-center max-w-sm">
          <h1 className="font-serif italic text-3xl">event not found</h1>
          <p className="mt-3 text-ink/70">
            Double-check the link or QR code from your hosts.
          </p>
          <Link
            href="/"
            className="mt-8 inline-block text-xs uppercase tracking-widest border-b border-gold pb-1"
          >
            go home
          </Link>
        </div>
      </main>
    );
  }

  // Welcome
  if (stage === 'welcome') {
    return (
      <main className="min-h-screen min-h-dvh flex flex-col pt-safe pb-safe pl-safe pr-safe">
        {!demo && <UploadQueueStatus tone="light" />}
        <header className="px-6 pt-8 short:pt-3 flex items-center gap-3">
          <Link
            href="/"
            className="flex min-h-11 items-center gap-3 group"
          >
            <Logo className="h-5 w-8 text-ink" />
            <span className="text-[11px] tracking-widest uppercase text-ink/70 group-hover:text-ink transition-colors">
              GlanceCam
            </span>
          </Link>
          {slug === 'demo' && (
            <span className="ml-auto text-[10px] uppercase tracking-widest text-gold-deep">
              demo mode
            </span>
          )}
        </header>

        <section className="flex-1 grid place-items-center px-6 py-12 short:py-4">
          <div className="max-w-md w-full text-center animate-fade-up">
            <p className="text-[11px] tracking-widest uppercase text-ink/70">
              {dateLabel}
            </p>
            <h1 className="mt-4 short:mt-2 font-serif italic text-4xl short:text-3xl sm:text-5xl leading-tight">
              {event.couple_names}
            </h1>
            <p className="mt-6 font-serif text-xl text-ink/70 italic">
              invited you to capture their day
            </p>
            {event.welcome_message && (
              <p className="mt-6 text-ink/70 leading-relaxed">
                {event.welcome_message}
              </p>
            )}

            <div className="mt-10 short:mt-5 text-left">
              <label htmlFor="guest-name" className="block text-[10px] uppercase tracking-widest text-ink/70 mb-2">
                your name <span className="text-ink/70 lowercase">(optional)</span>
              </label>
              <input
                id="guest-name"
                autoComplete="name"
                value={guestName}
                onChange={(e) => {
                  setGuestName(e.target.value);
                  storeGuestName(e.target.value);
                }}
                maxLength={LIMITS.GUEST_NAME}
                placeholder="how should we credit you?"
                className="w-full bg-transparent border-b border-warm-gray-light focus:border-gold-deep py-2 placeholder:text-ink/70"
              />
            </div>

            <p className="mt-10 short:mt-4 text-xs text-ink/70 leading-relaxed">
              Your photos go to {event.couple_names}
              {event.auto_approve === false
                ? ', who approve them before they appear in the shared gallery.'
                : ' and appear in the shared gallery for everyone at the wedding.'}
            </p>

            {inIframe && (
              <div className="mt-8 border border-gold/40 bg-gold/10 p-4 text-left rounded-sm">
                <p className="text-[10px] uppercase tracking-widest text-gold-deep mb-2">
                  preview notice
                </p>
                <p className="text-xs text-ink/75 leading-relaxed">
                  Cameras are blocked inside embedded previews (StackBlitz, CodeSandbox).
                  Open this page in a new tab to use the camera.
                </p>
                <button
                  onClick={() =>
                    window.open(window.location.href, '_blank', 'noopener,noreferrer')
                  }
                  className="mt-3 text-[10px] uppercase tracking-widest border-b border-gold pb-0.5"
                >
                  open in a new tab →
                </button>
              </div>
            )}

            <button
              onClick={() => setStage('capture')}
              className="mt-8 short:mt-4 w-full bg-ink text-cream py-4 short:py-3 rounded-sm text-xs uppercase tracking-widest"
            >
              open the camera
            </button>

            {tier.features.voiceNotes && !voiceOpen && (
              <button
                onClick={() => setVoiceOpen(true)}
                className="mt-3 w-full border border-ink/15 text-ink py-3 rounded-sm text-[11px] uppercase tracking-widest hover:border-gold/60 transition-colors"
              >
                ♪  leave a voice note instead
              </button>
            )}
            {voiceSent && (
              <p role="status" className="mt-4 font-serif italic text-xl text-gold-deep">
                your voice note is on its way ✦
              </p>
            )}
            {voiceOpen && (
              <div className="mt-6 text-left">
                <VoiceRecorder
                  guestName={cleanString(guestName, LIMITS.GUEST_NAME) || undefined}
                  onSubmit={submitVoice}
                  onCancel={() => setVoiceOpen(false)}
                />
              </div>
            )}

            <div className="mt-6 flex items-center justify-center gap-4 text-[11px] uppercase tracking-widest text-ink/70">
              <Link href={`/event/${slug}/gallery`} className="inline-flex min-h-11 items-center hover:text-ink">
                see the gallery
              </Link>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-ink/70">
              By sending a capture you agree it can be shared with the couple and
              their guests. See our{' '}
              <Link href="/terms" className="underline underline-offset-2">terms</Link> and{' '}
              <Link href="/privacy" className="underline underline-offset-2">privacy</Link>.
            </p>
          </div>
        </section>
      </main>
    );
  }

  // Review
  if (stage === 'review' && pendingUrl) {
    return (
      <main className="min-h-screen min-h-dvh flex flex-col bg-ink text-cream pt-safe pb-safe pl-safe pr-safe">
        <header className="px-6 pt-6 flex items-center justify-between">
          <button
            onClick={retake}
            className="-ml-2 min-h-11 px-2 text-[10px] uppercase tracking-widest text-cream/80"
          >
            ← retake
          </button>
          <span className="text-[10px] uppercase tracking-widest text-cream/60">
            review
          </span>
          <span className="w-12" />
        </header>

        <div className="flex-1 grid place-items-center p-4 short:p-2">
          {pendingType === 'photo' ? (
            <div className="relative inline-block">
              {tier.features.stickerSet ? (
                <StickerEditor
                  src={pendingUrl}
                  set={tier.features.stickerSet}
                  event={{
                    couple_names: event?.couple_names,
                    wedding_date: event?.wedding_date,
                  }}
                  onChange={setStickers}
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={pendingUrl}
                  alt=""
                  className="max-h-[max(220px,calc(100dvh-240px))] short:max-h-[62dvh] max-w-full w-auto"
                />
              )}
              {tier.features.customCoupleOverlay && (
                <CoupleOverlay
                  coupleNames={event?.couple_names}
                  weddingDate={event?.wedding_date}
                  variant="review"
                />
              )}
            </div>
          ) : (
            <video
              src={pendingUrl}
              className="max-h-[max(220px,calc(100dvh-240px))] short:max-h-[62dvh] max-w-full w-auto"
              // a boomerang just loops, silently, like Instagram's
              controls={pendingType !== 'boomerang'}
              muted={pendingType === 'boomerang'}
              aria-label={pendingType === 'boomerang' ? 'your boomerang' : 'your video'}
              autoPlay
              playsInline
              loop
            />
          )}
        </div>

        <div className="px-6 pb-6 pt-3 short:sticky short:bottom-0 short:z-10 short:bg-ink short:pb-2 short:pt-2 short:border-t short:border-cream/10">
          <div className="mx-auto w-full max-w-md">
          {submittedOk ? (
            <div role="status" aria-live="polite" className="text-center">
              <p className="font-serif italic text-2xl text-gold-soft">Sent to the couple ✦</p>
              <p className="mt-1 text-xs text-cream/75">
                {event.auto_approve === false
                  ? 'It will appear in the gallery once the couple approves it.'
                  : 'It will appear in the gallery and on the screen shortly.'}
              </p>
            </div>
          ) : (
            <>
              {sendError && (
                <p role="alert" className="mb-3 rounded-sm border border-cream/25 bg-cream/10 px-3 py-2 text-sm text-cream">
                  {sendError}
                </p>
              )}
              <button
                onClick={submitPending}
                disabled={submitting}
                className="relative w-full overflow-hidden bg-gold text-ink py-4 rounded-sm text-xs uppercase tracking-widest disabled:opacity-60"
              >
                {submitting ? 'saving…' : sendError ? 'try again' : 'send to the couple'}
              </button>
              <div className={`mt-2 grid gap-2 ${canShare ? 'grid-cols-2' : 'grid-cols-1'}`}>
                <button
                  onClick={saveToPhone}
                  disabled={submitting || savingLocal}
                  className="min-h-11 rounded-sm border border-cream/25 text-[11px] uppercase tracking-widest text-cream/85 hover:text-cream py-2 disabled:opacity-60"
                >
                  {savingLocal ? 'preparing…' : '↓ save to photos'}
                </button>
                {canShare && (
                  <button
                    onClick={shareToApps}
                    disabled={submitting}
                    className="min-h-11 rounded-sm border border-cream/25 text-[11px] uppercase tracking-widest text-cream/85 hover:text-cream py-2 disabled:opacity-40"
                  >
                    ↗ share
                  </button>
                )}
              </div>
              <p role="status" aria-live="polite" className="mt-2 min-h-[1rem] text-center text-[11px] text-cream/75">
                {shareNote ??
                  (isIOS() ? `tip: choose “Save ${pendingType === 'photo' ? 'Image' : 'Video'}” to add it to Photos` : '')}
              </p>
            </>
          )}
          </div>
        </div>
      </main>
    );
  }

  // Capture
  return (
    <main className="relative h-screen h-dvh overflow-hidden flex flex-col bg-ink text-cream pt-safe pb-safe pl-safe pr-safe">
      {!demo && <UploadQueueStatus />}
      <header className="relative z-10 px-4 pt-3 pb-2 short:pt-2 short:pb-4 flex items-center justify-between short:bg-gradient-to-b short:from-black/70 short:to-transparent">
        <button
          onClick={() => {
            setRecording(false);
            setStage('welcome');
          }}
          className="-ml-2 min-h-11 min-w-11 px-2 text-[11px] uppercase tracking-widest text-cream/85"
        >
          ← exit
        </button>
        <div className="flex items-center gap-2">
          <Logo className="h-4 w-6 text-cream" />
          <span className="text-[10px] uppercase tracking-widest text-cream/70">
            {event.couple_names}
          </span>
        </div>
        <button
          onClick={() => setFacing((f) => (f === 'user' ? 'environment' : 'user'))}
          aria-label="flip camera"
          className="-mr-2 min-h-11 min-w-11 px-2 text-[11px] uppercase tracking-widest text-cream/85"
        >
          flip
        </button>
      </header>

      <div className="relative flex-1 overflow-hidden short:absolute short:inset-0">
        <FilteredCamera
          filter={filter}
          strength={filterStrength}
          facing={facing}
          mode={cameraMode}
          recording={recording}
          overlay={
            tier.features.customCoupleOverlay
              ? { couple_names: event.couple_names, wedding_date: event.wedding_date }
              : undefined
          }
          onPhotoCaptured={handlePhoto}
          onVideoCaptured={handleVideo}
          onRecorderError={(m) => alert(m)}
          onMicUnavailable={() => {
            setMicNotice(true);
            setTimeout(() => setMicNotice(false), 4000);
          }}
          boomerangSeconds={boomerangSeconds}
          // booth strips use their own frame shapes
          aspect={mode === 'booth' ? 'full' : aspect}
          onOrientation={setFramePortrait}
          onBoomerangState={(b) => {
            setBoomerang(b);
            if (!b) setRecording(false);
          }}
        />

        {/* shape picker: the button opens the choices; tap one to pick it */}
        {mode !== 'booth' && !boomerang && (
          <>
            {aspectOpen && (
              // tap anywhere else to close
              <button
                type="button"
                aria-label="close photo shapes"
                tabIndex={-1}
                onClick={() => setAspectOpen(false)}
                className="absolute inset-0 z-10 cursor-default"
              />
            )}
            {aspectOpen && (
              <div
                id="shape-options"
                role="group"
                aria-label="photo shape"
                className="absolute left-3 bottom-16 z-20 flex flex-wrap gap-1 rounded-2xl bg-black/70 p-1.5 backdrop-blur-sm max-w-[calc(100%-1.5rem)] short:bottom-auto short:top-24"
              >
                {ASPECTS.map((k) => {
                  const active = k === aspect;
                  return (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={active}
                      onClick={() => chooseAspect(k)}
                      className={[
                        'min-h-11 min-w-11 inline-flex flex-col items-center justify-center gap-1 rounded-xl px-2.5 py-1.5 text-[10px] font-medium tabular-nums transition-colors',
                        active ? 'bg-cream/90 text-ink' : 'text-cream/85 hover:text-cream',
                      ].join(' ')}
                    >
                      <ShapeIcon aspect={k} portrait={framePortrait} />
                      {aspectLabel(k, framePortrait)}
                    </button>
                  );
                })}
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setAdvOpen(false);
                setAspectOpen((o) => !o);
              }}
              disabled={recording}
              aria-expanded={aspectOpen}
              aria-controls="shape-options"
              aria-label={`photo shape: ${aspectLabel(aspect, framePortrait)}`}
              className="absolute left-3 bottom-3 z-20 min-h-11 min-w-11 inline-flex items-center gap-1.5 rounded-full bg-black/45 px-3 text-[11px] font-medium tabular-nums text-cream backdrop-blur-sm disabled:opacity-50 short:bottom-auto short:top-12"
            >
              <ShapeIcon aspect={aspect} portrait={framePortrait} />
              {aspectLabel(aspect, framePortrait)}
              <span aria-hidden className="text-[9px] opacity-80">{aspectOpen ? '▾' : '▴'}</span>
            </button>
          </>
        )}

        {/* boomerang shutter: a soft flash as the burst starts and ends, and a
            quick edge blink on every snap (keyed so each one re-plays) */}
        {boomerang?.phase === 'capturing' && (
          <div
            key={`snap-${boomerang.frame}`}
            aria-hidden
            className="snap-blink absolute inset-0 z-10 pointer-events-none shadow-[inset_0_0_0_6px_rgba(245,241,234,0.95)]"
          />
        )}
        {boomerang && (
          <div
            key={boomerang.phase}
            aria-hidden
            className="shutter-flash absolute inset-0 z-10 bg-cream/70 pointer-events-none"
          />
        )}

        {/* boomerang: status while capturing, then "developing" while the loop is made */}
        {boomerang && (
          <div className="absolute top-3 inset-x-0 z-10 flex justify-center px-4 pointer-events-none">
            <div role="status" className="flex items-center gap-2 rounded-full bg-ink/80 px-3 py-2 text-[10px] uppercase tracking-widest text-cream">
              {boomerang.phase === 'capturing' ? (
                <>
                  <span aria-hidden className="h-2 w-2 rounded-full bg-red-500 motion-safe:animate-pulse" />
                  boomerang
                </>
              ) : (
                <>developing your boomerang · {Math.round(boomerang.progress * 100)}%</>
              )}
            </div>
          </div>
        )}

        {/* mic-denied notice — recording continues, just silent */}
        {micNotice && (
          <div className="absolute top-3 inset-x-0 flex justify-center px-4 pointer-events-none">
            <div className="bg-ink/80 text-cream text-[10px] uppercase tracking-widest px-3 py-2 rounded-full">
              recording without sound · microphone blocked
            </div>
          </div>
        )}

        {/* photobooth: capture flash */}
        {boothFlash && (
          <div className="absolute inset-0 bg-cream pointer-events-none" />
        )}

        {/* tap anywhere on the picture to shoot (advanced option) */}
        {tapToShoot && !aspectOpen && !advOpen && (
          <button
            type="button"
            aria-label={mode === 'photo' ? 'take photo (tap anywhere)' : 'shutter (tap anywhere)'}
            onClick={() => captureTapRef.current()}
            className="absolute inset-0 z-[5] cursor-pointer"
          />
        )}

        {/* self-timer countdown */}
        {timerCount !== null && (
          <div className="absolute inset-0 z-10 grid place-items-center pointer-events-none">
            <div className="text-center">
              <span role="timer" className="block font-serif text-cream text-[9rem] leading-none drop-shadow-[0_2px_12px_rgba(0,0,0,0.5)]">
                {timerCount}
              </span>
              <span className="mt-2 block text-[10px] uppercase tracking-widest text-cream/80">tap the shutter to cancel</span>
            </div>
          </div>
        )}

        {/* advanced options: tap-anywhere shutter, self-timer, remote tip */}
        {!boomerang && (
          <>
            {advOpen && (
              <button
                type="button"
                aria-label="close camera options"
                tabIndex={-1}
                onClick={() => setAdvOpen(false)}
                className="absolute inset-0 z-10 cursor-default"
              />
            )}
            {advOpen && (
              <div
                id="camera-options"
                role="group"
                aria-label="camera options"
                className="absolute right-3 bottom-16 z-20 w-64 max-w-[calc(100%-1.5rem)] rounded-2xl bg-black/75 p-3 text-cream backdrop-blur-sm short:bottom-auto short:top-24"
              >
                <p className="text-[10px] uppercase tracking-widest text-cream/70">camera options</p>
                <button
                  type="button"
                  role="switch"
                  aria-checked={tapToShoot}
                  onClick={() => {
                    setTapToShoot(!tapToShoot);
                    saveOption('ggc:tap-to-shoot', tapToShoot ? '0' : '1');
                  }}
                  className="mt-2 flex min-h-11 w-full items-center justify-between gap-3 text-left text-[12px]"
                >
                  <span>
                    tap anywhere to shoot
                    <span className="block text-[10px] text-cream/65">the whole picture is the shutter</span>
                  </span>
                  <span
                    aria-hidden
                    className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${tapToShoot ? 'bg-gold' : 'bg-cream/25'}`}
                  >
                    <span
                      className={`absolute top-0.5 h-5 w-5 rounded-full bg-cream shadow transition-all ${tapToShoot ? 'left-[1.125rem]' : 'left-0.5'}`}
                    />
                  </span>
                </button>
                {mode !== 'booth' && (
                  <div className="mt-2">
                    <p id="timer-label" className="text-[12px]">self-timer</p>
                    <div role="group" aria-labelledby="timer-label" className="mt-1 flex gap-1">
                      {([0, 3, 10] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          aria-pressed={selfTimer === t}
                          onClick={() => {
                            setSelfTimer(t);
                            saveOption('ggc:self-timer', String(t));
                          }}
                          className={[
                            'min-h-11 flex-1 rounded-lg text-[11px] tabular-nums transition-colors',
                            selfTimer === t ? 'bg-cream/90 text-ink font-medium' : 'border border-cream/20 text-cream/85',
                          ].join(' ')}
                        >
                          {t === 0 ? 'off' : `${t}s`}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <p className="mt-3 border-t border-cream/15 pt-2 text-[10px] leading-relaxed text-cream/70">
                  Have a Bluetooth selfie remote? Pair it with your phone and press it to shoot.
                  (Phones don’t let websites use the volume buttons.)
                </p>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setAspectOpen(false);
                setAdvOpen((o) => !o);
              }}
              disabled={recording || timerCount !== null}
              aria-expanded={advOpen}
              aria-controls="camera-options"
              className="absolute right-3 bottom-3 z-20 min-h-11 min-w-11 inline-flex items-center justify-center gap-1 rounded-full bg-black/45 px-3 text-[12px] text-cream backdrop-blur-sm disabled:opacity-50 short:bottom-auto short:top-12"
            >
              <span aria-hidden>⚙</span>
              <span className="sr-only">camera options</span>
              {(tapToShoot || selfTimer > 0) && (
                <span className="text-[10px] tabular-nums">
                  {selfTimer ? `${selfTimer}s` : ''}
                  {tapToShoot && selfTimer ? ' · ' : ''}
                  {tapToShoot ? 'tap' : ''}
                </span>
              )}
            </button>
          </>
        )}

        {/* photobooth: big countdown number */}
        {boothCountdown !== null && (
          <div className="absolute inset-0 grid place-items-center pointer-events-none">
            <span className="font-serif text-cream text-[9rem] leading-none drop-shadow-[0_2px_12px_rgba(0,0,0,0.5)]">
              {boothCountdown}
            </span>
          </div>
        )}

        {/* photobooth: shot progress dots */}
        {mode === 'booth' && (
          <div className="absolute bottom-16 short:bottom-auto short:top-24 inset-x-0 flex justify-center gap-2 pointer-events-none">
            {Array.from({ length: getFrame(boothLayout).shots }).map((_, i) => (
              <span
                key={i}
                className={[
                  'w-2.5 h-2.5 rounded-full border border-cream/70',
                  i < boothShotIndex ? 'bg-gold border-gold' : 'bg-transparent',
                ].join(' ')}
              />
            ))}
          </div>
        )}

        {/* current filter blurb */}
        <div className={`absolute top-3 inset-x-0 text-center pointer-events-none short:hidden ${boomerang ? 'invisible' : ''}`}>
          <p className="font-serif italic text-cream/85 text-base">
            {FILTERS.find((f) => f.id === filter)?.label}
          </p>
          <p className="text-[10px] tracking-widest uppercase text-cream/70">
            {FILTERS.find((f) => f.id === filter)?.blurb}
          </p>
        </div>

        {/* Studio-tier auto-overlay (couple's names + wedding date) */}
        {tier.features.customCoupleOverlay && (
          <CoupleOverlay
            coupleNames={event.couple_names}
            weddingDate={event.wedding_date}
            variant="live"
          />
        )}
      </div>

      <div className="relative z-10 mt-auto bg-ink/95 pb-6 short:pb-1 short:pt-6 short:bg-transparent short:bg-gradient-to-t short:from-black/85 short:via-black/60 short:to-transparent">
        <FilterSelector active={filter} onSelect={setFilter} allowed={tier.features.filters} />

        {/* filter strength slider — hidden on normal mode where it has no effect */}
        {filter !== 'none' && (
          <div className="px-6 pt-3 flex items-center gap-3 max-w-md mx-auto short:hidden">
            <span className="text-[10px] uppercase tracking-widest text-cream/70 shrink-0">
              strength
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={Math.round(filterStrength * 100)}
              onChange={(e) => setFilterStrength(Number(e.target.value) / 100)}
              className="flex-1 accent-gold h-11 cursor-pointer"
              aria-label="filter strength"
            />
            <span className="text-[10px] uppercase tracking-widest text-cream/65 tabular-nums w-8 text-right">
              {Math.round(filterStrength * 100)}
            </span>
          </div>
        )}

        {/* mode toggle — own row, centered, segmented pill */}
        {tier.features.allowVideo || tier.features.allowBoomerang || tier.features.photobooth ? (
          <div className="px-3 min-[420px]:px-6 pt-3 short:pt-1 flex justify-center">
            <div
              role="tablist"
              aria-label="capture mode"
              className="inline-flex max-w-full items-center gap-0.5 min-[420px]:gap-1 p-1 rounded-full border border-cream/15 bg-black/40"
            >
              {(
                [
                  { id: 'photo' as const, label: 'photo', show: true },
                  { id: 'booth' as const, label: 'booth', show: tier.features.photobooth },
                  { id: 'video' as const, label: 'video', show: tier.features.allowVideo },
                  { id: 'boomerang' as const, label: 'boomerang', show: tier.features.allowBoomerang },
                ] as const
              )
                .filter((m) => m.show)
                .map((m) => {
                  const active = mode === m.id;
                  return (
                    <button
                      key={m.id}
                      role="tab"
                      aria-selected={active}
                      disabled={boothRunning}
                      onClick={() => {
                        setMode(m.id);
                        setRecording(false);
                      }}
                      className={[
                        'px-2.5 min-[420px]:px-4 py-1.5 rounded-full text-[11px] uppercase tracking-wider min-[420px]:tracking-widest whitespace-nowrap transition-colors disabled:opacity-50',
                        active
                          ? 'bg-gold text-ink font-medium shadow-[0_0_0_1px_rgba(184,149,106,0.6)]'
                          : 'text-cream/65 hover:text-cream',
                      ].join(' ')}
                    >
                      {m.label}
                    </button>
                  );
                })}
            </div>
          </div>
        ) : null}

        {/* photobooth layout + timer: one row, scrolls sideways on narrow phones */}
        {mode === 'booth' && (
          <div className="pt-2 short:pt-1 overflow-x-auto no-scrollbar">
            <div className="px-3 min-[420px]:px-4 flex items-center gap-1 min-[420px]:gap-1.5 w-max mx-auto">
              {FRAMES.map((f) => {
                const active = boothLayout === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    disabled={boothRunning}
                    onClick={() => setBoothLayout(f.id)}
                    aria-pressed={active}
                    className={[
                      'shrink-0 min-h-11 px-2 min-[420px]:px-2.5 py-1.5 rounded-sm border text-[10px] uppercase tracking-wide min-[420px]:tracking-wider whitespace-nowrap transition-colors disabled:opacity-50',
                      active
                        ? 'border-gold text-gold'
                        : 'border-cream/20 text-cream/60 hover:text-cream',
                    ].join(' ')}
                    title={f.blurb}
                  >
                    {f.label}
                  </button>
                );
              })}
              <span className="shrink-0 mx-1 h-4 w-px bg-cream/20" aria-hidden />
              {/* one button cycles the countdown so the row fits small phones */}
              <button
                type="button"
                disabled={boothRunning}
                onClick={() => setBoothTimer((t) => (t === 3 ? 5 : t === 5 ? 10 : 3))}
                aria-label={`countdown timer: ${boothTimer} seconds, tap to change`}
                className="shrink-0 min-h-11 px-2 min-[420px]:px-2.5 py-1.5 rounded-full border border-gold bg-gold/15 text-gold text-[10px] uppercase tracking-wider whitespace-nowrap transition-colors disabled:opacity-50"
              >
                ⏱ {boothTimer}s
              </button>
            </div>
          </div>
        )}

        {mode === 'boomerang' && (
          <div className="pt-2 short:pt-1 flex justify-center">
            <div role="group" aria-label="boomerang length" className="flex items-center gap-1.5">
              {BOOMERANG_SECONDS.map((n) => {
                const active = boomerangSeconds === n;
                return (
                  <button
                    key={n}
                    type="button"
                    disabled={!!boomerang}
                    aria-pressed={active}
                    aria-label={`${n} second boomerang`}
                    onClick={() => setBoomerangSeconds(n)}
                    className={[
                      'min-h-11 min-w-11 px-3 rounded-full border text-[11px] uppercase tracking-wider transition-colors disabled:opacity-50',
                      active ? 'border-gold bg-gold/15 text-gold' : 'border-cream/20 text-cream/65 hover:text-cream',
                    ].join(' ')}
                  >
                    {n}s
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="px-6 pt-3 short:pt-0 grid grid-cols-3 items-center">
          {/* left spacer keeps the capture button visually centered */}
          <span className="text-[10px] uppercase tracking-widest text-cream/70">
            {mode === 'photo' && 'still'}
            {mode === 'booth' && `${getFrame(boothLayout).shots} shots · ${boothTimer}s`}
            {mode === 'video' && 'up to 15s'}
            {mode === 'boomerang' && `loop · ${boomerangSeconds}s`}
          </span>

          <div className="flex justify-center short:-my-2.5 short:scale-[0.72]">
            <CaptureButton
              mode={cameraMode}
              maxSeconds={mode === 'boomerang' ? boomerangSeconds : 15}
              recording={mode === 'boomerang' ? boomerang?.phase === 'capturing' : recording || boothRunning}
              disabled={boomerang?.phase === 'developing'}
              onTap={onCaptureTap}
            />
          </div>

          <div className="flex justify-end">
            <Link
              href={`/event/${slug}/gallery`}
              className="-mr-2 inline-flex min-h-11 items-center px-2 text-[10px] uppercase tracking-widest text-cream/60"
            >
              gallery
            </Link>
          </div>
        </div>
      </div>
    </main>
  );
}

/** Small outline of a photo shape (dashed square = full frame). */
function ShapeIcon({ aspect, portrait }: { aspect: AspectKey; portrait: boolean }) {
  let style: React.CSSProperties;
  if (aspect === 'full') {
    style = { width: 12, height: 12, borderStyle: 'dashed' };
  } else {
    const [a, b] = aspectLabel(aspect, portrait).split(':').map(Number);
    const s = 14 / Math.max(a, b);
    style = { width: Math.max(6, a * s), height: Math.max(6, b * s) };
  }
  return <span aria-hidden className="inline-block border border-current rounded-[2px]" style={style} />;
}
