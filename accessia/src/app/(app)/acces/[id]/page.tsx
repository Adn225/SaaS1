import Link from "next/link";
import { notFound } from "next/navigation";
import { q, q1 } from "@/lib/db";
import { can, requireCtx } from "@/lib/server/auth";
import { Submit } from "@/components/client";
import { Card, Empty, Flash, PageHeader } from "@/components/ui";
import { deleteLevel, saveLevel } from "../actions";
import { LevelForm } from "../level-form";

export const metadata = { title: "Niveau d'accès" };

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; err?: string }> }) {
  const ctx = await requireCtx();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const level = await q1("select * from access_levels where id = $1 and org_id = $2", [id, ctx.orgId]);
  if (!level) notFound();
  const [doors, schedules, departments, selDoors, selDepts, members] = await Promise.all([
    q("select o.id, o.name, d.name as device_name, s.name as site_name from doors o join devices d on d.id = o.device_id left join sites s on s.id = d.site_id where o.org_id = $1 order by s.name nulls last, d.name, o.door_no", [ctx.orgId]),
    q("select id, name from schedules where org_id = $1 order by name", [ctx.orgId]),
    q("select id, name from departments where org_id = $1 order by name", [ctx.orgId]),
    q<{ door_id: string }>("select door_id from access_level_doors where level_id = $1", [id]),
    q<{ department_id: string }>("select department_id from department_access_levels where level_id = $1", [id]),
    q("select p.id, p.first_name, p.last_name, p.employee_no from person_access_levels pl join persons p on p.id = pl.person_id where pl.level_id = $1 order by lower(p.last_name) limit 200", [id]),
  ]);
  const admin = can(ctx, "admin");
  return (
    <>
      <PageHeader title={level.name} subtitle="Toute modification est répercutée sur les terminaux concernés.">
        <Link href="/acces" className="btn-secondary">Retour</Link>
        {admin && <form action={deleteLevel}><input type="hidden" name="id" value={id} /><Submit className="btn-danger" confirm="Supprimer ce niveau ? Les accès correspondants seront retirés des appareils.">Supprimer</Submit></form>}
      </PageHeader>
      <Flash sp={await searchParams} />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Définition" className="lg:col-span-2"><div className="p-4">
          {admin ? <LevelForm action={saveLevel} doors={doors} schedules={schedules} departments={departments} level={level} selectedDoors={selDoors.map((d) => d.door_id)} selectedDepartments={selDepts.map((d) => d.department_id)} /> : <p className="text-sm text-slate-600">{level.description || "—"}</p>}
        </div></Card>
        <Card title={`Personnes affectées directement (${members.length})`}>
          {members.length === 0 ? <Empty title="Personne pour l'instant">Affectez ce niveau depuis la fiche d'une personne, ou cochez un département.</Empty> : (
            <ul className="max-h-[32rem] divide-y divide-slate-100 overflow-y-auto">
              {members.map((m) => <li key={m.id} className="px-4 py-2 text-sm"><Link href={`/personnes/${m.id}`} className="font-medium text-slate-800 hover:underline">{m.first_name} {m.last_name}</Link><span className="ml-2 text-xs text-slate-500">#{m.employee_no}</span></li>)}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
