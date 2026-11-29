// Dialogue avec la passerelle sur site : elle remet les résultats des commandes exécutées et reçoit les suivantes.
// Attente longue (≈ 20 s) : une ouverture de porte part en moins d'une seconde sans ouvrir de port chez le client.
import { exec, q1 } from "@/lib/db";
import { decryptSecret, sha256 } from "@/lib/crypto";
import { claimTasks, enqueueTask, finishTask, hydratePayload, type Task } from "@/lib/server/tasks";
import { q } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const gateway = token ? await q1<{ id: string; org_id: string }>("select id, org_id from gateways where token_hash = $1", [sha256(token)]) : null;
  if (!gateway) return Response.json({ error: "Jeton de passerelle invalide" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { version?: string; results?: { id: number; ok: boolean; result?: unknown; error?: string }[]; wait?: boolean };
  await exec("update gateways set last_seen_at = now(), version = coalesce($2, version) where id = $1", [gateway.id, body.version ?? null]);

  for (const r of body.results ?? []) {
    const task = await q1<Task>(
      "select t.* from device_tasks t join devices d on d.id = t.device_id where t.id = $1 and d.gateway_id = $2 and t.status = 'running'",
      [r.id, gateway.id],
    );
    if (task) await finishTask(task, r.ok ? { ok: true, result: r.result } : { ok: false, error: String(r.error ?? "Erreur inconnue") });
  }

  // Lecture d'état périodique des appareils de cette passerelle
  const due = await q<{ id: string }>("select id from devices where gateway_id = $1 and host is not null and (last_seen_at is null or last_seen_at < now() - interval '5 minutes')", [gateway.id]);
  for (const d of due) await enqueueTask({ orgId: gateway.org_id, deviceId: d.id, kind: "probe", priority: 8, dedupeKey: "probe" });

  const deadline = Date.now() + (body.wait === false ? 0 : 20_000);
  let tasks: Task[] = [];
  for (;;) {
    tasks = await claimTasks({ connection: "gateway", gatewayId: gateway.id, limit: 10 });
    if (tasks.length || Date.now() >= deadline || req.signal.aborted) break;
    await new Promise((r) => setTimeout(r, 500));
  }

  const out = [];
  for (const t of tasks) {
    const d = await q1("select host, port, use_https, username, password_enc from devices where id = $1", [t.device_id]);
    out.push({
      id: t.id, kind: t.kind, payload: await hydratePayload(t),
      target: { host: d.host, port: d.port, https: d.use_https, username: d.username, password: decryptSecret(d.password_enc) },
    });
  }
  return Response.json({ tasks: out });
}
