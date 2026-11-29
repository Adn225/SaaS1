import Link from "next/link";
import { q, q1 } from "@/lib/db";
import { requireCtx } from "@/lib/server/auth";
import { recentEvents } from "@/lib/server/util";
import { fromLocal, todayIn } from "@/lib/tz";
import { LiveFeed } from "@/components/client";
import { Card, Dot, Empty, PageHeader, Stat, ago } from "@/components/ui";

export const metadata = { title: "Tableau de bord" };

export default async function Page() {
  const ctx = await requireCtx();
  const dayStart = fromLocal(todayIn(ctx.tz), 0, ctx.tz);
  const [k, devices, hourly, feed] = await Promise.all([
    q1(
      `select (select count(*)::int from persons where org_id = $1 and status = 'active') as persons,
              (select count(*)::int from devices where org_id = $1) as devices,
              (select count(*)::int from devices where org_id = $1 and status = 'online') as online,
              (select count(*)::int from alarms where org_id = $1 and status = 'open') as alarms,
              (select count(*)::int from events where org_id = $1 and occurred_at >= $2) as events,
              (select count(*)::int from events where org_id = $1 and occurred_at >= $2 and category = 'access_denied') as denied,
              (select count(distinct person_id)::int from events where org_id = $1 and occurred_at >= $2 and category = 'access_granted' and person_id is not null) as present,
              (select count(*)::int from device_tasks where org_id = $1 and status in ('pending', 'running')) as queue,
              (select count(*)::int from person_device_sync where org_id = $1 and status = 'error') as sync_errors`,
      [ctx.orgId, dayStart],
    ),
    q("select id, name, status, last_seen_at, last_event_at, connection from devices where org_id = $1 order by (status = 'online'), name limit 8", [ctx.orgId]),
    q<{ h: number; granted: number; denied: number }>(
      `select extract(hour from occurred_at at time zone $3)::int as h,
              count(*) filter (where category = 'access_granted')::int as granted,
              count(*) filter (where category = 'access_denied')::int as denied
         from events where org_id = $1 and occurred_at >= $2 and category in ('access_granted', 'access_denied') group by 1 order by 1`,
      [ctx.orgId, dayStart, ctx.tz],
    ),
    recentEvents(ctx.orgId, 14),
  ]);
  const max = Math.max(1, ...hourly.map((h) => h.granted + h.denied));
  const byHour = new Map(hourly.map((h) => [h.h, h]));
  const first = k.devices === 0;

  return (
    <>
      <PageHeader title="Tableau de bord" subtitle={`Activité du jour · ${ctx.orgName}`} />
      {first && (
        <div className="mb-5 rounded-xl border border-brand-200 bg-brand-50 p-5">
          <h2 className="font-semibold text-brand-700">Bienvenue sur Accessia</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-slate-700">
            <li><Link className="font-medium text-brand-700 underline" href="/appareils/passerelles">Créez une passerelle</Link> pour votre site (ou utilisez la connexion directe).</li>
            <li><Link className="font-medium text-brand-700 underline" href="/appareils/nouveau">Ajoutez vos terminaux</Link> : modèle, portes et envoi d'événements sont configurés automatiquement.</li>
            <li><Link className="font-medium text-brand-700 underline" href="/personnes">Ajoutez les personnes</Link> et leurs identifiants, puis <Link className="font-medium text-brand-700 underline" href="/acces">attribuez un niveau d'accès</Link>.</li>
          </ol>
        </div>
      )}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Stat label="Présents aujourd'hui" value={k.present} hint={`sur ${k.persons} personnes actives`} tone="blue" href="/presence" />
        <Stat label="Passages du jour" value={k.events} hint={`${k.denied} refusé(s)`} href="/evenements" />
        <Stat label="Appareils en ligne" value={`${k.online}/${k.devices}`} tone={k.online < k.devices ? "amber" : "green"} href="/appareils" />
        <Stat label="Alarmes ouvertes" value={k.alarms} tone={k.alarms ? "red" : "slate"} href="/alarmes" />
        <Stat label="Synchronisation" value={k.queue ? `${k.queue} en file` : "À jour"} hint={k.sync_errors ? `${k.sync_errors} erreur(s)` : "Aucune erreur"} tone={k.sync_errors ? "red" : "slate"} href="/appareils" />
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        <Card title="Passages par heure" className="lg:col-span-2">
          <div className="p-4">
            <div className="flex h-36 items-end gap-1" role="img" aria-label="Histogramme des passages autorisés et refusés par heure">
              {Array.from({ length: 24 }, (_, h) => {
                const v = byHour.get(h) ?? { granted: 0, denied: 0 };
                return (
                  <div key={h} className="flex h-full flex-1 flex-col justify-end" title={`${h} h : ${v.granted} autorisé(s), ${v.denied} refusé(s)`}>
                    <div className="rounded-t-sm bg-red-400" style={{ height: `${(v.denied / max) * 100}%` }} />
                    <div className={`bg-brand-500 ${v.denied ? "" : "rounded-t-sm"}`} style={{ height: `${(v.granted / max) * 100}%` }} />
                  </div>
                );
              })}
            </div>
            <div className="mt-1 flex justify-between text-[10px] text-slate-400 tabular-nums"><span>0 h</span><span>6 h</span><span>12 h</span><span>18 h</span><span>23 h</span></div>
            <div className="mt-2 flex gap-4 text-xs text-slate-500"><span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-brand-500" />Autorisés</span><span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-red-400" />Refusés</span></div>
          </div>
        </Card>
        <Card title="Appareils" action={<Link href="/appareils" className="text-xs font-medium text-brand-700 hover:underline">Tout voir</Link>}>
          {devices.length === 0 ? <Empty title="Aucun appareil" /> : (
            <ul className="divide-y divide-slate-100">
              {devices.map((d) => (
                <li key={d.id} className="flex items-center gap-2.5 px-4 py-2.5 text-sm">
                  <Dot tone={d.status === "online" ? "green" : d.status === "offline" ? "red" : "slate"} />
                  <Link href={`/appareils/${d.id}`} className="min-w-0 flex-1 truncate font-medium text-slate-800 hover:underline">{d.name}</Link>
                  <span className="text-xs text-slate-500">{ago(d.last_event_at ?? d.last_seen_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <Card title="Derniers événements" className="mt-5" action={<Link href="/supervision" className="text-xs font-medium text-brand-700 hover:underline">Supervision temps réel</Link>}>
        <LiveFeed initial={feed} tz={ctx.tz} max={14} />
      </Card>
    </>
  );
}
