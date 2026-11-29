"use client";

import { useState } from "react";
import { Submit } from "@/components/client";

type Opt = { id: string; name: string };
type Device = { id: string; name: string; site_id: string | null; connection: string; gateway_id: string | null; host: string | null; port: number; use_https: boolean; username: string; is_attendance: boolean };

const MODES = [
  { value: "gateway", title: "Via une passerelle", text: "Recommandé. Un petit agent sur le réseau du site relaie les commandes : aucun port à ouvrir." },
  { value: "direct", title: "Connexion directe", text: "Le cloud appelle l'appareil : IP publique, redirection de port ou VPN requis." },
  { value: "push_only", title: "Réception seule", text: "L'appareil envoie ses événements ; pas de commande ni de synchronisation à distance." },
];

export function DeviceForm({ action, sites, gateways, device }: { action: (fd: FormData) => Promise<void>; sites: Opt[]; gateways: Opt[]; device?: Device }) {
  const [mode, setMode] = useState(device?.connection ?? (gateways.length ? "gateway" : "direct"));
  return (
    <form action={action} className="space-y-5">
      {device && <input type="hidden" name="id" value={device.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block"><span className="label">Nom</span><input name="name" className="input" required defaultValue={device?.name} placeholder="Entrée principale" /></label>
        <label className="block"><span className="label">Site</span>
          <select name="siteId" className="input" defaultValue={device?.site_id ?? sites[0]?.id}>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        </label>
      </div>
      <fieldset>
        <legend className="label">Mode de connexion</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {MODES.map((m) => (
            <label key={m.value} className="flex cursor-pointer gap-2 rounded-lg border border-slate-300 p-3 has-checked:border-brand-500 has-checked:bg-brand-50">
              <input type="radio" name="connection" value={m.value} checked={mode === m.value} onChange={() => setMode(m.value)} className="mt-0.5" />
              <span><span className="block text-sm font-medium text-slate-900">{m.title}</span><span className="mt-0.5 block text-xs text-slate-500">{m.text}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      {mode === "gateway" && (
        <label className="block"><span className="label">Passerelle</span>
          {gateways.length ? (
            <select name="gatewayId" className="input" defaultValue={device?.gateway_id ?? gateways[0].id}>{gateways.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
          ) : <span className="block rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">Aucune passerelle : créez-en une dans l'onglet « Passerelles ».</span>}
        </label>
      )}
      {mode !== "push_only" && (
        <div className="grid gap-4 sm:grid-cols-4">
          <label className="block sm:col-span-2"><span className="label">Adresse de l'appareil</span><input name="host" className="input" defaultValue={device?.host ?? ""} placeholder={mode === "gateway" ? "192.168.1.64" : "acces.exemple.com"} /></label>
          <label className="block"><span className="label">Port</span><input name="port" type="number" min={1} max={65535} className="input" defaultValue={device?.port ?? 80} /></label>
          <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" name="https" defaultChecked={device?.use_https} /> HTTPS</label>
          <label className="block sm:col-span-2"><span className="label">Identifiant</span><input name="username" className="input" defaultValue={device?.username ?? "admin"} autoComplete="off" /></label>
          <label className="block sm:col-span-2"><span className="label">Mot de passe</span><input name="password" type="password" className="input" autoComplete="new-password" placeholder={device ? "Inchangé si vide" : ""} /></label>
        </div>
      )}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="isAttendance" defaultChecked={device?.is_attendance ?? true} /> Point de pointage : les passages autorisés comptent pour la présence</label>
      <Submit>{device ? "Enregistrer" : "Ajouter l'appareil"}</Submit>
    </form>
  );
}

/** Formulaire dont la réponse contient un secret affiché une seule fois (jeton de passerelle, clé d'API). */
export function SecretNotice({ secret, children }: { secret: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4">
      <p className="text-sm font-medium text-emerald-900">{children}</p>
      <code className="mt-2 block rounded bg-white px-3 py-2 text-xs break-all text-slate-900 ring-1 ring-emerald-200 select-all">{secret}</code>
      <p className="mt-2 text-xs text-emerald-800">Copiez-le maintenant : il ne sera plus affiché.</p>
    </div>
  );
}
