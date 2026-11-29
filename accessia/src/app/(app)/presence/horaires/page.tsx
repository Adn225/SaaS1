import { q } from "@/lib/db";
import { can, requireCtx } from "@/lib/server/auth";
import { Submit } from "@/components/client";
import { Card, Flash, PageHeader } from "@/components/ui";
import { deleteTimetable, saveTimetable } from "../actions";
import { PresenceTabs } from "../tabs";

export const metadata = { title: "Horaires" };

function TimetableForm({ t, admin }: { t?: any; admin: boolean }) {
  const hm = (v: string | undefined, def: string) => (v ?? def).slice(0, 5);
  const T = ({ name, label, value }: { name: string; label: string; value: string }) => (
    <label className="block"><span className="label">{label}</span><input type="time" name={name} defaultValue={value} className="input" disabled={!admin} /></label>
  );
  const N = ({ name, label, value, hint }: { name: string; label: string; value: number | null | undefined; hint?: string }) => (
    <label className="block"><span className="label">{label}</span><input type="number" min={0} step="any" name={name} defaultValue={value ?? ""} className="input" placeholder={hint} disabled={!admin} /></label>
  );
  return (
    <form action={saveTimetable} className="space-y-4 p-4">
      {t && <input type="hidden" name="id" value={t.id} />}
      <div className="grid gap-4 sm:grid-cols-4">
        <label className="block sm:col-span-2"><span className="label">Nom</span><input name="name" className="input" required defaultValue={t?.name} placeholder="Journée 8 h – 17 h" disabled={!admin} /></label>
        <label className="block"><span className="label">Type</span>
          <select name="kind" defaultValue={t?.kind ?? "normal"} className="input" disabled={!admin}><option value="normal">Fixe</option><option value="flexible">Flexible (durée minimale)</option></select>
        </label>
        <label className="block"><span className="label">Couleur</span><input type="color" name="color" defaultValue={t?.color ?? "#4f5bd5"} className="input h-9.5 p-1" disabled={!admin} /></label>
        <T name="start" label="Début de poste" value={hm(t?.start_time, "08:00")} />
        <T name="end" label="Fin de poste" value={hm(t?.end_time, "17:00")} />
        <T name="checkinFrom" label="Entrée valide de" value={hm(t?.checkin_from, "05:00")} />
        <T name="checkinTo" label="à" value={hm(t?.checkin_to, "12:00")} />
        <T name="checkoutFrom" label="Sortie valide de" value={hm(t?.checkout_from, "12:00")} />
        <T name="checkoutTo" label="à" value={hm(t?.checkout_to, "23:59")} />
        <N name="lateGrace" label="Tolérance retard (min)" value={t?.late_grace_min ?? 0} />
        <N name="earlyGrace" label="Tolérance départ (min)" value={t?.early_grace_min ?? 0} />
        <N name="breakMin" label="Pause déduite (min)" value={t?.break_min ?? 0} />
        <N name="minWorkHours" label="Durée minimale (h)" value={t ? t.min_work_min / 60 : 0} />
        <N name="absentIfLate" label="Absent si retard > (min)" value={t?.absent_if_late_min} hint="Désactivé" />
        <N name="overtimeAfter" label="Heures sup. à partir de (min)" value={t?.overtime_after_min} hint="Désactivé" />
      </div>
      <p className="text-xs text-slate-500">Une fin de poste antérieure au début (ex. 22:00 → 06:00) définit un poste de nuit : la sortie est cherchée le lendemain.</p>
      {admin && <Submit className={t ? "btn-secondary" : "btn-primary"}>{t ? "Enregistrer" : "Créer l'horaire"}</Submit>}
    </form>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const ctx = await requireCtx();
  const rows = await q("select * from timetables where org_id = $1 order by name", [ctx.orgId]);
  const admin = can(ctx, "admin");
  return (
    <>
      <PageHeader title="Présence" subtitle="Un horaire décrit une journée type : heures de poste, fenêtres de pointage valides, tolérances et pause." />
      <PresenceTabs current="/presence/horaires" />
      <Flash sp={await searchParams} />
      <div className="space-y-5">
        {rows.map((t) => (
          <Card key={t.id} title={<span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: t.color }} />{t.name}</span>}
            action={admin ? <form action={deleteTimetable}><input type="hidden" name="id" value={t.id} /><Submit className="text-xs text-slate-500 hover:text-red-600 hover:underline" confirm="Supprimer cet horaire ?">Supprimer</Submit></form> : undefined}>
            <TimetableForm t={t} admin={admin} />
          </Card>
        ))}
        {admin && <Card title="Nouvel horaire"><TimetableForm admin /></Card>}
      </div>
    </>
  );
}
