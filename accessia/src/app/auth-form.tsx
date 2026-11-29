"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";

type Action = (prev: string | null, fd: FormData) => Promise<string | null>;

export function AuthForm({ mode, action }: { mode: "signin" | "signup"; action: Action }) {
  const [error, formAction, pending] = useActionState(action, null);
  const [tz, setTz] = useState("Africa/Abidjan");
  useEffect(() => setTz(Intl.DateTimeFormat().resolvedOptions().timeZone), []);
  const signup = mode === "signup";
  return (
    <form action={formAction} className="space-y-4">
      {error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>}
      {signup && (
        <>
          <label className="block"><span className="label">Votre nom</span><input name="fullName" className="input" required autoComplete="name" /></label>
          <label className="block"><span className="label">Organisation</span><input name="orgName" className="input" required placeholder="Nom de l'entreprise" /></label>
          <fieldset>
            <legend className="label">Type de compte</legend>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <label className="flex cursor-pointer items-start gap-2 rounded-md border border-slate-300 p-2.5 has-checked:border-brand-500 has-checked:bg-brand-50">
                <input type="radio" name="kind" value="company" defaultChecked className="mt-0.5" />
                <span><span className="font-medium">Entreprise</span><span className="block text-xs text-slate-500">Je gère mes propres sites</span></span>
              </label>
              <label className="flex cursor-pointer items-start gap-2 rounded-md border border-slate-300 p-2.5 has-checked:border-brand-500 has-checked:bg-brand-50">
                <input type="radio" name="kind" value="partner" className="mt-0.5" />
                <span><span className="font-medium">Installateur</span><span className="block text-xs text-slate-500">Je gère les sites de mes clients</span></span>
              </label>
            </div>
          </fieldset>
          <input type="hidden" name="timezone" value={tz} />
        </>
      )}
      <label className="block"><span className="label">E-mail</span><input name="email" type="email" className="input" required autoComplete="email" /></label>
      <label className="block">
        <span className="label">Mot de passe</span>
        <input name="password" type="password" className="input" required minLength={signup ? 8 : undefined} autoComplete={signup ? "new-password" : "current-password"} />
        {signup && <span className="mt-1 block text-xs text-slate-500">8 caractères minimum.</span>}
      </label>
      <button type="submit" disabled={pending} className="btn-primary w-full">{pending ? "…" : signup ? "Créer mon compte" : "Se connecter"}</button>
      <p className="text-center text-sm text-slate-500">
        {signup ? <>Déjà inscrit ? <Link href="/connexion" className="font-medium text-brand-700 hover:underline">Se connecter</Link></>
          : <>Pas encore de compte ? <Link href="/inscription" className="font-medium text-brand-700 hover:underline">Créer un compte</Link></>}
      </p>
    </form>
  );
}

export function AuthShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-ink-900 px-4 py-10">
      <div className="w-full max-w-md">
        <Link href="/" className="mb-6 flex items-center justify-center gap-2 text-white">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-500 text-sm font-bold">A</span>
          <span className="text-lg font-semibold tracking-tight">Accessia</span>
        </Link>
        <div className="rounded-2xl bg-white p-6 shadow-xl sm:p-8">
          <h1 className="mb-5 text-lg font-semibold text-slate-900">{title}</h1>
          {children}
        </div>
      </div>
    </main>
  );
}
