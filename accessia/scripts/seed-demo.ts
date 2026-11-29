// Jeu de données de démonstration : npm run db:seed
// Crée une organisation « Démo Industries » avec personnes, niveaux d'accès, horaires et deux semaines de passages.
// Connexion : demo@accessia.test / demo12345
import { exec, migrate, pool, q, q1 } from "../src/lib/db.ts";
import { hashPassword, newToken } from "../src/lib/crypto.ts";
import { ingestEvents } from "../src/lib/server/ingest.ts";
import { recalcAttendance } from "../src/lib/server/attendance.ts";
import { addDays, fromLocal, todayIn, weekdayIndex } from "../src/lib/tz.ts";
import type { NormalizedEvent } from "../src/lib/isapi/events.ts";

try { process.loadEnvFile(".env.local"); } catch { /* variables déjà fournies */ }
await migrate();

const TZ = "Africa/Abidjan";
const EMAIL = "demo@accessia.test";
const old = await q1<{ id: string }>("select o.id from organizations o join memberships m on m.org_id = o.id join users u on u.id = m.user_id where lower(u.email) = $1", [EMAIL]);
if (old) await exec("delete from organizations where id = $1", [old.id]);
await exec("delete from users where lower(email) = $1", [EMAIL]);

const user = (await q1<{ id: string }>("insert into users (email, password_hash, full_name) values ($1, $2, 'Compte Démo') returning id", [EMAIL, hashPassword("demo12345")]))!;
const org = (await q1<{ id: string }>("insert into organizations (name, timezone) values ('Démo Industries', $1) returning id", [TZ]))!;
await exec("insert into memberships (org_id, user_id, role) values ($1, $2, 'owner')", [org.id, user.id]);
const site = async (name: string) => (await q1<{ id: string }>("insert into sites (org_id, name) values ($1, $2) returning id", [org.id, name]))!.id;
const siege = await site("Siège — Plateau");
const usine = await site("Usine — Yopougon");

const device = async (name: string, siteId: string, model: string) => {
  const d = (await q1<{ id: string }>(
    `insert into devices (org_id, site_id, name, connection, ingest_token, model, serial_no, firmware, status, last_seen_at)
     values ($1, $2, $3, 'push_only', $4, $5, $6, 'V3.2.0 build 240101', 'online', now()) returning id`,
    [org.id, siteId, name, newToken(), model, `${model}2024${Math.floor(Math.random() * 1e8)}`]))!;
  await exec("insert into doors (org_id, device_id, door_no, name) values ($1, $2, 1, $3)", [org.id, d.id, name]);
  return { id: d.id, org_id: org.id, site_id: siteId };
};
const devices = [await device("Entrée siège", siege, "DS-K1T804AMF"), await device("Entrée usine", usine, "DS-K1T341AMF"), await device("Magasin", usine, "DS-K1T320MFX")];

const root = (await q1<{ id: string }>("insert into departments (org_id, name) values ($1, 'Démo Industries') returning id", [org.id]))!.id;
const depts: Record<string, string> = {};
for (const name of ["Direction", "Production", "Logistique", "Commercial"]) {
  depts[name] = (await q1<{ id: string }>("insert into departments (org_id, name, parent_id) values ($1, $2, $3) returning id", [org.id, name, root]))!.id;
}

const FIRST = ["Awa", "Koffi", "Mariam", "Yao", "Fatou", "Ibrahim", "Aïcha", "Serge", "Adjoua", "Moussa", "Christelle", "Kouadio", "Nadia", "Jean", "Aminata", "Didier"];
const LAST = ["Koné", "Yao", "Traoré", "Kouassi", "Bamba", "N'Guessan", "Ouattara", "Diallo", "Konan", "Coulibaly", "Touré", "Aka"];
const persons: { id: string; no: string; name: string; home: number; punctual: number }[] = [];
const deptNames = Object.keys(depts);
for (let i = 0; i < 36; i++) {
  const first = FIRST[i % FIRST.length], last = LAST[(i * 5 + 3) % LAST.length];
  const dept = deptNames[i % deptNames.length];
  const no = String(1001 + i);
  const p = (await q1<{ id: string }>(
    "insert into persons (org_id, employee_no, first_name, last_name, department_id, position, hired_on) values ($1, $2, $3, $4, $5, $6, '2024-01-15') returning id",
    [org.id, no, first, last, depts[dept], dept === "Direction" ? "Cadre" : dept === "Production" ? "Opérateur" : "Employé"]))!;
  await exec("insert into cards (org_id, person_id, card_no) values ($1, $2, $3)", [org.id, p.id, String(3050000000 + i * 7919)]);
  persons.push({ id: p.id, no, name: `${first} ${last}`, home: dept === "Direction" || dept === "Commercial" ? 0 : 1, punctual: 0.75 + ((i * 37) % 25) / 100 });
}

const schedule = (await q1<{ id: string }>("insert into schedules (org_id, name, week) values ($1, 'Heures ouvrées', $2) returning id",
  [org.id, JSON.stringify(Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d, i) => [d, i < 6 ? [["06:00", "20:00"]] : []])))]))!.id;
const level = async (name: string, scheduleId: string | null, deviceIdx: number[]) => {
  const l = (await q1<{ id: string }>("insert into access_levels (org_id, name, schedule_id) values ($1, $2, $3) returning id", [org.id, name, scheduleId]))!.id;
  await exec("insert into access_level_doors (level_id, door_id) select $1, id from doors where device_id = any($2)", [l, deviceIdx.map((i) => devices[i].id)]);
  return l;
};
const all = await level("Tous sites — permanent", null, [0, 1, 2]);
const office = await level("Siège — heures ouvrées", schedule, [0]);
const plant = await level("Usine — heures ouvrées", schedule, [1, 2]);
await exec("insert into department_access_levels (department_id, level_id) values ($1, $2), ($3, $4), ($5, $6), ($7, $8)", [depts.Direction, all, depts.Commercial, office, depts.Production, plant, depts.Logistique, plant]);

const day = (await q1<{ id: string }>(
  `insert into timetables (org_id, name, color, start_time, end_time, late_grace_min, break_min, absent_if_late_min, overtime_after_min)
   values ($1, 'Journée 8 h – 17 h', '#4f5bd5', '08:00', '17:00', 5, 60, 180, 30) returning id`, [org.id]))!.id;
const half = (await q1<{ id: string }>(
  `insert into timetables (org_id, name, color, start_time, end_time, checkout_from, late_grace_min) values ($1, 'Samedi matin', '#0d9488', '08:00', '12:00', '11:00', 5) returning id`, [org.id]))!.id;
const shift = (await q1<{ id: string }>("insert into shifts (org_id, name, pattern) values ($1, 'Semaine standard', $2) returning id", [org.id, JSON.stringify([day, day, day, day, day, null, null])]))!.id;
const shift6 = (await q1<{ id: string }>("insert into shifts (org_id, name, pattern) values ($1, 'Production 6 jours', $2) returning id", [org.id, JSON.stringify([day, day, day, day, day, half, null])]))!.id;
await exec("insert into shift_assignments (org_id, shift_id, department_id, start_date) values ($1, $2, $3, '2024-01-01'), ($1, $4, $5, '2024-01-01')", [org.id, shift, root, shift6, depts.Production]);

// Deux semaines de passages
const today = todayIn(TZ);
let serial = 0;
let rnd = 42;
const rand = () => ((rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const batches: NormalizedEvent[][] = devices.map(() => []);
const push = (dev: number, at: Date, minor: number, p?: (typeof persons)[number], major = 5) => {
  if (at.getTime() > Date.now()) return;
  batches[dev].push({ occurredAt: at, major, minor, employeeNo: p?.no, personName: p?.name, doorNo: 1, readerNo: 1, verifyMode: minor === 0x4b ? "face" : minor === 0x26 ? "fp" : "card", serialNo: ++serial, raw: {} });
};
for (let back = 13; back >= 0; back--) {
  const d = addDays(today, -back);
  const wd = weekdayIndex(d);
  if (wd === 6) continue;
  for (const p of persons) {
    const prod = p.home === 1 && persons.indexOf(p) % 4 === 1;
    if (wd === 5 && !prod) continue;
    if (rand() < 0.04) continue; // absence
    const late = rand() > p.punctual ? Math.floor(rand() * 45) + 6 : -Math.floor(rand() * 25);
    const mode = [0x26, 0x4b, 0x01][Math.floor(rand() * 3)];
    push(p.home, fromLocal(d, 8 * 60 + late, TZ), mode, p);
    if (wd === 5) { push(p.home, fromLocal(d, 12 * 60 + Math.floor(rand() * 15), TZ), mode, p); continue; }
    if (rand() < 0.5) { push(p.home, fromLocal(d, 12 * 60 + Math.floor(rand() * 20), TZ), mode, p); push(p.home, fromLocal(d, 13 * 60 + Math.floor(rand() * 20), TZ), mode, p); }
    if (rand() < 0.03) continue; // oubli de pointage de sortie
    const out = rand() < 0.12 ? 17 * 60 + 35 + Math.floor(rand() * 90) : rand() < 0.07 ? 16 * 60 + Math.floor(rand() * 40) : 17 * 60 + Math.floor(rand() * 20);
    push(p.home, fromLocal(d, out, TZ), mode, p);
  }
  for (let i = 0; i < 3; i++) push(Math.floor(rand() * 3), fromLocal(d, 7 * 60 + Math.floor(rand() * 600), TZ), [0x09, 0x27, 0x4c, 0x07][Math.floor(rand() * 4)]);
}
push(2, new Date(Date.now() - 3 * 3600_000), 0x1b);                 // ouverture anormale → alarme
push(1, new Date(Date.now() - 26 * 3600_000), 0x406, undefined, 1); // sabotage lecteur → alarme
let inserted = 0;
for (let i = 0; i < devices.length; i++) inserted += (await ingestEvents(devices[i], batches[i].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime()))).length;

await exec("insert into leaves (org_id, person_id, kind, start_date, end_date, note) values ($1, $2, 'conge', $3, $4, 'Congé annuel')", [org.id, persons[5].id, addDays(today, -4), addDays(today, -2)]);
await exec("delete from events where person_id = $1 and occurred_at >= $2", [persons[5].id, fromLocal(addDays(today, -4), 0, TZ)]);
const days = await recalcAttendance(org.id, TZ, addDays(today, -13), today);

const counts = await q1("select (select count(*) from persons where org_id = $1) as persons, (select count(*) from alarms where org_id = $1) as alarms", [org.id]);
console.log(`Démo prête : ${counts.persons} personnes, ${devices.length} appareils, ${inserted} événements, ${counts.alarms} alarmes, ${days} journées de présence.`);
console.log(`Connexion : ${EMAIL} / demo12345`);
await q("select 1");
await pool().end();
