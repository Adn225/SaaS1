import { q } from "@/lib/db";
import { apiOrg } from "@/lib/server/api";
import { eventLabel } from "@/lib/isapi/events";

export const dynamic = "force-dynamic";

/** Lecture incrémentale : rappeler avec after=<next_after> pour ne recevoir que les nouveaux événements. */
export async function GET(req: Request) {
  const auth = await apiOrg(req);
  if (auth instanceof Response) return auth;
  const sp = new URL(req.url).searchParams;
  const after = Number(sp.get("after")) || 0;
  const limit = Math.min(Math.max(Number(sp.get("limit")) || 200, 1), 1000);
  const rows = await q(
    `select e.id, e.occurred_at, e.major, e.minor, e.category, e.severity, e.person_id, e.employee_no, e.person_name, e.card_no,
            e.door_no, e.verify_mode, e.attendance_status, e.device_id, d.name as device_name
       from events e join devices d on d.id = e.device_id where e.org_id = $1 and e.id > $2 order by e.id limit $3`, [auth.orgId, after, limit]);
  return Response.json({ events: rows.map((e) => ({ ...e, label: eventLabel(e.major, e.minor) })), next_after: rows.length ? rows[rows.length - 1].id : after });
}
