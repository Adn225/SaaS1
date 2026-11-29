import Link from "next/link";
import { q, q1 } from "@/lib/db";
import { can, requireCtx } from "@/lib/server/auth";
import { Badge, Card, Empty, Flash, PageHeader, Tabs } from "@/components/ui";

export const metadata = { title: "Personnes" };
const PAGE = 50;

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const status = sp.statut === "partis" ? "resigned" : "active";
  const page = Math.max(1, Number(sp.page) || 1);
  const params: unknown[] = [ctx.orgId, status];
  let where = "p.org_id = $1 and p.status = $2";
  if (sp.q?.trim()) { params.push(`%${sp.q.trim()}%`); where += ` and (p.first_name || ' ' || p.last_name ilike $${params.length} or p.employee_no ilike $${params.length} or exists (select 1 from cards c where c.person_id = p.id and c.card_no ilike $${params.length}))`; }
  if (/^[0-9a-f-]{36}$/i.test(sp.dept ?? "")) { params.push(sp.dept); where += ` and p.department_id = $${params.length}`; }
  const [rows, total, departments] = await Promise.all([
    q(`select p.id, p.employee_no, p.first_name, p.last_name, p.position, p.photo_blob_id, p.user_type, p.valid_to, d.name as department,
              (select count(*)::int from cards where person_id = p.id) as cards,
              (select count(*)::int from fingerprints where person_id = p.id) as fingers,
              (select count(*)::int from person_device_sync where person_id = p.id and status = 'error') as sync_errors,
              (select count(*)::int from person_device_sync where person_id = p.id and status = 'pending') as sync_pending,
              (select count(*)::int from person_device_sync where person_id = p.id and status = 'synced') as sync_ok
         from persons p left join departments d on d.id = p.department_id
        where ${where} order by lower(p.last_name), lower(p.first_name) limit ${PAGE} offset ${(page - 1) * PAGE}`, params),
    q1<{ n: number }>(`select count(*)::int as n from persons p where ${where}`, params),
    q("select id, name from departments where org_id = $1 order by name", [ctx.orgId]),
  ]);
  const pages = Math.ceil((total?.n ?? 0) / PAGE);
  const link = (p: number) => `/personnes?${new URLSearchParams({ ...(sp.q ? { q: sp.q } : {}), ...(sp.dept ? { dept: sp.dept } : {}), ...(sp.statut ? { statut: sp.statut } : {}), page: String(p) })}`;
  return (
    <>
      <PageHeader title="Personnes" subtitle={`${total?.n ?? 0} personne(s) ${status === "active" ? "active(s)" : "partie(s)"}`}>
        {can(ctx, "admin") && <Link href="/personnes/import" className="btn-secondary">Importer un CSV</Link>}
        {can(ctx, "operator") && <Link href="/personnes/nouvelle" className="btn-primary">Ajouter une personne</Link>}
      </PageHeader>
      <Tabs current={status === "active" ? "/personnes" : "/personnes?statut=partis"} items={[{ href: "/personnes", label: "Actifs" }, { href: "/personnes?statut=partis", label: "Partis" }, { href: "/personnes/departements", label: "Départements" }]} />
      <Flash sp={sp} />
      <Card className="mb-4">
        <form className="flex flex-wrap items-end gap-3 p-4">
          {sp.statut && <input type="hidden" name="statut" value={sp.statut} />}
          <label className="block min-w-56 flex-1"><span className="label">Recherche</span><input name="q" defaultValue={sp.q ?? ""} className="input" placeholder="Nom, matricule ou n° de carte" /></label>
          <label className="block"><span className="label">Département</span>
            <select name="dept" defaultValue={sp.dept ?? ""} className="input"><option value="">Tous</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
          </label>
          <button className="btn-primary">Filtrer</button>
        </form>
      </Card>
      <Card>
        {rows.length === 0 ? <Empty title="Aucune personne trouvée">Ajoutez des personnes une à une, par import CSV, ou récupérez celles déjà enrôlées sur un terminal.</Empty> : (
          <div className="overflow-x-auto">
            <table>
              <thead><tr><th className="th">Personne</th><th className="th">Matricule</th><th className="th">Département</th><th className="th">Identifiants</th><th className="th">Appareils</th></tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td className="td">
                      <Link href={`/personnes/${p.id}`} className="flex items-center gap-3">
                        {p.photo_blob_id
                          // eslint-disable-next-line @next/next/no-img-element
                          ? <img src={`/api/blobs/${p.photo_blob_id}`} alt="" className="h-8 w-8 rounded-full object-cover ring-1 ring-slate-200" />
                          : <span className="grid h-8 w-8 place-items-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">{(p.first_name[0] ?? "") + (p.last_name[0] ?? "")}</span>}
                        <span><span className="font-medium text-slate-900 hover:underline">{p.first_name} {p.last_name}</span>{p.position && <span className="block text-xs text-slate-500">{p.position}</span>}</span>
                      </Link>
                    </td>
                    <td className="td text-slate-600 tabular-nums">{p.employee_no}{p.user_type !== "normal" && <span className="ml-2"><Badge tone={p.user_type === "blocklist" ? "red" : "violet"}>{p.user_type === "blocklist" ? "Liste noire" : "Visiteur"}</Badge></span>}</td>
                    <td className="td text-slate-600">{p.department ?? "—"}</td>
                    <td className="td"><span className="flex flex-wrap gap-1">{p.cards > 0 && <Badge>{p.cards} carte(s)</Badge>}{p.fingers > 0 && <Badge>{p.fingers} empreinte(s)</Badge>}{p.photo_blob_id && <Badge>Visage</Badge>}{!p.cards && !p.fingers && !p.photo_blob_id && <span className="text-xs text-slate-400">Aucun</span>}</span></td>
                    <td className="td">{p.sync_errors > 0 ? <Badge tone="red">{p.sync_errors} en erreur</Badge> : p.sync_pending > 0 ? <Badge tone="amber">Envoi en cours</Badge> : p.sync_ok > 0 ? <Badge tone="green">{p.sync_ok} à jour</Badge> : <span className="text-xs text-slate-400">Aucun accès</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {pages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
            <span>Page {page} sur {pages}</span>
            <span className="flex gap-2">{page > 1 && <Link href={link(page - 1)} className="btn-secondary btn-sm">Précédent</Link>}{page < pages && <Link href={link(page + 1)} className="btn-secondary btn-sm">Suivant</Link>}</span>
          </div>
        )}
      </Card>
    </>
  );
}
