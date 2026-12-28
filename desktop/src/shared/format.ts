// Small formatters shared by the status logic and the renderer.

export function count(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export function bytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export function hours(h: number): string {
  if (h < 1) return 'under an hour';
  if (h < 1.5) return 'about an hour';
  if (h < 36) return `about ${Math.round(h)} hours`;
  const d = Math.round(h / 24);
  return d === 1 ? 'about a day' : `about ${d} days`;
}

// "1 to 2 days", "a few hours to 30 days"
export function waitRange([lo, hi]: [number, number]): string {
  const part = (h: number) => (h < 1.5 ? 'an hour' : h === 24 ? 'a day' : h < 36 ? `${Math.round(h)} hours` : `${Math.round(h / 24)} days`);
  if (lo === hi) return part(lo);
  return `${part(lo)} to ${part(hi)}`;
}

export function ago(iso: string | undefined | null, now: Date): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, (now.getTime() - t) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 36 * 3600) return `${Math.round(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  return d <= 1 ? 'yesterday' : `${d} days ago`;
}

// A record's time as the clock had it where you were: a date whose UTC reading is that clock's. Records come with the
// offset they had ("2024-02-14T22:05:00-06:00"), and what's in the string is what's shown, whatever zone this Mac is in
// now. A moment alone ("…Z", like the app's own times) is by this Mac's clock; a day with no time, at its noon.
export function wall(iso: string | undefined | null): Date | null {
  const own = /^(\d{4}-\d\d-\d\d)(?:T(\d\d:\d\d[\d:.]*)([+-][\d:]+)?)?$/.exec(iso ?? '');
  const d = new Date(own ? `${own[1]}T${own[2] ?? '12:00'}Z` : iso || NaN);
  if (Number.isNaN(d.getTime())) return null;
  return own ? d : new Date(d.getTime() - d.getTimezoneOffset() * 60_000);
}

// That, in words: byClock('2024-02-14T22:05:00-06:00', { hour: 'numeric', minute: '2-digit' }) is "10:05 PM" anywhere.
export function byClock(iso: string | undefined | null, how: Intl.DateTimeFormatOptions, locale?: string): string {
  return wall(iso)?.toLocaleString(locale, { ...how, timeZone: 'UTC' }) ?? '';
}

// When it was, to sort by: as text, times in two zones don't compare. 0 for none.
export const msOf = (iso: string | undefined | null): number => Date.parse(iso ?? '') || 0;

// For a source's first and last: midnight at Greenwich is a whole day, as all-day events and Health's days are kept.
const dated = (iso: string | undefined | null) => (iso && /T00:00:00(Z|\+00:00)$/.test(iso) ? iso.slice(0, 10) : iso);

// The same time as a moment, never a whole day: for records that are, like a message sent at midnight at Greenwich.
export const moment = <T extends string | null>(iso: T) => iso?.replace(/(T00:00:00)(Z|\+00:00)$/, '$1.000Z') as T ?? iso;

export function day(iso: string | undefined | null): string {
  return byClock(dated(iso), { month: 'short', day: 'numeric', year: 'numeric' }, 'en-US');
}

export function year(iso: string | undefined | null): string {
  return String(wall(dated(iso))?.getUTCFullYear() ?? '');
}

// Whether a time is on a day after today: a calendar's can be, and when its first is, all of it is still to come.
export function toCome(iso: string | undefined | null, now: Date): boolean {
  const d = wall(dated(iso));
  return !!d && new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) > now;
}

// Where a history starts: "Since 2019", or "Coming up Mar 1, 2032" when all of it is still to come.
export function starts(first: string | undefined | null, now: Date, since = 'Since'): { label: string; value: string } {
  return toCome(first, now) ? { label: 'Coming up', value: day(first) } : { label: since, value: year(first) };
}

// "2019 to 2026", or the one year.
export function years(first: string | null | undefined, last: string | null | undefined): string {
  const a = year(first), b = year(last);
  return a && b && a !== b ? `${a} to ${b}` : a;
}

// "2019 to now", "2014 to Oct 5, 2026"
export function range(first: string | null | undefined, last: string | null | undefined, now: Date): string {
  if (!first && !last) return '';
  const a = year(first);
  if (!last) return a;
  const daysOld = (now.getTime() - Date.parse(last)) / 86400000;
  const ahead = !!first && Date.parse(first) > now.getTime(); // all of it still to come (a calendar)
  const b = daysOld < 14 && !ahead ? 'now' : day(last);
  if (!a) return b;
  // Within one year, the year said once: "Mar 3 to Jan 1, 2024", or the day itself.
  if (b !== 'now' && year(last) === a) return day(first) === day(last) ? day(last) : `${day(first).replace(/, \d{4}$/, '')} to ${day(last)}`;
  return `${a} to ${b}`;
}

export function list(items: string[]): string {
  if (items.length <= 1) return items.join('');
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
