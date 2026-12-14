/**
 * Time formatting and the local <-> UTC boundary.
 *
 * Everything is stored as `timestamptz` (an absolute instant) and rendered in a
 * named IANA zone. `<input type="datetime-local">` is the one place that
 * boundary is easy to get wrong: it produces and consumes a wall-clock string
 * with no zone, so it must be converted explicitly in both directions.
 * Getting this wrong silently corrupts every derived interval.
 *
 * Every formatter below takes the zone as a required argument. It used to be
 * implicit -- `Intl.DateTimeFormat(undefined, ...)` -- which resolves to the
 * *browser's* zone in a client component and the *server's* zone (UTC on
 * Vercel) in a server component. The same instant therefore rendered as two
 * different clock times depending on where the formatting happened, and any
 * grouping by day would bucket a late-evening meal into the following one.
 * Requiring the argument makes that failure impossible to reintroduce by
 * accident.
 */

/** Fallback when no profile zone is known. Never guess a real zone. */
export const DEFAULT_TIME_ZONE = "UTC";

/**
 * The zone the current browser is in. Client-side only -- on the server this
 * reports the host's zone, which is exactly the bug this module exists to
 * prevent.
 */
export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_TIME_ZONE;
}

/**
 * `Date` -> the "YYYY-MM-DDTHH:mm" a datetime-local input expects.
 *
 * Deliberately still in the *browser's* zone rather than the subject's: the
 * person typing is reading a clock on the wall in front of them, and silently
 * reinterpreting their input in another zone would be worse than the
 * inconsistency it fixes. This matters only when a contributor logs from a
 * different zone to the subject, which cannot happen until the shared-subject
 * model lands -- revisit it there.
 */
export function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

/**
 * The value of a datetime-local input -> an ISO-8601 string with offset.
 *
 * `new Date("2026-08-09T13:30")` is parsed as local time by every current
 * engine, which is what we want; `toISOString()` then converts to UTC for
 * storage.
 */
export function fromLocalInputValue(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid date/time: ${value}`);
  }
  return parsed.toISOString();
}

/** Human-readable duration, e.g. 275 -> "4h 35m". Zone-independent. */
export function formatGap(minutes: number | null): string {
  if (minutes === null || Number.isNaN(minutes)) return "—";
  if (minutes < 1) return "less than a minute";

  const hours = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);

  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

/**
 * Constructing an `Intl.DateTimeFormat` is expensive relative to formatting
 * with one, and the history screen formats a hundred rows against the same
 * zone. Cached per (kind, zone) rather than rebuilt per call.
 */
const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatter(kind: string, timeZone: string, options: Intl.DateTimeFormatOptions) {
  const key = `${kind}:${timeZone}`;
  let cached = formatterCache.get(key);
  if (!cached) {
    cached = new Intl.DateTimeFormat("en-GB", { ...options, timeZone });
    formatterCache.set(key, cached);
  }
  return cached;
}

export function formatDateTime(iso: string, timeZone: string): string {
  return formatter("datetime", timeZone, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function formatTime(iso: string, timeZone: string): string {
  return formatter("time", timeZone, {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

/**
 * Pull named parts out of a formatted date rather than parsing the assembled
 * string. `formatToParts` is the only way to get zone-correct Y/M/D without
 * depending on a locale's ordering, and it sidesteps the "24:00" that some ICU
 * versions emit for midnight under hourCycle h23.
 */
function parts(iso: string, timeZone: string): Record<string, string> {
  const formatted = formatter("parts", timeZone, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));

  const out: Record<string, string> = {};
  for (const part of formatted) out[part.type] = part.value;
  return out;
}

/**
 * Sortable local date for spreadsheet export -- "Mon, 9 Aug" reads well in the
 * app but sorts and parses badly in Excel/Sheets.
 */
export function formatCsvDate(iso: string, timeZone: string): string {
  const p = parts(iso, timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

export function formatCsvTime(iso: string, timeZone: string): string {
  const p = parts(iso, timeZone);
  // h23 renders midnight as "24" in some ICU builds; normalize to "00" so the
  // time always sorts before 01:00 on the same date.
  const hour = p.hour === "24" ? "00" : p.hour;
  return `${hour}:${p.minute}`;
}

/**
 * The calendar date an instant falls on, in the given zone. This is the
 * grouping key every future daily analysis needs -- a meal at 23:30 and an
 * episode at 00:30 are on different days, and which days they are depends
 * entirely on the zone.
 */
export function dayKey(iso: string, timeZone: string): string {
  return formatCsvDate(iso, timeZone);
}
