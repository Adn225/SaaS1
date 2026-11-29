import { q } from "@/lib/db";
import { can, requireCtx } from "@/lib/server/auth";
import { Submit } from "@/components/client";
import { Badge, Card, Dot, Empty, Flash, PageHeader, Stat, ago } from "@/components/ui";
import { switchOrgAction } from "../../auth-actions";
import { createClientOrg } from "../parametres/actions";

export const metadata = { title: "Portefeuille clients" };

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const ctx = await requireCtx();
  const partnerId = ctx.orgKind === "partner" ? ctx.orgId : ctx.parentId;
  if (!partnerId || (ctx.orgKind !== "partner" && !ctx.viaPartner)) {
    return <><PageHeader title="Portefeuille clients" /><Card><Empty title="Réservé aux comptes installateur">Créez un compte de type « Installateur » pour gérer les sites de vos clients depuis un seul écran.</Empty></Card></>;
  }
  const [clients, faulty] = await Promise.all([
    q(`select o.id, o.name, o.created_at,
              (select count(*)::int from sites where org_id = o.id) as sites,
              (select count(*)::int from devices where org_id = o.id) as devices,
              (select count(*)::int from devices where org_id = o.id and status = 'online') as online,
              (select count(*)::int from devices where org_id = o.id and status = 'offline') as offline,
              (select count(*)::int from persons where org_id = o.id and status = 'active') as persons,
              (select count(*)::int from alarms where org_id = o.id and status = 'open') as alarms,
              (select count(*)::int from person_device_sync where org_id = o.id and status = 'error') as sync_errors,
              (select max(last_event_at) from devices where org_id = o.id) as last_event
         from organizations o where o.parent_id = $1 order by o.name`, [partnerId]),
    q(`select d.id, d.name, d.model, d.firmware, d.last_error, d.last_seen_at, o.name as client, s.name as site
         from devices d join organizations o on o.id = d.org_id left join sites s on s.id = d.site_id
        where o.parent_id = $1 and d.status = 'offline' order by d.last_seen_at nulls first limit 50`, [partnerId]),
  ]);
  const sum = (k: string) => clients.reduce((a, c) => a + c[k], 0);
  return (
    <>
      <PageHeader title="Portefeuille clients" subtitle="Santé de tous les sites que vous maintenez. Sélectionnez un client pour l'administrer à sa place." />
      <Flash sp={await searchParams} />
      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Stat label="Clients" value={clients.length} tone="blue" />
        <Stat label="Appareils" value={sum("devices")} hint={`${sum("online")} en ligne`} />
        <Stat label="Hors ligne" value={sum("offline")} tone={sum("offline") ? "red" : "green"} />
        <Stat label="Alarmes ouvertes" value={sum("alarms")} tone={sum("alarms") ? "red" : "slate"} />
        <Stat label="Erreurs de synchro" value={sum("sync_errors")} tone={sum("sync_errors") ? "amber" : "slate"} />
      </div>
      <Card title="Clients" className="mb-5">
        {clients.length === 0 ? <Empty title="Aucun client">Créez l'organisation de votre premier client ci-dessous.</Empty> : (
          <div className="overflow-x-auto"><table>
            <thead><tr><th className="th">Client</th><th className="th">Sites</th><th className="th">Appareils</th><th className="th">Personnes</th><th className="th">Alertes</th><th className="th">Dernier événement</th><th className="th" /></tr></thead>
            <tbody>{clients.map((c) => (
              <tr key={c.id}>
                <td className="td font-medium text-slate-900">{c.name}</td>
                <td className="td tabular-nums">{c.sites}</td>
                <td className="td"><span className="inline-flex items-center gap-1.5 tabular-nums"><Dot tone={c.devices === 0 ? "slate" : c.offline ? "red" : "green"} />{c.online}/{c.devices} en ligne</span></td>
                <td className="td tabular-nums">{c.persons}</td>
                <td className="td"><span className="flex flex-wrap gap-1">{c.alarms > 0 && <Badge tone="red">{c.alarms} alarme(s)</Badge>}{c.sync_errors > 0 && <Badge tone="amber">{c.sync_errors} synchro</Badge>}{!c.alarms && !c.sync_errors && <span className="text-xs text-slate-400">RAS</span>}</span></td>
                <td className="td text-slate-600">{ago(c.last_event)}</td>
                <td className="td text-right"><form action={switchOrgAction}><input type="hidden" name="orgId" value={c.id} /><Submit className="btn-secondary btn-sm">Administrer</Submit></form></td>
              </tr>))}</tbody>
          </table></div>
        )}
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Appareils hors ligne">
          {faulty.length === 0 ? <Empty title="Tous les appareils répondent" /> : (
            <ul className="divide-y divide-slate-100">{faulty.map((d) => (
              <li key={d.id} className="px-4 py-2.5 text-sm">
                <div className="flex items-center justify-between gap-2"><span className="font-medium text-slate-900">{d.name}</span><span className="text-xs text-slate-500">vu {ago(d.last_seen_at)}</span></div>
                <div className="text-xs text-slate-500">{[d.client, d.site, d.model].filter(Boolean).join(" · ")}</div>
                {d.last_error && <div className="mt-0.5 truncate text-xs text-red-600" title={d.last_error}>{d.last_error}</div>}
              </li>))}</ul>
          )}
        </Card>
        {ctx.orgKind === "partner" && can(ctx, "admin") && (
          <Card title="Nouveau client">
            <form action={createClientOrg} className="space-y-4 p-4">
              <label className="block"><span className="label">Nom du client</span><input name="name" className="input" required /></label>
              <label className="block"><span className="label">Fuseau horaire</span><select name="timezone" className="input" defaultValue={ctx.tz}>{Intl.supportedValuesOf("timeZone").map((z) => <option key={z}>{z}</option>)}</select></label>
              <Submit>Créer le client</Submit>
            </form>
          </Card>
        )}
      </div>
    </>
  );
}
