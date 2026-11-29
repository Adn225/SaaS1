// Service de présence : rassemble pointages, plannings, congés et jours fériés puis stocke le résultat par jour.
import { exec, q } from "../db.ts";
import { addDays, eachDay, fromLocal, hmToMin, todayIn, weekdayIndex } from "../tz.ts";
import { computeDay, type DayResult, type TimetableRule } from "../attendance/engine.ts";

function toRule(t: any): TimetableRule {
  return {
    id: t.id, kind: t.kind, start: hmToMin(t.start_time), end: hmToMin(t.end_time),
    checkinFrom: hmToMin(t.checkin_from), checkinTo: hmToMin(t.checkin_to),
    checkoutFrom: hmToMin(t.checkout_from), checkoutTo: hmToMin(t.checkout_to),
    lateGrace: t.late_grace_min, earlyGrace: t.early_grace_min,
    absentIfLate: t.absent_if_late_min, absentIfEarly: t.absent_if_early_min,
    breakMin: t.break_min, minWorkMin: t.min_work_min, overtimeAfter: t.overtime_after_min,
  };
}

type Assignment = { shift_id: string; person_id: string | null; department_id: string | null; start_date: string; end_date: string | null };

/** Recalcule les journées [from, to] (bornées à aujourd'hui) pour toute l'organisation ou quelques personnes. */
export async function recalcAttendance(orgId: string, tz: string, from: string, to: string, personIds?: string[]): Promise<number> {
  const today = todayIn(tz);
  if (to > today) to = today;
  if (from > to) return 0;
  const days = eachDay(from, to);
  const persons = await q<{ id: string; department_id: string | null; hired_on: string | null; resigned_on: string | null }>(
    `select id, department_id, hired_on, resigned_on from persons
      where org_id = $1 and (status = 'active' or resigned_on >= $2) ${personIds ? "and id = any($3)" : ""}`,
    personIds ? [orgId, from, personIds] : [orgId, from],
  );
  if (persons.length === 0) return 0;
  const ids = persons.map((p) => p.id);

  const rangeStart = fromLocal(addDays(from, -1), 0, tz);
  const rangeEnd = fromLocal(addDays(to, 2), 0, tz);
  const [timetables, shifts, assignments, holidays, leaves, departments, punchRows, manual] = await Promise.all([
    q("select * from timetables where org_id = $1", [orgId]),
    q<{ id: string; pattern: (string | null)[] }>("select id, pattern from shifts where org_id = $1", [orgId]),
    q<Assignment>(
      "select shift_id, person_id, department_id, start_date, end_date from shift_assignments where org_id = $1 and start_date <= $3 and (end_date is null or end_date >= $2) order by start_date desc, created_at desc",
      [orgId, from, to],
    ),
    q<{ day: string }>("select day from holidays where org_id = $1 and day between $2 and $3", [orgId, from, to]),
    q<{ person_id: string; start_date: string; end_date: string }>("select person_id, start_date, end_date from leaves where org_id = $1 and start_date <= $3 and end_date >= $2", [orgId, from, to]),
    q<{ id: string; parent_id: string | null }>("select id, parent_id from departments where org_id = $1", [orgId]),
    q<{ person_id: string; at: Date }>(
      `select e.person_id, e.occurred_at as at from events e join devices d on d.id = e.device_id
        where e.org_id = $1 and e.category = 'access_granted' and d.is_attendance
          and e.person_id = any($2) and e.occurred_at >= $3 and e.occurred_at < $4`,
      [orgId, ids, rangeStart, rangeEnd],
    ),
    q<{ person_id: string; at: Date }>("select person_id, at from manual_punches where org_id = $1 and person_id = any($2) and at >= $3 and at < $4", [orgId, ids, rangeStart, rangeEnd]),
  ]);

  const rules = new Map(timetables.map((t) => [t.id as string, toRule(t)]));
  const shiftById = new Map(shifts.map((s) => [s.id, s.pattern]));
  const holidaySet = new Set(holidays.map((h) => h.day));
  const parentOf = new Map(departments.map((d) => [d.id, d.parent_id]));
  const punches = new Map<string, Date[]>();
  for (const r of [...punchRows, ...manual]) {
    const l = punches.get(r.person_id);
    if (l) l.push(r.at); else punches.set(r.person_id, [r.at]);
  }
  for (const l of punches.values()) l.sort((a, b) => a.getTime() - b.getTime());

  const covers = (a: Assignment, day: string) => a.start_date <= day && (!a.end_date || a.end_date >= day);
  /** Affectation applicable : la personne prime sur son département, puis sur les départements parents. */
  function shiftFor(p: { id: string; department_id: string | null }, day: string): string | null {
    const own = assignments.find((a) => a.person_id === p.id && covers(a, day));
    if (own) return own.shift_id;
    for (let d: string | null | undefined = p.department_id, guard = 0; d && guard < 20; d = parentOf.get(d), guard++) {
      const dep = assignments.find((a) => a.department_id === d && covers(a, day));
      if (dep) return dep.shift_id;
    }
    return null;
  }

  const now = new Date();
  const rows: unknown[][] = [];
  for (const p of persons) {
    const list = punches.get(p.id) ?? [];
    for (const day of days) {
      if ((p.hired_on && day < p.hired_on) || (p.resigned_on && day > p.resigned_on)) continue;
      const shiftId = shiftFor(p, day);
      const pattern = shiftId ? shiftById.get(shiftId) : undefined;
      const timetableId = pattern?.[weekdayIndex(day)] ?? null;
      const timetable = timetableId ? rules.get(timetableId) ?? null : null;
      const r: DayResult = computeDay({
        date: day, tz, timetable, scheduled: !!shiftId, punches: list, now,
        isHoliday: holidaySet.has(day),
        onLeave: leaves.some((l) => l.person_id === p.id && l.start_date <= day && l.end_date >= day),
      });
      if (r.status === "unscheduled" && r.punches === 0) continue; // rien à enregistrer
      rows.push([orgId, p.id, day, timetable?.id ?? null, r.status, r.firstIn, r.lastOut, r.punches, r.workedMin, r.lateMin, r.earlyMin, r.overtimeMin]);
    }
  }

  await exec(`delete from attendance_days where org_id = $1 and day between $2 and $3 ${personIds ? "and person_id = any($4)" : ""}`, personIds ? [orgId, from, to, personIds] : [orgId, from, to]);
  const N = 12;
  for (let i = 0; i < rows.length; i += 400) {
    const chunk = rows.slice(i, i + 400);
    const values = chunk.map((_, n) => `(${Array.from({ length: N }, (_, k) => `$${n * N + k + 1}`).join(",")})`).join(",");
    await exec(
      `insert into attendance_days (org_id, person_id, day, timetable_id, status, first_in, last_out, punches, worked_min, late_min, early_min, overtime_min)
       values ${values}
       on conflict (person_id, day) do update set timetable_id = excluded.timetable_id, status = excluded.status, first_in = excluded.first_in,
         last_out = excluded.last_out, punches = excluded.punches, worked_min = excluded.worked_min, late_min = excluded.late_min,
         early_min = excluded.early_min, overtime_min = excluded.overtime_min, computed_at = now()`,
      chunk.flat(),
    );
  }
  return rows.length;
}
