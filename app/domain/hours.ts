import type { Interval, Shop, WeekHours } from "./types";

// A shop lives by the clock on its own wall. Everything here takes the shop's time zone and
// is pure, so the server, the browser and the tests agree to the minute.

export const MINUTE = 60_000;
export const DAY = 86_400_000;

export type Schedule = Pick<Shop, "hours" | "timezone">;

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const WEEKDAYS_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Slow to build, safe to share.
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23",
      year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
    });
    formatters.set(zone, f);
  }
  return f;
}

export function validZone(zone: string): boolean {
  try {
    formatter(zone);
    return true;
  } catch {
    return false;
  }
}

/** What the wall clock shows at this moment, written as if it were UTC so that plain arithmetic works on it. */
function wall(ts: number, zone: string): number {
  const p: Record<string, number> = {};
  for (const { type, value } of formatter(zone).formatToParts(ts)) p[type] = Number(value);
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
}

const offset = (ts: number, zone: string) => wall(ts, zone) - Math.floor(ts / 1000) * 1000;

/**
 * The moment at which the wall clock shows this. In the night the clocks go back it shows some
 * times twice, and the first one counts. In the night they go forward it skips some, and those
 * move on by the skipped hour: a shop open until 2 closes when the clock jumps from 2 to 3.
 */
function moment(wallTime: number, zone: string): number {
  const before = wallTime - offset(wallTime - DAY, zone);
  const after = wallTime - offset(wallTime + DAY, zone);
  const shown = [before, after].filter((ts) => wall(ts, zone) === wallTime);
  return shown.length ? Math.min(...shown) : before;
}

/** Days since 1970 on the shop's calendar. */
export const dayOf = (ts: number, zone: string) => Math.floor(wall(ts, zone) / DAY);

/** The moment the wall clock shows `minutes` past midnight of that day. May run past 1440. */
export const atMinute = (day: number, minutes: number, zone: string) => moment(day * DAY + minutes * MINUTE, zone);

/** 0 = Monday. 1970-01-01 was a Thursday. */
export const weekdayOf = (day: number) => (((day + 3) % 7) + 7) % 7;

export interface Span {
  from: number;
  to: number;
}

/**
 * Opening hours as absolute spans, starting with yesterday (its night may reach into
 * today), touching spans merged, so "is it open" and "when next" are plain comparisons.
 */
export function spans({ hours, timezone }: Schedule, now: number, days = 9): Span[] {
  const out: Span[] = [];
  const today = dayOf(now, timezone);
  for (let day = today - 1; day < today + days; day++) {
    for (const { open, close } of hours[weekdayOf(day)] ?? []) {
      const [from, to] = [atMinute(day, open, timezone), atMinute(day, close, timezone)];
      if (to > from) out.push({ from, to });
    }
  }
  out.sort((a, b) => a.from - b.from);
  const merged: Span[] = [];
  for (const span of out) {
    const last = merged[merged.length - 1];
    if (last && span.from <= last.to) last.to = Math.max(last.to, span.to);
    else merged.push({ ...span });
  }
  return merged;
}

export interface OpenState {
  open: boolean;
  /** End of the current span when open. */
  closesAt: number | null;
  /** Start of the next span when closed. */
  opensAt: number | null;
}

export function openState(shop: Schedule, now: number): OpenState {
  for (const span of spans(shop, now)) {
    if (span.to <= now) continue;
    if (span.from <= now) return { open: true, closesAt: span.to, opensAt: null };
    return { open: false, closesAt: null, opensAt: span.from };
  }
  return { open: false, closesAt: null, opensAt: null };
}

/** The first moment work of the given length can be finished inside opening hours. */
export function earliestReady(shop: Schedule, notBefore: number, workMinutes: number): number | null {
  const work = workMinutes * MINUTE;
  for (const span of spans(shop, notBefore)) {
    const ready = Math.max(span.from, notBefore) + work;
    if (ready <= span.to) return Math.ceil(ready / MINUTE) * MINUTE;
  }
  return null;
}

/** Whether something can be handed over at this time, given the work it needs. */
export function fitsAt(shop: Schedule, at: number, workMinutes: number): boolean {
  return spans(shop, at - DAY, 3).some((s) => at >= s.from + Math.min(workMinutes, 60) * MINUTE && at <= s.to);
}

const two = (n: number) => String(n).padStart(2, "0");

/** 660 -> "11 am", 1110 -> "6:30 pm", 1560 -> "2 am", 720 -> "noon" */
export function clockOf(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  if (m === 0) return "midnight";
  if (m === 720) return "noon";
  return `${Math.floor(m / 60) % 12 || 12}${m % 60 ? ":" + two(m % 60) : ""} ${m < 720 ? "am" : "pm"}`;
}

export function clock(ts: number, zone: string): string {
  return clockOf(Math.floor((wall(ts, zone) % DAY) / MINUTE));
}

export function dayLabel(ts: number, now: number, zone: string): string {
  const day = dayOf(ts, zone);
  const diff = day - dayOf(now, zone);
  if (diff === 0) return "today";
  if (diff === 1) return "tomorrow";
  if (diff > 1 && diff < 7) return WEEKDAYS[weekdayOf(day)]!;
  const date = new Date(day * DAY);
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

/** "today at 8:30 pm", "tomorrow at 11 am", "Friday at noon" */
export function when(ts: number, now: number, zone: string): string {
  return `${dayLabel(ts, now, zone)} at ${clock(ts, zone)}`;
}

/** "2026-12-31T19:30:00-05:00": the shop's own time, with its distance to UTC. */
export function isoLocal(ts: number, zone: string): string {
  const minutes = Math.round(offset(ts, zone) / MINUTE);
  const abs = Math.abs(minutes);
  return `${new Date(wall(ts, zone)).toISOString().slice(0, 16)}:00${minutes < 0 ? "-" : "+"}${two(Math.floor(abs / 60))}:${two(abs % 60)}`;
}

/** Accepts ISO 8601; a time without a zone means the shop's own, because that is where the door is. */
export function parseTime(text: string, zone: string): number | null {
  const t = text.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(t)) return null;
  const zoned = /(Z|[+-]\d{2}:?\d{2})$/i.test(t);
  const ts = Date.parse(zoned ? t : t + "Z");
  if (!Number.isFinite(ts)) return null;
  return zoned ? ts : moment(Math.floor(ts / 1000) * 1000, zone);
}

export function describeDay(intervals: Interval[]): string {
  if (!intervals.length) return "Closed";
  return intervals
    .map((i) => (i.open === 0 && i.close === 1440 ? "24 hours" : `${clockOf(i.open)}–${clockOf(i.close)}`))
    .join(", ");
}

/** Neighboring days with the same hours on one line: "Mon–Fri 10 am–10 pm". */
export function describeWeek(hours: WeekHours): { days: string; hours: string }[] {
  const rows: { from: number; to: number; hours: string }[] = [];
  hours.forEach((day, i) => {
    const text = describeDay(day);
    const last = rows[rows.length - 1];
    if (last && last.hours === text) last.to = i;
    else rows.push({ from: i, to: i, hours: text });
  });
  return rows.map((r) => ({
    days: r.from === 0 && r.to === 6 ? "Every day" : r.from === r.to ? WEEKDAYS_SHORT[r.from]! : `${WEEKDAYS_SHORT[r.from]}–${WEEKDAYS_SHORT[r.to]}`,
    hours: r.hours,
  }));
}
