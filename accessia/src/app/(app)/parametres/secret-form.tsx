"use client";

import { useActionState, type ReactNode } from "react";
import { SecretNotice } from "../appareils/device-form";

type State = { secret?: string; error?: string } | null;

export function SecretForm({ action, label, submit, children }: { action: (prev: State, fd: FormData) => Promise<State>; label: string; submit: string; children: ReactNode }) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <div className="space-y-3">
      <form action={formAction} className="flex flex-wrap items-end gap-3">{children}<button className="btn-primary" disabled={pending}>{pending ? "…" : submit}</button></form>
      {state?.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
      {state?.secret && <SecretNotice secret={state.secret}>{label}</SecretNotice>}
    </div>
  );
}
