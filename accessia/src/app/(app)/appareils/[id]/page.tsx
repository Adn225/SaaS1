import Link from "next/link";
import { notFound } from "next/navigation";
import { q, q1 } from "@/lib/db";
import { can, requireCtx } from "@/lib/server/auth";
import { TASK_LABELS, type TaskKind } from "@/lib/isapi/executor";
import { CONNECTION_LABELS, DOOR_STATUS, TASK_STATUS_LABELS } from "@/lib/labels";
import { AutoRefresh, CommandButton, CopyField, Submit } from "@/components/client";
import { Badge, Card, Dot, Empty, Flash, PageHeader, ago, fmtDateTime } from "@/components/ui";
import { deleteDevice, deviceCommand, renameDoor, resyncDevice, updateDevice } from "../actions";
import { DeviceForm } from "../device-form";

export const metadata = { title: "Appareil" };

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; err?: string }> }) {
  const ctx = await requireCtx();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await q1("select d.*, s.name as site_name from devices d left join sites s on s.id = d.site_id where d.id = $1 and d.org_id = $2", [id, ctx.orgId]);
  if (!d) notFound();
  const [doors, tasks, sync, sites, gateways] = await Promise.all([
    q("select * from doors where device_id = $1 order by door_no", [id]),
    q("select id, kind, status, error, attempts, created_at, finished_at from device_tasks where device_id = $1 order by id desc limit 12", [id]),
    q<{ status: string; n: number }>("select status, count(*)::int as n from person_device_sync where device_id = $1 group by status", [id]),
    q("select id, name from sites where org_id = $1 order by created_at", [ctx.orgId]),
    q("select id, name from gateways where org_id = $1 order by name", [ctx.orgId]),
  ]);
  const admin = can(ctx, "admin");
  const operator = can(ctx, "operator");
  const remote = d.connection !== "push_only";
  const ingestUrl = `${(process.env.APP_URL ?? "").replace(/\/$/, "")}/api/ingest/${d.ingest_token}`;
  const count = (st: string) => sync.find((x) => x.status === st)?.n ?? 0;
  const ws = d.work_status ?? {};
  const caps = Object.entries(d.capabilities ?? {}).filter(([, v]) => v).map(([k]) => k.replace("isSupport", ""));

  return (
    <>
      <AutoRefresh seconds={6} />
      <PageHeader title={d.name} subtitle={<>{d.site_name ?? "Sans site"} · {CONNECTION_LABELS[d.connection]} {d.host ? `· ${d.host}:${d.port}` : ""}</>}>
        <span className="inline-flex items-center gap-1.5 text-sm"><Dot tone={d.status === "online" ? "green" : d.status === "offline" ? "red" : "slate"} />{d.status === "online" ? "En ligne" : d.status === "offline" ? "Hors ligne" : "État inconnu"}</span>
        <Link href="/appareils" className="btn-secondary">Retour</Link>
      </PageHeader>
      <Flash sp={await searchParams} />
      {d.last_error && d.status !== "online" && <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800">Dernière erreur : {d.last_error}</div>}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card title="Portes">
            <ul className="divide-y divide-slate-100">
              {doors.map((door) => (
                <li key={door.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <form action={renameDoor} className="flex min-w-56 flex-1 items-center gap-2">
                    <input type="hidden" name="doorId" value={door.id} /><input type="hidden" name="deviceId" value={id} />
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-slate-100 text-xs font-semibold text-slate-600">{door.door_no}</span>
                    <input name="name" defaultValue={door.name} className="input max-w-56" aria-label="Nom de la porte" disabled={!admin} />
                    <select name="direction" defaultValue={door.direction} className="input w-28" aria-label="Sens" disabled={!admin}>
                      <option value="both">Entrée/sortie</option><option value="in">Entrée</option><option value="out">Sortie</option>
                    </select>
                    {admin && <Submit className="btn-secondary btn-sm">OK</Submit>}
                  </form>
                  {ws.doorStatus?.[door.door_no - 1] !== undefined && <Badge tone={ws.doorStatus[door.door_no - 1] === 4 ? "green" : "amber"}>{DOOR_STATUS[ws.doorStatus[door.door_no - 1]] ?? "—"}</Badge>}
                  {remote && operator && (
                    <div className="flex flex-wrap gap-1.5">
                      <CommandButton action={deviceCommand} args={{ deviceId: id, kind: "door_control", doorNo: String(door.door_no), cmd: "open" }} className="btn-primary btn-sm">Ouvrir</CommandButton>
                      <CommandButton action={deviceCommand} args={{ deviceId: id, kind: "door_control", doorNo: String(door.door_no), cmd: "alwaysOpen" }} confirm="Maintenir cette porte ouverte ?">Maintenir ouverte</CommandButton>
                      <CommandButton action={deviceCommand} args={{ deviceId: id, kind: "door_control", doorNo: String(door.door_no), cmd: "alwaysClose" }} confirm="Verrouiller cette porte en permanence ?">Verrouiller</CommandButton>
                      <CommandButton action={deviceCommand} args={{ deviceId: id, kind: "door_control", doorNo: String(door.door_no), cmd: "close" }}>Mode normal</CommandButton>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </Card>

          <Card title="Envoi des événements vers le cloud" action={d.listener_configured_at ? <Badge tone="green">Configuré</Badge> : <Badge tone="amber">À configurer</Badge>}>
            <div className="space-y-3 p-4 text-sm text-slate-600">
              <p>Le terminal pousse chaque événement vers cette adresse (mode « écoute HTTP » de l'ISAPI) : le temps réel fonctionne même derrière un routeur, sans redirection de port.</p>
              <CopyField value={ingestUrl} />
              {remote ? admin && <CommandButton action={deviceCommand} args={{ deviceId: id, kind: "configure_listener" }}>Configurer automatiquement</CommandButton>
                : <p className="rounded-md bg-slate-50 p-3 text-xs">Configuration manuelle sur le terminal : <strong>Configuration → Réseau → Paramètres avancés → Écoute HTTP</strong>. Renseignez l'hôte, le port et le chemin ci-dessus, protocole {ingestUrl.startsWith("https") ? "HTTPS" : "HTTP"}.</p>}
            </div>
          </Card>

          <Card title="Commandes récentes">
            {tasks.length === 0 ? <Empty title="Aucune commande" /> : (
              <table>
                <thead><tr><th className="th">Commande</th><th className="th">État</th><th className="th">Créée</th><th className="th">Détail</th></tr></thead>
                <tbody>
                  {tasks.map((t) => (
                    <tr key={t.id}>
                      <td className="td">{TASK_LABELS[t.kind as TaskKind] ?? t.kind}</td>
                      <td className="td"><Badge tone={t.status === "done" ? "green" : t.status === "failed" ? "red" : "amber"}>{TASK_STATUS_LABELS[t.status]}</Badge></td>
                      <td className="td text-slate-600">{fmtDateTime(t.created_at, ctx.tz)}</td>
                      <td className="td max-w-72 truncate text-xs text-red-600" title={t.error ?? ""}>{t.error ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          {admin && (
            <Card title="Paramètres de connexion">
              <div className="p-4"><DeviceForm action={updateDevice} sites={sites} gateways={gateways} device={d} /></div>
            </Card>
          )}
        </div>

        <div className="space-y-5">
          <Card title="Identité">
            <dl className="divide-y divide-slate-100 text-sm">
              {[["Modèle", d.model], ["N° de série", d.serial_no], ["Micrologiciel", d.firmware], ["Adresse MAC", d.mac], ["Alimentation", ws.powerSupplyStatus === "BatteryPowerSupply" ? "Batterie" : ws.powerSupplyStatus ? "Secteur" : null],
                ["Vu pour la dernière fois", ago(d.last_seen_at)], ["Dernier événement", ago(d.last_event_at)]].map(([k, v]) => (
                <div key={k as string} className="flex justify-between gap-3 px-4 py-2"><dt className="text-slate-500">{k}</dt><dd className="truncate text-right font-medium text-slate-800" title={String(v ?? "")}>{v || "—"}</dd></div>
              ))}
            </dl>
            {caps.length > 0 && <div className="flex flex-wrap gap-1 border-t border-slate-100 p-3">{caps.slice(0, 14).map((c) => <Badge key={c}>{c}</Badge>)}</div>}
          </Card>

          <Card title="Synchronisation des personnes">
            <div className="grid grid-cols-3 divide-x divide-slate-100 text-center">
              <div className="p-3"><div className="text-xl font-semibold text-emerald-600 tabular-nums">{count("synced")}</div><div className="text-xs text-slate-500">À jour</div></div>
              <div className="p-3"><div className="text-xl font-semibold text-amber-600 tabular-nums">{count("pending")}</div><div className="text-xs text-slate-500">En attente</div></div>
              <div className="p-3"><div className="text-xl font-semibold text-red-600 tabular-nums">{count("error")}</div><div className="text-xs text-slate-500">En erreur</div></div>
            </div>
            {remote && admin && <div className="border-t border-slate-100 p-3"><CommandButton action={resyncDevice} args={{ deviceId: id }}>Tout resynchroniser</CommandButton></div>}
          </Card>

          {remote && admin && (
            <Card title="Maintenance">
              <div className="flex flex-col items-start gap-2 p-4">
                <CommandButton action={deviceCommand} args={{ deviceId: id, kind: "probe" }}>Lire l'état de l'appareil</CommandButton>
                <CommandButton action={deviceCommand} args={{ deviceId: id, kind: "pull_events", days: "7" }}>Rattraper les événements (7 jours)</CommandButton>
                <CommandButton action={deviceCommand} args={{ deviceId: id, kind: "pull_persons" }}>Importer les personnes de l'appareil</CommandButton>
                <CommandButton action={deviceCommand} args={{ deviceId: id, kind: "set_time" }}>Mettre à l'heure</CommandButton>
                <CommandButton action={deviceCommand} args={{ deviceId: id, kind: "reboot" }} confirm="Redémarrer l'appareil ?" className="btn-danger btn-sm">Redémarrer</CommandButton>
              </div>
            </Card>
          )}
          {admin && (
            <form action={deleteDevice}><input type="hidden" name="id" value={id} />
              <Submit className="btn-danger w-full" confirm="Supprimer cet appareil et tout son historique d'événements ?">Supprimer l'appareil</Submit>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
