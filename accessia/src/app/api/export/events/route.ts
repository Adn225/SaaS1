import { q } from "@/lib/db";
import { getCtx } from "@/lib/server/auth";
import { CATEGORY_LABELS, eventLabel, type Category } from "@/lib/isapi/events";
import { addDays, fromLocal, todayIn, toLocal } from "@/lib/tz";
import { csvResponse } from "@/lib/csv";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const ctx = await getCtx();
  if (!ctx) return new Response(null, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const today = todayIn(ctx.tz);
  const isDate = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const from = isDate(sp.get("du")) ? sp.get("du")! : addDays(today, -1);
  const to = isDate(sp.get("au")) ? sp.get("au")! : today;
  const params: unknown[] = [ctx.orgId, fromLocal(from, 0, ctx.tz), fromLocal(addDays(to, 1), 0, ctx.tz)];
  let where = "e.org_id = $1 and e.occurred_at >= $2 and e.occurred_at < $3";
  const cat = sp.get("categorie");
  if (cat && cat in CATEGORY_LABELS) { params.push(cat); where += ` and e.category = $${params.length}`; }
  if (/^[0-9a-f-]{36}$/i.test(sp.get("appareil") ?? "")) { params.push(sp.get("appareil")); where += ` and e.device_id = $${params.length}`; }
  const text = sp.get("q")?.trim();
  if (text) { params.push(`%${text}%`); where += ` and (e.person_name ilike $${params.length} or e.employee_no ilike $${params.length} or e.card_no ilike $${params.length})`; }
  const rows = await q(
    `select e.occurred_at, e.major, e.minor, e.category, e.person_name, e.employee_no, e.card_no, e.door_no, e.verify_mode, d.name as device
       from events e join devices d on d.id = e.device_id where ${where} order by e.occurred_at desc limit 100000`, params);
  return csvResponse(`evenements_${from}_${to}.csv`,
    ["Date", "Heure", "Catégorie", "Événement", "Personne", "Matricule", "Carte", "Appareil", "Porte", "Mode"],
    rows.map((e) => {
      const l = toLocal(e.occurred_at, ctx.tz);
      return [l.date, `${l.time}:${String(l.seconds).padStart(2, "0")}`, CATEGORY_LABELS[e.category as Category], eventLabel(e.major, e.minor), e.person_name, e.employee_no, e.card_no, e.device, e.door_no, e.verify_mode];
    }));
}
