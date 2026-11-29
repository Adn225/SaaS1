"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exec, q, q1 } from "@/lib/db";
import { encryptSecret, newToken, sha256 } from "@/lib/crypto";
import { audit, requireCtx } from "@/lib/server/auth";
import { enqueueTask, runDirectTasks, waitForTask } from "@/lib/server/tasks";
import { planSync } from "@/lib/server/access";
import { back, errMsg, kick, n, s, uuidOrNull } from "@/lib/server/util";
import { TASK_LABELS, type TaskKind } from "@/lib/isapi/executor";
import { localStamp, tzOffsetMin } from "@/lib/tz";

export type ActionResult = { ok: boolean; message: string };

function listenerPayload(token: string) {
  const url = new URL(process.env.APP_URL ?? "http://localhost:3000");
  const https = url.protocol === "https:";
  return { host: url.hostname, port: Number(url.port) || (https ? 443 : 80), https, path: `/api/ingest/${token}` };
}

export async function createDevice(fd: FormData) {
  const ctx = await requireCtx("admin");
  const connection = ["direct", "gateway", "push_only"].includes(s(fd, "connection")) ? s(fd, "connection") : "gateway";
  const name = s(fd, "name");
  const host = s(fd, "host") || null;
  if (!name) back("/appareils/nouveau", "err", "Le nom est requis.");
  if (connection !== "push_only" && !host) back("/appareils/nouveau", "err", "L'adresse IP ou le nom d'hôte de l'appareil est requis.");
  const gatewayId = connection === "gateway" ? uuidOrNull(s(fd, "gatewayId")) : null;
  if (connection === "gateway" && !gatewayId) back("/appareils/nouveau", "err", "Choisissez une passerelle (créez-en une d'abord).");
  const token = newToken();
  const row = await q1<{ id: string }>(
    `insert into devices (org_id, site_id, name, connection, gateway_id, host, port, use_https, username, password_enc, ingest_token, is_attendance)
     values ($1, (select id from sites where id = $2 and org_id = $1), $3, $4, (select id from gateways where id = $5 and org_id = $1), $6, $7, $8, $9, $10, $11, $12) returning id`,
    [ctx.orgId, uuidOrNull(s(fd, "siteId")), name, connection, gatewayId, host, n(fd, "port", 80), fd.get("https") === "on",
      s(fd, "username") || "admin", s(fd, "password") ? encryptSecret(s(fd, "password")) : null, token, fd.get("isAttendance") === "on"],
  );
  const id = row!.id;
  await exec("insert into doors (org_id, device_id, door_no, name) values ($1, $2, 1, $3)", [ctx.orgId, id, `${name} — porte 1`]);
  if (connection !== "push_only") {
    await enqueueTask({ orgId: ctx.orgId, deviceId: id, kind: "probe", priority: 1, dedupeKey: "probe", createdBy: ctx.userId });
    await enqueueTask({ orgId: ctx.orgId, deviceId: id, kind: "configure_listener", priority: 2, dedupeKey: "listener", payload: listenerPayload(token), createdBy: ctx.userId });
    kick();
  }
  await audit(ctx, "appareil.ajout", name, { connection, host });
  redirect(`/appareils/${id}?ok=${encodeURIComponent("Appareil ajouté. La première connexion est en cours.")}`);
}

export async function updateDevice(fd: FormData) {
  const ctx = await requireCtx("admin");
  const id = s(fd, "id");
  const connection = ["direct", "gateway", "push_only"].includes(s(fd, "connection")) ? s(fd, "connection") : "gateway";
  const params: unknown[] = [id, ctx.orgId, s(fd, "name"), uuidOrNull(s(fd, "siteId")), connection, connection === "gateway" ? uuidOrNull(s(fd, "gatewayId")) : null,
    s(fd, "host") || null, n(fd, "port", 80), fd.get("https") === "on", s(fd, "username") || "admin", fd.get("isAttendance") === "on"];
  let pw = "";
  if (s(fd, "password")) { params.push(encryptSecret(s(fd, "password"))); pw = `, password_enc = $${params.length}`; }
  await exec(
    `update devices set name = $3, site_id = (select id from sites where id = $4 and org_id = $2), connection = $5, gateway_id = (select id from gateways where id = $6 and org_id = $2), host = $7, port = $8, use_https = $9, username = $10, is_attendance = $11 ${pw}
      where id = $1 and org_id = $2`,
    params,
  );
  if (connection !== "push_only") { await enqueueTask({ orgId: ctx.orgId, deviceId: id, kind: "probe", priority: 1, dedupeKey: "probe" }); kick(); }
  await audit(ctx, "appareil.modification", s(fd, "name"));
  back(`/appareils/${id}`, "ok", "Paramètres enregistrés.");
}

export async function deleteDevice(fd: FormData) {
  const ctx = await requireCtx("admin");
  const d = await q1<{ name: string }>("delete from devices where id = $1 and org_id = $2 returning name", [s(fd, "id"), ctx.orgId]);
  if (d) await audit(ctx, "appareil.suppression", d.name);
  redirect("/appareils");
}

export async function renameDoor(fd: FormData) {
  const ctx = await requireCtx("admin");
  await exec("update doors set name = $3, direction = $4 where id = $1 and org_id = $2", [s(fd, "doorId"), ctx.orgId, s(fd, "name") || "Porte", ["in", "out", "both"].includes(s(fd, "direction")) ? s(fd, "direction") : "both"]);
  revalidatePath(`/appareils/${s(fd, "deviceId")}`);
}

const DOOR_LABELS: Record<string, string> = { open: "Porte ouverte", close: "Porte refermée", alwaysOpen: "Porte maintenue ouverte", alwaysClose: "Porte maintenue fermée" };

/** Commande interactive : met en file, exécute (direct) ou attend la passerelle, puis rend le résultat. */
export async function deviceCommand(args: Record<string, string>): Promise<ActionResult> {
  try {
    const kind = args.kind as TaskKind;
    const ctx = await requireCtx(kind === "door_control" || kind === "probe" ? "operator" : "admin");
    const device = await q1<{ id: string; name: string; connection: string; ingest_token: string; site_tz: string | null }>(
      "select d.id, d.name, d.connection, d.ingest_token, s.timezone as site_tz from devices d left join sites s on s.id = d.site_id where d.id = $1 and d.org_id = $2",
      [args.deviceId, ctx.orgId],
    );
    if (!device) return { ok: false, message: "Appareil introuvable." };
    if (device.connection === "push_only") return { ok: false, message: "Cet appareil est en réception seule : aucune commande ne peut lui être envoyée." };

    let payload: Record<string, unknown> = {};
    let timeout = 12_000;
    if (kind === "door_control") {
      if (!DOOR_LABELS[args.cmd]) return { ok: false, message: "Commande inconnue." };
      payload = { doorNo: Number(args.doorNo) || 1, cmd: args.cmd };
    } else if (kind === "configure_listener") payload = listenerPayload(device.ingest_token);
    else if (kind === "pull_events") {
      const days = Math.min(Number(args.days) || 7, 31);
      payload = { startTime: new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 19) + "+00:00", endTime: new Date(Date.now() + 86_400_000).toISOString().slice(0, 19) + "+00:00" };
      timeout = 40_000;
    } else if (kind === "pull_persons") timeout = 40_000;
    else if (kind === "set_time") {
      const tz = device.site_tz ?? ctx.tz;
      const now = new Date();
      payload = { localTime: localStamp(now, tz), offsetMin: tzOffsetMin(now, tz) };
    } else if (!["probe", "reboot"].includes(kind)) return { ok: false, message: "Commande inconnue." };

    const id = await enqueueTask({ orgId: ctx.orgId, deviceId: device.id, kind, payload, priority: 0, createdBy: ctx.userId });
    if (device.connection === "direct") await runDirectTasks({ deviceId: device.id, budgetMs: timeout });
    const task = await waitForTask(id, timeout);
    await audit(ctx, `appareil.${kind}`, device.name, payload);
    if (task.status === "failed") return { ok: false, message: task.error ?? "Échec de la commande." };
    if (task.status !== "done") return { ok: false, message: device.connection === "gateway" ? "En attente de la passerelle (vérifiez qu'elle est en ligne)." : "Commande en cours…" };
    if (kind === "door_control") return { ok: true, message: DOOR_LABELS[args.cmd] };
    if (kind === "pull_events") return { ok: true, message: `${task.result?.inserted ?? 0} nouvel(s) événement(s) sur ${task.result?.found ?? 0} trouvés.` };
    if (kind === "pull_persons") return { ok: true, message: `${task.result?.created ?? 0} personne(s) créée(s) sur ${task.result?.found ?? 0}, ${task.result?.cards ?? 0} carte(s).` };
    return { ok: true, message: `${TASK_LABELS[kind]} : terminé.` };
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

export async function resyncDevice(args: Record<string, string>): Promise<ActionResult> {
  try {
    const ctx = await requireCtx("admin");
    const r = await planSync(ctx.orgId, { deviceIds: [args.deviceId], force: true });
    kick();
    return { ok: true, message: `${r.queued} commande(s) mise(s) en file.` };
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

export async function createGateway(_: { secret?: string; error?: string } | null, fd: FormData): Promise<{ secret?: string; error?: string }> {
  const ctx = await requireCtx("admin");
  const name = s(fd, "name");
  if (!name) return { error: "Le nom est requis." };
  const token = newToken("gw_");
  await exec("insert into gateways (org_id, site_id, name, token_hash, token_prefix) values ($1, (select id from sites where id = $2 and org_id = $1), $3, $4, $5)", [ctx.orgId, uuidOrNull(s(fd, "siteId")), name, sha256(token), token.slice(0, 9)]);
  await audit(ctx, "passerelle.ajout", name);
  revalidatePath("/appareils/passerelles");
  return { secret: token };
}

export async function deleteGateway(fd: FormData) {
  const ctx = await requireCtx("admin");
  const used = await q("select 1 from devices where gateway_id = $1 limit 1", [s(fd, "id")]);
  if (used.length) back("/appareils/passerelles", "err", "Des appareils utilisent encore cette passerelle.");
  await exec("delete from gateways where id = $1 and org_id = $2", [s(fd, "id"), ctx.orgId]);
  back("/appareils/passerelles", "ok", "Passerelle supprimée.");
}
