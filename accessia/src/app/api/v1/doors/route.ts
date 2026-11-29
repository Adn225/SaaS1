import { q1 } from "@/lib/db";
import { apiOrg } from "@/lib/server/api";
import { enqueueTask, runDirectTasks, waitForTask } from "@/lib/server/tasks";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req: Request) {
  const auth = await apiOrg(req);
  if (auth instanceof Response) return auth;
  const b = (await req.json().catch(() => null)) as Record<string, any> | null;
  const cmd = String(b?.cmd ?? "open");
  if (!["open", "close", "alwaysOpen", "alwaysClose"].includes(cmd)) return Response.json({ error: "cmd invalide." }, { status: 400 });
  const device = await q1<{ id: string; connection: string }>("select id, connection from devices where id = $1 and org_id = $2 and connection <> 'push_only'", [String(b?.deviceId ?? "").match(/^[0-9a-f-]{36}$/i)?.[0] ?? null, auth.orgId]);
  if (!device) return Response.json({ error: "Appareil introuvable ou non pilotable." }, { status: 404 });
  const id = await enqueueTask({ orgId: auth.orgId, deviceId: device.id, kind: "door_control", payload: { doorNo: Number(b?.doorNo) || 1, cmd }, priority: 0 });
  if (device.connection === "direct") await runDirectTasks({ deviceId: device.id, budgetMs: 10_000 });
  const task = await waitForTask(id, 12_000);
  if (task.status === "done") return Response.json({ ok: true });
  return Response.json({ ok: false, status: task.status, error: task.error }, { status: task.status === "failed" ? 502 : 202 });
}
