// Cancellation & refund policy for GlanceCam bookings. One place to edit:
// the terms page, booking page and pricing FAQ all read from here.

export const REFUND = {
  fullRefundDays: 30, // cancel at least this many days before the wedding: full refund
  partialRefundPercent: 50, // cancel later than that, up to 7 days before: this share back
  noRefundDays: 7, // inside this many days (or after the camera is used): no refund
  refundBusinessDays: '5–10', // how long the bank takes to show it
} as const;

/** One line for the booking page and pricing FAQ. */
export const REFUND_SUMMARY = `Full refund if you cancel ${REFUND.fullRefundDays}+ days before your wedding, ${REFUND.partialRefundPercent}% up to ${REFUND.noRefundDays} days before. Date changes are free.`;
