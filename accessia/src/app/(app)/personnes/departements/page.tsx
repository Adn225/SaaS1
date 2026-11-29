import { q } from "@/lib/db";
import { can, requireCtx } from "@/lib/server/auth";
import { Submit } from "@/components/client";
import { Card, Empty, Flash, PageHeader, Tabs } from "@/components/ui";
import { deleteDepartment, saveDepartment } from "../actions";

export const metadata = { title: "Départements" };

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const ctx = await requireCtx();
  const rows = await q("select d.id, d.name, d.parent_id, (select count(*)::int from persons where department_id = d.id and status = 'active') as members from departments d where d.org_id = $1 order by d.name", [ctx.orgId]);
  const admin = can(ctx, "admin");
  return (
    <>
      <PageHeader title="Personnes" subtitle="Les départements structurent l'organisation : un niveau d'accès ou un planning attribué à un département s'applique à tous ses membres." />
      <Tabs current="/personnes/departements" items={[{ href: "/personnes", label: "Actifs" }, { href: "/personnes?statut=partis", label: "Partis" }, { href: "/personnes/departements", label: "Départements" }]} />
      <Flash sp={await searchParams} />
      {admin && (
        <Card title="Nouveau département" className="mb-5">
          <form action={saveDepartment} className="flex flex-wrap items-end gap-3 p-4">
            <label className="block min-w-56 flex-1"><span className="label">Nom</span><input name="name" className="input" required /></label>
            <label className="block min-w-48"><span className="label">Rattaché à</span><select name="parentId" className="input"><option value="">—</option>{rows.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
            <Submit>Ajouter</Submit>
          </form>
        </Card>
      )}
      <Card>
        {rows.length === 0 ? <Empty title="Aucun département" /> : (
          <ul className="divide-y divide-slate-100">
            {rows.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                <form action={saveDepartment} className="flex min-w-64 flex-1 flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={d.id} />
                  <input name="name" defaultValue={d.name} className="input max-w-64" aria-label="Nom" disabled={!admin} />
                  <select name="parentId" defaultValue={d.parent_id ?? ""} className="input max-w-52" aria-label="Rattaché à" disabled={!admin}><option value="">Racine</option>{rows.filter((x) => x.id !== d.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
                  {admin && <Submit className="btn-secondary btn-sm">Enregistrer</Submit>}
                </form>
                <span className="text-sm text-slate-500 tabular-nums">{d.members} membre(s)</span>
                {admin && <form action={deleteDepartment}><input type="hidden" name="id" value={d.id} /><Submit className="btn-danger btn-sm" confirm="Supprimer ce département ? Ses membres restent dans l'annuaire.">Supprimer</Submit></form>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
