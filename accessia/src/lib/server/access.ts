// Moteur de synchronisation des droits : calcule l'état désiré de chaque personne sur chaque appareil
// (portes, plannings, identifiants) et met en file uniquement les écarts.
import { exec, q } from "../db.ts";
import { sha256 } from "../crypto.ts";
import { toLocal } from "../tz.ts";
import type { DoorRight, UserSpec, WeekSchedule } from "../isapi/operations.ts";
import type { SyncPersonPayload } from "../isapi/executor.ts";
import { enqueueTask } from "./tasks.ts";

const ALL_DAY_TEMPLATE = 1;       // modèle d'usine : accès 24 h/24
const MAX_TEMPLATE = 64;
const DEVICE_MAX_DATE = "2037-12-31T23:59:59"; // borne haute acceptée par les terminaux

function localStamp(d: Date, tz: string): string {
  const l = toLocal(d, tz);
  const s = `${l.date}T${l.time}:${String(l.seconds).padStart(2, "0")}`;
  return s > DEVICE_MAX_DATE ? DEVICE_MAX_DATE : s;
}

export type PlanResult = { persons: number; devices: number; queued: number };

/**
 * Recalcule l'état désiré et met en file les commandes nécessaires.
 * Sans filtre : toute l'organisation (à utiliser après modification d'un niveau, d'un planning ou d'un appareil).
 */
export async function planSync(orgId: string, opts: { personIds?: string[]; deviceIds?: string[]; force?: boolean } = {}): Promise<PlanResult> {
  const org = (await q<{ timezone: string }>("select timezone from organizations where id = $1", [orgId]))[0];
  if (!org) return { persons: 0, devices: 0, queued: 0 };

  const devices = await q<{ id: string; tz: string | null }>(
    `select d.id, s.timezone as tz from devices d left join sites s on s.id = d.site_id
      where d.org_id = $1 and d.connection <> 'push_only' ${opts.deviceIds ? "and d.id = any($2)" : ""}`,
    opts.deviceIds ? [orgId, opts.deviceIds] : [orgId],
  );
  if (devices.length === 0) return { persons: 0, devices: 0, queued: 0 };
  const deviceIds = devices.map((d) => d.id);

  const pFilter = opts.personIds ? "and p.id = any($2)" : "";
  const pParams = opts.personIds ? [orgId, opts.personIds] : [orgId];
  const persons = await q<any>(
    `select p.id, p.employee_no, p.first_name, p.last_name, p.gender, p.user_type, p.valid_from, p.valid_to, p.pin,
            p.is_device_admin, p.status, p.department_id, p.photo_blob_id
       from persons p where p.org_id = $1 ${pFilter}`,
    pParams,
  );
  if (persons.length === 0 && !opts.personIds) return { persons: 0, devices: devices.length, queued: 0 };
  const personIds = persons.map((p) => p.id);

  const [departments, personLevels, deptLevels, levelDoors, levels, schedules, cards, fingers, slots, syncRows] = await Promise.all([
    q<{ id: string; parent_id: string | null }>("select id, parent_id from departments where org_id = $1", [orgId]),
    q<{ person_id: string; level_id: string }>("select person_id, level_id from person_access_levels where person_id = any($1)", [personIds]),
    q<{ department_id: string; level_id: string }>("select dl.department_id, dl.level_id from department_access_levels dl join departments d on d.id = dl.department_id where d.org_id = $1", [orgId]),
    q<{ level_id: string; device_id: string; door_no: number }>(
      "select ld.level_id, d.device_id, d.door_no from access_level_doors ld join doors d on d.id = ld.door_id where d.org_id = $1 and d.device_id = any($2)",
      [orgId, deviceIds],
    ),
    q<{ id: string; schedule_id: string | null }>("select id, schedule_id from access_levels where org_id = $1", [orgId]),
    q<{ id: string; name: string; week: WeekSchedule }>("select id, name, week from schedules where org_id = $1", [orgId]),
    q<{ person_id: string; card_no: string }>("select person_id, card_no from cards where person_id = any($1) and status = 'active' order by card_no", [personIds]),
    q<{ person_id: string; finger_no: number; template: string }>("select person_id, finger_no, template from fingerprints where person_id = any($1) order by finger_no", [personIds]),
    q<{ device_id: string; schedule_id: string; template_no: number; applied_hash: string | null; queued_hash: string | null }>("select * from device_schedule_slots where device_id = any($1)", [deviceIds]),
    q<{ person_id: string; device_id: string; desired_hash: string | null; applied_hash: string | null; status: string; employee_no: string }>(
      "select person_id, device_id, desired_hash, applied_hash, status, employee_no from person_device_sync where device_id = any($1) and person_id = any($2)",
      [deviceIds, personIds],
    ),
  ]);

  const group = <T, K extends keyof T>(rows: T[], key: K) => {
    const m = new Map<T[K], T[]>();
    for (const r of rows) { const l = m.get(r[key]); if (l) l.push(r); else m.set(r[key], [r]); }
    return m;
  };
  const parentOf = new Map(departments.map((d) => [d.id, d.parent_id]));
  const levelsByPerson = group(personLevels, "person_id");
  const levelsByDept = group(deptLevels, "department_id");
  const doorsByLevel = group(levelDoors, "level_id");
  const scheduleOfLevel = new Map(levels.map((l) => [l.id, l.schedule_id]));
  const scheduleById = new Map(schedules.map((s) => [s.id, s]));
  const cardsByPerson = group(cards, "person_id");
  const fingersByPerson = group(fingers, "person_id");
  const syncByKey = new Map(syncRows.map((r) => [`${r.person_id}:${r.device_id}`, r]));

  // Emplacements de modèles de planning par appareil
  const slotMap = new Map<string, Map<string, { template_no: number; applied_hash: string | null; queued_hash: string | null }>>();
  for (const s of slots) {
    if (!slotMap.has(s.device_id)) slotMap.set(s.device_id, new Map());
    slotMap.get(s.device_id)!.set(s.schedule_id, s);
  }

  let queued = 0;

  async function templateFor(deviceId: string, scheduleId: string | null): Promise<number> {
    if (!scheduleId) return ALL_DAY_TEMPLATE;
    const schedule = scheduleById.get(scheduleId);
    if (!schedule) return ALL_DAY_TEMPLATE;
    let deviceSlots = slotMap.get(deviceId);
    if (!deviceSlots) { deviceSlots = new Map(); slotMap.set(deviceId, deviceSlots); }
    let slot = deviceSlots.get(scheduleId);
    if (!slot) {
      const used = new Set([...deviceSlots.values()].map((s) => s.template_no));
      let n = 2;
      while (used.has(n)) n++;
      if (n > MAX_TEMPLATE) throw new Error("Nombre maximal de plannings atteint sur un appareil (63)");
      await exec("insert into device_schedule_slots (device_id, schedule_id, template_no) values ($1, $2, $3)", [deviceId, scheduleId, n]);
      slot = { template_no: n, applied_hash: null, queued_hash: null };
      deviceSlots.set(scheduleId, slot);
    }
    const hash = sha256(JSON.stringify([schedule.name, schedule.week]));
    if (slot.applied_hash !== hash && (slot.queued_hash !== hash || opts.force)) {
      await enqueueTask({
        orgId, deviceId, kind: "sync_schedule", priority: 3, dedupeKey: `schedule:${scheduleId}`,
        payload: { scheduleId, templateNo: slot.template_no, name: schedule.name, week: schedule.week, hash },
      });
      await exec("update device_schedule_slots set queued_hash = $3 where device_id = $1 and schedule_id = $2", [deviceId, scheduleId, hash]);
      slot.queued_hash = hash;
      queued++;
    }
    return slot.template_no;
  }

  for (const p of persons) {
    // Niveaux effectifs : affectation directe + héritage du département et de ses parents
    const levelIds = new Set((levelsByPerson.get(p.id) ?? []).map((l) => l.level_id));
    for (let d: string | null | undefined = p.department_id, guard = 0; d && guard < 20; d = parentOf.get(d), guard++) {
      for (const l of levelsByDept.get(d) ?? []) levelIds.add(l.level_id);
    }
    for (const dev of devices) {
      const key = `${p.id}:${dev.id}`;
      const row = syncByKey.get(key);
      const doorSchedules = new Map<number, Set<string | null>>();
      if (p.status === "active") {
        for (const levelId of levelIds) {
          for (const door of doorsByLevel.get(levelId) ?? []) {
            if (door.device_id !== dev.id) continue;
            if (!doorSchedules.has(door.door_no)) doorSchedules.set(door.door_no, new Set());
            doorSchedules.get(door.door_no)!.add(scheduleOfLevel.get(levelId) ?? null);
          }
        }
      }

      if (doorSchedules.size === 0) {
        // Plus aucun droit sur cet appareil : retrait si la personne y a été envoyée
        if (row && (row.desired_hash !== null || row.status === "error" || opts.force)) {
          await exec("update person_device_sync set desired_hash = null, status = 'pending', error = null, updated_at = now() where person_id = $1 and device_id = $2", [p.id, dev.id]);
          await enqueueTask({ orgId, deviceId: dev.id, kind: "delete_person", dedupeKey: `person:${p.id}`, payload: { employeeNo: row.employee_no } });
          queued++;
        }
        continue;
      }

      const doors: DoorRight[] = [];
      for (const [doorNo, set] of [...doorSchedules.entries()].sort((a, b) => a[0] - b[0])) {
        const templates = new Set<number>();
        for (const scheduleId of set) templates.add(await templateFor(dev.id, scheduleId));
        // Un accès permanent rend les plages restreintes inutiles
        doors.push({ doorNo, templates: templates.has(ALL_DAY_TEMPLATE) ? [ALL_DAY_TEMPLATE] : [...templates].sort((a, b) => a - b) });
      }
      const tz = dev.tz ?? org.timezone;
      const user: UserSpec = {
        employeeNo: p.employee_no,
        name: `${p.first_name} ${p.last_name}`.trim() || p.employee_no,
        userType: p.user_type === "blocklist" ? "blackList" : p.user_type,
        gender: p.gender ?? undefined,
        beginTime: localStamp(p.valid_from, tz),
        endTime: localStamp(p.valid_to, tz),
        doors,
        pin: p.pin ?? undefined,
        admin: p.is_device_admin,
      };
      const body = {
        user,
        cards: (cardsByPerson.get(p.id) ?? []).map((k) => k.card_no),
        fingerprints: (fingersByPerson.get(p.id) ?? []).map((f) => ({ fingerNo: f.finger_no, template: f.template })),
        faceBlobId: p.photo_blob_id ?? null,
      };
      const hash = sha256(JSON.stringify(body));
      if (row && row.desired_hash === hash && row.applied_hash === hash && row.status === "synced" && !opts.force) continue;
      if (row && row.desired_hash === hash && row.status === "pending" && !opts.force) continue; // commande déjà en file

      await exec(
        `insert into person_device_sync (person_id, device_id, org_id, employee_no, desired_hash, status)
         values ($1, $2, $3, $4, $5, 'pending')
         on conflict (person_id, device_id) do update set desired_hash = excluded.desired_hash, employee_no = excluded.employee_no,
           status = 'pending', error = null, updated_at = now()`,
        [p.id, dev.id, orgId, p.employee_no, hash],
      );
      const payload: SyncPersonPayload = { personId: p.id, hash, ...body };
      await enqueueTask({ orgId, deviceId: dev.id, kind: "sync_person", dedupeKey: `person:${p.id}`, payload });
      queued++;
    }
  }
  return { persons: persons.length, devices: devices.length, queued };
}

/** Avant suppression d'une fiche : retire la personne de tous les appareils où elle a été envoyée. */
export async function queueRemoval(orgId: string, personId: string): Promise<void> {
  const rows = await q<{ device_id: string; employee_no: string }>("select device_id, employee_no from person_device_sync where person_id = $1 and org_id = $2", [personId, orgId]);
  for (const r of rows) {
    await enqueueTask({ orgId, deviceId: r.device_id, kind: "delete_person", dedupeKey: `person:${personId}`, payload: { employeeNo: r.employee_no } });
  }
}
