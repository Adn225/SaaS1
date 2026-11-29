import Link from "next/link";
import { q } from "@/lib/db";
import { can, requireCtx } from "@/lib/server/auth";
import { AutoRefresh } from "@/components/client";
import { CONNECTION_LABELS } from "@/lib/labels";
import { Badge, Card, Dot, Empty, Flash, PageHeader, Tabs, ago } from "@/components/ui";

export const metadata = { title: "Appareils" };


export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const ctx = await requireCtx();
  const devices = await q(
    `select d.*, s.name as site_name, g.name as gateway_name,
            (select count(*)::int from doors where device_id = d.id) as doors,
            (select count(*)::int from device_tasks where device_id = d.id and status in ('pending', 'running')) as queue,
            (select count(*)::int from person_device_sync where device_id = d.id and status = 'synced') as synced,
            (select count(*)::int from person_device_sync where device_id = d.id and status = 'error') as errors
       from devices d left join sites s on s.id = d.site_id left join gateways g on g.id = d.gateway_id
      where d.org_id = $1 order by s.name nulls last, d.name`,
    [ctx.orgId],
  );
  return (
    <>
      <AutoRefresh seconds={8} />
      <PageHeader title="Appareils" subtitle="Terminaux de contrôle d'accès et de pointage raccordés à la plateforme.">
        {can(ctx, "admin") && <Link href="/appareils/nouveau" className="btn-primary">Ajouter un appareil</Link>}
      </PageHeader>
      <Tabs current="/appareils" items={[{ href: "/appareils", label: "Terminaux" }, { href: "/appareils/passerelles", label: "Passerelles" }]} />
      <Flash sp={await searchParams} />
      <Card>
        {devices.length === 0 ? (
          <Empty title="Aucun appareil pour l'instant">Ajoutez votre premier terminal : la plateforme lit son modèle, ses portes et configure l'envoi des événements.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table>
              <thead><tr><th className="th">Appareil</th><th className="th">Site</th><th className="th">Connexion</th><th className="th">État</th><th className="th">Personnes</th><th className="th">File</th><th className="th">Dernier événement</th></tr></thead>
              <tbody>
                {devices.map((d) => (
                  <tr key={d.id}>
                    <td className="td">
                      <Link href={`/appareils/${d.id}`} className="font-medium text-slate-900 hover:underline">{d.name}</Link>
                      <div className="text-xs text-slate-500">{[d.model, d.host && `${d.host}:${d.port}`].filter(Boolean).join(" · ") || "—"}</div>
                    </td>
                    <td className="td text-slate-600">{d.site_name ?? "—"}</td>
                    <td className="td"><Badge>{CONNECTION_LABELS[d.connection]}</Badge>{d.gateway_name && <span className="ml-1.5 text-xs text-slate-500">{d.gateway_name}</span>}</td>
                    <td className="td">
                      <span className="inline-flex items-center gap-1.5">
                        <Dot tone={d.status === "online" ? "green" : d.status === "offline" ? "red" : "slate"} />
                        {d.status === "online" ? "En ligne" : d.status === "offline" ? "Hors ligne" : "Inconnu"}
                      </span>
                      {d.last_error && d.status !== "online" && <div className="max-w-56 truncate text-xs text-red-600" title={d.last_error}>{d.last_error}</div>}
                    </td>
                    <td className="td tabular-nums">{d.synced}{d.errors > 0 && <span className="ml-1.5 text-xs text-red-600">{d.errors} en erreur</span>}</td>
                    <td className="td tabular-nums">{d.queue || "—"}</td>
                    <td className="td text-slate-600">{ago(d.last_event_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
