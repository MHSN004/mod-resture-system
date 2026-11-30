export const BUSINESS_TIMEZONE = 'Asia/Karachi';

/** Business day (YYYY-MM-DD) in Pakistan time for a given instant. */
export function businessDay(at: Date = new Date(), timeZone = BUSINESS_TIMEZONE): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** Start of a Pakistan business day as a UTC instant (PKT = UTC+5, no DST). */
export function businessDayStart(day: string): Date {
  return new Date(`${day}T00:00:00+05:00`);
}
