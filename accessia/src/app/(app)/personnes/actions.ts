"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exec, q, q1, tx } from "@/lib/db";
import { audit, requireCtx, type Ctx } from "@/lib/server/auth";
import { planSync, queueRemoval } from "@/lib/server/access";
import { enqueueTask, runDirectTasks, waitForTask } from "@/lib/server/tasks";
import { back, errMsg, kick, s, uuidOrNull } from "@/lib/server/util";
import { fromLocal } from "@/lib/tz";

export type ActionResult = { ok: boolean; message: string };

async function resync(ctx: Ctx, personIds: string[]) {
  if (personIds.length === 0) return;
  await planSync(ctx.orgId, { personIds });
  kick();
}

async function nextEmployeeNo(orgId: string): Promise<string> {
  const r = await q1<{ n: string }>("select coalesce(max(employee_no::bigint), 1000) + 1 as n from persons where org_id = $1 and employee_no ~ '^[0-9]{1,15}$'", [orgId]);
  return String(r?.n ?? 1001);
}

function personFields(fd: FormData, tz: string) {
  const date = (name: string, endOfDay: boolean, def: Date) => {
    const v = s(fd, name);
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? fromLocal(v, endOfDay ? 1439 : 0, tz) : def;
  };
  const pin = s(fd, "pin");
  if (pin && !/^\d{4,8}$/.test(pin)) throw new Error("Le code PIN doit contenir 4 à 8 chiffres.");
  const employeeNo = s(fd, "employeeNo");
  if (employeeNo && (Buffer.byteLength(employeeNo) > 32 || !/^[A-Za-z0-9_-]+$/.test(employeeNo))) throw new Error("Matricule : 32 caractères maximum, lettres, chiffres, tiret ou souligné.");
  return {
    employeeNo, firstName: s(fd, "firstName"), lastName: s(fd, "lastName"),
    departmentId: uuidOrNull(s(fd, "departmentId")), position: s(fd, "position"), email: s(fd, "email"), phone: s(fd, "phone"),
    gender: ["male", "female"].includes(s(fd, "gender")) ? s(fd, "gender") : null,
    userType: ["normal", "visitor", "blocklist"].includes(s(fd, "userType")) ? s(fd, "userType") : "normal",
    validFrom: date("validFrom", false, new Date()), validTo: date("validTo", true, new Date(Date.now() + 10 * 365 * 86_400_000)),
    pin: pin || null, admin: fd.get("isDeviceAdmin") === "on", hiredOn: /^\d{4}-\d{2}-\d{2}$/.test(s(fd, "hiredOn")) ? s(fd, "hiredOn") : null, notes: s(fd, "notes"),
  };
}

async function savePhoto(ctx: Ctx, personId: string, fd: FormData) {
  const file = fd.get("photo");
  if (!(file instanceof File) || file.size === 0) return;
  if (!["image/jpeg", "image/png"].includes(file.type)) throw new Error("La photo doit être au format JPEG ou PNG.");
  if (file.size > 400_000) throw new Error("Photo trop volumineuse après compression (400 Ko maximum).");
  const blob = await q1<{ id: string }>("insert into blobs (org_id, content_type, bytes) values ($1, $2, $3) returning id", [ctx.orgId, file.type, Buffer.from(await file.arrayBuffer())]);
  const old = await q1<{ photo_blob_id: string | null }>("select photo_blob_id from persons where id = $1 and org_id = $2", [personId, ctx.orgId]);
  await exec("update persons set photo_blob_id = $1 where id = $2 and org_id = $3", [blob!.id, personId, ctx.orgId]);
  if (old?.photo_blob_id) await exec("delete from blobs where id = $1 and org_id = $2", [old.photo_blob_id, ctx.orgId]);
}

export async function createPerson(fd: FormData) {
  const ctx = await requireCtx("operator");
  let id: string;
  try {
    const f = personFields(fd, ctx.tz);
    if (!f.firstName && !f.lastName) throw new Error("Le nom est requis.");
    const row = await q1<{ id: string }>(
      `insert into persons (org_id, employee_no, first_name, last_name, department_id, position, email, phone, gender, user_type, valid_from, valid_to, pin, is_device_admin, hired_on, notes)
       values ($1, $2, $3, $4, (select id from departments where id = $5 and org_id = $1), $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) returning id`,
      [ctx.orgId, f.employeeNo || (await nextEmployeeNo(ctx.orgId)), f.firstName, f.lastName, f.departmentId, f.position, f.email, f.phone, f.gender, f.userType, f.validFrom, f.validTo, f.pin, f.admin, f.hiredOn, f.notes],
    );
    id = row!.id;
    await savePhoto(ctx, id, fd);
    const card = s(fd, "cardNo");
    if (card) await exec("insert into cards (org_id, person_id, card_no) values ($1, $2, $3)", [ctx.orgId, id, card]);
    for (const level of fd.getAll("levels").map(String).filter(uuidOrNull)) {
      await exec("insert into person_access_levels (person_id, level_id) select $1, id from access_levels where id = $2 and org_id = $3 on conflict do nothing", [id, level, ctx.orgId]);
    }
    await audit(ctx, "personne.ajout", `${f.firstName} ${f.lastName}`.trim());
  } catch (e) {
    back("/personnes/nouvelle", "err", errMsg(e));
  }
  await resync(ctx, [id]);
  redirect(`/personnes/${id}?ok=${encodeURIComponent("Personne créée.")}`);
}

export async function updatePerson(fd: FormData) {
  const ctx = await requireCtx("operator");
  const id = s(fd, "id");
  try {
    const f = personFields(fd, ctx.tz);
    if (!f.employeeNo) throw new Error("Le matricule est requis.");
    const before = await q1<{ employee_no: string }>("select employee_no from persons where id = $1 and org_id = $2", [id, ctx.orgId]);
    if (!before) throw new Error("Personne introuvable.");
    // Changer de matricule : l'ancien identifiant doit d'abord être retiré des appareils
    if (before.employee_no !== f.employeeNo) {
      await queueRemoval(ctx.orgId, id);
      await exec("delete from person_device_sync where person_id = $1", [id]);
    }
    await exec(
      `update persons set employee_no = $3, first_name = $4, last_name = $5, department_id = (select id from departments where id = $6 and org_id = $2), position = $7, email = $8, phone = $9, gender = $10,
              user_type = $11, valid_from = $12, valid_to = $13, pin = $14, is_device_admin = $15, hired_on = $16, notes = $17, updated_at = now()
        where id = $1 and org_id = $2`,
      [id, ctx.orgId, f.employeeNo, f.firstName, f.lastName, f.departmentId, f.position, f.email, f.phone, f.gender, f.userType, f.validFrom, f.validTo, f.pin, f.admin, f.hiredOn, f.notes],
    );
    await savePhoto(ctx, id, fd);
    await audit(ctx, "personne.modification", `${f.firstName} ${f.lastName}`.trim());
  } catch (e) {
    back(`/personnes/${id}`, "err", errMsg(e));
  }
  await resync(ctx, [id]);
  back(`/personnes/${id}`, "ok", "Modifications enregistrées et envoyées aux appareils.");
}

export async function removePhoto(fd: FormData) {
  const ctx = await requireCtx("operator");
  const id = s(fd, "id");
  const p = await q1<{ photo_blob_id: string | null }>("select photo_blob_id from persons where id = $1 and org_id = $2", [id, ctx.orgId]);
  if (p?.photo_blob_id) {
    await exec("update persons set photo_blob_id = null where id = $1", [id]);
    await exec("delete from blobs where id = $1 and org_id = $2", [p.photo_blob_id, ctx.orgId]);
    await resync(ctx, [id]);
  }
  revalidatePath(`/personnes/${id}`);
}

export async function setPersonStatus(fd: FormData) {
  const ctx = await requireCtx("operator");
  const id = s(fd, "id");
  const resigned = s(fd, "status") === "resigned";
  await exec("update persons set status = $3, resigned_on = $4, updated_at = now() where id = $1 and org_id = $2", [id, ctx.orgId, resigned ? "resigned" : "active", resigned ? new Date().toISOString().slice(0, 10) : null]);
  await audit(ctx, resigned ? "personne.depart" : "personne.reactivation", id);
  await resync(ctx, [id]);
  back(`/personnes/${id}`, "ok", resigned ? "Départ enregistré : les accès sont retirés des appareils." : "Personne réactivée.");
}

export async function deletePerson(fd: FormData) {
  const ctx = await requireCtx("admin");
  const id = s(fd, "id");
  const p = await q1<{ first_name: string; last_name: string; photo_blob_id: string | null }>("select first_name, last_name, photo_blob_id from persons where id = $1 and org_id = $2", [id, ctx.orgId]);
  if (!p) redirect("/personnes");
  await queueRemoval(ctx.orgId, id);
  await exec("delete from persons where id = $1 and org_id = $2", [id, ctx.orgId]);
  if (p.photo_blob_id) await exec("delete from blobs where id = $1 and org_id = $2", [p.photo_blob_id, ctx.orgId]);
  await audit(ctx, "personne.suppression", `${p.first_name} ${p.last_name}`.trim());
  kick();
  redirect(`/personnes?ok=${encodeURIComponent("Personne supprimée et retirée des appareils.")}`);
}

export async function addCard(fd: FormData) {
  const ctx = await requireCtx("operator");
  const id = s(fd, "personId");
  const cardNo = s(fd, "cardNo");
  if (!/^[0-9A-Za-z]{1,20}$/.test(cardNo)) back(`/personnes/${id}`, "err", "Numéro de carte invalide (20 caractères alphanumériques maximum).");
  try {
    await exec("insert into cards (org_id, person_id, card_no) select $1, id, $3 from persons where id = $2 and org_id = $1", [ctx.orgId, id, cardNo]);
  } catch (e) {
    back(`/personnes/${id}`, "err", /duplicate/.test(String(e)) ? "Cette carte est déjà attribuée." : errMsg(e));
  }
  await resync(ctx, [id]);
  revalidatePath(`/personnes/${id}`);
}

export async function removeCredential(fd: FormData) {
  const ctx = await requireCtx("operator");
  const id = s(fd, "personId");
  const table = s(fd, "type") === "fingerprint" ? "fingerprints" : "cards";
  await exec(`delete from ${table} where id = $1 and person_id = $2 and org_id = $3`, [s(fd, "credId"), id, ctx.orgId]);
  await resync(ctx, [id]);
  revalidatePath(`/personnes/${id}`);
}

/** Enrôlement à distance : le terminal choisi attend la pose du doigt (ou la présentation d'une carte). */
export async function enroll(args: Record<string, string>): Promise<ActionResult> {
  try {
    const ctx = await requireCtx("operator");
    const person = await q1("select id from persons where id = $1 and org_id = $2", [args.personId, ctx.orgId]);
    const device = await q1<{ id: string; connection: string }>("select id, connection from devices where id = $1 and org_id = $2 and connection <> 'push_only'", [args.deviceId, ctx.orgId]);
    if (!person || !device) return { ok: false, message: "Choisissez un appareil d'enrôlement." };
    const finger = args.type === "fingerprint";
    const fingerNo = Math.min(10, Math.max(1, Number(args.fingerNo) || 1));
    const taskId = await enqueueTask({ orgId: ctx.orgId, deviceId: device.id, kind: finger ? "capture_fingerprint" : "capture_card", payload: finger ? { fingerNo } : {}, priority: 0, createdBy: ctx.userId });
    if (device.connection === "direct") await runDirectTasks({ deviceId: device.id, budgetMs: 65_000 });
    const task = await waitForTask(taskId, 70_000);
    if (task.status !== "done") return { ok: false, message: task.error ?? "Aucune réponse de l'appareil." };
    if (finger) {
      await exec(
        `insert into fingerprints (org_id, person_id, finger_no, template, quality) values ($1, $2, $3, $4, $5)
         on conflict (person_id, finger_no) do update set template = excluded.template, quality = excluded.quality, created_at = now()`,
        [ctx.orgId, args.personId, fingerNo, task.result.template, task.result.quality ?? null],
      );
    } else {
      await exec("insert into cards (org_id, person_id, card_no) values ($1, $2, $3)", [ctx.orgId, args.personId, String(task.result.cardNo)]);
    }
    await exec("update device_tasks set result = '{}' where id = $1", [taskId]); // le gabarit n'a pas à rester dans l'historique
    await resync(ctx, [args.personId]);
    return { ok: true, message: finger ? `Empreinte enregistrée (qualité ${task.result.quality ?? "?"} %).` : `Carte ${task.result.cardNo} ajoutée.` };
  } catch (e) {
    return { ok: false, message: /duplicate/.test(String(e)) ? "Cette carte est déjà attribuée." : errMsg(e) };
  }
}

export async function setPersonLevels(fd: FormData) {
  const ctx = await requireCtx("operator");
  const id = s(fd, "personId");
  const levels = fd.getAll("levels").map(String).filter(uuidOrNull);
  await tx(async (c) => {
    const p = await q1("select id from persons where id = $1 and org_id = $2", [id, ctx.orgId], c);
    if (!p) throw new Error("Personne introuvable.");
    await exec("delete from person_access_levels where person_id = $1", [id], c);
    if (levels.length) await exec("insert into person_access_levels (person_id, level_id) select $1, id from access_levels where org_id = $2 and id = any($3)", [id, ctx.orgId, levels], c);
  });
  await audit(ctx, "personne.niveaux", id, { levels: levels.length });
  await resync(ctx, [id]);
  back(`/personnes/${id}`, "ok", "Droits d'accès mis à jour.");
}

export async function retrySync(fd: FormData) {
  const ctx = await requireCtx("operator");
  const id = s(fd, "personId");
  await planSync(ctx.orgId, { personIds: [id], force: true });
  kick();
  revalidatePath(`/personnes/${id}`);
}

// ─────────────── Départements ───────────────

export async function saveDepartment(fd: FormData) {
  const ctx = await requireCtx("admin");
  const name = s(fd, "name");
  if (!name) back("/personnes/departements", "err", "Le nom est requis.");
  const id = uuidOrNull(s(fd, "id"));
  const parent = uuidOrNull(s(fd, "parentId"));
  if (id) await exec("update departments set name = $3, parent_id = (select id from departments where id = $4 and org_id = $2) where id = $1 and org_id = $2 and $4::uuid is distinct from id", [id, ctx.orgId, name, parent]);
  else await exec("insert into departments (org_id, name, parent_id) values ($1, $2, (select id from departments where id = $3 and org_id = $1))", [ctx.orgId, name, parent]);
  back("/personnes/departements", "ok", "Département enregistré.");
}

export async function deleteDepartment(fd: FormData) {
  const ctx = await requireCtx("admin");
  const members = await q<{ id: string }>("select id from persons where department_id = $1 and org_id = $2", [s(fd, "id"), ctx.orgId]);
  await exec("delete from departments where id = $1 and org_id = $2", [s(fd, "id"), ctx.orgId]);
  await resync(ctx, members.map((m) => m.id));
  back("/personnes/departements", "ok", "Département supprimé.");
}

// ─────────────── Import CSV ───────────────

function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, "");
  const sep = (clean.split(/\r?\n/)[0].match(/;/g)?.length ?? 0) >= (clean.split(/\r?\n/)[0].match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell.trim()); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(cell.trim()); cell = "";
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some((c) => c !== "")) rows.push(row);
  return rows;
}

const HEADERS: Record<string, string> = {
  matricule: "employeeNo", id: "employeeNo", prenom: "firstName", "prénom": "firstName", nom: "lastName", departement: "department", "département": "department",
  service: "department", poste: "position", fonction: "position", email: "email", "e-mail": "email", telephone: "phone", "téléphone": "phone", carte: "card", badge: "card",
};

export async function importPersons(fd: FormData) {
  const ctx = await requireCtx("admin");
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) back("/personnes/import", "err", "Choisissez un fichier CSV.");
  if (file.size > 5_000_000) back("/personnes/import", "err", "Fichier trop volumineux (5 Mo maximum).");
  const rows = parseCsv(await file.text());
  const header = (rows.shift() ?? []).map((h) => HEADERS[h.toLowerCase()] ?? "");
  if (!header.includes("lastName") && !header.includes("firstName")) back("/personnes/import", "err", "Colonnes attendues : matricule, prenom, nom, departement, poste, email, telephone, carte.");
  const departments = new Map((await q<{ id: string; name: string }>("select id, name from departments where org_id = $1", [ctx.orgId])).map((d) => [d.name.toLowerCase(), d.id]));
  let created = 0, updated = 0, skipped = 0;
  const ids: string[] = [];
  let next = Number(await nextEmployeeNo(ctx.orgId));
  for (const cells of rows.slice(0, 20_000)) {
    const r: Record<string, string> = {};
    header.forEach((h, i) => { if (h) r[h] = cells[i] ?? ""; });
    if (!r.firstName && !r.lastName) { skipped++; continue; }
    let departmentId: string | null = null;
    if (r.department) {
      departmentId = departments.get(r.department.toLowerCase()) ?? null;
      if (!departmentId) {
        departmentId = (await q1<{ id: string }>("insert into departments (org_id, name) values ($1, $2) returning id", [ctx.orgId, r.department]))!.id;
        departments.set(r.department.toLowerCase(), departmentId);
      }
    }
    const employeeNo = r.employeeNo && /^[A-Za-z0-9_-]{1,32}$/.test(r.employeeNo) ? r.employeeNo : String(next++);
    const row = await q1<{ id: string; inserted: boolean }>(
      `insert into persons (org_id, employee_no, first_name, last_name, department_id, position, email, phone)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (org_id, employee_no) do update set first_name = excluded.first_name, last_name = excluded.last_name,
         department_id = coalesce(excluded.department_id, persons.department_id), position = excluded.position, email = excluded.email, phone = excluded.phone, updated_at = now()
       returning id, (xmax = 0) as inserted`,
      [ctx.orgId, employeeNo, r.firstName ?? "", r.lastName ?? "", departmentId, r.position ?? "", r.email ?? "", r.phone ?? ""],
    );
    if (!row) { skipped++; continue; }
    if (row.inserted) created++; else updated++;
    ids.push(row.id);
    if (r.card && /^[0-9A-Za-z]{1,20}$/.test(r.card)) await exec("insert into cards (org_id, person_id, card_no) values ($1, $2, $3) on conflict (org_id, card_no) do nothing", [ctx.orgId, row.id, r.card]);
  }
  await audit(ctx, "personne.import", file.name, { created, updated, skipped });
  await resync(ctx, ids);
  redirect(`/personnes?ok=${encodeURIComponent(`Import terminé : ${created} créée(s), ${updated} mise(s) à jour, ${skipped} ignorée(s).`)}`);
}
