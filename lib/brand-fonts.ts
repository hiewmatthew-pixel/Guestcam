// Brand fonts, bundled with the app (app/fonts, SIL Open Font License)
// instead of downloaded from Google Fonts at build time, so a deploy
// never fails because Google is briefly unreachable.
//
// Each font is split like Google serves it: a "latin" face for English
// and Western European text, and a "latin-ext" face (accents such as
// Ł, ā, ő) that browsers only download when a name needs it. The two are
// joined into one CSS variable in app/layout.tsx.

import localFont from 'next/font/local';

// unicode ranges are Google Fonts' standard latin / latin-ext subsets
// (next/font needs them written inline, not in constants)

export const cormorantLatin = localFont({
  src: [
    { path: '../app/fonts/cormorant-garamond-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: '../app/fonts/cormorant-garamond-latin-400-italic.woff2', weight: '400', style: 'italic' },
    { path: '../app/fonts/cormorant-garamond-latin-500-normal.woff2', weight: '500', style: 'normal' },
    { path: '../app/fonts/cormorant-garamond-latin-500-italic.woff2', weight: '500', style: 'italic' },
    { path: '../app/fonts/cormorant-garamond-latin-600-normal.woff2', weight: '600', style: 'normal' },
    { path: '../app/fonts/cormorant-garamond-latin-600-italic.woff2', weight: '600', style: 'italic' },
  ],
  display: 'swap',
  declarations: [{ prop: 'unicode-range', value: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD' }],
  // the ext face (next in the list) must get first pick of accented
  // letters, so no metric-matched Times fallback in between
  adjustFontFallback: false,
});

export const cormorantExt = localFont({
  src: [
    { path: '../app/fonts/cormorant-garamond-latin-ext-400-normal.woff2', weight: '400', style: 'normal' },
    { path: '../app/fonts/cormorant-garamond-latin-ext-400-italic.woff2', weight: '400', style: 'italic' },
    { path: '../app/fonts/cormorant-garamond-latin-ext-500-normal.woff2', weight: '500', style: 'normal' },
    { path: '../app/fonts/cormorant-garamond-latin-ext-500-italic.woff2', weight: '500', style: 'italic' },
    { path: '../app/fonts/cormorant-garamond-latin-ext-600-normal.woff2', weight: '600', style: 'normal' },
    { path: '../app/fonts/cormorant-garamond-latin-ext-600-italic.woff2', weight: '600', style: 'italic' },
  ],
  display: 'swap',
  preload: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF' }],
  fallback: ['Cormorant Garamond', 'Times New Roman', 'serif'],
  adjustFontFallback: 'Times New Roman',
});

export const interLatin = localFont({
  src: [
    { path: '../app/fonts/inter-latin-300-normal.woff2', weight: '300', style: 'normal' },
    { path: '../app/fonts/inter-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: '../app/fonts/inter-latin-500-normal.woff2', weight: '500', style: 'normal' },
  ],
  display: 'swap',
  declarations: [{ prop: 'unicode-range', value: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD' }],
  adjustFontFallback: false,
});

export const interExt = localFont({
  src: [
    { path: '../app/fonts/inter-latin-ext-300-normal.woff2', weight: '300', style: 'normal' },
    { path: '../app/fonts/inter-latin-ext-400-normal.woff2', weight: '400', style: 'normal' },
    { path: '../app/fonts/inter-latin-ext-500-normal.woff2', weight: '500', style: 'normal' },
  ],
  display: 'swap',
  preload: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF' }],
  fallback: ['Inter', 'system-ui', 'sans-serif'],
  adjustFontFallback: 'Arial',
});

/** CSS variables for <html>: the same names the app has always used. */
export const fontVariables = {
  '--font-cormorant': `${cormorantLatin.style.fontFamily}, ${cormorantExt.style.fontFamily}`,
  '--font-inter': `${interLatin.style.fontFamily}, ${interExt.style.fontFamily}`,
} as React.CSSProperties;
