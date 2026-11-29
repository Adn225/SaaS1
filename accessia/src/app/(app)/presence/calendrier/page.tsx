import { q } from "@/lib/db";
import { can, requireCtx } from "@/lib/server/auth";
import { todayIn } from "@/lib/tz";
import { Submit } from "@/components/client";
import { Card, Empty, Flash, PageHeader, fmtDate, fmtDateTime } from "@/components/ui";
import { addHoliday, addLeave, addManualPunch, deleteCalendarItem } from "../actions";
import { PresenceTabs } from "../tabs";

export const metadata = { title: "Congés et corrections" };

const KINDS: Record<string, string> = { conge: "Congé payé", maladie: "Maladie", mission: "Mission / déplacement", autre: "Autre absence justifiée" };

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const ctx = await requireCtx();
  const [holidays, leaves, punches, persons] = await Promise.all([
    q("select id, name, day from holidays where org_id = $1 order by day desc limit 100", [ctx.orgId]),
    q("select l.id, l.kind, l.start_date, l.end_date, l.note, p.first_name, p.last_name from leaves l join persons p on p.id = l.person_id where l.org_id = $1 order by l.start_date desc limit 100", [ctx.orgId]),
    q("select m.id, m.at, m.reason, p.first_name, p.last_name from manual_punches m join persons p on p.id = m.person_id where m.org_id = $1 order by m.at desc limit 100", [ctx.orgId]),
    q<{ id: string; name: string }>("select id, trim(first_name || ' ' || last_name) || ' (#' || employee_no || ')' as name from persons where org_id = $1 and status = 'active' order by lower(last_name) limit 2000", [ctx.orgId]),
  ]);
  const operator = can(ctx, "operator");
  const admin = can(ctx, "admin");
  const today = todayIn(ctx.tz);
  const Del = ({ id, type }: { id: string; type: string }) => operator ? (
    <form action={deleteCalendarItem}><input type="hidden" name="id" value={id} /><input type="hidden" name="type" value={type} /><Submit className="text-xs text-slate-500 hover:text-red-600 hover:underline" confirm="Supprimer ?">Supprimer</Submit></form>
  ) : null;
  const PersonSelect = () => <select name="personId" className="input" required>{persons.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>;
  return (
    <>
      <PageHeader title="Présence" subtitle="Jours fériés, absences justifiées et pointages manuels sont pris en compte au prochain calcul." />
      <PresenceTabs current="/presence/calendrier" />
      <Flash sp={await searchParams} />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Absences justifiées">
          {operator && (
            <form action={addLeave} className="space-y-2 border-b border-slate-100 p-4">
              <PersonSelect />
              <select name="kind" className="input" aria-label="Motif">{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              <div className="flex gap-2"><input type="date" name="start" defaultValue={today} className="input" aria-label="Début" /><input type="date" name="end" defaultValue={today} className="input" aria-label="Fin" /></div>
              <input name="note" className="input" placeholder="Commentaire" />
              <Submit className="btn-secondary">Ajouter</Submit>
            </form>
          )}
          {leaves.length === 0 ? <Empty title="Aucune absence" /> : (
            <ul className="divide-y divide-slate-100">{leaves.map((l) => (
              <li key={l.id} className="flex items-start justify-between gap-2 px-4 py-2.5 text-sm">
                <span><span className="font-medium text-slate-900">{l.first_name} {l.last_name}</span><span className="block text-xs text-slate-500">{KINDS[l.kind] ?? l.kind} · {fmtDate(l.start_date)} → {fmtDate(l.end_date)}{l.note ? ` · ${l.note}` : ""}</span></span>
                <Del id={l.id} type="leave" />
              </li>))}</ul>
          )}
        </Card>
        <Card title="Pointages manuels">
          {operator && (
            <form action={addManualPunch} className="space-y-2 border-b border-slate-100 p-4">
              <PersonSelect />
              <div className="flex gap-2"><input type="date" name="day" defaultValue={today} max={today} className="input" aria-label="Jour" /><input type="time" name="time" className="input" required aria-label="Heure" /></div>
              <input name="reason" className="input" placeholder="Motif (oubli de badge…)" required />
              <Submit className="btn-secondary">Ajouter</Submit>
            </form>
          )}
          {punches.length === 0 ? <Empty title="Aucune correction" /> : (
            <ul className="divide-y divide-slate-100">{punches.map((m) => (
              <li key={m.id} className="flex items-start justify-between gap-2 px-4 py-2.5 text-sm">
                <span><span className="font-medium text-slate-900">{m.first_name} {m.last_name}</span><span className="block text-xs text-slate-500">{fmtDateTime(m.at, ctx.tz)} · {m.reason}</span></span>
                <Del id={m.id} type="punch" />
              </li>))}</ul>
          )}
        </Card>
        <Card title="Jours fériés">
          {admin && (
            <form action={addHoliday} className="space-y-2 border-b border-slate-100 p-4">
              <input name="name" className="input" placeholder="Fête nationale" required />
              <input type="date" name="day" className="input" required aria-label="Date" />
              <Submit className="btn-secondary">Ajouter</Submit>
            </form>
          )}
          {holidays.length === 0 ? <Empty title="Aucun jour férié" /> : (
            <ul className="divide-y divide-slate-100">{holidays.map((h) => (
              <li key={h.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-sm"><span><span className="font-medium text-slate-900">{h.name}</span><span className="ml-2 text-xs text-slate-500">{fmtDate(h.day)}</span></span><Del id={h.id} type="holiday" /></li>))}</ul>
          )}
        </Card>
      </div>
    </>
  );
}
