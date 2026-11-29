import { q } from "@/lib/db";
import { getCtx } from "@/lib/server/auth";
import { STATUS_LABELS, type DayStatus } from "@/lib/attendance/engine";
import { minToHm, todayIn, toLocal } from "@/lib/tz";
import { csvResponse } from "@/lib/csv";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const ctx = await getCtx();
  if (!ctx) return new Response(null, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const today = todayIn(ctx.tz);
  const isDate = (v: string | null) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const from = isDate(sp.get("du")) ? sp.get("du")! : today;
  const to = isDate(sp.get("au")) ? sp.get("au")! : today;
  if (sp.get("vue") === "synthese") {
    const rows = await q(
      `select p.employee_no, p.first_name, p.last_name, d.name as department,
              count(*) filter (where a.status in ('normal', 'late', 'early', 'late_early', 'incomplete', 'in_progress'))::int as present,
              count(*) filter (where a.status in ('late', 'late_early'))::int as late_days, coalesce(sum(a.late_min), 0)::int as late_min,
              count(*) filter (where a.status = 'absent')::int as absent, count(*) filter (where a.status = 'leave')::int as leave_days,
              coalesce(sum(a.worked_min), 0)::int as worked, coalesce(sum(a.overtime_min), 0)::int as overtime
         from attendance_days a join persons p on p.id = a.person_id left join departments d on d.id = p.department_id
        where a.org_id = $1 and a.day between $2 and $3 group by p.id, d.name order by lower(p.last_name), lower(p.first_name)`, [ctx.orgId, from, to]);
    return csvResponse(`presence_synthese_${from}_${to}.csv`,
      ["Matricule", "Prénom", "Nom", "Département", "Jours présents", "Jours en retard", "Retard (min)", "Absences", "Congés", "Heures travaillées", "Heures supplémentaires"],
      rows.map((r) => [r.employee_no, r.first_name, r.last_name, r.department, r.present, r.late_days, r.late_min, r.absent, r.leave_days, minToHm(r.worked), minToHm(r.overtime)]));
  }
  const rows = await q(
    `select a.*, p.employee_no, p.first_name, p.last_name, d.name as department, t.name as timetable
       from attendance_days a join persons p on p.id = a.person_id left join departments d on d.id = p.department_id left join timetables t on t.id = a.timetable_id
      where a.org_id = $1 and a.day between $2 and $3 order by a.day, lower(p.last_name), lower(p.first_name)`, [ctx.orgId, from, to]);
  const hm = (d: Date | null) => (d ? toLocal(d, ctx.tz).time : "");
  return csvResponse(`presence_${from}_${to}.csv`,
    ["Jour", "Matricule", "Prénom", "Nom", "Département", "Horaire", "Entrée", "Sortie", "Travaillé", "Retard (min)", "Départ anticipé (min)", "Heures sup.", "Statut"],
    rows.map((r) => [r.day, r.employee_no, r.first_name, r.last_name, r.department, r.timetable, hm(r.first_in), hm(r.last_out), minToHm(r.worked_min), r.late_min, r.early_min, minToHm(r.overtime_min), STATUS_LABELS[r.status as DayStatus] ?? r.status]));
}
