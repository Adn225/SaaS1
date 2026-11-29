import Link from "next/link";
import { requireCtx } from "@/lib/server/auth";
import { Submit } from "@/components/client";
import { Card, Flash, PageHeader } from "@/components/ui";
import { importPersons } from "../actions";

export const metadata = { title: "Importer des personnes" };

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  await requireCtx("admin");
  return (
    <>
      <PageHeader title="Importer des personnes" subtitle="Fichier CSV exporté d'Excel (séparateur point-virgule ou virgule)."><Link href="/personnes" className="btn-secondary">Retour</Link></PageHeader>
      <Flash sp={await searchParams} />
      <Card className="max-w-2xl p-5">
        <form action={importPersons} className="space-y-4">
          <input type="file" name="file" accept=".csv,text/csv" required className="input" />
          <div className="rounded-md bg-slate-50 p-3 text-xs text-slate-600">
            <p className="font-medium text-slate-800">Colonnes reconnues (première ligne)</p>
            <code className="mt-1 block">matricule;prenom;nom;departement;poste;email;telephone;carte</code>
            <p className="mt-2">Un matricule déjà connu met la fiche à jour. Sans matricule, un numéro est attribué automatiquement. Les départements inconnus sont créés.</p>
          </div>
          <Submit>Importer</Submit>
        </form>
      </Card>
    </>
  );
}
