// Cayman Islands public holidays. Clients cannot book on these days (the public
// availability and the booking endpoints treat them as closed). Dates are the
// OBSERVED dates (a holiday on a weekend moves to its substitute weekday).
//
// 2026 is from the official CIG list (gov.ky/public-holidays). 2027 is from a
// secondary source and should be confirmed against gov.ky when published; the
// 2027 year-end substitute days in particular are provisional.
//
// EXTEND THIS YEARLY: add the next year's observed dates before clients can book
// that far ahead. A date not listed here is simply bookable (fails open), so the
// only risk of forgetting is a holiday staying open, never a workday wrongly shut.
const CAYMAN_HOLIDAYS: Record<string, string> = {
  // 2026 (official)
  "2026-01-01": "New Year's Day",
  "2026-01-26": "National Heroes Day",
  "2026-02-18": "Ash Wednesday",
  "2026-04-03": "Good Friday",
  "2026-04-06": "Easter Monday",
  "2026-05-04": "Emancipation Day",
  "2026-05-18": "Discovery Day",
  "2026-06-15": "King's Birthday",
  "2026-07-06": "Constitution Day",
  "2026-11-09": "Remembrance Day",
  "2026-12-25": "Christmas Day",
  "2026-12-28": "Boxing Day (observed)",
  // 2027 (provisional)
  "2027-01-01": "New Year's Day",
  "2027-01-25": "National Heroes Day",
  "2027-02-10": "Ash Wednesday",
  "2027-03-26": "Good Friday",
  "2027-03-29": "Easter Monday",
  "2027-05-03": "Emancipation Day",
  "2027-05-17": "Discovery Day",
  "2027-06-21": "King's Birthday",
  "2027-07-05": "Constitution Day",
  "2027-11-08": "Remembrance Day",
  "2027-12-27": "Boxing Day (observed)",
};

/** The holiday name for a Cayman calendar date ("YYYY-MM-DD"), or null if it's a
 *  normal day. */
export function caymanHoliday(dateStr: string): string | null {
  return CAYMAN_HOLIDAYS[(dateStr || "").slice(0, 10)] ?? null;
}

export const isCaymanHoliday = (dateStr: string): boolean => caymanHoliday(dateStr) !== null;
