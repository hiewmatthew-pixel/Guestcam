// The "you're booked" email: package, date, their private links and the
// change/refund policy. Pure so it can be tested and previewed.

import { formatPriceCAD, getTier } from './tiers';
import { REFUND_SUMMARY } from './policy';
import { CONTACT_EMAIL } from './contact';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export type BookingEmailInput = {
  couple_names: string;
  wedding_date: string; // YYYY-MM-DD
  tier: string;
  amount_paid_cents: number | null;
  guestUrl: string;
  portalUrl: string;
  tableCardUrl: string;
};

export function bookingEmail(e: BookingEmailInput): { subject: string; html: string; text: string } {
  const tier = getTier(e.tier);
  const date = new Date(`${e.wedding_date}T12:00:00Z`).toLocaleDateString('en-CA', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
  const paid = formatPriceCAD(e.amount_paid_cents != null ? e.amount_paid_cents / 100 : tier.price);
  const subject = `You’re booked: your GlanceCam for ${date}`;

  const text = [
    `Hi ${e.couple_names},`,
    '',
    `Thank you for booking GlanceCam ${tier.label} (${paid}) for your wedding on ${date}. Your camera is ready now.`,
    '',
    'YOUR PRIVATE PORTAL (keep this to yourselves; it manages your event)',
    e.portalUrl,
    'Your QR code, live gallery, settings and download-everything button.',
    '',
    'YOUR GUEST CAMERA (share freely; it’s what the QR code opens)',
    e.guestUrl,
    '',
    'PRINTABLE TABLE CARD',
    e.tableCardUrl,
    '',
    `Plans change? ${REFUND_SUMMARY}`,
    '',
    `Questions or changes: just reply to this email, or write to ${CONTACT_EMAIL}.`,
    '',
    'With love,',
    'Golden Glance Studio',
  ].join('\n');

  const button = (href: string, label: string, dark: boolean) =>
    `<a href="${esc(href)}" style="display:inline-block;margin:6px 6px 0 0;padding:12px 20px;font-size:12px;letter-spacing:2px;text-transform:uppercase;text-decoration:none;${
      dark ? 'background:#1A1A1A;color:#F5F1EA;' : 'border:1px solid #1A1A1A;color:#1A1A1A;'
    }">${esc(label)}</a>`;
  const link = (href: string) =>
    `<p style="margin:10px 0 0;font-family:monospace;font-size:12px;color:#555;word-break:break-all;">${esc(href)}</p>`;

  const html = `<!doctype html><html><body style="margin:0;background:#F5F1EA;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F1EA;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;font-family:Georgia,'Times New Roman',serif;color:#1A1A1A;">
<tr><td style="font-family:Arial,sans-serif;font-size:11px;letter-spacing:3px;text-transform:uppercase;color:#8A6D47;">payment received · thank you</td></tr>
<tr><td style="padding-top:12px;font-size:34px;font-style:italic;line-height:1.15;">you’re booked, ${esc(e.couple_names)}</td></tr>
<tr><td style="padding-top:16px;font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#444;">
GlanceCam <strong>${esc(tier.label)}</strong> · ${esc(paid)} · wedding on <strong>${esc(date)}</strong>. Your camera is ready now.</td></tr>
<tr><td style="padding-top:28px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid #B8956A;"><tr><td style="padding:20px;font-family:Arial,sans-serif;">
  <div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#666;">1 · your private portal</div>
  <p style="font-size:14px;line-height:1.5;color:#333;margin:8px 0 14px;">Your QR code, live gallery, settings and download-everything button. Keep this link to yourselves; anyone with it can manage your event.</p>
  ${button(e.portalUrl, 'open my portal', true)}${link(e.portalUrl)}
  </td></tr></table>
</td></tr>
<tr><td style="padding-top:16px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #E4DDD2;"><tr><td style="padding:20px;font-family:Arial,sans-serif;">
  <div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#666;">2 · your guest camera</div>
  <p style="font-size:14px;line-height:1.5;color:#333;margin:8px 0 14px;">What guests open when they scan your QR code. Share it freely.</p>
  ${button(e.guestUrl, 'open guest camera', false)}${button(e.tableCardUrl, 'printable table card', false)}${link(e.guestUrl)}
  </td></tr></table>
</td></tr>
<tr><td style="padding-top:24px;font-family:Arial,sans-serif;font-size:13px;line-height:1.6;color:#555;">
<strong>Plans change?</strong> ${esc(REFUND_SUMMARY)}<br><br>
Questions or changes: just reply to this email, or write to <a href="mailto:${CONTACT_EMAIL}" style="color:#1A1A1A;">${CONTACT_EMAIL}</a>.</td></tr>
<tr><td style="padding-top:28px;font-size:18px;font-style:italic;">With love,<br>Golden Glance Studio</td></tr>
</table></td></tr></table></body></html>`;

  return { subject, html, text };
}
