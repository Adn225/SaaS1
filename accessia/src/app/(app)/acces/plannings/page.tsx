import { q } from "@/lib/db";
import { can, requireCtx } from "@/lib/server/auth";
import { WEEKDAYS, WEEK_KEYS } from "@/lib/labels";
import { Submit } from "@/components/client";
import { Card, Flash, PageHeader, Tabs } from "@/components/ui";
import { deleteSchedule, saveSchedule } from "../actions";

export const metadata = { title: "Plages horaires" };

type Week = Record<string, [string, string][]>;

function ScheduleForm({ schedule, admin }: { schedule?: { id: string; name: string; week: Week }; admin: boolean }) {
  const week: Week = schedule?.week ?? Object.fromEntries(WEEK_KEYS.map((k, i) => [k, i < 5 ? [["08:00", "18:00"]] : []]));
  return (
    <form action={saveSchedule} className="space-y-3 p-4">
      {schedule && <input type="hidden" name="id" value={schedule.id} />}
      <label className="block max-w-sm"><span className="label">Nom</span><input name="name" className="input" required defaultValue={schedule?.name} placeholder="Heures de bureau" disabled={!admin} /></label>
      <div className="overflow-x-auto">
        <table className="min-w-[36rem]">
          <tbody>
            {WEEK_KEYS.map((day, i) => (
              <tr key={day}>
                <td className="py-1 pr-3 text-sm font-medium text-slate-700">{WEEKDAYS[i]}</td>
                {[0, 1, 2].map((n) => (
                  <td key={n} className="py-1 pr-3">
                    <span className="inline-flex items-center gap-1">
                      <input type="time" name={`${day}_${n}_from`} defaultValue={week[day]?.[n]?.[0] ?? ""} className="input w-28 px-2 py-1" aria-label={`${WEEKDAYS[i]} plage ${n + 1} début`} disabled={!admin} />
                      <span className="text-slate-400">–</span>
                      <input type="time" name={`${day}_${n}_to`} defaultValue={week[day]?.[n]?.[1] ?? ""} className="input w-28 px-2 py-1" aria-label={`${WEEKDAYS[i]} plage ${n + 1} fin`} disabled={!admin} />
                    </span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {admin && <Submit className={schedule ? "btn-secondary" : "btn-primary"}>{schedule ? "Enregistrer" : "Créer la plage horaire"}</Submit>}
    </form>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const ctx = await requireCtx();
  const schedules = await q<{ id: string; name: string; week: Week }>("select id, name, week from schedules where org_id = $1 order by name", [ctx.orgId]);
  const admin = can(ctx, "admin");
  return (
    <>
      <PageHeader title="Droits d'accès" subtitle="Jusqu'à trois plages par jour. Une journée sans plage = accès refusé ce jour-là. Les plannings sont écrits dans les terminaux, qui les appliquent même hors ligne." />
      <Tabs current="/acces/plannings" items={[{ href: "/acces", label: "Niveaux d'accès" }, { href: "/acces/plannings", label: "Plages horaires" }]} />
      <Flash sp={await searchParams} />
      <div className="space-y-5">
        {schedules.map((sc) => (
          <Card key={sc.id} title={sc.name} action={admin ? <form action={deleteSchedule}><input type="hidden" name="id" value={sc.id} /><Submit className="text-xs text-slate-500 hover:text-red-600 hover:underline" confirm="Supprimer cette plage horaire ?">Supprimer</Submit></form> : undefined}>
            <ScheduleForm schedule={sc} admin={admin} />
          </Card>
        ))}
        {admin && <Card title="Nouvelle plage horaire"><ScheduleForm admin /></Card>}
      </div>
    </>
  );
}
