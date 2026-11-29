import Link from "next/link";
import { notFound } from "next/navigation";
import { q, q1 } from "@/lib/db";
import { can, requireCtx } from "@/lib/server/auth";
import { CATEGORY_LABELS, eventLabel, type Category } from "@/lib/isapi/events";
import { toLocal } from "@/lib/tz";
import { AutoRefresh, Submit } from "@/components/client";
import { Badge, CATEGORY_TONE, Card, Empty, Flash, PageHeader, fmtDateTime } from "@/components/ui";
import { addCard, deletePerson, enroll, removeCredential, removePhoto, retrySync, setPersonLevels, setPersonStatus, updatePerson } from "../actions";
import { EnrollPanel, PersonForm } from "../person-form";

export const metadata = { title: "Personne" };

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; err?: string }> }) {
  const ctx = await requireCtx();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const p = await q1("select * from persons where id = $1 and org_id = $2", [id, ctx.orgId]);
  if (!p) notFound();
  const [departments, levels, mine, inherited, cards, fingers, sync, events, devices] = await Promise.all([
    q("select id, name from departments where org_id = $1 order by name", [ctx.orgId]),
    q("select id, name from access_levels where org_id = $1 order by name", [ctx.orgId]),
    q<{ level_id: string }>("select level_id from person_access_levels where person_id = $1", [id]),
    q<{ name: string }>("select l.name from department_access_levels dl join access_levels l on l.id = dl.level_id where dl.department_id = $1", [p.department_id]),
    q("select id, card_no, status from cards where person_id = $1 order by created_at", [id]),
    q("select id, finger_no, quality, created_at from fingerprints where person_id = $1 order by finger_no", [id]),
    q("select s.*, d.name as device_name from person_device_sync s join devices d on d.id = s.device_id where s.person_id = $1 order by d.name", [id]),
    q(`select e.id, e.occurred_at, e.major, e.minor, e.category, e.door_no, d.name as device_name from events e join devices d on d.id = e.device_id
        where e.person_id = $1 order by e.occurred_at desc limit 15`, [id]),
    q("select id, name from devices where org_id = $1 and connection <> 'push_only' order by name", [ctx.orgId]),
  ]);
  const operator = can(ctx, "operator");
  const owned = new Set(mine.map((m) => m.level_id));
  const name = `${p.first_name} ${p.last_name}`.trim();

  return (
    <>
      {sync.some((s) => s.status === "pending") && <AutoRefresh seconds={3} />}
      <PageHeader title={name || p.employee_no} subtitle={<>Matricule {p.employee_no}{p.status === "resigned" && <span className="ml-2"><Badge tone="amber">Parti le {p.resigned_on?.split("-").reverse().join("/")}</Badge></span>}</>}>
        <Link href="/personnes" className="btn-secondary">Retour</Link>
      </PageHeader>
      <Flash sp={await searchParams} />
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card title="Fiche" action={p.photo_blob_id && operator ? <form action={removePhoto}><input type="hidden" name="id" value={id} /><Submit className="text-xs text-slate-500 hover:text-red-600 hover:underline">Retirer la photo</Submit></form> : undefined}>
            <div className="p-4">
              {operator
                ? <PersonForm action={updatePerson} departments={departments} person={p} validFrom={toLocal(p.valid_from, ctx.tz).date} validTo={toLocal(p.valid_to, ctx.tz).date} />
                : <p className="text-sm text-slate-600">{p.position || "—"} · {p.email || "—"} · {p.phone || "—"}</p>}
            </div>
          </Card>
          <Card title="Derniers passages">
            {events.length === 0 ? <Empty title="Aucun passage enregistré" /> : (
              <table>
                <tbody>
                  {events.map((e) => (
                    <tr key={e.id}>
                      <td className="td whitespace-nowrap text-slate-600 tabular-nums">{fmtDateTime(e.occurred_at, ctx.tz)}</td>
                      <td className="td"><Badge tone={CATEGORY_TONE[e.category]}>{CATEGORY_LABELS[e.category as Category]}</Badge></td>
                      <td className="td">{eventLabel(e.major, e.minor)}</td>
                      <td className="td text-slate-600">{e.device_name}{e.door_no ? ` · porte ${e.door_no}` : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>

        <div className="space-y-5">
          <Card title="Identifiants">
            <div className="space-y-3 p-4">
              {cards.length === 0 && fingers.length === 0 && <p className="text-sm text-slate-500">Aucune carte ni empreinte.</p>}
              <ul className="space-y-1.5">
                {cards.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2 text-sm">
                    <span><Badge tone="blue">Carte</Badge> <span className="ml-1 tabular-nums">{c.card_no}</span></span>
                    {operator && <form action={removeCredential}><input type="hidden" name="personId" value={id} /><input type="hidden" name="credId" value={c.id} /><input type="hidden" name="type" value="card" /><Submit className="text-xs text-slate-500 hover:text-red-600 hover:underline" confirm="Retirer cette carte ?">Retirer</Submit></form>}
                  </li>
                ))}
                {fingers.map((f) => (
                  <li key={f.id} className="flex items-center justify-between gap-2 text-sm">
                    <span><Badge tone="violet">Empreinte</Badge> <span className="ml-1">Doigt {f.finger_no}{f.quality ? ` · qualité ${f.quality} %` : ""}</span></span>
                    {operator && <form action={removeCredential}><input type="hidden" name="personId" value={id} /><input type="hidden" name="credId" value={f.id} /><input type="hidden" name="type" value="fingerprint" /><Submit className="text-xs text-slate-500 hover:text-red-600 hover:underline" confirm="Retirer cette empreinte ?">Retirer</Submit></form>}
                  </li>
                ))}
              </ul>
              {operator && (
                <>
                  <form action={addCard} className="flex gap-2 border-t border-slate-100 pt-3">
                    <input type="hidden" name="personId" value={id} />
                    <input name="cardNo" className="input" placeholder="N° de carte" required aria-label="Numéro de carte" />
                    <Submit className="btn-secondary">Ajouter</Submit>
                  </form>
                  <div className="border-t border-slate-100 pt-3">
                    <div className="label">Enrôlement sur un terminal</div>
                    <EnrollPanel personId={id} devices={devices} action={enroll} />
                  </div>
                </>
              )}
            </div>
          </Card>

          <Card title="Droits d'accès">
            <form action={setPersonLevels} className="space-y-3 p-4">
              <input type="hidden" name="personId" value={id} />
              {levels.length === 0 ? <p className="text-sm text-slate-500">Aucun niveau d'accès. <Link href="/acces" className="font-medium text-brand-700 underline">Créez-en un</Link>.</p> : (
                <div className="space-y-1.5">{levels.map((l) => <label key={l.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="levels" value={l.id} defaultChecked={owned.has(l.id)} disabled={!operator} /> {l.name}</label>)}</div>
              )}
              {inherited.length > 0 && <p className="text-xs text-slate-500">Hérités du département : {inherited.map((i) => i.name).join(", ")}</p>}
              {operator && levels.length > 0 && <Submit className="btn-secondary">Appliquer</Submit>}
            </form>
          </Card>

          <Card title="État sur les appareils" action={operator && sync.length > 0 ? <form action={retrySync}><input type="hidden" name="personId" value={id} /><Submit className="text-xs font-medium text-brand-700 hover:underline">Renvoyer</Submit></form> : undefined}>
            {sync.length === 0 ? <Empty title="Aucun appareil">Attribuez un niveau d'accès pour envoyer cette personne sur les terminaux.</Empty> : (
              <ul className="divide-y divide-slate-100">
                {sync.map((s) => (
                  <li key={s.device_id} className="px-4 py-2.5 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <Link href={`/appareils/${s.device_id}`} className="truncate font-medium text-slate-800 hover:underline">{s.device_name}</Link>
                      <Badge tone={s.status === "synced" ? "green" : s.status === "error" ? "red" : "amber"}>{s.status === "synced" ? "À jour" : s.status === "error" ? "Erreur" : s.desired_hash ? "Envoi en cours" : "Retrait en cours"}</Badge>
                    </div>
                    {s.error && <div className="mt-1 text-xs text-red-600">{s.error}</div>}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {operator && (
            <div className="flex gap-2">
              <form action={setPersonStatus} className="flex-1"><input type="hidden" name="id" value={id} /><input type="hidden" name="status" value={p.status === "active" ? "resigned" : "active"} />
                <Submit className="btn-secondary w-full" confirm={p.status === "active" ? "Enregistrer le départ ? Les accès seront retirés des appareils." : undefined}>{p.status === "active" ? "Enregistrer le départ" : "Réactiver"}</Submit>
              </form>
              {can(ctx, "admin") && <form action={deletePerson}><input type="hidden" name="id" value={id} /><Submit className="btn-danger" confirm="Supprimer définitivement cette personne ?">Supprimer</Submit></form>}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
