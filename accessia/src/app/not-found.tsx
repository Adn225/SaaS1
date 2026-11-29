import Link from "next/link";

export default function NotFound() {
  return (
    <main className="grid min-h-screen place-items-center px-4 text-center">
      <div>
        <p className="text-sm font-semibold text-brand-600">404</p>
        <h1 className="mt-2 text-2xl font-semibold text-slate-900">Page introuvable</h1>
        <Link href="/tableau-de-bord" className="btn-primary mt-6">Retour au tableau de bord</Link>
      </div>
    </main>
  );
}
