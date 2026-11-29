import { q } from "@/lib/db";
import { can, requireCtx } from "@/lib/server/auth";
import { WEEKDAYS } from "@/lib/labels";
import { todayIn } from "@/lib/tz";
import { Submit } from "@/components/client";
import { Card, Empty, Flash, PageHeader, fmtDate } from "@/components/ui";
import { assignShift, deleteAssignment, deleteShift, saveShift } from "../actions";
import { PresenceTabs } from "../tabs";

export const metadata = { title: "Plannings de travail" };

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const ctx = await requireCtx();
  const [shifts, timetables, assignments, departments, persons] = await Promise.all([
    q<{ id: string; name: string; pattern: (string | null)[] }>("select id, name, pattern from shifts where org_id = $1 order by name", [ctx.orgId]),
    q<{ id: string; name: string }>("select id, name from timetables where org_id = $1 order by name", [ctx.orgId]),
    q(`select a.id, a.start_date, a.end_date, s.name as shift, d.name as department, p.first_name, p.last_name
         from shift_assignments a join shifts s on s.id = a.shift_id left join departments d on d.id = a.department_id left join persons p on p.id = a.person_id
        where a.org_id = $1 order by a.start_date desc, a.created_at desc limit 300`, [ctx.orgId]),
    q<{ id: string; name: string }>("select id, name from departments where org_id = $1 order by name", [ctx.orgId]),
    q<{ id: string; name: string }>("select id, trim(first_name || ' ' || last_name) || ' (#' || employee_no || ')' as name from persons where org_id = $1 and status = 'active' order by lower(last_name) limit 2000", [ctx.orgId]),
  ]);
  const admin = can(ctx, "admin");
  const ShiftForm = ({ shift }: { shift?: (typeof shifts)[number] }) => (
    <form action={saveShift} className="space-y-3 p-4">
      {shift && <input type="hidden" name="id" value={shift.id} />}
      <label className="block max-w-sm"><span className="label">Nom</span><input name="name" className="input" required defaultValue={shift?.name} placeholder="Semaine standard" disabled={!admin} /></label>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {WEEKDAYS.map((d, i) => (
          <label key={d} className="block"><span className="label">{d}</span>
            <select name={`day${i}`} defaultValue={shift?.pattern?.[i] ?? (shift ? "" : i < 5 ? timetables[0]?.id ?? "" : "")} className="input" disabled={!admin}>
              <option value="">Repos</option>{timetables.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        ))}
      </div>
      {admin && <Submit className={shift ? "btn-secondary" : "btn-primary"}>{shift ? "Enregistrer" : "Créer le planning"}</Submit>}
    </form>
  );
  return (
    <>
      <PageHeader title="Présence" subtitle="Un planning de travail répartit les horaires sur la semaine. Affectez-le à un département ou à une personne (qui prime sur son département)." />
      <PresenceTabs current="/presence/equipes" />
      <Flash sp={await searchParams} />
      {timetables.length === 0 && <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">Créez d'abord un horaire dans l'onglet « Horaires ».</div>}
      <div className="space-y-5">
        {shifts.map((sh) => (
          <Card key={sh.id} title={sh.name} action={admin ? <form action={deleteShift}><input type="hidden" name="id" value={sh.id} /><Submit className="text-xs text-slate-500 hover:text-red-600 hover:underline" confirm="Supprimer ce planning et ses affectations ?">Supprimer</Submit></form> : undefined}>
            <ShiftForm shift={sh} />
          </Card>
        ))}
        {admin && <Card title="Nouveau planning de travail"><ShiftForm /></Card>}
        <Card title="Affectations">
          {admin && shifts.length > 0 && (
            <form action={assignShift} className="flex flex-wrap items-end gap-3 border-b border-slate-100 p-4">
              <label className="block min-w-44"><span className="label">Planning</span><select name="shiftId" className="input">{shifts.map((sh) => <option key={sh.id} value={sh.id}>{sh.name}</option>)}</select></label>
              <label className="block min-w-56 flex-1"><span className="label">Bénéficiaire</span>
                <select name="target" className="input">
                  <optgroup label="Départements">{departments.map((d) => <option key={d.id} value={`d:${d.id}`}>{d.name}</option>)}</optgroup>
                  <optgroup label="Personnes">{persons.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.name}</option>)}</optgroup>
                </select>
              </label>
              <label className="block"><span className="label">À partir du</span><input type="date" name="start" defaultValue={todayIn(ctx.tz)} className="input" /></label>
              <label className="block"><span className="label">Jusqu'au (facultatif)</span><input type="date" name="end" className="input" /></label>
              <Submit>Affecter</Submit>
            </form>
          )}
          {assignments.length === 0 ? <Empty title="Aucune affectation" /> : (
            <table>
              <thead><tr><th className="th">Bénéficiaire</th><th className="th">Planning</th><th className="th">Période</th><th className="th" /></tr></thead>
              <tbody>
                {assignments.map((a) => (
                  <tr key={a.id}>
                    <td className="td font-medium text-slate-900">{a.department ? `Département ${a.department}` : `${a.first_name} ${a.last_name}`}</td>
                    <td className="td">{a.shift}</td>
                    <td className="td text-slate-600">du {fmtDate(a.start_date)}{a.end_date ? ` au ${fmtDate(a.end_date)}` : ""}</td>
                    <td className="td text-right">{admin && <form action={deleteAssignment}><input type="hidden" name="id" value={a.id} /><Submit className="text-xs text-slate-500 hover:text-red-600 hover:underline" confirm="Supprimer cette affectation ?">Supprimer</Submit></form>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </>
  );
}
