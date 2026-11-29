// Tests d'intégration avec PostgreSQL et un terminal simulé. Ignorés si DATABASE_URL n'est pas défini.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

try { process.loadEnvFile(".env.local"); } catch { /* optionnel */ }
const enabled = !!process.env.DATABASE_URL;
process.env.ALLOW_PRIVATE_HOSTS = "true";

const { exec, migrate, pool, q, q1 } = await import("../src/lib/db.ts");
const { encryptSecret, decryptSecret, hashPassword, verifyPassword, newToken } = await import("../src/lib/crypto.ts");
const { ingestEvents } = await import("../src/lib/server/ingest.ts");
const { planSync } = await import("../src/lib/server/access.ts");
const { runDirectTasks, claimTasks, enqueueTask } = await import("../src/lib/server/tasks.ts");
const { isPrivateAddress } = await import("../src/lib/server/netguard.ts");
const { toCsv } = await import("../src/lib/csv.ts");
const { createSimulator } = await import("../scripts/simulate-device.ts");

const PORT = 18091;
let sim: Awaited<ReturnType<typeof createSimulator>>;
let orgId = "", deviceId = "", personId = "", doorId = "";

before(async () => {
  if (!enabled) return;
  await migrate();
  sim = await createSimulator({ port: PORT });
  orgId = (await q1("insert into organizations (name) values ('Test intégration') returning id"))!.id;
  deviceId = (await q1(
    "insert into devices (org_id, name, connection, host, port, username, password_enc, ingest_token) values ($1, 'T1', 'direct', '127.0.0.1', $2, 'admin', $3, $4) returning id",
    [orgId, PORT, encryptSecret("Demo12345"), newToken()]))!.id;
  doorId = (await q1("insert into doors (org_id, device_id, door_no, name) values ($1, $2, 1, 'P1') returning id", [orgId, deviceId]))!.id;
  personId = (await q1("insert into persons (org_id, employee_no, first_name, last_name) values ($1, '7001', 'Test', 'Unitaire') returning id", [orgId]))!.id;
  await exec("insert into cards (org_id, person_id, card_no) values ($1, $2, '998877')", [orgId, personId]);
});
after(async () => {
  if (!enabled) return;
  await exec("delete from organizations where id = $1", [orgId]);
  await sim.close();
  await pool().end();
});

test("secrets et mots de passe", () => {
  process.env.APP_SECRET ??= "secret-de-test-0123456789";
  assert.equal(decryptSecret(encryptSecret("p@ss ç")), "p@ss ç");
  const h = hashPassword("azerty123");
  assert.ok(verifyPassword("azerty123", h) && !verifyPassword("azerty124", h));
});

test("garde réseau et CSV", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.1.64", "172.20.0.1", "169.254.169.254", "::1", "fd00::1", "::ffff:10.0.0.1"]) assert.ok(isPrivateAddress(ip), ip);
  for (const ip of ["8.8.8.8", "41.207.0.1", "2001:4860:4860::8888"]) assert.ok(!isPrivateAddress(ip), ip);
  assert.equal(toCsv(["a"], [["=1+1"], ["x;y"], [-5]]), "﻿a\r\n'=1+1\r\n\"x;y\"\r\n-5\r\n");
});

test("ingestion : rattachement, anti-doublon, alarme", { skip: !enabled }, async () => {
  const device = { id: deviceId, org_id: orgId, site_id: null };
  const at = new Date("2026-03-02T08:00:00Z");
  const batch = [
    { occurredAt: at, major: 5, minor: 0x26, employeeNo: "7001", serialNo: 1, raw: {} },
    { occurredAt: at, major: 5, minor: 0x09, cardNo: "000", serialNo: 2, raw: {} },
    { occurredAt: at, major: 5, minor: 0x1b, doorNo: 1, serialNo: 3, raw: {} },
  ];
  const first = await ingestEvents(device, batch);
  assert.equal(first.length, 3);
  assert.equal(first[0].person_id, personId);
  assert.equal(first[0].category, "access_granted");
  assert.equal((await ingestEvents(device, batch)).length, 0, "le rejeu (ANR) ne crée pas de doublon");
  assert.equal((await q1("select count(*)::int as n from alarms where org_id = $1", [orgId]))!.n, 1);
  assert.equal((await q1("select status from devices where id = $1", [deviceId]))!.status, "online");
});

test("synchronisation des droits : seuls les écarts partent vers l'appareil", { skip: !enabled }, async () => {
  const schedule = (await q1("insert into schedules (org_id, name, week) values ($1, 'Bureau', $2) returning id", [orgId, JSON.stringify({ mon: [["08:00", "18:00"]] })]))!.id;
  const level = (await q1("insert into access_levels (org_id, name, schedule_id) values ($1, 'N1', $2) returning id", [orgId, schedule]))!.id;
  await exec("insert into access_level_doors (level_id, door_id) values ($1, $2)", [level, doorId]);
  await exec("insert into person_access_levels (person_id, level_id) values ($1, $2)", [personId, level]);

  assert.equal((await planSync(orgId)).queued, 2);                 // planning + personne
  assert.equal((await planSync(orgId)).queued, 0, "rien de neuf : aucune commande");
  await runDirectTasks({ budgetMs: 10_000 });
  assert.deepEqual((sim.users.get("7001") as any).RightPlan, [{ doorNo: 1, planTemplateNo: "2" }]);
  assert.ok(sim.schedules.has(2));
  assert.deepEqual([...sim.cards.keys()], ["998877"]);
  assert.equal((await q1("select status from person_device_sync where person_id = $1", [personId]))!.status, "synced");
  assert.equal((await planSync(orgId)).queued, 0);

  await exec("update cards set status = 'lost' where person_id = $1", [personId]);   // carte perdue → retirée du terminal
  assert.equal((await planSync(orgId, { personIds: [personId] })).queued, 1);
  await runDirectTasks({ budgetMs: 10_000 });
  assert.equal(sim.cards.size, 0);

  await exec("update persons set status = 'resigned' where id = $1", [personId]);     // départ → personne supprimée du terminal
  assert.equal((await planSync(orgId, { personIds: [personId] })).queued, 1);
  await runDirectTasks({ budgetMs: 10_000 });
  assert.equal(sim.users.has("7001"), false);
  assert.equal((await q("select 1 from person_device_sync where person_id = $1", [personId])).length, 0);
});

test("file de commandes : dédoublonnage et une commande à la fois par appareil", { skip: !enabled }, async () => {
  const a = await enqueueTask({ orgId, deviceId, kind: "probe", dedupeKey: "probe" });
  const b = await enqueueTask({ orgId, deviceId, kind: "probe", dedupeKey: "probe" });
  assert.equal(a, b);
  await enqueueTask({ orgId, deviceId, kind: "door_control", payload: { doorNo: 1, cmd: "open" }, priority: 0 });
  const claimed = await claimTasks({ connection: "direct", deviceId });
  assert.equal(claimed.length, 1);
  assert.equal(claimed[0].kind, "door_control", "la priorité 0 passe devant");
  assert.equal((await claimTasks({ connection: "direct", deviceId })).length, 0, "appareil occupé");
  await exec("update device_tasks set status = 'pending' where id = $1", [claimed[0].id]);
  await runDirectTasks({ deviceId, budgetMs: 10_000 });
  const d = await q1("select model, capabilities from devices where id = $1", [deviceId]);
  assert.equal(d.model, "DS-K1T804AMF");
  assert.equal(d.capabilities.isSupportUserInfo, true);
});
