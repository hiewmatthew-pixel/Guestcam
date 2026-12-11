// Canvas text can't see the font-family name you'd write in CSS: next/font
// registers Cormorant Garamond under hashed families (latin + latin-ext,
// see lib/brand-fonts.ts) and exposes them through the
// --font-cormorant custom property on <html> (see app/layout.tsx). A
// ctx.font of "Cormorant Garamond" therefore silently falls back to Times.
// These helpers resolve the real family at runtime and make sure the
// faces are loaded before anything is painted onto a canvas.

const SERIF_FALLBACK = '"Cormorant Garamond", "Times New Roman", serif';

let resolvedFamily: string | null = null;

/** The CSS font-family list for the brand serif, usable in ctx.font. */
export function serifFamily(): string {
  if (resolvedFamily) return resolvedFamily;
  if (typeof document === 'undefined') return SERIF_FALLBACK;
  const v = getComputedStyle(document.documentElement)
    .getPropertyValue('--font-cormorant')
    .trim();
  if (!v) return SERIF_FALLBACK;
  resolvedFamily = `${v}, ${SERIF_FALLBACK}`;
  return resolvedFamily;
}

/** Build a ctx.font shorthand for the brand serif. */
export function serifFont(
  sizePx: number,
  opts: { italic?: boolean; weight?: 400 | 500 | 600 } = {},
): string {
  const style = opts.italic ? 'italic ' : '';
  return `${style}${opts.weight ?? 400} ${Math.round(sizePx)}px ${serifFamily()}`;
}

/**
 * The real (bundled) families in --font-cormorant: the latin face and the
 * latin-ext face for accented names. Metric-matched "Fallback" faces are
 * skipped; they point at local Times and would make load() reject.
 */
function brandFamilies(): string[] {
  if (typeof document === 'undefined') return [];
  const v = getComputedStyle(document.documentElement)
    .getPropertyValue('--font-cormorant')
    .trim();
  return v
    .split(',')
    .map((f) => f.trim())
    .filter((f) => f && !/fallback/i.test(f));
}

let fontsPromise: Promise<void> | null = null;
const LOAD_TIMEOUT_MS = 3000;
// latin + latin-ext glyphs so both unicode-range subsets get fetched
// (accented couple names live in latin-ext)
const SAMPLE_TEXT = 'Aa&·0123 ÀàÉéÑñ ĀāŁłŠš';

/**
 * Resolve once the serif faces the canvas renderers use are available.
 * Never rejects and never blocks longer than ~3s (offline / blocked font
 * CSS) — in that case drawing proceeds with the fallback.
 *
 * Both bundled faces are loaded (latin and latin-ext), each on its own:
 * next/font's metric-matched fallback face is `src: local("Times New
 * Roman")`, which errors where that font isn't installed.
 */
export function ensureCanvasFonts(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) {
    return Promise.resolve();
  }
  if (fontsPromise) return fontsPromise;
  const fams = brandFamilies();
  if (fams.length === 0) return Promise.resolve();
  const load = Promise.allSettled(
    fams.flatMap((fam) => [
      document.fonts.load(`italic 400 48px ${fam}`, SAMPLE_TEXT),
      document.fonts.load(`italic 500 48px ${fam}`, SAMPLE_TEXT),
      document.fonts.load(`400 48px ${fam}`, SAMPLE_TEXT),
    ]),
  ).then(() => undefined);
  fontsPromise = Promise.race([
    load,
    new Promise<void>((r) => setTimeout(r, LOAD_TIMEOUT_MS)),
  ]);
  return fontsPromise;
}
