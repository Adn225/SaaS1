// Passerelle Accessia : petit agent à installer sur le réseau local du site (PC, mini-PC, Raspberry Pi, NAS).
// Il ouvre uniquement une connexion sortante HTTPS vers le cloud, récupère les commandes destinées aux
// terminaux du site, les exécute en ISAPI sur le réseau local et renvoie les résultats.
// Aucune redirection de port ni IP publique n'est nécessaire.
//
//   ACCESSIA_URL=https://app.exemple.com ACCESSIA_GATEWAY_TOKEN=gw_xxx node gateway/agent.ts
import { executeTask, type TaskKind } from "../src/lib/isapi/executor.ts";
import type { IsapiTarget } from "../src/lib/isapi/client.ts";

const VERSION = "1.0.0";
const base = (process.env.ACCESSIA_URL ?? "").replace(/\/$/, "");
const token = process.env.ACCESSIA_GATEWAY_TOKEN ?? "";
if (!base || !token) {
  console.error("Variables requises : ACCESSIA_URL et ACCESSIA_GATEWAY_TOKEN");
  process.exit(1);
}

type RemoteTask = { id: number; kind: TaskKind; payload: unknown; target: IsapiTarget };
type Result = { id: number; ok: boolean; result?: unknown; error?: string };

const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);
let pending: Result[] = [];
let stopping = false;
process.on("SIGINT", () => { stopping = true; });
process.on("SIGTERM", () => { stopping = true; });

async function run(task: RemoteTask): Promise<Result> {
  try {
    const result = await executeTask(task.target, task.kind, task.payload);
    log(`✓ #${task.id} ${task.kind} → ${task.target.host}`);
    return { id: task.id, ok: true, result };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    log(`✗ #${task.id} ${task.kind} → ${task.target.host} : ${error}`);
    return { id: task.id, ok: false, error };
  }
}

log(`Passerelle Accessia ${VERSION} → ${base}`);
let backoff = 1000;
while (!stopping) {
  try {
    const sending = pending;
    const res = await fetch(`${base}/api/gateway/poll`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ version: VERSION, results: sending, wait: sending.length === 0 }),
      signal: AbortSignal.timeout(45_000),
    });
    if (res.status === 401) { log("Jeton refusé par le cloud. Vérifiez ACCESSIA_GATEWAY_TOKEN."); await new Promise((r) => setTimeout(r, 30_000)); continue; }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    pending = pending.filter((r) => !sending.includes(r));
    const { tasks } = (await res.json()) as { tasks: RemoteTask[] };
    // Le cloud ne remet qu'une commande par terminal à la fois : on peut les lancer en parallèle
    pending.push(...(await Promise.all(tasks.map(run))));
    backoff = 1000;
  } catch (e) {
    log(`Cloud injoignable (${e instanceof Error ? e.message : e}), nouvel essai dans ${backoff / 1000} s`);
    await new Promise((r) => setTimeout(r, backoff));
    backoff = Math.min(backoff * 2, 30_000);
  }
}
log("Arrêt de la passerelle.");
