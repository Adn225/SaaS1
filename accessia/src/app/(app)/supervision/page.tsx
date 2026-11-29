import { q } from "@/lib/db";
import { can, requireCtx } from "@/lib/server/auth";
import { recentEvents } from "@/lib/server/util";
import { CommandButton, LiveFeed } from "@/components/client";
import { Card, Dot, Empty, PageHeader } from "@/components/ui";
import { deviceCommand } from "../appareils/actions";

export const metadata = { title: "Temps réel" };

export default async function Page() {
  const ctx = await requireCtx();
  const [feed, doors] = await Promise.all([
    recentEvents(ctx.orgId, 60),
    q(`select o.id, o.name, o.door_no, d.id as device_id, d.name as device_name, d.status, d.connection, s.name as site_name
         from doors o join devices d on d.id = o.device_id left join sites s on s.id = d.site_id
        where o.org_id = $1 order by s.name nulls last, d.name, o.door_no`, [ctx.orgId]),
  ]);
  const operator = can(ctx, "operator");
  return (
    <>
      <PageHeader title="Supervision temps réel" subtitle="Les passages, refus et alarmes s'affichent dès leur réception. Ouvrez une porte à distance d'un clic." />
      <div className="grid gap-5 xl:grid-cols-3">
        <Card title="Flux d'événements" className="xl:col-span-2"><LiveFeed initial={feed} tz={ctx.tz} max={120} /></Card>
        <Card title="Portes">
          {doors.length === 0 ? <Empty title="Aucune porte" /> : (
            <ul className="divide-y divide-slate-100">
              {doors.map((o) => (
                <li key={o.id} className="px-4 py-3">
                  <div className="flex items-center gap-2 text-sm">
                    <Dot tone={o.status === "online" ? "green" : o.status === "offline" ? "red" : "slate"} />
                    <span className="min-w-0 flex-1 truncate font-medium text-slate-900">{o.name}</span>
                  </div>
                  <div className="mt-0.5 pl-4 text-xs text-slate-500">{[o.site_name, o.device_name].filter(Boolean).join(" · ")}</div>
                  {operator && o.connection !== "push_only" && (
                    <div className="mt-2 pl-4"><CommandButton action={deviceCommand} args={{ deviceId: o.device_id, kind: "door_control", doorNo: String(o.door_no), cmd: "open" }} className="btn-primary btn-sm">Ouvrir</CommandButton></div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
