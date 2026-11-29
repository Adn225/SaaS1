import Link from "next/link";
import { q } from "@/lib/db";
import { can, requireCtx } from "@/lib/server/auth";
import { AutoRefresh, Submit } from "@/components/client";
import { Badge, Card, Empty, PageHeader, Tabs, fmtDateTime } from "@/components/ui";
import { acknowledgeAlarm } from "./actions";

export const metadata = { title: "Alarmes" };

export default async function Page({ searchParams }: { searchParams: Promise<{ vue?: string }> }) {
  const ctx = await requireCtx();
  const history = (await searchParams).vue === "historique";
  const alarms = await q(
    `select a.*, d.name as device_name, e.person_name, e.door_no, e.occurred_at, u.full_name as ack_name
       from alarms a left join devices d on d.id = a.device_id left join events e on e.id = a.event_id left join users u on u.id = a.acknowledged_by
      where a.org_id = $1 and a.status = $2 order by a.created_at desc limit 200`,
    [ctx.orgId, history ? "acknowledged" : "open"],
  );
  const operator = can(ctx, "operator");
  return (
    <>
      <AutoRefresh seconds={10} />
      <PageHeader title="Alarmes" subtitle="Sabotage, contrainte, porte forcée ou restée ouverte : chaque alarme doit être acquittée.">
        {!history && operator && alarms.length > 1 && <form action={acknowledgeAlarm}><input type="hidden" name="id" value="all" /><Submit className="btn-secondary" confirm="Acquitter toutes les alarmes ouvertes ?">Tout acquitter</Submit></form>}
      </PageHeader>
      <Tabs current={history ? "/alarmes?vue=historique" : "/alarmes"} items={[{ href: "/alarmes", label: "Ouvertes" }, { href: "/alarmes?vue=historique", label: "Acquittées" }]} />
      <Card>
        {alarms.length === 0 ? <Empty title={history ? "Aucune alarme acquittée" : "Aucune alarme ouverte"}>{!history && "Tout est calme."}</Empty> : (
          <ul className="divide-y divide-slate-100">
            {alarms.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <Badge tone={a.severity === "critical" ? "red" : "amber"}>{a.severity === "critical" ? "Critique" : "Avertissement"}</Badge>
                <div className="min-w-56 flex-1">
                  <div className="text-sm font-medium text-slate-900">{a.title}</div>
                  <div className="text-xs text-slate-500">
                    {fmtDateTime(a.occurred_at ?? a.created_at, ctx.tz)} · {a.device_id ? <Link href={`/appareils/${a.device_id}`} className="hover:underline">{a.device_name}</Link> : "—"}{a.door_no ? ` · porte ${a.door_no}` : ""}{a.person_name ? ` · ${a.person_name}` : ""}
                  </div>
                  {history && <div className="mt-0.5 text-xs text-slate-500">Acquittée par {a.ack_name || "—"} le {fmtDateTime(a.acknowledged_at, ctx.tz)}{a.note ? ` — ${a.note}` : ""}</div>}
                </div>
                {!history && operator && (
                  <form action={acknowledgeAlarm} className="flex items-center gap-2">
                    <input type="hidden" name="id" value={a.id} />
                    <input name="note" className="input w-48" placeholder="Commentaire (facultatif)" aria-label="Commentaire" />
                    <Submit className="btn-primary btn-sm">Acquitter</Submit>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
