import Link from "next/link";
import { q } from "@/lib/db";
import { requireCtx } from "@/lib/server/auth";
import { CATEGORY_LABELS, eventLabel, type Category } from "@/lib/isapi/events";
import { addDays, fromLocal, todayIn } from "@/lib/tz";
import { Badge, CATEGORY_TONE, Card, Empty, PageHeader, fmtDateTime } from "@/components/ui";

export const metadata = { title: "Événements" };
const PAGE = 100;

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const today = todayIn(ctx.tz);
  const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.du ?? "") ? sp.du! : addDays(today, -1);
  const to = /^\d{4}-\d{2}-\d{2}$/.test(sp.au ?? "") ? sp.au! : today;
  const params: unknown[] = [ctx.orgId, fromLocal(from, 0, ctx.tz), fromLocal(addDays(to, 1), 0, ctx.tz)];
  let where = "e.org_id = $1 and e.occurred_at >= $2 and e.occurred_at < $3";
  if (sp.categorie && sp.categorie in CATEGORY_LABELS) { params.push(sp.categorie); where += ` and e.category = $${params.length}`; }
  if (/^[0-9a-f-]{36}$/i.test(sp.appareil ?? "")) { params.push(sp.appareil); where += ` and e.device_id = $${params.length}`; }
  if (sp.q?.trim()) { params.push(`%${sp.q.trim()}%`); where += ` and (e.person_name ilike $${params.length} or e.employee_no ilike $${params.length} or e.card_no ilike $${params.length})`; }
  if (Number(sp.avant)) { params.push(Number(sp.avant)); where += ` and e.id < $${params.length}`; }
  const [rows, devices] = await Promise.all([
    q(`select e.id, e.occurred_at, e.major, e.minor, e.category, e.person_id, e.person_name, e.employee_no, e.card_no, e.door_no, e.verify_mode, e.picture_blob_id, e.temperature, d.name as device_name
         from events e join devices d on d.id = e.device_id where ${where} order by e.occurred_at desc, e.id desc limit ${PAGE + 1}`, params),
    q("select id, name from devices where org_id = $1 order by name", [ctx.orgId]),
  ]);
  const more = rows.length > PAGE;
  const list = rows.slice(0, PAGE);
  const qs = (extra: Record<string, string>) => new URLSearchParams({ du: from, au: to, ...(sp.categorie ? { categorie: sp.categorie } : {}), ...(sp.appareil ? { appareil: sp.appareil } : {}), ...(sp.q ? { q: sp.q } : {}), ...extra }).toString();

  return (
    <>
      <PageHeader title="Événements" subtitle="Historique complet des passages, refus, alarmes et opérations.">
        <a href={`/api/export/events?${qs({})}`} className="btn-secondary">Exporter en CSV</a>
      </PageHeader>
      <Card className="mb-4">
        <form className="flex flex-wrap items-end gap-3 p-4">
          <label className="block"><span className="label">Du</span><input type="date" name="du" defaultValue={from} className="input" /></label>
          <label className="block"><span className="label">Au</span><input type="date" name="au" defaultValue={to} className="input" /></label>
          <label className="block"><span className="label">Catégorie</span>
            <select name="categorie" defaultValue={sp.categorie ?? ""} className="input"><option value="">Toutes</option>{Object.entries(CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </label>
          <label className="block"><span className="label">Appareil</span>
            <select name="appareil" defaultValue={sp.appareil ?? ""} className="input"><option value="">Tous</option>{devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
          </label>
          <label className="block min-w-48 flex-1"><span className="label">Personne, matricule ou carte</span><input name="q" defaultValue={sp.q ?? ""} className="input" placeholder="Rechercher…" /></label>
          <button className="btn-primary">Filtrer</button>
        </form>
      </Card>
      <Card>
        {list.length === 0 ? <Empty title="Aucun événement sur cette période" /> : (
          <div className="overflow-x-auto">
            <table>
              <thead><tr><th className="th">Date et heure</th><th className="th">Catégorie</th><th className="th">Événement</th><th className="th">Personne</th><th className="th">Appareil</th><th className="th">Mode</th><th className="th" /></tr></thead>
              <tbody>
                {list.map((e) => (
                  <tr key={e.id}>
                    <td className="td whitespace-nowrap text-slate-600 tabular-nums">{fmtDateTime(e.occurred_at, ctx.tz)}</td>
                    <td className="td"><Badge tone={CATEGORY_TONE[e.category]}>{CATEGORY_LABELS[e.category as Category]}</Badge></td>
                    <td className="td">{eventLabel(e.major, e.minor)}{e.temperature ? <span className="ml-2 text-xs text-slate-500">{e.temperature.toFixed(1)} °C</span> : null}</td>
                    <td className="td">
                      {e.person_id ? <Link href={`/personnes/${e.person_id}`} className="font-medium text-slate-900 hover:underline">{e.person_name || e.employee_no}</Link> : e.person_name || e.employee_no || (e.card_no ? `Carte ${e.card_no}` : "—")}
                      {e.employee_no && <span className="ml-1.5 text-xs text-slate-500">#{e.employee_no}</span>}
                    </td>
                    <td className="td text-slate-600">{e.device_name}{e.door_no ? ` · porte ${e.door_no}` : ""}</td>
                    <td className="td text-xs text-slate-500">{e.verify_mode ?? ""}</td>
                    <td className="td">{e.picture_blob_id && <a href={`/api/blobs/${e.picture_blob_id}`} target="_blank" className="text-xs font-medium text-brand-700 hover:underline">Photo</a>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {more && <div className="border-t border-slate-100 p-3 text-center"><Link href={`/evenements?${qs({ avant: String(list[list.length - 1].id) })}`} className="btn-secondary btn-sm">Événements plus anciens</Link></div>}
      </Card>
    </>
  );
}
