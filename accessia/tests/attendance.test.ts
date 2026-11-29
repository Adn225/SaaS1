import { test } from "node:test";
import assert from "node:assert/strict";
import { computeDay, type TimetableRule } from "../src/lib/attendance/engine.ts";
import { addDays, fromLocal, toLocal, weekdayIndex } from "../src/lib/tz.ts";

const TZ = "Africa/Abidjan"; // UTC+0, sans changement d'heure
const DAY = "2026-03-02";    // lundi
const day: TimetableRule = {
  id: "t", kind: "normal", start: 8 * 60, end: 17 * 60, checkinFrom: 5 * 60, checkinTo: 12 * 60, checkoutFrom: 12 * 60, checkoutTo: 23 * 60 + 59,
  lateGrace: 5, earlyGrace: 0, absentIfLate: 120, absentIfEarly: null, breakMin: 60, minWorkMin: 0, overtimeAfter: 30,
};
const at = (hm: string, d = DAY) => new Date(`${d}T${hm}:00Z`);
const run = (punches: string[], over: Partial<Parameters<typeof computeDay>[0]> = {}) =>
  computeDay({ date: DAY, tz: TZ, timetable: day, scheduled: true, punches: punches.map((p) => at(p)), isHoliday: false, onLeave: false, now: at("12:00", "2026-03-10"), ...over });

test("fuseaux : conversions locales", () => {
  assert.equal(toLocal(new Date("2026-07-01T22:30:00Z"), "Europe/Paris").date, "2026-07-02");
  assert.equal(toLocal(new Date("2026-07-01T22:30:00Z"), "Europe/Paris").minutes, 30);
  assert.equal(fromLocal("2026-07-02", 30, "Europe/Paris").toISOString(), "2026-07-01T22:30:00.000Z");
  assert.equal(fromLocal("2026-01-15", 8 * 60, "Europe/Paris").toISOString(), "2026-01-15T07:00:00.000Z");
  assert.equal(fromLocal("2026-03-02", 25 * 60, TZ).toISOString(), "2026-03-03T01:00:00.000Z");
  assert.equal(weekdayIndex(DAY), 0);
  assert.equal(addDays("2026-02-28", 1), "2026-03-01");
});

test("journée normale : pause déduite", () => {
  const r = run(["07:55", "12:01", "13:00", "17:02"]);
  assert.equal(r.status, "normal");
  assert.equal(r.workedMin, 9 * 60 + 7 - 60);
  assert.equal(r.lateMin, 0);
  assert.equal(r.overtimeMin, 0);
});

test("tolérance de retard puis retard", () => {
  assert.equal(run(["08:05", "17:00"]).status, "normal");
  const r = run(["08:20", "17:00"]);
  assert.equal(r.status, "late");
  assert.equal(r.lateMin, 20);
});

test("départ anticipé, cumul et heures supplémentaires", () => {
  assert.deepEqual([run(["08:00", "16:30"]).status, run(["08:00", "16:30"]).earlyMin], ["early", 30]);
  assert.equal(run(["08:30", "16:00"]).status, "late_early");
  assert.equal(run(["08:00", "17:20"]).overtimeMin, 0);       // sous le seuil de 30 min
  assert.equal(run(["08:00", "19:00"]).overtimeMin, 120);
});

test("absence : aucun pointage, retard excessif, pointage manquant", () => {
  assert.equal(run([]).status, "absent");
  assert.equal(run(["10:30", "17:00"]).status, "absent");     // 150 min > 120
  assert.equal(run(["08:00"]).status, "incomplete");
  const out = run(["17:05"]);
  assert.equal(out.status, "incomplete");
  assert.ok(out.lastOut && !out.firstIn);
});

test("journée en cours : pas d'absence prématurée", () => {
  assert.equal(run([], { now: at("07:00") }).status, "in_progress");
  assert.equal(run(["08:00"], { now: at("10:00") }).status, "in_progress");
  assert.equal(run(["08:40"], { now: at("10:00") }).status, "late");
  assert.equal(run([], { now: at("13:00") }).status, "absent");
});

test("poste de nuit : sortie le lendemain", () => {
  const night: TimetableRule = { ...day, start: 22 * 60, end: 6 * 60, checkinFrom: 20 * 60, checkinTo: 1 * 60, checkoutFrom: 4 * 60, checkoutTo: 9 * 60, breakMin: 0 };
  const r = computeDay({
    date: DAY, tz: TZ, timetable: night, scheduled: true, isHoliday: false, onLeave: false, now: at("12:00", "2026-03-10"),
    punches: [at("17:00"), at("21:58"), at("06:10", "2026-03-03"), at("21:55", "2026-03-03")],
  });
  assert.equal(r.status, "normal");
  assert.equal(r.firstIn?.toISOString(), "2026-03-02T21:58:00.000Z");
  assert.equal(r.lastOut?.toISOString(), "2026-03-03T06:10:00.000Z");
  assert.equal(r.workedMin, 8 * 60 + 12);
});

test("horaire flexible : durée minimale", () => {
  const flex: TimetableRule = { ...day, kind: "flexible", start: 10 * 60, minWorkMin: 8 * 60, breakMin: 0, lateGrace: 0, overtimeAfter: 60 };
  const ok = computeDay({ date: DAY, tz: TZ, timetable: flex, scheduled: true, isHoliday: false, onLeave: false, now: at("12:00", "2026-03-10"), punches: [at("09:30"), at("18:45")] });
  assert.equal(ok.status, "normal");
  assert.equal(ok.overtimeMin, 75);
  const short = computeDay({ date: DAY, tz: TZ, timetable: flex, scheduled: true, isHoliday: false, onLeave: false, now: at("12:00", "2026-03-10"), punches: [at("09:30"), at("15:00")] });
  assert.equal(short.status, "absent");
});

test("congé, férié, repos, non planifié", () => {
  assert.equal(run([], { onLeave: true }).status, "leave");
  const h = run(["09:00", "13:00"], { isHoliday: true });
  assert.deepEqual([h.status, h.workedMin, h.overtimeMin], ["holiday", 240, 240]);
  assert.equal(run([], { timetable: null }).status, "rest");
  const u = run(["09:00", "11:00"], { timetable: null, scheduled: false });
  assert.deepEqual([u.status, u.workedMin, u.overtimeMin], ["unscheduled", 120, 0]);
});
