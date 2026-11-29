// Applique les migrations SQL : npm run db:migrate
import { migrate, pool } from "../src/lib/db.ts";

try { process.loadEnvFile(".env.local"); } catch { /* variables déjà fournies par l'environnement */ }
const applied = await migrate();
console.log(applied.length ? `Migrations appliquées : ${applied.join(", ")}` : "Base déjà à jour.");
await pool().end();
