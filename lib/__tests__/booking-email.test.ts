import { describe, expect, it } from 'vitest';
import { bookingEmail } from '../booking-email';

const base = {
  couple_names: 'Sarah & James <3',
  wedding_date: '2027-06-12',
  tier: 'signature',
  amount_paid_cents: 17900,
  guestUrl: 'https://cam.example/event/sarah-and-james-2027',
  portalUrl: 'https://cam.example/event/sarah-and-james-2027/portal/abcd-efgh-jkmn',
  tableCardUrl: 'https://cam.example/event/sarah-and-james-2027/qr',
};

describe('bookingEmail', () => {
  const m = bookingEmail(base);
  it('names the date and package and includes every link', () => {
    expect(m.subject).toContain('June 12, 2027');
    for (const url of [base.guestUrl, base.portalUrl, base.tableCardUrl]) {
      expect(m.text).toContain(url);
      expect(m.html).toContain(url);
    }
    expect(m.text).toContain('Signature');
    expect(m.text).toContain('$179 CAD');
  });
  it('escapes names in the HTML', () => {
    expect(m.html).toContain('Sarah &amp; James &lt;3');
    expect(m.html).not.toContain('James <3');
  });
  it('includes the refund policy', () => {
    expect(m.text).toMatch(/Full refund/);
  });
  it('shows a promo price when one was used', () => {
    expect(bookingEmail({ ...base, amount_paid_cents: 0 }).text).toContain('$0 CAD');
  });
});
