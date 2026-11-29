import { q } from "@/lib/db";
import { can, requireCtx } from "@/lib/server/auth";
import { AutoRefresh, Submit } from "@/components/client";
import { Card, Dot, Empty, Flash, PageHeader, Tabs, ago } from "@/components/ui";
import { deleteGateway } from "../actions";
import { GatewayForm } from "./gateway-form";

export const metadata = { title: "Passerelles" };

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const ctx = await requireCtx();
  const [gateways, sites] = await Promise.all([
    q(`select g.*, s.name as site_name, (select count(*)::int from devices where gateway_id = g.id) as devices
         from gateways g left join sites s on s.id = g.site_id where g.org_id = $1 order by g.name`, [ctx.orgId]),
    q("select id, name from sites where org_id = $1 order by created_at", [ctx.orgId]),
  ]);
  return (
    <>
      <AutoRefresh seconds={10} />
      <PageHeader title="Appareils" subtitle="Une passerelle relie les terminaux d'un site au cloud par une simple connexion sortante : aucun port à ouvrir, aucune IP fixe." />
      <Tabs current="/appareils/passerelles" items={[{ href: "/appareils", label: "Terminaux" }, { href: "/appareils/passerelles", label: "Passerelles" }]} />
      <Flash sp={await searchParams} />
      {can(ctx, "admin") && <Card title="Nouvelle passerelle" className="mb-5"><div className="p-4"><GatewayForm sites={sites} appUrl={process.env.APP_URL ?? ""} /></div></Card>}
      <Card>
        {gateways.length === 0 ? <Empty title="Aucune passerelle" /> : (
          <table>
            <thead><tr><th className="th">Passerelle</th><th className="th">Site</th><th className="th">État</th><th className="th">Appareils</th><th className="th">Version</th><th className="th" /></tr></thead>
            <tbody>
              {gateways.map((g) => {
                const online = g.last_seen_at && Date.now() - new Date(g.last_seen_at).getTime() < 90_000;
                return (
                  <tr key={g.id}>
                    <td className="td font-medium text-slate-900">{g.name}<div className="text-xs font-normal text-slate-500">{g.token_prefix}…</div></td>
                    <td className="td text-slate-600">{g.site_name ?? "—"}</td>
                    <td className="td"><span className="inline-flex items-center gap-1.5"><Dot tone={online ? "green" : g.last_seen_at ? "red" : "slate"} />{online ? "Connectée" : g.last_seen_at ? `Vue ${ago(g.last_seen_at)}` : "Jamais connectée"}</span></td>
                    <td className="td tabular-nums">{g.devices}</td>
                    <td className="td text-slate-600">{g.version ?? "—"}</td>
                    <td className="td text-right">{can(ctx, "admin") && <form action={deleteGateway}><input type="hidden" name="id" value={g.id} /><Submit className="btn-danger btn-sm" confirm="Supprimer cette passerelle ?">Supprimer</Submit></form>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
