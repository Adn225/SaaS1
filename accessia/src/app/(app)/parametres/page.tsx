import { q, q1 } from "@/lib/db";
import { can, requireCtx, ROLE_LABELS, type Role } from "@/lib/server/auth";
import { Submit } from "@/components/client";
import { Badge, Card, Flash, PageHeader, Tabs, fmtDateTime } from "@/components/ui";
import { addMember, deleteSite, removeMember, saveSite, updateOrg } from "./actions";

export const metadata = { title: "Paramètres" };
const TABS = [{ href: "/parametres", label: "Organisation" }, { href: "/parametres/integrations", label: "API et webhooks" }, { href: "/parametres/journal", label: "Journal d'audit" }];

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const ctx = await requireCtx();
  const [org, sites, members] = await Promise.all([
    q1("select name, timezone from organizations where id = $1", [ctx.orgId]),
    q("select s.*, (select count(*)::int from devices where site_id = s.id) as devices from sites s where s.org_id = $1 order by s.created_at", [ctx.orgId]),
    q("select u.id, u.email, u.full_name, u.last_login_at, m.role from memberships m join users u on u.id = m.user_id where m.org_id = $1 order by m.created_at", [ctx.orgId]),
  ]);
  const admin = can(ctx, "admin");
  const zones = Intl.supportedValuesOf("timeZone");
  return (
    <>
      <PageHeader title="Paramètres" />
      <Tabs current="/parametres" items={TABS} />
      <Flash sp={await searchParams} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Organisation">
          <form action={updateOrg} className="space-y-4 p-4">
            <label className="block"><span className="label">Nom</span><input name="name" className="input" defaultValue={org.name} disabled={!admin} required /></label>
            <label className="block"><span className="label">Fuseau horaire</span>
              <select name="timezone" className="input" defaultValue={org.timezone} disabled={!admin}>{zones.map((z) => <option key={z}>{z}</option>)}</select>
              <span className="mt-1 block text-xs text-slate-500">Sert au calcul des journées de présence et à l'heure envoyée aux terminaux.</span>
            </label>
            {admin && <Submit>Enregistrer</Submit>}
          </form>
        </Card>
        <Card title="Sites">
          <ul className="divide-y divide-slate-100">
            {sites.map((site) => (
              <li key={site.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
                <form action={saveSite} className="flex min-w-64 flex-1 flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={site.id} /><input type="hidden" name="timezone" value={site.timezone ?? ""} />
                  <input name="name" defaultValue={site.name} className="input max-w-48" aria-label="Nom du site" disabled={!admin} />
                  <input name="address" defaultValue={site.address} className="input max-w-56" placeholder="Adresse" aria-label="Adresse" disabled={!admin} />
                  {admin && <Submit className="btn-secondary btn-sm">OK</Submit>}
                </form>
                <span className="text-xs text-slate-500">{site.devices} appareil(s)</span>
                {admin && sites.length > 1 && <form action={deleteSite}><input type="hidden" name="id" value={site.id} /><Submit className="text-xs text-slate-500 hover:text-red-600 hover:underline" confirm="Supprimer ce site ?">Supprimer</Submit></form>}
              </li>
            ))}
          </ul>
          {admin && (
            <form action={saveSite} className="flex flex-wrap items-end gap-2 border-t border-slate-100 p-4">
              <input name="name" className="input max-w-48" placeholder="Nouveau site" required aria-label="Nom du nouveau site" />
              <input name="address" className="input max-w-56" placeholder="Adresse" aria-label="Adresse" />
              <Submit className="btn-secondary">Ajouter</Submit>
            </form>
          )}
        </Card>
        <Card title="Utilisateurs de la plateforme" className="lg:col-span-2">
          <table>
            <thead><tr><th className="th">Utilisateur</th><th className="th">Rôle</th><th className="th">Dernière connexion</th><th className="th" /></tr></thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id}>
                  <td className="td"><span className="font-medium text-slate-900">{m.full_name || m.email}</span><div className="text-xs text-slate-500">{m.email}</div></td>
                  <td className="td"><Badge tone={m.role === "owner" ? "blue" : "slate"}>{ROLE_LABELS[m.role as Role]}</Badge></td>
                  <td className="td text-slate-600">{fmtDateTime(m.last_login_at, ctx.tz)}</td>
                  <td className="td text-right">{admin && m.role !== "owner" && m.id !== ctx.userId && <form action={removeMember}><input type="hidden" name="userId" value={m.id} /><Submit className="text-xs text-slate-500 hover:text-red-600 hover:underline" confirm="Retirer l'accès de cet utilisateur ?">Retirer</Submit></form>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {admin && (
            <form action={addMember} className="flex flex-wrap items-end gap-3 border-t border-slate-100 p-4">
              <label className="block min-w-52 flex-1"><span className="label">E-mail</span><input name="email" type="email" className="input" required /></label>
              <label className="block min-w-40"><span className="label">Nom</span><input name="fullName" className="input" /></label>
              <label className="block"><span className="label">Rôle</span><select name="role" className="input"><option value="viewer">Lecture seule</option><option value="operator">Opérateur</option><option value="admin">Administrateur</option></select></label>
              <label className="block min-w-44"><span className="label">Mot de passe initial</span><input name="password" type="password" className="input" autoComplete="new-password" placeholder="Si nouveau compte" /></label>
              <Submit>Ajouter</Submit>
            </form>
          )}
          <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500">Lecture seule : consultation. Opérateur : personnes, identifiants, ouverture de portes, alarmes. Administrateur : appareils, niveaux d'accès, présence, utilisateurs.</p>
        </Card>
      </div>
    </>
  );
}
