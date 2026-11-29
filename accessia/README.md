# Accessia

Plateforme SaaS de **contrôle d'accès, de pointage et de supervision multi-sites** pour terminaux biométriques Hikvision (empreinte, visage, carte), pilotés par leur API **ISAPI**. Elle reprend le périmètre fonctionnel de HikCentral Access Control (personnes, droits, événements, présence) et de Hik-Partner Pro (portail installateur, santé du parc), en version cloud multi-clients.

**Stack** : Next.js 15 (App Router, Server Actions) · TypeScript · Tailwind CSS 4 · PostgreSQL · une seule dépendance d'exécution en plus de Next.js et React (`pg`). Digest, XML, multipart, chiffrement et CSV sont écrits sans bibliothèque tierce.

## Démarrage

```bash
cd accessia
npm install
cp .env.example .env.local      # renseigner DATABASE_URL et APP_SECRET
npm run db:migrate
npm run db:seed                 # facultatif : démo complète (demo@accessia.test / demo12345)
npm run dev
```

Sans matériel, un terminal simulé permet de tout essayer (ajoutez-le en « connexion directe » sur `127.0.0.1:8081`, mot de passe `Demo12345`, avec `ALLOW_PRIVATE_HOSTS=true`) :

```bash
npm run simulate -- --port 8081 --doors 2 --auto 5
```

Tâche planifiée à appeler chaque minute (cron, Vercel Cron, etc.) :

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://votre-domaine/api/cron/tick
```

Tests (`npm test`) : 21 tests, dont un cycle complet contre le terminal simulé et des tests d'intégration PostgreSQL (ignorés sans `DATABASE_URL`).

## Comment les terminaux sont reliés au cloud

Le point dur d'un contrôle d'accès en SaaS est le réseau : les terminaux sont derrière le routeur du client. Accessia combine deux canaux.

| Sens | Mécanisme | Détail |
|---|---|---|
| Terminal → cloud | **Écoute HTTP ISAPI** (`PUT /ISAPI/Event/notification/httpHosts/1`) | Le terminal pousse chaque événement vers `POST /api/ingest/<jeton>` (JSON, XML ou multipart avec photo). Connexion sortante : aucun port à ouvrir. Configuré automatiquement à l'ajout de l'appareil. |
| Cloud → terminal | **Passerelle** (`gateway/agent.ts`) | Petit agent Node sur le réseau du site. Il interroge le cloud en attente longue (HTTPS sortant), exécute les commandes ISAPI en local et renvoie les résultats. Une ouverture de porte part en moins d'une seconde. |
| Cloud → terminal | **Connexion directe** | Pour un terminal joignable (IP publique, redirection de port, VPN) ou en auto-hébergement. |
| — | **Réception seule** | Événements uniquement, sans commande à distance. |

Toutes les commandes passent par une **file persistante** (`device_tasks`) : une commande à la fois par terminal, priorités (porte = immédiat), dédoublonnage, reprises avec délai croissant, état visible dans l'interface.

## Fonctions

- **Appareils** : lecture du modèle, du micrologiciel, des capacités et des portes ; état en ligne/hors ligne ; ouverture, maintien ouvert, verrouillage ; mise à l'heure ; redémarrage ; rattrapage de l'historique (`AcsEvent`) ; import des personnes déjà enrôlées.
- **Personnes** : départements hiérarchiques, période de validité, type (personnel, visiteur, liste noire), PIN, administrateur local, départs. Cartes, empreintes (capture à distance sur un terminal : `CaptureFingerPrint`), lecture de carte (`CaptureCardInfo`), photo de visage (`FDLib`). Import CSV.
- **Droits d'accès** : niveaux = portes + plage horaire, attribués aux personnes ou aux départements (hérités par les sous-départements). Le moteur calcule l'état désiré par personne et par terminal, n'envoie que les écarts, et suit l'état appliqué (à jour, en cours, erreur).
- **Événements** : catalogue complet des 781 codes majeur/mineur du constructeur, classés (accès autorisé, refusé, porte, alarme, anomalie, opération) ; flux temps réel (SSE) ; recherche ; export CSV ; anti-doublon sur le numéro de série d'événement.
- **Alarmes** : sabotage, contrainte, porte forcée ou restée ouverte… à acquitter avec commentaire.
- **Présence** : horaires fixes, flexibles et de nuit ; fenêtres de pointage ; tolérances ; pause ; absence sur retard excessif ; heures supplémentaires ; plannings hebdomadaires affectés par département ou personne ; jours fériés, congés, pointages manuels ; vue journalière, synthèse par période, exports CSV.
- **Portail installateur** : un compte « installateur » crée et administre les organisations de ses clients ; vue consolidée des appareils hors ligne, alarmes et erreurs de synchronisation.
- **Administration** : rôles (propriétaire, administrateur, opérateur, lecture seule), sites, journal d'audit, clés d'API REST (`/api/v1/events`, `/persons`, `/doors`), webhooks signés HMAC-SHA256.

## Correspondance avec la documentation analysée

| Document | Ce qui en est tiré |
|---|---|
| *ISAPI — Fingerprint Terminals, Value Series* | Authentification Digest ; `UserInfo` (SetUp/Record/Modify/Search), `UserInfoDetail/Delete` + suivi `DeleteProcess` ; `CardInfo` ; `FingerPrint/SetUp`, `FingerPrintDownload`, `FingerPrint/Delete`, `CaptureFingerPrint` ; `FDLib/FDSetUp` ; `UserRightWeekPlanCfg` + `UserRightPlanTemplate` ; `RemoteControl/door` ; `AcsWorkStatus` ; `AcsEvent` (recherche paginée) ; `httpHosts` (écoute) ; format des notifications `EventNotificationAlert` / `AccessControllerEvent` ; `System/time`, `System/reboot`. |
| *Access Control Event Types and Event Linkage Types* | Table `src/lib/isapi/event-codes.ts` générée depuis le document (5 types majeurs, 781 types mineurs) et règles de classification / déclenchement d'alarme. |
| *HikCentral Access Control — manuel (personnes, présence, comptes, intégration)* | Modèle de données personnes/départements/identifiants, import depuis l'appareil, départs ; présence (calcul « premier entré / dernier sorti », fenêtres valides, absence, heures sup., horaires fixes et flexibles, plannings, corrections) ; rôles ; intégration par API ouverte. |

## Structure

```
accessia/
├── db/migrations/0001_init.sql      Schéma PostgreSQL (multi-locataire par org_id)
├── gateway/agent.ts                 Passerelle sur site
├── scripts/                         migrate, seed-demo, simulate-device (faux terminal ISAPI)
├── tests/                           Unitaires + intégration
└── src/
    ├── lib/isapi/                   digest, xml, multipart, client, operations, executor, events, event-codes
    ├── lib/attendance/engine.ts     Calcul d'une journée (logique pure)
    ├── lib/server/                  auth, tasks (file), access (synchro), ingest, attendance, netguard, api
    ├── components/                  Interface
    └── app/                         Pages (français) et routes d'API
```

## Sécurité

- Mots de passe utilisateurs : scrypt. Sessions : jeton aléatoire, seul le SHA-256 est stocké, cookie `httpOnly`. Limitation des tentatives de connexion.
- Mots de passe des terminaux chiffrés en AES-256-GCM (`APP_SECRET`). Jetons de passerelle et clés d'API stockés hachés, affichés une seule fois.
- Isolation par organisation dans chaque requête, références croisées revérifiées côté serveur.
- Garde anti-SSRF : la connexion directe et les webhooks refusent les adresses privées ou locales, sauf `ALLOW_PRIVATE_HOSTS=true` (auto-hébergement).
- Photos servies avec `nosniff` et une CSP restrictive ; exports CSV protégés contre l'injection de formules.

## Performances mesurées

Sur un poste de développement (PostgreSQL 16 local, un seul processus Node) : insertion par lots ≈ 25 000 événements/s ; point d'entrée HTTP ≈ 490 notifications/s ; avec 200 000 événements, liste, flux temps réel et historique d'une personne répondent en 0,4 à 3 ms grâce aux index dédiés. Ces chiffres sont indicatifs : ils dépendent de la machine et n'ont pas été mesurés sur du matériel de production.

## Limites connues

- **Non testé sur du matériel réel** : l'intégration est validée contre le simulateur fourni, écrit d'après la documentation. Les micrologiciels varient ; une recette sur un terminal physique est nécessaire avant mise en production. Le corps JSON de `UserInfo`/`CardInfo`/`FingerPrintCfg` suit le format ISAPI usuel, que l'extrait de documentation fourni ne détaille pas.
- Protocoles propriétaires non couverts : ISUP/EHome, Hik-Connect P2P, vidéo, interphonie.
- Pas de facturation ni d'envoi d'e-mails (invitation par mot de passe initial), pas d'application mobile.
- Présence : un horaire par jour (pas de postes fractionnés), pas de circuit d'approbation des demandes.
- Très gros volumes : prévoir le partitionnement mensuel de `events` et une politique de rétention ; les photos sont stockées en base (à déporter vers un stockage objet).
