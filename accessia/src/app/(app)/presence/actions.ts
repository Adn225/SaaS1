"use server";

import { exec, q1 } from "@/lib/db";
import { audit, requireCtx } from "@/lib/server/auth";
import { recalcAttendance } from "@/lib/server/attendance";
import { back, errMsg, n, nOrNull, s, uuidOrNull } from "@/lib/server/util";
import { addDays, fromLocal, hmToMin, todayIn } from "@/lib/tz";

const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
const time = (fd: FormData, name: string, def: string) => (/^\d{2}:\d{2}/.test(s(fd, name)) ? s(fd, name).slice(0, 5) : def);

export async function saveTimetable(fd: FormData) {
  const ctx = await requireCtx("admin");
  const id = uuidOrNull(s(fd, "id"));
  const name = s(fd, "name");
  if (!name) back("/presence/horaires", "err", "Le nom est requis.");
  const v = [
    name, /^#[0-9a-f]{6}$/i.test(s(fd, "color")) ? s(fd, "color") : "#4f5bd5", s(fd, "kind") === "flexible" ? "flexible" : "normal",
    time(fd, "start", "08:00"), time(fd, "end", "17:00"), time(fd, "checkinFrom", "05:00"), time(fd, "checkinTo", "12:00"),
    time(fd, "checkoutFrom", "12:00"), time(fd, "checkoutTo", "23:59"), n(fd, "lateGrace"), n(fd, "earlyGrace"),
    nOrNull(fd, "absentIfLate"), nOrNull(fd, "absentIfEarly"), n(fd, "breakMin"), Math.round(Number(s(fd, "minWorkHours") || 0) * 60), nOrNull(fd, "overtimeAfter"),
  ];
  const cols = "name, color, kind, start_time, end_time, checkin_from, checkin_to, checkout_from, checkout_to, late_grace_min, early_grace_min, absent_if_late_min, absent_if_early_min, break_min, min_work_min, overtime_after_min";
  if (id) await exec(`update timetables set (${cols}) = (${v.map((_, i) => `$${i + 3}`).join(", ")}) where id = $1 and org_id = $2`, [id, ctx.orgId, ...v]);
  else await exec(`insert into timetables (org_id, ${cols}) values ($1, ${v.map((_, i) => `$${i + 2}`).join(", ")})`, [ctx.orgId, ...v]);
  await audit(ctx, "presence.horaire", name);
  back("/presence/horaires", "ok", "Horaire enregistré.");
}

export async function deleteTimetable(fd: FormData) {
  const ctx = await requireCtx("admin");
  await exec("delete from timetables where id = $1 and org_id = $2", [s(fd, "id"), ctx.orgId]);
  back("/presence/horaires", "ok", "Horaire supprimé.");
}

export async function saveShift(fd: FormData) {
  const ctx = await requireCtx("admin");
  const id = uuidOrNull(s(fd, "id"));
  const name = s(fd, "name");
  if (!name) back("/presence/equipes", "err", "Le nom est requis.");
  const pattern = Array.from({ length: 7 }, (_, i) => uuidOrNull(s(fd, `day${i}`)));
  if (id) await exec("update shifts set name = $3, pattern = $4 where id = $1 and org_id = $2", [id, ctx.orgId, name, JSON.stringify(pattern)]);
  else await exec("insert into shifts (org_id, name, pattern) values ($1, $2, $3)", [ctx.orgId, name, JSON.stringify(pattern)]);
  back("/presence/equipes", "ok", "Planning de travail enregistré.");
}

export async function deleteShift(fd: FormData) {
  const ctx = await requireCtx("admin");
  await exec("delete from shifts where id = $1 and org_id = $2", [s(fd, "id"), ctx.orgId]);
  back("/presence/equipes", "ok", "Planning de travail supprimé.");
}

export async function assignShift(fd: FormData) {
  const ctx = await requireCtx("admin");
  const [type, targetId] = s(fd, "target").split(":");
  const start = isDate(s(fd, "start")) ? s(fd, "start") : todayIn(ctx.tz);
  const end = isDate(s(fd, "end")) ? s(fd, "end") : null;
  const shift = await q1("select id from shifts where id = $1 and org_id = $2", [s(fd, "shiftId"), ctx.orgId]);
  const table = type === "p" ? "persons" : "departments";
  const target = uuidOrNull(targetId ?? "") ? await q1(`select id from ${table} where id = $1 and org_id = $2`, [targetId, ctx.orgId]) : null;
  if (!shift || !target) back("/presence/equipes", "err", "Choisissez un planning et un bénéficiaire.");
  await exec(
    "insert into shift_assignments (org_id, shift_id, person_id, department_id, start_date, end_date) values ($1, $2, $3, $4, $5, $6)",
    [ctx.orgId, shift.id, type === "p" ? target.id : null, type === "p" ? null : target.id, start, end],
  );
  back("/presence/equipes", "ok", "Affectation enregistrée.");
}

export async function deleteAssignment(fd: FormData) {
  const ctx = await requireCtx("admin");
  await exec("delete from shift_assignments where id = $1 and org_id = $2", [s(fd, "id"), ctx.orgId]);
  back("/presence/equipes", "ok", "Affectation supprimée.");
}

export async function addHoliday(fd: FormData) {
  const ctx = await requireCtx("admin");
  if (!isDate(s(fd, "day")) || !s(fd, "name")) back("/presence/calendrier", "err", "Nom et date requis.");
  await exec("insert into holidays (org_id, name, day) values ($1, $2, $3) on conflict (org_id, day) do update set name = excluded.name", [ctx.orgId, s(fd, "name"), s(fd, "day")]);
  back("/presence/calendrier", "ok", "Jour férié ajouté.");
}

export async function addLeave(fd: FormData) {
  const ctx = await requireCtx("operator");
  const person = await q1("select id from persons where id = $1 and org_id = $2", [s(fd, "personId"), ctx.orgId]);
  if (!person || !isDate(s(fd, "start")) || !isDate(s(fd, "end")) || s(fd, "end") < s(fd, "start")) back("/presence/calendrier", "err", "Personne et dates valides requises.");
  await exec("insert into leaves (org_id, person_id, kind, start_date, end_date, note) values ($1, $2, $3, $4, $5, $6)", [ctx.orgId, person.id, s(fd, "kind") || "conge", s(fd, "start"), s(fd, "end"), s(fd, "note")]);
  await audit(ctx, "presence.conge", person.id, { start: s(fd, "start"), end: s(fd, "end") });
  back("/presence/calendrier", "ok", "Absence enregistrée.");
}

export async function addManualPunch(fd: FormData) {
  const ctx = await requireCtx("operator");
  const person = await q1("select id from persons where id = $1 and org_id = $2", [s(fd, "personId"), ctx.orgId]);
  if (!person || !isDate(s(fd, "day")) || !/^\d{2}:\d{2}$/.test(s(fd, "time"))) back("/presence/calendrier", "err", "Personne, date et heure requises.");
  await exec("insert into manual_punches (org_id, person_id, at, reason, created_by) values ($1, $2, $3, $4, $5)", [ctx.orgId, person.id, fromLocal(s(fd, "day"), hmToMin(s(fd, "time")), ctx.tz), s(fd, "reason"), ctx.userId]);
  await audit(ctx, "presence.pointage_manuel", person.id, { day: s(fd, "day"), time: s(fd, "time"), reason: s(fd, "reason") });
  back("/presence/calendrier", "ok", "Pointage manuel ajouté.");
}

export async function deleteCalendarItem(fd: FormData) {
  const ctx = await requireCtx("operator");
  const table = { holiday: "holidays", leave: "leaves", punch: "manual_punches" }[s(fd, "type")];
  if (table) await exec(`delete from ${table} where id = $1 and org_id = $2`, [s(fd, "id"), ctx.orgId]);
  back("/presence/calendrier", "ok", "Élément supprimé.");
}

export async function recalculate(fd: FormData) {
  const ctx = await requireCtx("operator");
  const from = isDate(s(fd, "from")) ? s(fd, "from") : addDays(todayIn(ctx.tz), -31);
  const to = isDate(s(fd, "to")) ? s(fd, "to") : todayIn(ctx.tz);
  let message = "";
  try {
    if (from < addDays(to, -92)) throw new Error("Période limitée à 3 mois par recalcul.");
    message = `${await recalcAttendance(ctx.orgId, ctx.tz, from, to)} journée(s) recalculée(s).`;
  } catch (e) {
    back(s(fd, "back") || "/presence", "err", errMsg(e));
  }
  back(s(fd, "back") || "/presence", "ok", message);
}
