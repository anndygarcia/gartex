// Canonical COI-expiry date math.
//
// A COI expiry is a CALENDAR date ("2026-12-06" means December 6), not an
// instant. Two traps made the day count drift, and both of them showed up
// as real bugs:
//
//   1. `new Date('2026-12-06')` parses as UTC midnight, which is still
//      December 5 in Texas -- so every policy read one day closer to
//      lapsing than it really was.
//   2. comparing that UTC instant against a wall-clock timestamp made the
//      answer depend on the HOUR. The same policy read "10 days left" at
//      17:00 and "9 days left" at 18:00, which flipped a 30-day policy
//      between amber and red for no reason at all.
//
// So: reduce every value to a CALENDAR DAY in the business timezone and
// subtract. The result is an exact whole number of days, stable for the
// whole day, and identical whether it is computed in the browser (Anndy's
// Mac) or on the server (Cloudflare Workers, which runs UTC).
//
// This file is the server-side copy. network/dashboard.js carries an
// identical implementation for the browser, because the dashboard is
// served as a plain static script and cannot import a module. The node
// suite runs ONE corpus through both copies, so the "COI expiring" KPI
// can never disagree with the pill it summarizes.

export const COI_WARN_DAYS = 30;
export const COI_SOON_DAYS = 60;

// Houston. The campaign, the shifts, and Anndy's calendar are all Central.
export const COI_TZ = 'America/Chicago';

// The calendar day (as a UTC midnight stamp) of an instant, in the
// business timezone. Intl does the timezone maths, so this is correct
// across the CDT/CST daylight-saving change without any offset tables.
function businessDayStamp(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: COI_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const p = {};
  for (const part of parts) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  if (!Number.isFinite(p.year) || !Number.isFinite(p.month) || !Number.isFinite(p.day)) {
    return null;
  }
  return Date.UTC(p.year, p.month - 1, p.day);
}

// The calendar day of an expiry value. A bare YYYY-MM-DD is already a
// calendar date, so it is taken at face value -- NOT re-read through a
// timezone, which is what shifted it a day west of UTC.
function expiryDayStamp(raw) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (m) return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(raw);
  if (!Number.isFinite(d.getTime())) return null;
  return businessDayStamp(d);
}

// Days left on a policy. Negative once it has lapsed. null when there is
// no usable date -- never 0 for "unknown", so a blank field cannot
// masquerade as a policy expiring today.
export function coiDaysLeft(expiry, now) {
  if (!expiry) return null;
  const raw = String(expiry).trim();
  if (!raw) return null;
  const exp = expiryDayStamp(raw);
  if (exp === null) return null;
  const base = now == null ? new Date() : new Date(Number(now));
  if (!Number.isFinite(base.getTime())) return null;
  const baseDay = businessDayStamp(base);
  if (baseDay === null) return null;
  return Math.round((exp - baseDay) / 86400000);
}

// 'bad' (lapses within 30 days) / 'warn' (within 60) / 'ok' / 'expired'
// / null for no usable date.
export function coiSeverity(expiry, now) {
  const days = coiDaysLeft(expiry, now);
  if (days === null) return null;
  if (days < 0) return 'expired';
  if (days <= COI_WARN_DAYS) return 'bad';
  if (days <= COI_SOON_DAYS) return 'warn';
  return 'ok';
}

// A short human label, e.g. "12 days left".
export function coiExpiryLabel(expiry, now) {
  const days = coiDaysLeft(expiry, now);
  if (days === null) return '';
  if (days < 0) return `expired ${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ago`;
  if (days === 0) return 'expires today';
  return `${days} day${days === 1 ? '' : 's'} left`;
}
