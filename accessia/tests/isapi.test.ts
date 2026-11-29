import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { createSimulator, type Simulator } from "../scripts/simulate-device.ts";
import { executeTask } from "../src/lib/isapi/executor.ts";
import { IsapiClient, IsapiError } from "../src/lib/isapi/client.ts";
import { buildAuthorization, parseChallenge, verifyAuthorization } from "../src/lib/isapi/digest.ts";
import { boundaryOf, buildMultipart, parseMultipart } from "../src/lib/isapi/multipart.ts";
import { buildXml, parseXml, xmlGet } from "../src/lib/isapi/xml.ts";
import { classify, eventLabel, parseNotification } from "../src/lib/isapi/events.ts";

const PORT = 18081;
const target = { host: "127.0.0.1", port: PORT, username: "admin", password: "Demo12345" };
let sim: Simulator;
let sink: Server;
const received: any[] = [];

before(async () => {
  sim = await createSimulator({ port: PORT, doors: 2 });
  sink = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => { received.push(JSON.parse(Buffer.concat(chunks).toString("utf8"))); res.writeHead(200, { "Content-Length": 0 }); res.end(); });
  });
  await new Promise<void>((r) => sink.listen(PORT + 1, r));
});
after(async () => { await sim.close(); await new Promise((r) => sink.close(r)); });

test("digest : exemple de la RFC 2617", () => {
  const challenge = parseChallenge('Digest realm="testrealm@host.com", qop="auth,auth-int", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", opaque="5ccc069c403ebaf9f0171e9517f40e41"')!;
  const header = buildAuthorization({ challenge, method: "GET", uri: "/dir/index.html", username: "Mufasa", password: "Circle Of Life", nc: 1, cnonce: "0a4f113b" });
  assert.match(header, /response="6629fae49393a05397450978507c4ef1"/);
  assert.ok(verifyAuthorization(header, "GET", "Mufasa", "Circle Of Life"));
  assert.ok(!verifyAuthorization(header, "GET", "Mufasa", "mauvais"));
});

test("xml : analyse et génération", () => {
  const doc = parseXml('<?xml version="1.0"?><!-- c --><A xmlns="x"><b>1 &amp; 2</b><L><i>a</i><i>b</i></L><e/></A>');
  assert.equal(xmlGet(doc, "A.b"), "1 & 2");
  assert.deepEqual((doc.A as any).L.i, ["a", "b"]);
  assert.equal(xmlGet(doc, "A.e"), "");
  assert.equal(xmlGet(parseXml(buildXml("RemoteControlDoor", { cmd: "open" })), "RemoteControlDoor.cmd"), "open");
});

test("multipart : aller-retour binaire et variante sans guillemets", () => {
  const img = Buffer.from([0xff, 0xd8, 0x0d, 0x0a, 0x2d, 0x2d, 0x00, 0xff, 0xd9]);
  const mp = buildMultipart([{ name: "FaceDataRecord", contentType: "application/json", data: '{"FPID":"7"}' }, { name: "img", filename: "f.jpg", contentType: "image/jpeg", data: img }]);
  const parts = parseMultipart(mp.body, boundaryOf(mp.contentType)!);
  assert.equal(parts.length, 2);
  assert.equal(parts[0].data.toString(), '{"FPID":"7"}');
  assert.deepEqual(parts[1].data, img);
  const hik = Buffer.from('--MIME_boundary\r\nContent-Disposition: form-data; name=AccessControllerEvent\r\nContent-Type: application/json\r\n\r\n{"a":1}\r\n--MIME_boundary\r\nContent-Disposition: form-data; name=Picture; filename=Picture.jpg\r\nContent-Type: image/jpeg\r\n\r\nJPG\r\n--MIME_boundary--\r\n');
  const p2 = parseMultipart(hik, "MIME_boundary");
  assert.equal(p2[0].name, "AccessControllerEvent");
  assert.equal(p2[1].filename, "Picture.jpg");
  assert.equal(p2[1].data.toString(), "JPG");
});

test("événements : classification depuis le catalogue constructeur", () => {
  assert.equal(classify(5, 0x26).category, "access_granted");   // Fingerprint Matched
  assert.equal(classify(5, 0x4b).category, "access_granted");   // Face Authentication Completed
  assert.equal(classify(5, 0x09).category, "access_denied");    // Card No. Not Exist
  assert.equal(classify(5, 0x27).category, "access_denied");    // Fingerprint Mismatched
  assert.equal(classify(5, 0x15).category, "door");
  assert.deepEqual(classify(5, 0x1b), { category: "door", severity: "critical", raisesAlarm: true });
  assert.equal(classify(1, 0x40a).raisesAlarm, true);            // Duress Alarm
  assert.equal(classify(1, 0x407).raisesAlarm, false);           // Card Reader Tampering Restored
  assert.equal(classify(3, 0x400).category, "operation");
  assert.equal(eventLabel(5, 0x26), "Empreinte reconnue");
  assert.equal(eventLabel(2, 0x408), "Flash Reading and Writing Exception");
});

test("événements : notification JSON, XML et battement de cœur", () => {
  const j = parseNotification(JSON.stringify({ dateTime: "2026-03-02T08:01:02+01:00", eventType: "AccessControllerEvent", AccessControllerEvent: { majorEventType: 5, subEventType: 38, employeeNoString: "1001", name: "Awa", doorNo: 1, serialNo: 42, currentVerifyMode: "fp" } }));
  assert.equal(j.kind, "event");
  if (j.kind === "event") {
    assert.equal(j.event.occurredAt.toISOString(), "2026-03-02T07:01:02.000Z");
    assert.equal(j.event.employeeNo, "1001");
    assert.equal(j.event.serialNo, 42);
  }
  const x = parseNotification('<EventNotificationAlert><dateTime>2026-03-02T08:01:02Z</dateTime><eventType>AccessControllerEvent</eventType><AccessControllerEvent><majorEventType>5</majorEventType><subEventType>1</subEventType><cardNo>123</cardNo></AccessControllerEvent></EventNotificationAlert>');
  assert.equal(x.kind === "event" && x.event.cardNo, "123");
  assert.equal(parseNotification('{"eventType":"heartBeat","dateTime":"2026-03-02T08:01:02Z"}').kind, "heartbeat");
  assert.equal(parseNotification('{"eventType":"VMD"}').kind, "ignored");
});

test("client : mauvais mot de passe et erreur ISAPI", async () => {
  await assert.rejects(new IsapiClient({ ...target, password: "x" }).request("GET", "/ISAPI/System/deviceInfo"), /mot de passe/);
  await assert.rejects(new IsapiClient(target).request("GET", "/ISAPI/Inconnu"), (e: unknown) => e instanceof IsapiError && e.subStatusCode === "notSupport");
});

test("exécuteur : cycle complet sur un terminal simulé", async () => {
  const probe: any = await executeTask(target, "probe", {});
  assert.equal(probe.info.model, "DS-K1T804AMF");
  assert.equal(probe.doorCount, 2);
  assert.equal(probe.capabilities.isSupportCaptureFingerPrint, true);

  await executeTask(target, "sync_schedule", { templateNo: 2, name: "Bureau", week: { mon: [["08:00", "18:00"]] } });
  assert.equal((sim.schedules.get(2) as any).WeekPlanCfg.length, 56);

  const user = { employeeNo: "1001", name: "Awa Koné", userType: "normal" as const, beginTime: "2026-01-01T00:00:00", endTime: "2030-01-01T00:00:00", doors: [{ doorNo: 1, templates: [1] }, { doorNo: 2, templates: [2] }] };
  const fp: any = await executeTask(target, "capture_fingerprint", { fingerNo: 1 });
  assert.ok(fp.template.length > 100);
  await executeTask(target, "sync_person", { personId: "p", hash: "h", user, cards: ["111", "222"], fingerprints: [{ fingerNo: 1, template: fp.template }], faceBase64: Buffer.from("fakejpeg").toString("base64") });
  assert.equal(sim.users.get("1001")?.doorRight, "1,2");
  assert.deepEqual((sim.users.get("1001") as any).RightPlan[1], { doorNo: 2, planTemplateNo: "2" });
  assert.deepEqual([...sim.cards.keys()], ["111", "222"]);
  assert.equal(sim.fingerprints.get("1001")?.get(1), fp.template);
  assert.equal(sim.faces.get("1001"), 8);

  // Deuxième passage : une carte retirée, visage et empreinte supprimés
  await executeTask(target, "sync_person", { personId: "p", hash: "h2", user, cards: ["222"], fingerprints: [], faceBase64: null });
  assert.deepEqual([...sim.cards.keys()], ["222"]);
  assert.equal(sim.fingerprints.get("1001")?.size, 0);
  assert.equal(sim.faces.has("1001"), false);

  for (let i = 0; i < 65; i++) sim.users.set(`u${i}`, { employeeNo: `u${i}`, name: `U ${i}` });
  const pulled: any = await executeTask(target, "pull_persons", {});
  assert.equal(pulled.persons.length, 66);                       // pagination par 30
  assert.deepEqual(pulled.persons.find((p: any) => p.employeeNo === "1001").cards, ["222"]);

  await executeTask(target, "configure_listener", { host: "127.0.0.1", port: PORT + 1, https: false, path: "/api/ingest/tok" });
  assert.equal(sim.listener?.url, `http://127.0.0.1:${PORT + 1}/api/ingest/tok`);
  await executeTask(target, "door_control", { doorNo: 1, cmd: "open" });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(received.length, 2);
  const parsed = parseNotification(JSON.stringify(received[0]));
  assert.ok(parsed.kind === "event" && parsed.event.major === 3 && parsed.event.minor === 0x400);

  const history: any = await executeTask(target, "pull_events", { startTime: "2000-01-01T00:00:00+00:00", endTime: "2100-01-01T00:00:00+00:00" });
  assert.equal(history.events.length, 2);

  await executeTask(target, "delete_person", { employeeNo: "1001" });
  assert.equal(sim.users.has("1001"), false);
  assert.equal(sim.cards.size, 0);
});
