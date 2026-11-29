"use server";

import { redirect } from "next/navigation";
import { exec, q1, tx } from "@/lib/db";
import { audit, requireCtx } from "@/lib/server/auth";
import { planSync } from "@/lib/server/access";
import { back, errMsg, kick, s, uuidOrNull } from "@/lib/server/util";
import { WEEK_KEYS } from "@/lib/labels";

async function resyncAll(orgId: string) {
  await planSync(orgId);
  kick();
}

export async function saveLevel(fd: FormData) {
  const ctx = await requireCtx("admin");
  const id = uuidOrNull(s(fd, "id"));
  const name = s(fd, "name");
  if (!name) back(id ? `/acces/${id}` : "/acces", "err", "Le nom est requis.");
  const doors = fd.getAll("doors").map(String).filter(uuidOrNull);
  const departments = fd.getAll("departments").map(String).filter(uuidOrNull);
  let levelId = id;
  try {
    levelId = await tx(async (c) => {
      const scheduleId = uuidOrNull(s(fd, "scheduleId"));
      const row = id
        ? await q1<{ id: string }>("update access_levels set name = $3, description = $4, schedule_id = (select id from schedules where id = $5 and org_id = $2) where id = $1 and org_id = $2 returning id", [id, ctx.orgId, name, s(fd, "description"), scheduleId], c)
        : await q1<{ id: string }>("insert into access_levels (org_id, name, description, schedule_id) values ($1, $2, $3, (select id from schedules where id = $4 and org_id = $1)) returning id", [ctx.orgId, name, s(fd, "description"), scheduleId], c);
      if (!row) throw new Error("Niveau introuvable.");
      await exec("delete from access_level_doors where level_id = $1", [row.id], c);
      if (doors.length) await exec("insert into access_level_doors (level_id, door_id) select $1, id from doors where org_id = $2 and id = any($3)", [row.id, ctx.orgId, doors], c);
      if (id) {
        await exec("delete from department_access_levels where level_id = $1", [row.id], c);
        if (departments.length) await exec("insert into department_access_levels (department_id, level_id) select id, $1 from departments where org_id = $2 and id = any($3)", [row.id, ctx.orgId, departments], c);
      }
      return row.id;
    });
  } catch (e) {
    back(id ? `/acces/${id}` : "/acces", "err", errMsg(e));
  }
  await audit(ctx, id ? "niveau.modification" : "niveau.ajout", name, { doors: doors.length });
  await resyncAll(ctx.orgId);
  redirect(`/acces/${levelId}?ok=${encodeURIComponent("Niveau enregistré. Les appareils sont en cours de mise à jour.")}`);
}

export async function deleteLevel(fd: FormData) {
  const ctx = await requireCtx("admin");
  const row = await q1<{ name: string }>("delete from access_levels where id = $1 and org_id = $2 returning name", [s(fd, "id"), ctx.orgId]);
  if (row) { await audit(ctx, "niveau.suppression", row.name); await resyncAll(ctx.orgId); }
  redirect("/acces");
}

export async function saveSchedule(fd: FormData) {
  const ctx = await requireCtx("admin");
  const id = uuidOrNull(s(fd, "id"));
  const name = s(fd, "name");
  if (!name) back("/acces/plannings", "err", "Le nom est requis.");
  const week: Record<string, [string, string][]> = {};
  for (const day of WEEK_KEYS) {
    const segs: [string, string][] = [];
    for (let i = 0; i < 3; i++) {
      const from = s(fd, `${day}_${i}_from`), to = s(fd, `${day}_${i}_to`);
      if (/^\d{2}:\d{2}$/.test(from) && /^\d{2}:\d{2}$/.test(to) && from < to) segs.push([from, to]);
    }
    week[day] = segs.sort((a, b) => a[0].localeCompare(b[0]));
  }
  if (id) await exec("update schedules set name = $3, week = $4 where id = $1 and org_id = $2", [id, ctx.orgId, name, JSON.stringify(week)]);
  else await exec("insert into schedules (org_id, name, week) values ($1, $2, $3)", [ctx.orgId, name, JSON.stringify(week)]);
  await audit(ctx, "planning.enregistrement", name);
  await resyncAll(ctx.orgId);
  back("/acces/plannings", "ok", "Planning enregistré.");
}

export async function deleteSchedule(fd: FormData) {
  const ctx = await requireCtx("admin");
  await exec("delete from schedules where id = $1 and org_id = $2", [s(fd, "id"), ctx.orgId]);
  await resyncAll(ctx.orgId);
  back("/acces/plannings", "ok", "Planning supprimé : les niveaux concernés repassent en accès permanent.");
}
