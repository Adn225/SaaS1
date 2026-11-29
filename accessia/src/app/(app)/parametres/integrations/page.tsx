import { q } from "@/lib/db";
import { requireCtx } from "@/lib/server/auth";
import { CATEGORY_LABELS } from "@/lib/isapi/events";
import { Submit } from "@/components/client";
import { Badge, Card, Empty, Flash, PageHeader, Tabs, ago } from "@/components/ui";
import { createApiKey, createWebhook, deleteApiKey, deleteWebhook } from "../actions";
import { SecretForm } from "../secret-form";

export const metadata = { title: "API et webhooks" };
const TABS = [{ href: "/parametres", label: "Organisation" }, { href: "/parametres/integrations", label: "API et webhooks" }, { href: "/parametres/journal", label: "Journal d'audit" }];

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const ctx = await requireCtx("admin");
  const [keys, hooks] = await Promise.all([
    q("select id, name, key_prefix, last_used_at, created_at from api_keys where org_id = $1 order by created_at desc", [ctx.orgId]),
    q("select id, url, categories, last_status, last_error, last_sent_at from webhooks where org_id = $1 order by created_at desc", [ctx.orgId]),
  ]);
  const base = (process.env.APP_URL ?? "").replace(/\/$/, "");
  return (
    <>
      <PageHeader title="Paramètres" subtitle="Reliez Accessia à votre paie, votre ERP ou vos propres outils." />
      <Tabs current="/parametres/integrations" items={TABS} />
      <Flash sp={await searchParams} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Clés d'API">
          <div className="border-b border-slate-100 p-4">
            <SecretForm action={createApiKey} label="Nouvelle clé d'API" submit="Créer une clé"><label className="block min-w-52 flex-1"><span className="label">Nom</span><input name="name" className="input" required placeholder="Logiciel de paie" /></label></SecretForm>
          </div>
          {keys.length === 0 ? <Empty title="Aucune clé" /> : (
            <ul className="divide-y divide-slate-100">{keys.map((k) => (
              <li key={k.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-sm">
                <span><span className="font-medium text-slate-900">{k.name}</span><span className="block text-xs text-slate-500">{k.key_prefix}… · utilisée {ago(k.last_used_at)}</span></span>
                <form action={deleteApiKey}><input type="hidden" name="id" value={k.id} /><Submit className="text-xs text-slate-500 hover:text-red-600 hover:underline" confirm="Révoquer cette clé ?">Révoquer</Submit></form>
              </li>))}</ul>
          )}
          <div className="border-t border-slate-100 p-4 text-xs text-slate-600">
            <p className="mb-2 font-medium text-slate-800">Points d'accès (en-tête <code>Authorization: Bearer ak_…</code>)</p>
            <pre className="overflow-x-auto rounded bg-ink-900 p-3 text-slate-100">{`GET  ${base}/api/v1/events?after=<id>&limit=500
GET  ${base}/api/v1/persons
POST ${base}/api/v1/persons   {"firstName","lastName","employeeNo?","cardNo?","levels?":[id]}
POST ${base}/api/v1/doors     {"deviceId","doorNo":1,"cmd":"open"}`}</pre>
          </div>
        </Card>
        <Card title="Webhooks sortants">
          <div className="border-b border-slate-100 p-4">
            <SecretForm action={createWebhook} label="Secret de signature (HMAC-SHA256, en-tête X-Accessia-Signature)" submit="Ajouter">
              <label className="block min-w-64 flex-1"><span className="label">URL de réception</span><input name="url" type="url" className="input" required placeholder="https://exemple.com/hooks/accessia" /></label>
              <fieldset className="w-full"><legend className="label">Catégories (aucune = toutes)</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-1">{Object.entries(CATEGORY_LABELS).map(([k, v]) => <label key={k} className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="categories" value={k} /> {v}</label>)}</div>
              </fieldset>
            </SecretForm>
          </div>
          {hooks.length === 0 ? <Empty title="Aucun webhook" /> : (
            <ul className="divide-y divide-slate-100">{hooks.map((h) => (
              <li key={h.id} className="flex items-start justify-between gap-2 px-4 py-2.5 text-sm">
                <span className="min-w-0"><span className="block truncate font-medium text-slate-900">{h.url}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-slate-500">
                    {h.last_sent_at ? <Badge tone={h.last_error ? "red" : "green"}>{h.last_error ?? `HTTP ${h.last_status}`}</Badge> : <Badge>Jamais envoyé</Badge>}
                    {h.categories.length ? h.categories.map((c: string) => CATEGORY_LABELS[c as keyof typeof CATEGORY_LABELS]).join(", ") : "Toutes catégories"}
                  </span></span>
                <form action={deleteWebhook}><input type="hidden" name="id" value={h.id} /><Submit className="text-xs text-slate-500 hover:text-red-600 hover:underline" confirm="Supprimer ce webhook ?">Supprimer</Submit></form>
              </li>))}</ul>
          )}
        </Card>
      </div>
    </>
  );
}
