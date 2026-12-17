// Times use the fixed UTC offset set in shared/brand.ts (zones without daylight saving time).
import { BRAND, TZ_OFFSET_MS as OFFSET_MS } from "./brand";

/** "2026-12-07T10:00" (local wall clock) -> UTC milliseconds. */
export function malaysiaInputToUtc(value: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return NaN;
  const [, y, mo, d, h, mi] = m.map(Number);
  return Date.UTC(y, mo - 1, d, h, mi) - OFFSET_MS;
}

/** UTC milliseconds -> "2026-12-07T10:00" (local wall clock) for <input type="datetime-local">. */
export function utcToMalaysiaInput(ms: number): string {
  const d = new Date(ms + OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function formatMalaysiaShort(ms: number): string {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: BRAND.timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(ms));
}
