"use client";

import { useActionState } from "react";
import { createGateway } from "../actions";
import { SecretNotice } from "../device-form";

export function GatewayForm({ sites, appUrl }: { sites: { id: string; name: string }[]; appUrl: string }) {
  const [state, action, pending] = useActionState(createGateway, null);
  return (
    <div className="space-y-4">
      <form action={action} className="flex flex-wrap items-end gap-3">
        <label className="block min-w-48 flex-1"><span className="label">Nom</span><input name="name" className="input" required placeholder="Passerelle siège" /></label>
        <label className="block min-w-40"><span className="label">Site</span>
          <select name="siteId" className="input">{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        </label>
        <button className="btn-primary" disabled={pending}>{pending ? "…" : "Créer la passerelle"}</button>
      </form>
      {state?.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
      {state?.secret && (
        <>
          <SecretNotice secret={state.secret}>Jeton de la passerelle</SecretNotice>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
            <p className="font-medium text-slate-900">Démarrage sur un poste du site (Node.js 22.18 ou plus récent)</p>
            <pre className="mt-2 overflow-x-auto rounded bg-ink-900 p-3 text-xs text-slate-100">{`ACCESSIA_URL=${appUrl} \\\nACCESSIA_GATEWAY_TOKEN=${state.secret} \\\nnode gateway/agent.ts`}</pre>
          </div>
        </>
      )}
    </div>
  );
}
