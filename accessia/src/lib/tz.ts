// Conversions de fuseau horaire sans dépendance (Intl). Les journées de présence sont calculées dans le fuseau du site.

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    fmtCache.set(tz, f);
  }
  return f;
}

export type LocalParts = { date: string; minutes: number; time: string; seconds: number };

/** Date et heure locales d'un instant dans un fuseau. */
export function toLocal(instant: Date, tz: string): LocalParts {
  const p: Record<string, string> = {};
  for (const part of fmt(tz).formatToParts(instant)) p[part.type] = part.value;
  const h = Number(p.hour), m = Number(p.minute), s = Number(p.second);
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: h * 60 + m, seconds: s, time: `${p.hour}:${p.minute}` };
}

/** Décalage (ms) du fuseau par rapport à UTC à un instant donné. */
function offsetMs(instant: Date, tz: string): number {
  const l = toLocal(instant, tz);
  const asUtc = Date.parse(`${l.date}T00:00:00Z`) + l.minutes * 60_000 + l.seconds * 1000;
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** Instant correspondant à une date locale + minutes depuis minuit (les minutes peuvent dépasser 1440 ou être négatives). */
export function fromLocal(date: string, minutes: number, tz: string): Date {
  const naive = Date.parse(`${date}T00:00:00Z`) + minutes * 60_000;
  let t = naive - offsetMs(new Date(naive), tz);
  t = naive - offsetMs(new Date(t), tz); // second passage pour les changements d'heure
  return new Date(t);
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 0 = lundi … 6 = dimanche */
export function weekdayIndex(date: string): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

export function todayIn(tz: string): string {
  return toLocal(new Date(), tz).date;
}

/** "08:30" ou "08:30:00" → minutes depuis minuit */
export function hmToMin(v: string): number {
  const [h, m] = v.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function minToHm(min: number): string {
  const sign = min < 0 ? "-" : "";
  const a = Math.abs(Math.round(min));
  return `${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
}

export function isValidTz(tz: string): boolean {
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; }
}

/** Décalage du fuseau par rapport à UTC, en minutes (ex. +60 pour Paris en hiver). */
export function tzOffsetMin(instant: Date, tz: string): number {
  return Math.round(offsetMs(instant, tz) / 60_000);
}

export function localStamp(instant: Date, tz: string): string {
  const l = toLocal(instant, tz);
  return `${l.date}T${l.time}:${String(l.seconds).padStart(2, "0")}`;
}
