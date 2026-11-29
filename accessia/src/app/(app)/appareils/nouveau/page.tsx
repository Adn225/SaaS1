import Link from "next/link";
import { q } from "@/lib/db";
import { requireCtx } from "@/lib/server/auth";
import { Card, Flash, PageHeader } from "@/components/ui";
import { createDevice } from "../actions";
import { DeviceForm } from "../device-form";

export const metadata = { title: "Ajouter un appareil" };

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const ctx = await requireCtx("admin");
  const [sites, gateways] = await Promise.all([
    q("select id, name from sites where org_id = $1 order by created_at", [ctx.orgId]),
    q("select id, name from gateways where org_id = $1 order by name", [ctx.orgId]),
  ]);
  return (
    <>
      <PageHeader title="Ajouter un appareil" subtitle="Terminal d'accès Hikvision compatible ISAPI (empreinte, visage, carte)."><Link href="/appareils" className="btn-secondary">Retour</Link></PageHeader>
      <Flash sp={await searchParams} />
      <Card className="max-w-3xl p-5"><DeviceForm action={createDevice} sites={sites} gateways={gateways} /></Card>
    </>
  );
}
