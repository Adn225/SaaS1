import Link from "next/link";
import { q } from "@/lib/db";
import { requireCtx } from "@/lib/server/auth";
import { addDays, todayIn } from "@/lib/tz";
import { Card, Flash, PageHeader } from "@/components/ui";
import { createPerson } from "../actions";
import { PersonForm } from "../person-form";

export const metadata = { title: "Nouvelle personne" };

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const ctx = await requireCtx("operator");
  const [departments, levels] = await Promise.all([
    q("select id, name from departments where org_id = $1 order by name", [ctx.orgId]),
    q("select id, name from access_levels where org_id = $1 order by name", [ctx.orgId]),
  ]);
  const today = todayIn(ctx.tz);
  return (
    <>
      <PageHeader title="Nouvelle personne"><Link href="/personnes" className="btn-secondary">Retour</Link></PageHeader>
      <Flash sp={await searchParams} />
      <Card className="max-w-3xl p-5"><PersonForm action={createPerson} departments={departments} levels={levels} validFrom={today} validTo={addDays(today, 3650)} /></Card>
    </>
  );
}
