import Link from "next/link";
import { q } from "@/lib/db";
import { requireCtx } from "@/lib/server/auth";
import { recalcAttendance } from "@/lib/server/attendance";
import { STATUS_LABELS, type DayStatus } from "@/lib/attendance/engine";
import { addDays, minToHm, todayIn } from "@/lib/tz";
import { Badge, Card, Empty, Flash, PageHeader, Stat, fmtTime } from "@/components/ui";
import { PresenceTabs, STATUS_TONE } from "./tabs";

export const metadata = { title: "Présence" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const today = todayIn(ctx.tz);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(sp.jour ?? "") && sp.jour! <= today ? sp.jour! : today;
  await recalcAttendance(ctx.orgId, ctx.tz, day, day);
  const rows = await q(
    `select a.*, p.first_name, p.last_name, p.employee_no, d.name as department, t.name as timetable, t.color
       from attendance_days a join persons p on p.id = a.person_id left join departments d on d.id = p.department_id left join timetables t on t.id = a.timetable_id
      where a.org_id = $1 and a.day = $2 order by lower(p.last_name), lower(p.first_name)`,
    [ctx.orgId, day],
  );
  const count = (...st: string[]) => rows.filter((r) => st.includes(r.status)).length;
  return (
    <>
      <PageHeader title="Présence" subtitle="Calculée à partir des passages autorisés sur les terminaux marqués « point de pointage ».">
        <a href={`/api/export/presence?du=${day}&au=${day}`} className="btn-secondary">Exporter en CSV</a>
      </PageHeader>
      <PresenceTabs current="/presence" />
      <Flash sp={sp} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link href={`/presence?jour=${addDays(day, -1)}`} className="btn-secondary btn-sm" aria-label="Jour précédent">←</Link>
        <form className="flex items-center gap-2"><input type="date" name="jour" defaultValue={day} max={today} className="input w-44" aria-label="Jour" /><button className="btn-secondary btn-sm">Afficher</button></form>
        {day < today && <Link href={`/presence?jour=${addDays(day, 1)}`} className="btn-secondary btn-sm" aria-label="Jour suivant">→</Link>}
      </div>
      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Stat label="Présents" value={count("normal", "late", "early", "late_early", "in_progress", "incomplete")} tone="green" />
        <Stat label="Retards" value={count("late", "late_early")} tone="amber" />
        <Stat label="Départs anticipés" value={count("early", "late_early")} tone="amber" />
        <Stat label="Absents" value={count("absent")} tone="red" />
        <Stat label="Congés / repos" value={count("leave", "holiday", "rest")} />
      </div>
      <Card>
        {rows.length === 0 ? <Empty title="Aucune donnée pour ce jour">Créez un horaire, un planning de travail, puis affectez-le à un département dans l'onglet « Plannings de travail ».</Empty> : (
          <div className="overflow-x-auto">
            <table>
              <thead><tr><th className="th">Personne</th><th className="th">Horaire</th><th className="th">Entrée</th><th className="th">Sortie</th><th className="th">Travaillé</th><th className="th">Retard</th><th className="th">Heures sup.</th><th className="th">Statut</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.person_id}>
                    <td className="td"><Link href={`/personnes/${r.person_id}`} className="font-medium text-slate-900 hover:underline">{r.first_name} {r.last_name}</Link><div className="text-xs text-slate-500">{r.department ?? ""}</div></td>
                    <td className="td">{r.timetable ? <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: r.color }} />{r.timetable}</span> : "—"}</td>
                    <td className="td tabular-nums">{fmtTime(r.first_in, ctx.tz)}</td>
                    <td className="td tabular-nums">{fmtTime(r.last_out, ctx.tz)}</td>
                    <td className="td tabular-nums">{r.worked_min ? minToHm(r.worked_min) : "—"}</td>
                    <td className="td tabular-nums">{r.late_min ? `${r.late_min} min` : "—"}</td>
                    <td className="td tabular-nums">{r.overtime_min ? minToHm(r.overtime_min) : "—"}</td>
                    <td className="td"><Badge tone={STATUS_TONE[r.status]}>{STATUS_LABELS[r.status as DayStatus] ?? r.status}</Badge></td>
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
