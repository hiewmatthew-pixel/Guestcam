'use client';

import { useState } from 'react';

export default function CopyLink({ url, label, primary = false }: { url: string; label: string; primary?: boolean }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* the link is visible to copy by hand */
    }
  }
  return (
    <div className="mt-4">
      <p className="break-all rounded-sm bg-cream px-3 py-2 font-mono text-[12px] text-ink/80 border border-warm-gray-light">{url}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <a
          href={url}
          className={`inline-flex min-h-11 items-center px-4 text-[10px] uppercase tracking-widest ${
            primary ? 'bg-ink text-cream' : 'border border-ink text-ink'
          }`}
        >
          {label}
        </a>
        <button type="button" onClick={copy} className="inline-flex min-h-11 items-center px-4 border border-ink/30 text-[10px] uppercase tracking-widest text-ink">
          <span role="status" aria-live="polite">{copied ? 'copied ✓' : 'copy link'}</span>
        </button>
      </div>
    </div>
  );
}
