import Link from "next/link";
import { q } from "@/lib/db";
import { requireCtx } from "@/lib/server/auth";
import { addDays, minToHm, todayIn } from "@/lib/tz";
import { Submit } from "@/components/client";
import { Card, Empty, Flash, PageHeader } from "@/components/ui";
import { recalculate } from "../actions";
import { PresenceTabs } from "../tabs";

export const metadata = { title: "Synthèse de présence" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const today = todayIn(ctx.tz);
  const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.du ?? "") ? sp.du! : `${today.slice(0, 8)}01`;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(sp.au ?? "") ? sp.au! : today;
  const params: unknown[] = [ctx.orgId, from, to];
  let where = "";
  if (/^[0-9a-f-]{36}$/i.test(sp.dept ?? "")) { params.push(sp.dept); where = ` and p.department_id = $${params.length}`; }
  const [rows, departments] = await Promise.all([
    q(`select p.id, p.first_name, p.last_name, p.employee_no, d.name as department,
              count(*) filter (where a.status in ('normal', 'late', 'early', 'late_early', 'incomplete', 'in_progress'))::int as present,
              count(*) filter (where a.status in ('late', 'late_early'))::int as late_days, coalesce(sum(a.late_min), 0)::int as late_min,
              count(*) filter (where a.status in ('early', 'late_early'))::int as early_days,
              count(*) filter (where a.status = 'absent')::int as absent, count(*) filter (where a.status = 'incomplete')::int as incomplete,
              count(*) filter (where a.status = 'leave')::int as leave_days,
              coalesce(sum(a.worked_min), 0)::int as worked, coalesce(sum(a.overtime_min), 0)::int as overtime
         from attendance_days a join persons p on p.id = a.person_id left join departments d on d.id = p.department_id
        where a.org_id = $1 and a.day between $2 and $3 ${where}
        group by p.id, d.name order by lower(p.last_name), lower(p.first_name)`, params),
    q("select id, name from departments where org_id = $1 order by name", [ctx.orgId]),
  ]);
  const self = `/presence/synthese?du=${from}&au=${to}${sp.dept ? `&dept=${sp.dept}` : ""}`;
  return (
    <>
      <PageHeader title="Présence" subtitle="Cumul par personne sur la période : jours de présence, retards, absences, heures travaillées et supplémentaires.">
        <form action={recalculate}><input type="hidden" name="from" value={from} /><input type="hidden" name="to" value={to} /><input type="hidden" name="back" value={self} /><Submit className="btn-secondary">Recalculer la période</Submit></form>
        <a href={`/api/export/presence?du=${from}&au=${to}&vue=synthese`} className="btn-secondary">Exporter en CSV</a>
      </PageHeader>
      <PresenceTabs current="/presence/synthese" />
      <Flash sp={sp} />
      <Card className="mb-4">
        <form className="flex flex-wrap items-end gap-3 p-4">
          <label className="block"><span className="label">Du</span><input type="date" name="du" defaultValue={from} className="input" /></label>
          <label className="block"><span className="label">Au</span><input type="date" name="au" defaultValue={to} max={today} className="input" /></label>
          <label className="block"><span className="label">Département</span><select name="dept" defaultValue={sp.dept ?? ""} className="input"><option value="">Tous</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
          <button className="btn-primary">Afficher</button>
          <Link href={`/presence/synthese?du=${addDays(today, -6)}&au=${today}`} className="btn-secondary">7 derniers jours</Link>
        </form>
      </Card>
      <Card>
        {rows.length === 0 ? <Empty title="Aucune donnée sur cette période">Cliquez sur « Recalculer la période » après avoir affecté des plannings de travail.</Empty> : (
          <div className="overflow-x-auto">
            <table>
              <thead><tr><th className="th">Personne</th><th className="th">Département</th><th className="th">Présences</th><th className="th">Retards</th><th className="th">Départs anticipés</th><th className="th">Absences</th><th className="th">Pointages manquants</th><th className="th">Congés</th><th className="th">Heures travaillées</th><th className="th">Heures sup.</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="td"><Link href={`/personnes/${r.id}`} className="font-medium text-slate-900 hover:underline">{r.first_name} {r.last_name}</Link><span className="ml-1.5 text-xs text-slate-500">#{r.employee_no}</span></td>
                    <td className="td text-slate-600">{r.department ?? "—"}</td>
                    <td className="td tabular-nums">{r.present}</td>
                    <td className={`td tabular-nums ${r.late_days ? "text-amber-700" : ""}`}>{r.late_days}{r.late_min ? <span className="ml-1 text-xs text-slate-500">({r.late_min} min)</span> : null}</td>
                    <td className="td tabular-nums">{r.early_days}</td>
                    <td className={`td tabular-nums ${r.absent ? "font-medium text-red-700" : ""}`}>{r.absent}</td>
                    <td className="td tabular-nums">{r.incomplete}</td>
                    <td className="td tabular-nums">{r.leave_days}</td>
                    <td className="td tabular-nums">{minToHm(r.worked)}</td>
                    <td className="td tabular-nums">{r.overtime ? minToHm(r.overtime) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
