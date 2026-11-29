import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Accessia — Contrôle d'accès et présence dans le cloud", template: "%s · Accessia" },
  description: "Plateforme cloud de contrôle d'accès, de pointage et de supervision multi-sites pour terminaux biométriques.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  );
}
