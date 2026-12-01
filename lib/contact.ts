// Every customer-facing contact point routes here. Online bookings pay
// through Stripe (/book/[tier]); invoices on request go through ShootProof.
export const CONTACT_EMAIL = 'hello@goldenglancestudio.com';

export function mailto(subject?: string, body?: string): string {
  const q = [
    subject ? `subject=${encodeURIComponent(subject)}` : '',
    body ? `body=${encodeURIComponent(body)}` : '',
  ].filter(Boolean).join('&');
  return `mailto:${CONTACT_EMAIL}${q ? `?${q}` : ''}`;
}
