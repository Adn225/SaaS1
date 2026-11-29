"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useFormStatus } from "react-dom";

export function Submit({ children, className = "btn-primary", confirm }: { children: ReactNode; className?: string; confirm?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={className}
      onClick={confirm ? (e) => { if (!window.confirm(confirm)) e.preventDefault(); } : undefined}>
      {pending ? "…" : children}
    </button>
  );
}

export type NavItem = { href: string; label: string; icon: string };
export type NavGroup = { title: string; items: NavItem[] };

export function SideNav({ groups }: { groups: NavGroup[] }) {
  const path = usePathname();
  return (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
      {groups.map((g) => (
        <div key={g.title}>
          <div className="px-2 pb-1 text-[11px] font-semibold tracking-wider text-slate-400/80 uppercase">{g.title}</div>
          <ul className="space-y-0.5">
            {g.items.map((it) => {
              const active = path === it.href || path.startsWith(it.href + "/");
              return (
                <li key={it.href}>
                  <Link href={it.href} aria-current={active ? "page" : undefined}
                    className={`flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition ${active ? "bg-white/10 font-medium text-white" : "text-slate-300 hover:bg-white/5 hover:text-white"}`}>
                    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d={it.icon} />
                    </svg>
                    {it.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function OrgSwitcher({ orgs, current, action }: { orgs: { id: string; name: string }[]; current: string; action: (fd: FormData) => Promise<void> }) {
  const ref = useRef<HTMLFormElement>(null);
  if (orgs.length <= 1) return null;
  return (
    <form ref={ref} action={action}>
      <select name="orgId" defaultValue={current} onChange={() => ref.current?.requestSubmit()} aria-label="Changer d'organisation"
        className="w-full rounded-md border border-white/10 bg-white/5 px-2 py-1.5 text-xs text-slate-200 focus:outline-none">
        {orgs.map((o) => <option key={o.id} value={o.id} className="text-slate-900">{o.name}</option>)}
      </select>
    </form>
  );
}

export type LiveEvent = {
  id: number; at: string; label: string; category: string; categoryLabel: string; severity: string;
  person: string | null; personId: string | null; device: string; door: number | null; picture: string | null;
};

const CAT_STYLE: Record<string, string> = {
  access_granted: "bg-emerald-50 text-emerald-700", access_denied: "bg-red-50 text-red-700", door: "bg-brand-50 text-brand-700",
  alarm: "bg-red-600 text-white", exception: "bg-amber-50 text-amber-800", operation: "bg-violet-50 text-violet-700", other: "bg-slate-100 text-slate-700",
};

/** Flux temps réel (Server-Sent Events) : les nouveaux événements apparaissent en tête sans recharger la page. */
export function LiveFeed({ initial, tz, max = 60, compact = false }: { initial: LiveEvent[]; tz: string; max?: number; compact?: boolean }) {
  const [events, setEvents] = useState(initial);
  const [live, setLive] = useState(false);
  const [fresh, setFresh] = useState<Set<number>>(new Set());
  const last = useRef(initial.reduce((m, e) => Math.max(m, e.id), 0));

  useEffect(() => {
    const es = new EventSource(`/api/stream?after=${last.current}`);
    es.onopen = () => setLive(true);
    es.onerror = () => setLive(false);
    es.onmessage = (m) => {
      const batch = JSON.parse(m.data) as LiveEvent[];
      if (batch.length === 0) return;
      last.current = Math.max(last.current, ...batch.map((e) => e.id));
      setFresh(new Set(batch.map((e) => e.id)));
      setEvents((prev) => [...batch.reverse(), ...prev.filter((p) => !batch.some((b) => b.id === p.id))].slice(0, max));
    };
    return () => es.close();
  }, [max]);

  const dayOf = (d: Date) => new Intl.DateTimeFormat("fr-FR", { timeZone: tz, day: "2-digit", month: "2-digit" }).format(d);
  const today = dayOf(new Date());
  const time = (iso: string) => {
    const d = new Date(iso);
    const hms = new Intl.DateTimeFormat("fr-FR", { timeZone: tz, hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(d);
    return dayOf(d) === today ? hms : `${dayOf(d)} ${hms.slice(0, 5)}`;
  };
  return (
    <div>
      <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-2 text-xs text-slate-500">
        <span className={`inline-block h-2 w-2 rounded-full ${live ? "bg-emerald-500" : "bg-slate-300"}`} />
        {live ? "En direct" : "Connexion au flux…"}
      </div>
      {events.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-slate-500">Aucun événement reçu pour l'instant.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {events.map((e) => (
            <li key={e.id} className={`flex items-center gap-3 px-4 py-2 ${fresh.has(e.id) ? "row-new" : ""}`}>
              <span className="w-20 shrink-0 text-xs text-slate-500 tabular-nums" suppressHydrationWarning>{time(e.at)}</span>
              {!compact && e.picture && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={e.picture} alt="" className="h-9 w-9 shrink-0 rounded-md object-cover ring-1 ring-slate-200" />
              )}
              <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium ${CAT_STYLE[e.category] ?? CAT_STYLE.other}`}>{e.categoryLabel}</span>
              <span className="min-w-0 flex-1 truncate text-sm">
                {e.personId ? <Link href={`/personnes/${e.personId}`} className="font-medium text-slate-900 hover:underline">{e.person}</Link> : e.person ? <span className="font-medium text-slate-900">{e.person}</span> : null}
                {e.person ? " · " : ""}<span className="text-slate-600">{e.label}</span>
              </span>
              <span className="hidden shrink-0 text-xs text-slate-500 sm:block">{e.device}{e.door ? ` · porte ${e.door}` : ""}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type ActionResult = { ok: boolean; message: string };

/** Bouton déclenchant une commande d'appareil et affichant son résultat (ouverture de porte, lecture d'état…). */
export function CommandButton({ action, args, children, className = "btn-secondary btn-sm", confirm }: {
  action: (args: Record<string, string>) => Promise<ActionResult>; args: Record<string, string>; children: ReactNode; className?: string; confirm?: string;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const router = useRouter();
  useEffect(() => {
    if (!result) return;
    const t = setTimeout(() => setResult(null), 6000);
    return () => clearTimeout(t);
  }, [result]);
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" disabled={pending} className={className}
        onClick={() => {
          if (confirm && !window.confirm(confirm)) return;
          start(async () => { setResult(await action(args)); router.refresh(); });
        }}>
        {pending ? "En cours…" : children}
      </button>
      {result && <span role="status" className={`text-xs ${result.ok ? "text-emerald-700" : "text-red-700"}`}>{result.message}</span>}
    </span>
  );
}

/** Rafraîchit les données serveur de la page à intervalle régulier (états d'appareils, synchronisations en cours). */
export function AutoRefresh({ seconds = 5 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  return null;
}

export function CopyField({ value, label }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800" title={value}>{value}</code>
      <button type="button" className="btn-secondary btn-sm" aria-label={label ?? "Copier"}
        onClick={async () => { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
        {copied ? "Copié" : "Copier"}
      </button>
    </div>
  );
}
