import Link from "next/link";

const FEATURES = [
  ["Temps réel sans ouvrir de port", "Les terminaux poussent leurs événements vers le cloud, et une passerelle légère relaie les commandes : ni IP fixe, ni redirection de port, ni VPN."],
  ["Personnes et identifiants", "Cartes, empreintes, visages et codes PIN. Enrôlement d'empreinte à distance sur n'importe quel terminal, import CSV ou depuis l'appareil."],
  ["Droits d'accès par niveaux", "Portes + plages horaires, attribués à des personnes ou à des départements entiers. Seuls les écarts sont envoyés aux terminaux."],
  ["Temps de présence", "Horaires fixes, flexibles ou de nuit, tolérances, pauses, heures supplémentaires, congés et corrections. Exports CSV pour la paie."],
  ["Supervision et alarmes", "Flux d'événements en direct, ouverture de porte à distance, alarmes de sabotage, de contrainte ou de porte forcée à acquitter."],
  ["Portail installateur", "Un seul écran pour tous vos clients : appareils hors ligne, alarmes ouvertes, erreurs de synchronisation, prise en main en un clic."],
];

export default function Home() {
  return (
    <main className="bg-white">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <span className="flex items-center gap-2 font-semibold tracking-tight text-slate-900"><span className="grid h-7 w-7 place-items-center rounded-lg bg-brand-600 text-sm font-bold text-white">A</span>Accessia</span>
        <nav className="flex items-center gap-2"><Link href="/connexion" className="btn-secondary">Connexion</Link><Link href="/inscription" className="btn-primary">Créer un compte</Link></nav>
      </header>
      <section className="bg-ink-900">
        <div className="mx-auto max-w-6xl px-5 py-20 text-center sm:py-28">
          <h1 className="mx-auto max-w-3xl text-4xl font-semibold tracking-tight text-balance text-white sm:text-5xl">Le contrôle d'accès et le pointage de tous vos sites, dans le cloud.</h1>
          <p className="mx-auto mt-5 max-w-2xl text-lg text-pretty text-slate-300">Accessia pilote vos terminaux biométriques Hikvision par leur API ISAPI : personnes, droits, événements en direct et présence, sans serveur à installer.</p>
          <div className="mt-8 flex justify-center gap-3"><Link href="/inscription" className="btn-primary px-5 py-2.5">Commencer gratuitement</Link><Link href="/connexion" className="btn border border-white/20 px-5 py-2.5 text-white hover:bg-white/10">Se connecter</Link></div>
        </div>
      </section>
      <section className="mx-auto max-w-6xl px-5 py-16">
        <div className="grid gap-x-10 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(([title, text]) => (
            <div key={title}><h2 className="font-semibold text-slate-900">{title}</h2><p className="mt-1.5 text-sm leading-relaxed text-slate-600">{text}</p></div>
          ))}
        </div>
      </section>
      <footer className="border-t border-slate-200 py-6 text-center text-xs text-slate-500">Accessia — compatible avec les terminaux de contrôle d'accès exposant l'ISAPI. Hikvision est une marque de son propriétaire.</footer>
    </main>
  );
}
