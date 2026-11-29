import Link from "next/link";
import { q } from "@/lib/db";
import { can, requireCtx } from "@/lib/server/auth";
import { Badge, Card, Empty, Flash, PageHeader, Tabs } from "@/components/ui";
import { saveLevel } from "./actions";
import { LevelForm } from "./level-form";

export const metadata = { title: "Droits d'accès" };

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const ctx = await requireCtx();
  const [levels, doors, schedules] = await Promise.all([
    q(`select l.id, l.name, l.description, sc.name as schedule,
              (select count(*)::int from access_level_doors where level_id = l.id) as doors,
              (select count(*)::int from person_access_levels where level_id = l.id) as persons,
              (select count(*)::int from department_access_levels where level_id = l.id) as departments
         from access_levels l left join schedules sc on sc.id = l.schedule_id where l.org_id = $1 order by l.name`, [ctx.orgId]),
    q("select o.id, o.name, d.name as device_name, s.name as site_name from doors o join devices d on d.id = o.device_id left join sites s on s.id = d.site_id where o.org_id = $1 order by s.name nulls last, d.name, o.door_no", [ctx.orgId]),
    q("select id, name from schedules where org_id = $1 order by name", [ctx.orgId]),
  ]);
  return (
    <>
      <PageHeader title="Droits d'accès" subtitle="Un niveau d'accès = un ensemble de portes + une plage horaire. Attribuez-le à des personnes ou à des départements entiers." />
      <Tabs current="/acces" items={[{ href: "/acces", label: "Niveaux d'accès" }, { href: "/acces/plannings", label: "Plages horaires" }]} />
      <Flash sp={await searchParams} />
      <Card className="mb-5">
        {levels.length === 0 ? <Empty title="Aucun niveau d'accès">Créez un premier niveau ci-dessous.</Empty> : (
          <table>
            <thead><tr><th className="th">Niveau</th><th className="th">Plage horaire</th><th className="th">Portes</th><th className="th">Attribué à</th></tr></thead>
            <tbody>
              {levels.map((l) => (
                <tr key={l.id}>
                  <td className="td"><Link href={`/acces/${l.id}`} className="font-medium text-slate-900 hover:underline">{l.name}</Link>{l.description && <div className="text-xs text-slate-500">{l.description}</div>}</td>
                  <td className="td">{l.schedule ? <Badge tone="blue">{l.schedule}</Badge> : <Badge>24 h/24</Badge>}</td>
                  <td className="td tabular-nums">{l.doors}</td>
                  <td className="td text-slate-600">{l.persons} personne(s){l.departments > 0 && ` · ${l.departments} département(s)`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {can(ctx, "admin") && <Card title="Nouveau niveau d'accès"><div className="p-4"><LevelForm action={saveLevel} doors={doors} schedules={schedules} /></div></Card>}
    </>
  );
}
