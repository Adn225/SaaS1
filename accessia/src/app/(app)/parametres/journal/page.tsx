import { q } from "@/lib/db";
import { requireCtx } from "@/lib/server/auth";
import { Card, Empty, PageHeader, Tabs, fmtDateTime } from "@/components/ui";

export const metadata = { title: "Journal d'audit" };
const TABS = [{ href: "/parametres", label: "Organisation" }, { href: "/parametres/integrations", label: "API et webhooks" }, { href: "/parametres/journal", label: "Journal d'audit" }];

export default async function Page() {
  const ctx = await requireCtx("admin");
  const rows = await q("select a.id, a.action, a.target, a.detail, a.created_at, u.full_name, u.email from audit_logs a left join users u on u.id = a.user_id where a.org_id = $1 order by a.id desc limit 300", [ctx.orgId]);
  return (
    <>
      <PageHeader title="Paramètres" subtitle="Qui a fait quoi : ouvertures à distance, modifications de droits, ajouts d'appareils…" />
      <Tabs current="/parametres/journal" items={TABS} />
      <Card>
        {rows.length === 0 ? <Empty title="Journal vide" /> : (
          <div className="overflow-x-auto"><table>
            <thead><tr><th className="th">Date</th><th className="th">Utilisateur</th><th className="th">Action</th><th className="th">Objet</th><th className="th">Détail</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td className="td whitespace-nowrap text-slate-600 tabular-nums">{fmtDateTime(r.created_at, ctx.tz)}</td>
                <td className="td">{r.full_name || r.email || "Système"}</td>
                <td className="td"><code className="text-xs">{r.action}</code></td>
                <td className="td">{r.target}</td>
                <td className="td max-w-72 truncate text-xs text-slate-500" title={JSON.stringify(r.detail)}>{Object.keys(r.detail ?? {}).length ? JSON.stringify(r.detail) : ""}</td>
              </tr>))}</tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}
