import { Submit } from "@/components/client";

type Door = { id: string; name: string; device_name: string; site_name: string | null };
type Opt = { id: string; name: string };

export function LevelForm({ action, doors, schedules, departments, level, selectedDoors = [], selectedDepartments = [] }: {
  action: (fd: FormData) => Promise<void>; doors: Door[]; schedules: Opt[]; departments?: Opt[];
  level?: { id: string; name: string; description: string; schedule_id: string | null }; selectedDoors?: string[]; selectedDepartments?: string[];
}) {
  const groups = new Map<string, Door[]>();
  for (const d of doors) { const k = [d.site_name, d.device_name].filter(Boolean).join(" · "); groups.set(k, [...(groups.get(k) ?? []), d]); }
  return (
    <form action={action} className="space-y-5">
      {level && <input type="hidden" name="id" value={level.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block"><span className="label">Nom du niveau</span><input name="name" className="input" required defaultValue={level?.name} placeholder="Bureaux — journée" /></label>
        <label className="block"><span className="label">Plage horaire</span>
          <select name="scheduleId" className="input" defaultValue={level?.schedule_id ?? ""}><option value="">24 h/24, 7 j/7</option>{schedules.map((sc) => <option key={sc.id} value={sc.id}>{sc.name}</option>)}</select>
        </label>
        <label className="block sm:col-span-2"><span className="label">Description</span><input name="description" className="input" defaultValue={level?.description} /></label>
      </div>
      <fieldset>
        <legend className="label">Portes autorisées</legend>
        {doors.length === 0 ? <p className="text-sm text-slate-500">Ajoutez d'abord un appareil.</p> : (
          <div className="grid gap-3 sm:grid-cols-2">
            {[...groups.entries()].map(([title, list]) => (
              <div key={title} className="rounded-lg border border-slate-200 p-3">
                <div className="mb-1.5 text-xs font-semibold text-slate-500">{title}</div>
                {list.map((d) => <label key={d.id} className="flex items-center gap-2 py-0.5 text-sm"><input type="checkbox" name="doors" value={d.id} defaultChecked={selectedDoors.includes(d.id)} /> {d.name}</label>)}
              </div>
            ))}
          </div>
        )}
      </fieldset>
      {departments && (
        <fieldset>
          <legend className="label">Départements bénéficiaires</legend>
          <p className="mb-2 text-xs text-slate-500">Tous les membres (et ceux des sous-départements) reçoivent ce niveau automatiquement, y compris les futurs arrivants.</p>
          <div className="flex flex-wrap gap-x-5 gap-y-1.5">{departments.map((d) => <label key={d.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="departments" value={d.id} defaultChecked={selectedDepartments.includes(d.id)} /> {d.name}</label>)}</div>
        </fieldset>
      )}
      <Submit>{level ? "Enregistrer" : "Créer le niveau"}</Submit>
    </form>
  );
}
