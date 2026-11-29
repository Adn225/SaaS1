import { after } from "next/server";
import { exec, q, q1 } from "@/lib/db";
import { apiOrg } from "@/lib/server/api";
import { planSync } from "@/lib/server/access";
import { runDirectTasks } from "@/lib/server/tasks";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await apiOrg(req);
  if (auth instanceof Response) return auth;
  const sp = new URL(req.url).searchParams;
  const limit = Math.min(Math.max(Number(sp.get("limit")) || 200, 1), 1000);
  const offset = Math.max(Number(sp.get("offset")) || 0, 0);
  const rows = await q(
    `select p.id, p.employee_no, p.first_name, p.last_name, p.email, p.phone, p.position, p.status, p.valid_from, p.valid_to, d.name as department,
            coalesce((select array_agg(card_no) from cards where person_id = p.id and status = 'active'), '{}') as cards
       from persons p left join departments d on d.id = p.department_id where p.org_id = $1 order by p.created_at, p.id limit $2 offset $3`, [auth.orgId, limit, offset]);
  return Response.json({ persons: rows });
}

export async function POST(req: Request) {
  const auth = await apiOrg(req);
  if (auth instanceof Response) return auth;
  const b = (await req.json().catch(() => null)) as Record<string, any> | null;
  if (!b || (!b.firstName && !b.lastName)) return Response.json({ error: "firstName ou lastName requis." }, { status: 400 });
  let employeeNo = String(b.employeeNo ?? "").trim();
  if (employeeNo && !/^[A-Za-z0-9_-]{1,32}$/.test(employeeNo)) return Response.json({ error: "employeeNo invalide." }, { status: 400 });
  if (!employeeNo) employeeNo = String((await q1<{ n: string }>("select coalesce(max(employee_no::bigint), 1000) + 1 as n from persons where org_id = $1 and employee_no ~ '^[0-9]{1,15}$'", [auth.orgId]))!.n);
  const row = await q1<{ id: string }>(
    `insert into persons (org_id, employee_no, first_name, last_name, email, phone, position) values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (org_id, employee_no) do update set first_name = excluded.first_name, last_name = excluded.last_name, email = excluded.email,
       phone = excluded.phone, position = excluded.position, updated_at = now() returning id`,
    [auth.orgId, employeeNo, String(b.firstName ?? ""), String(b.lastName ?? ""), String(b.email ?? ""), String(b.phone ?? ""), String(b.position ?? "")]);
  const id = row!.id;
  if (b.cardNo && /^[0-9A-Za-z]{1,20}$/.test(String(b.cardNo))) await exec("insert into cards (org_id, person_id, card_no) values ($1, $2, $3) on conflict (org_id, card_no) do nothing", [auth.orgId, id, String(b.cardNo)]);
  if (Array.isArray(b.levels)) {
    const levels = b.levels.map(String).filter((l: string) => /^[0-9a-f-]{36}$/i.test(l));
    await exec("delete from person_access_levels where person_id = $1", [id]);
    if (levels.length) await exec("insert into person_access_levels (person_id, level_id) select $1, id from access_levels where org_id = $2 and id = any($3)", [id, auth.orgId, levels]);
  }
  await planSync(auth.orgId, { personIds: [id] });
  after(() => runDirectTasks({ budgetMs: 20_000 }).catch(() => {}));
  return Response.json({ id, employeeNo }, { status: 201 });
}
