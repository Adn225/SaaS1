// Tâche planifiée (chaque minute) : commandes en attente, surveillance des appareils, calcul de présence.
import { q } from "@/lib/db";
import { healthSweep, runDirectTasks } from "@/lib/server/tasks";
import { recalcAttendance } from "@/lib/server/attendance";
import { addDays, todayIn } from "@/lib/tz";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("Non autorisé", { status: 401 });
  await healthSweep();
  const ran = await runDirectTasks({ budgetMs: 40_000 });
  // Présence : la veille et le jour courant, pour les organisations ayant eu des pointages récents
  let days = 0;
  if (new URL(req.url).searchParams.get("attendance") !== "0") {
    const orgs = await q<{ id: string; timezone: string }>(
      "select o.id, o.timezone from organizations o where exists (select 1 from shifts s where s.org_id = o.id)",
    );
    for (const o of orgs) {
      const today = todayIn(o.timezone);
      days += await recalcAttendance(o.id, o.timezone, addDays(today, -1), today);
    }
  }
  return Response.json({ ok: true, tasks: ran, attendanceDays: days });
}
