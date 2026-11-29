// Calcul de présence d'une journée (logique pure, testée) : premier pointage d'entrée / dernier de sortie,
// retard, départ anticipé, absence, heures supplémentaires, postes de nuit.
import { fromLocal } from "../tz.ts";

export type TimetableRule = {
  id: string;
  kind: "normal" | "flexible";
  start: number;          // minutes depuis minuit
  end: number;            // end <= start → la fin est le lendemain
  checkinFrom: number;
  checkinTo: number;
  checkoutFrom: number;
  checkoutTo: number;
  lateGrace: number;
  earlyGrace: number;
  absentIfLate: number | null;
  absentIfEarly: number | null;
  breakMin: number;
  minWorkMin: number;
  overtimeAfter: number | null;
};

export type DayStatus =
  | "normal" | "late" | "early" | "late_early" | "absent" | "incomplete" | "in_progress"
  | "leave" | "holiday" | "rest" | "unscheduled";

export const STATUS_LABELS: Record<DayStatus, string> = {
  normal: "Présent", late: "Retard", early: "Départ anticipé", late_early: "Retard + départ anticipé",
  absent: "Absent", incomplete: "Pointage manquant", in_progress: "En cours", leave: "Congé",
  holiday: "Jour férié", rest: "Repos", unscheduled: "Non planifié",
};

export type DayResult = {
  status: DayStatus;
  firstIn: Date | null;
  lastOut: Date | null;
  punches: number;
  workedMin: number;
  lateMin: number;
  earlyMin: number;
  overtimeMin: number;
};

export type DayInput = {
  date: string;                 // AAAA-MM-JJ (jour local)
  tz: string;
  timetable: TimetableRule | null;
  scheduled: boolean;           // la personne a-t-elle un planning ce jour-là (même de repos) ?
  punches: Date[];              // pointages triés, pouvant déborder sur les jours voisins
  isHoliday: boolean;
  onLeave: boolean;
  now: Date;
};

const DAY = 1440;
const diffMin = (a: Date, b: Date) => Math.floor((a.getTime() - b.getTime()) / 60_000);

/** Dernière occurrence de l'heure `t` située avant (ou à) l'ancre absolue. */
const atOrBefore = (t: number, anchor: number) => t + Math.floor((anchor - t) / DAY) * DAY;
/** Première occurrence de l'heure `t` située après (ou à) l'ancre absolue. */
const atOrAfter = (t: number, anchor: number) => t + Math.ceil((anchor - t) / DAY) * DAY;

/** Journée sans horaire (repos, férié, non planifié) : on mesure simplement l'amplitude premier/dernier pointage. */
function freeDay(input: DayInput, status: DayStatus, countAsOvertime: boolean): DayResult {
  const from = fromLocal(input.date, 0, input.tz).getTime();
  const to = fromLocal(input.date, DAY, input.tz).getTime();
  const own = input.punches.filter((p) => p.getTime() >= from && p.getTime() < to);
  const firstIn = own[0] ?? null;
  const lastOut = own.length > 1 ? own[own.length - 1] : null;
  const worked = firstIn && lastOut ? diffMin(lastOut, firstIn) : 0;
  return { status, firstIn, lastOut, punches: own.length, workedMin: worked, lateMin: 0, earlyMin: 0, overtimeMin: countAsOvertime ? worked : 0 };
}

export function computeDay(input: DayInput): DayResult {
  const t = input.timetable;
  if (input.onLeave) return freeDay(input, "leave", false);
  if (input.isHoliday) return freeDay(input, "holiday", true);
  if (!t) return freeDay(input, input.scheduled ? "rest" : "unscheduled", input.scheduled);

  const startAbs = t.start;
  const endAbs = t.end > t.start ? t.end : t.end + DAY;
  const inFrom = atOrBefore(t.checkinFrom, startAbs);
  const inTo = t.kind === "flexible" ? atOrAfter(t.checkoutTo, endAbs) : atOrAfter(t.checkinTo, startAbs);
  const outFrom = t.kind === "flexible" ? inFrom : atOrBefore(t.checkoutFrom, endAbs);
  const outTo = atOrAfter(t.checkoutTo, endAbs);

  const at = (m: number) => fromLocal(input.date, m, input.tz);
  const start = at(startAbs), end = at(endAbs);
  const tInFrom = at(inFrom).getTime(), tInTo = at(inTo).getTime(), tOutFrom = at(outFrom).getTime(), tOutTo = at(outTo).getTime();
  const windowEnd = Math.max(tInTo, tOutTo);

  const valid = input.punches.filter((p) => p.getTime() >= tInFrom && p.getTime() <= windowEnd);
  let firstIn = valid.find((p) => p.getTime() <= tInTo) ?? null;
  let lastOut: Date | null = null;
  for (let i = valid.length - 1; i >= 0; i--) {
    const p = valid[i];
    if (p.getTime() >= tOutFrom && p.getTime() <= tOutTo && p !== firstIn) { lastOut = p; break; }
  }
  // Pointage unique situé dans les deux fenêtres : entrée s'il est plus proche du début de poste, sinon sortie
  if (firstIn && !lastOut && valid.length === 1 && firstIn.getTime() >= tOutFrom) {
    const mid = (start.getTime() + end.getTime()) / 2;
    if (firstIn.getTime() > mid) { lastOut = firstIn; firstIn = null; }
  }

  const res: DayResult = { status: "normal", firstIn, lastOut, punches: valid.length, workedMin: 0, lateMin: 0, earlyMin: 0, overtimeMin: 0 };
  const dayOver = input.now.getTime() > tOutTo;

  if (!firstIn && !lastOut) {
    // Passé la fenêtre d'entrée sans aucun pointage, la journée est une absence
    res.status = dayOver || input.now.getTime() > tInTo ? "absent" : "in_progress";
    return res;
  }

  if (firstIn) {
    const late = diffMin(firstIn, start);
    if (late > t.lateGrace) res.lateMin = late;
  }
  if (lastOut) {
    const early = diffMin(end, lastOut);
    if (t.kind === "normal" && early > t.earlyGrace) res.earlyMin = early;
  }
  if (firstIn && lastOut) {
    res.workedMin = Math.max(0, diffMin(lastOut, firstIn) - t.breakMin);
    if (t.overtimeAfter !== null) {
      const extra = t.kind === "flexible" ? res.workedMin - t.minWorkMin : diffMin(lastOut, end);
      if (extra >= Math.max(1, t.overtimeAfter)) res.overtimeMin = extra;
    }
  }

  if (!firstIn || !lastOut) {
    res.status = dayOver ? "incomplete" : "in_progress";
    if (!dayOver && res.lateMin > 0) res.status = "late";
    return res;
  }
  const absent =
    (t.absentIfLate !== null && res.lateMin > t.absentIfLate) ||
    (t.absentIfEarly !== null && res.earlyMin > t.absentIfEarly) ||
    (t.minWorkMin > 0 && res.workedMin < t.minWorkMin);
  if (absent) res.status = "absent";
  else if (res.lateMin > 0 && res.earlyMin > 0) res.status = "late_early";
  else if (res.lateMin > 0) res.status = "late";
  else if (res.earlyMin > 0) res.status = "early";
  return res;
}
