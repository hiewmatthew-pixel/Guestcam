// Transactional email through Resend (server only). Quietly does nothing
// when RESEND_API_KEY isn't set, so bookings never fail because of email.

import 'server-only';

export const isEmailConfigured = () => Boolean(process.env.RESEND_API_KEY);
export const FROM_ADDRESS = 'GlanceCam by Golden Glance Studio <hello@goldenglancestudio.com>';

export async function sendEmail(msg: {
  to: string;
  subject: string;
  html: string;
  text: string;
  bcc?: string;
  replyTo?: string;
  idempotencyKey?: string;
}): Promise<boolean> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return false;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(msg.idempotencyKey ? { 'Idempotency-Key': msg.idempotencyKey } : {}),
    },
    body: JSON.stringify({
      from: FROM_ADDRESS,
      to: [msg.to],
      bcc: msg.bcc ? [msg.bcc] : undefined,
      reply_to: msg.replyTo,
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`email failed (${res.status}) ${detail.slice(0, 200)}`);
  }
  return true;
}
