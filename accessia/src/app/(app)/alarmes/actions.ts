"use server";

import { revalidatePath } from "next/cache";
import { exec } from "@/lib/db";
import { audit, requireCtx } from "@/lib/server/auth";
import { s } from "@/lib/server/util";

export async function acknowledgeAlarm(fd: FormData) {
  const ctx = await requireCtx("operator");
  const all = s(fd, "id") === "all";
  const n = await exec(
    `update alarms set status = 'acknowledged', acknowledged_by = $2, acknowledged_at = now(), note = $3
      where org_id = $1 and status = 'open' ${all ? "" : "and id = $4"}`,
    all ? [ctx.orgId, ctx.userId, s(fd, "note")] : [ctx.orgId, ctx.userId, s(fd, "note"), s(fd, "id")],
  );
  if (n) await audit(ctx, "alarme.acquittement", all ? "toutes" : s(fd, "id"), { count: n });
  revalidatePath("/alarmes");
}
