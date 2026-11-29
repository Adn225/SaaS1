// File de commandes vers les appareils : mise en file, réservation, exécution directe, effets de bord à la fin.
import { exec, q, q1, type Queryable, pool } from "../db.ts";
import { decryptSecret } from "../crypto.ts";
import { executeTask, type TaskKind } from "../isapi/executor.ts";
import type { IsapiTarget } from "../isapi/client.ts";
import { normalizeSearchItem, type NormalizedEvent } from "../isapi/events.ts";
import { ingestEvents } from "./ingest.ts";
import { assertPublicHost } from "./netguard.ts";

export type Task = {
  id: number; org_id: string; device_id: string; kind: TaskKind; payload: any;
  status: "pending" | "running" | "done" | "failed"; attempts: number; max_attempts: number;
  result: any; error: string | null; created_at: Date; finished_at: Date | null;
};

type DeviceRow = {
  id: string; org_id: string; site_id: string | null; host: string | null; port: number; use_https: boolean;
  username: string; password_enc: string | null;
};

const INTERACTIVE: TaskKind[] = ["door_control", "capture_fingerprint", "capture_card", "reboot", "set_time"];

export async function enqueueTask(
  t: { orgId: string; deviceId: string; kind: TaskKind; payload?: unknown; priority?: number; dedupeKey?: string; createdBy?: string },
  c: Queryable = pool(),
): Promise<number> {
  const row = await q1<{ id: number }>(
    `insert into device_tasks (org_id, device_id, kind, payload, priority, dedupe_key, created_by, max_attempts)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict (device_id, dedupe_key) where status = 'pending' and dedupe_key is not null
     do update set kind = excluded.kind, payload = excluded.payload, run_after = now(), attempts = 0
     returning id`,
    [t.orgId, t.deviceId, t.kind, JSON.stringify(t.payload ?? {}), t.priority ?? 5, t.dedupeKey ?? null, t.createdBy ?? null, INTERACTIVE.includes(t.kind) ? 1 : 5],
    c,
  );
  return row!.id;
}

/** Réserve des commandes prêtes. Une seule commande à la fois par appareil (les terminaux traitent l'ISAPI en série). */
export async function claimTasks(filter: { connection: "direct" | "gateway"; gatewayId?: string; deviceId?: string; limit?: number }): Promise<Task[]> {
  await exec("update device_tasks set status = 'pending', run_after = now() where status = 'running' and started_at < now() - interval '3 minutes'");
  const params: unknown[] = [filter.connection, filter.limit ?? 20];
  let where = "";
  if (filter.gatewayId) { params.push(filter.gatewayId); where += ` and d.gateway_id = $${params.length}`; }
  if (filter.deviceId) { params.push(filter.deviceId); where += ` and d.id = $${params.length}`; }
  return q<Task>(
    `with next as (
       select distinct on (t.device_id) t.id
         from device_tasks t
         join devices d on d.id = t.device_id
        where t.status = 'pending' and t.run_after <= now() and d.connection = $1 ${where}
          and not exists (select 1 from device_tasks r where r.device_id = t.device_id and r.status = 'running')
        order by t.device_id, t.priority, t.id
     ), locked as (
       select t.id from device_tasks t join next on next.id = t.id
        where t.status = 'pending' order by t.priority, t.id limit $2 for update of t skip locked
     )
     update device_tasks t set status = 'running', started_at = now(), attempts = t.attempts + 1
       from locked where t.id = locked.id
     returning t.*`,
    params,
  );
}

export async function deviceTarget(deviceId: string): Promise<{ device: DeviceRow; target: IsapiTarget }> {
  const device = await q1<DeviceRow>("select id, org_id, site_id, host, port, use_https, username, password_enc from devices where id = $1", [deviceId]);
  if (!device) throw new Error("Appareil introuvable");
  if (!device.host) throw new Error("Adresse de l'appareil non renseignée");
  return { device, target: { host: device.host, port: device.port, https: device.use_https, username: device.username, password: decryptSecret(device.password_enc) } };
}

/** Complète la charge utile avec les données volumineuses (photo de visage) juste avant l'envoi. */
export async function hydratePayload(task: Task): Promise<any> {
  if (task.kind === "sync_person" && task.payload.faceBlobId) {
    const blob = await q1<{ bytes: Buffer }>("select bytes from blobs where id = $1 and org_id = $2", [task.payload.faceBlobId, task.org_id]);
    return { ...task.payload, faceBase64: blob ? blob.bytes.toString("base64") : null };
  }
  return task.payload;
}

function isNetworkError(message: string): boolean {
  return /fetch failed|timeout|aborted|ECONN|EHOST|ENOTFOUND|ENETUNREACH|socket/i.test(message);
}

/** Enregistre le résultat d'une commande et applique ses effets (état de synchro, fiche appareil, import…). */
export async function finishTask(task: Task, outcome: { ok: true; result: any } | { ok: false; error: string }): Promise<void> {
  if (!outcome.ok) {
    const retry = task.attempts < task.max_attempts;
    const network = isNetworkError(outcome.error);
    if (retry) {
      await exec(
        "update device_tasks set status = 'pending', error = $2, run_after = now() + make_interval(secs => $3) where id = $1",
        [task.id, outcome.error, Math.min(900, 15 * task.attempts * task.attempts)],
      );
    } else {
      await exec("update device_tasks set status = 'failed', error = $2, finished_at = now() where id = $1", [task.id, outcome.error]);
      // Un planning en échec définitif devra être renvoyé à la prochaine planification
      if (task.kind === "sync_schedule") await exec("update device_schedule_slots set queued_hash = null where device_id = $1 and schedule_id = $2", [task.device_id, task.payload.scheduleId]);
    }
    if (network) await exec("update devices set status = 'offline', last_error = $2 where id = $1", [task.device_id, outcome.error]);
    else await exec("update devices set last_error = $2, last_seen_at = now(), status = 'online' where id = $1", [task.device_id, outcome.error]);
    if (task.kind === "sync_person" || task.kind === "delete_person") {
      await exec(
        "update person_device_sync set status = 'error', error = $3, updated_at = now() where device_id = $1 and employee_no = $2",
        [task.device_id, task.kind === "sync_person" ? task.payload.user.employeeNo : task.payload.employeeNo, outcome.error],
      );
    }
    return;
  }

  const r = outcome.result ?? {};
  let stored: any = r;
  switch (task.kind) {
    case "probe": {
      const info = r.info ?? {};
      await exec(
        `update devices set model = coalesce($2, model), serial_no = coalesce($3, serial_no), firmware = coalesce($4, firmware),
                mac = coalesce($5, mac), capabilities = $6, work_status = $7 where id = $1`,
        [task.device_id, info.model ?? null, info.serialNo ?? null, info.firmware ?? null, info.mac ?? null, JSON.stringify(r.capabilities ?? {}), JSON.stringify(r.workStatus ?? {})],
      );
      const count = Math.min(Number(r.doorCount) || 1, 64);
      await exec(
        `insert into doors (org_id, device_id, door_no, name)
         select $1, $2, n, 'Porte ' || n from generate_series(1, $3::int) n
         on conflict (device_id, door_no) do nothing`,
        [task.org_id, task.device_id, count],
      );
      break;
    }
    case "configure_listener":
      await exec("update devices set listener_configured_at = now() where id = $1", [task.device_id]);
      break;
    case "sync_person":
      await exec(
        `update person_device_sync set applied_hash = $3, error = null, updated_at = now(),
                status = case when desired_hash = $3 then 'synced' else 'pending' end
          where device_id = $1 and person_id = $2`,
        [task.device_id, task.payload.personId, task.payload.hash],
      );
      break;
    case "delete_person":
      await exec("delete from person_device_sync where device_id = $1 and employee_no = $2 and desired_hash is null", [task.device_id, task.payload.employeeNo]);
      break;
    case "sync_schedule":
      await exec("update device_schedule_slots set applied_hash = $3 where device_id = $1 and schedule_id = $2", [task.device_id, task.payload.scheduleId, task.payload.hash]);
      break;
    case "pull_events": {
      const device = await q1("select id, org_id, site_id from devices where id = $1", [task.device_id]);
      const events = ((r.events ?? []) as any[]).map(normalizeSearchItem).filter((e): e is NormalizedEvent => !!e);
      const inserted = device ? await ingestEvents(device, events) : [];
      stored = { found: events.length, inserted: inserted.length };
      break;
    }
    case "pull_persons":
      stored = await importDevicePersons(task.org_id, task.device_id, r.persons ?? []);
      break;
  }
  await exec("update device_tasks set status = 'done', result = $2, error = null, finished_at = now() where id = $1", [task.id, JSON.stringify(stored)]);
  await exec("update devices set status = 'online', last_seen_at = now(), last_error = null where id = $1", [task.device_id]);
}

/** Import des personnes déjà enrôlées sur un terminal (HikCentral : « Import Persons from Device »). */
async function importDevicePersons(orgId: string, deviceId: string, persons: any[]): Promise<{ found: number; created: number; cards: number }> {
  let created = 0;
  let cards = 0;
  for (const p of persons) {
    const employeeNo = String(p.employeeNo ?? "").trim();
    if (!employeeNo) continue;
    const parts = String(p.name ?? "").trim().split(/\s+/);
    const first = parts.length > 1 ? parts.slice(0, -1).join(" ") : parts[0] ?? "";
    const last = parts.length > 1 ? parts[parts.length - 1] : "";
    const row = await q1<{ id: string; inserted: boolean }>(
      `insert into persons (org_id, employee_no, first_name, last_name, gender)
       values ($1, $2, $3, $4, $5)
       on conflict (org_id, employee_no) do update set updated_at = persons.updated_at
       returning id, (xmax = 0) as inserted`,
      [orgId, employeeNo, first, last, p.gender === "male" || p.gender === "female" ? p.gender : null],
    );
    if (!row) continue;
    if (row.inserted) created++;
    for (const cardNo of (p.cards ?? []) as string[]) {
      cards += await exec("insert into cards (org_id, person_id, card_no) values ($1, $2, $3) on conflict (org_id, card_no) do nothing", [orgId, row.id, String(cardNo)]);
    }
  }
  // Les événements déjà reçus pour ces matricules sont rattachés aux nouvelles fiches
  await exec(
    `update events e set person_id = p.id from persons p
      where e.org_id = $1 and e.device_id = $2 and e.person_id is null and p.org_id = e.org_id and p.employee_no = e.employee_no`,
    [orgId, deviceId],
  );
  return { found: persons.length, created, cards };
}

async function runOne(task: Task): Promise<void> {
  try {
    const { target } = await deviceTarget(task.device_id);
    await assertPublicHost(target.host);
    const result = await executeTask(target, task.kind, await hydratePayload(task));
    await finishTask(task, { ok: true, result });
  } catch (e) {
    await finishTask(task, { ok: false, error: e instanceof Error ? e.message : String(e) });
  }
}

/** Exécute les commandes en attente des appareils en connexion directe, en parallèle entre appareils. */
export async function runDirectTasks(opts: { deviceId?: string; budgetMs?: number } = {}): Promise<number> {
  const deadline = Date.now() + (opts.budgetMs ?? 20_000);
  let done = 0;
  while (Date.now() < deadline) {
    const tasks = await claimTasks({ connection: "direct", deviceId: opts.deviceId, limit: 12 });
    if (tasks.length === 0) break;
    await Promise.all(tasks.map(runOne));
    done += tasks.length;
  }
  return done;
}

/** Attend la fin d'une commande (ouverture de porte, capture d'empreinte…) pour répondre à l'utilisateur. */
export async function waitForTask(id: number, timeoutMs = 10_000): Promise<Task> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const t = await q1<Task>("select * from device_tasks where id = $1", [id]);
    if (!t) throw new Error("Commande introuvable");
    if (t.status === "done" || t.status === "failed" || Date.now() > deadline) return t;
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Passe hors ligne les appareils silencieux et planifie les lectures d'état périodiques. */
export async function healthSweep(): Promise<void> {
  await exec("update devices set status = 'offline' where status = 'online' and connection <> 'push_only' and last_seen_at < now() - interval '15 minutes'");
  const due = await q<{ id: string; org_id: string }>(
    "select id, org_id from devices where connection <> 'push_only' and host is not null and (last_seen_at is null or last_seen_at < now() - interval '5 minutes')",
  );
  for (const d of due) await enqueueTask({ orgId: d.org_id, deviceId: d.id, kind: "probe", priority: 8, dedupeKey: "probe" });
}
