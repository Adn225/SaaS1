import Link from "next/link";
import { accessibleOrgs, requireCtx, ROLE_LABELS } from "@/lib/server/auth";
import { q1 } from "@/lib/db";
import { OrgSwitcher, SideNav, type NavGroup } from "@/components/client";
import { signOutAction, switchOrgAction } from "../auth-actions";

const I = {
  home: "M3 11l9-8 9 8M5 10v10h14V10",
  live: "M2 12h4l3-8 4 16 3-8h6",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  bell: "M6 8a6 6 0 0112 0c0 7 3 8 3 8H3s3-1 3-8M10 21h4",
  users: "M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8M22 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8",
  key: "M15 7a4 4 0 11-3.9 5H8v3H5v3H2v-3l7.1-7.1A4 4 0 0115 7z",
  device: "M5 3h14v18H5zM9 7h6M12 17h.01",
  clock: "M12 21a9 9 0 100-18 9 9 0 000 18M12 7v5l3 2",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z",
  cog: "M12 15a3 3 0 100-6 3 3 0 000 6M19 12a7 7 0 00-.1-1.3l2-1.5-2-3.4-2.3.9a7 7 0 00-2.2-1.3L14 3h-4l-.4 2.4a7 7 0 00-2.2 1.3l-2.3-.9-2 3.4 2 1.5A7 7 0 005 12c0 .4 0 .9.1 1.3l-2 1.5 2 3.4 2.3-.9c.6.6 1.4 1 2.2 1.3L10 21h4l.4-2.4c.8-.3 1.6-.7 2.2-1.3l2.3.9 2-3.4-2-1.5c.1-.4.1-.9.1-1.3z",
};

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireCtx();
  const [orgs, alarms] = await Promise.all([
    accessibleOrgs(ctx.userId),
    q1<{ n: number }>("select count(*)::int as n from alarms where org_id = $1 and status = 'open'", [ctx.orgId]),
  ]);
  const partner = ctx.orgKind === "partner";
  const groups: NavGroup[] = [
    ...(partner ? [{ title: "Installateur", items: [{ href: "/partenaire", label: "Portefeuille clients", icon: I.grid }] }] : []),
    {
      title: "Supervision",
      items: [
        { href: "/tableau-de-bord", label: "Tableau de bord", icon: I.home },
        { href: "/supervision", label: "Temps réel", icon: I.live },
        { href: "/evenements", label: "Événements", icon: I.list },
        { href: "/alarmes", label: `Alarmes${alarms?.n ? ` (${alarms.n})` : ""}`, icon: I.bell },
      ],
    },
    {
      title: "Gestion",
      items: [
        { href: "/personnes", label: "Personnes", icon: I.users },
        { href: "/acces", label: "Droits d'accès", icon: I.key },
        { href: "/appareils", label: "Appareils", icon: I.device },
        { href: "/presence", label: "Présence", icon: I.clock },
      ],
    },
    { title: "Administration", items: [{ href: "/parametres", label: "Paramètres", icon: I.cog }] },
  ];
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col bg-ink-900 md:flex">
        <Link href="/tableau-de-bord" className="flex items-center gap-2 px-5 pt-5 pb-3 text-white">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-brand-500 text-sm font-bold">A</span>
          <span className="font-semibold tracking-tight">Accessia</span>
        </Link>
        <div className="px-4 pb-1">
          <div className="truncate px-1 text-sm font-medium text-white" title={ctx.orgName}>{ctx.orgName}</div>
          {ctx.viaPartner && <div className="px-1 text-[11px] text-amber-300">Accès installateur</div>}
          <div className="mt-2"><OrgSwitcher orgs={orgs} current={ctx.orgId} action={switchOrgAction} /></div>
        </div>
        <SideNav groups={groups} />
        <div className="border-t border-white/10 p-4">
          <div className="truncate text-sm text-white">{ctx.fullName || ctx.email}</div>
          <div className="text-xs text-slate-400">{ROLE_LABELS[ctx.role]}</div>
          <form action={signOutAction}><button className="mt-2 text-xs text-slate-300 underline-offset-2 hover:text-white hover:underline">Se déconnecter</button></form>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="flex items-center gap-3 overflow-x-auto border-b border-slate-200 bg-white px-4 py-2 md:hidden">
          <span className="font-semibold text-slate-900">Accessia</span>
          {groups.flatMap((g) => g.items).map((it) => <Link key={it.href} href={it.href} className="text-sm whitespace-nowrap text-slate-600">{it.label}</Link>)}
        </header>
        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
