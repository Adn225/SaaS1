// Authentification de l'API publique par clé (Authorization: Bearer ak_…).
import { exec, q1 } from "../db.ts";
import { sha256 } from "../crypto.ts";

export async function apiOrg(req: Request): Promise<{ orgId: string; tz: string } | Response> {
  const auth = req.headers.get("authorization") ?? "";
  const key = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const row = key ? await q1<{ id: string; org_id: string; timezone: string }>(
    "select k.id, k.org_id, o.timezone from api_keys k join organizations o on o.id = k.org_id where k.key_hash = $1", [sha256(key)]) : null;
  if (!row) return Response.json({ error: "Clé d'API invalide ou absente." }, { status: 401 });
  await exec("update api_keys set last_used_at = now() where id = $1 and (last_used_at is null or last_used_at < now() - interval '1 minute')", [row.id]);
  return { orgId: row.org_id, tz: row.timezone };
}
