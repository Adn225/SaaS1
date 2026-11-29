// Simulateur de terminal de contrôle d'accès : serveur ISAPI (Digest) + envoi d'événements en mode écoute HTTP.
// Sert aux démonstrations et aux tests sans matériel :
//   node scripts/simulate-device.ts --port 8081 --password Demo12345 --auto 5
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { verifyAuthorization } from "../src/lib/isapi/digest.ts";
import { boundaryOf, parseMultipart } from "../src/lib/isapi/multipart.ts";
import { parseXml, xmlGet } from "../src/lib/isapi/xml.ts";

export type SimUser = { employeeNo: string; name: string; [k: string]: unknown };
export type SimOptions = { port: number; username?: string; password?: string; doors?: number; serialNo?: string; ingestUrl?: string };

export type Simulator = {
  server: Server;
  users: Map<string, SimUser>;
  cards: Map<string, string>;                    // n° carte → matricule
  fingerprints: Map<string, Map<number, string>>;
  faces: Map<string, number>;                    // matricule → taille de la photo
  schedules: Map<number, unknown>;
  events: any[];
  listener: { url: string } | null;
  requests: string[];
  emit: (fields: Record<string, unknown>) => Promise<void>;
  close: () => Promise<void>;
};

const XML_OK = '<?xml version="1.0" encoding="UTF-8"?><ResponseStatus version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema"><requestURL></requestURL><statusCode>1</statusCode><statusString>OK</statusString><subStatusCode>ok</subStatusCode></ResponseStatus>';
const JSON_OK = { statusCode: 1, statusString: "OK", subStatusCode: "ok" };

function localIso(d: Date): string {
  const off = -d.getTimezoneOffset();
  const p = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, "0");
  const local = new Date(d.getTime() + off * 60_000).toISOString().slice(0, 19);
  return `${local}${off >= 0 ? "+" : "-"}${p(off / 60)}:${p(off % 60)}`;
}

export async function createSimulator(opts: SimOptions): Promise<Simulator> {
  const username = opts.username ?? "admin";
  const password = opts.password ?? "Demo12345";
  const doors = opts.doors ?? 1;
  const serialNo = opts.serialNo ?? `DS-K1T804AMF20240101V030200ENSIM${opts.port}`;
  const nonce = randomBytes(16).toString("hex");
  let serial = 0;

  const sim: Simulator = {
    server: null as unknown as Server,
    users: new Map(), cards: new Map(), fingerprints: new Map(), faces: new Map(), schedules: new Map(),
    events: [], requests: [],
    listener: opts.ingestUrl ? { url: opts.ingestUrl } : null,
    async emit(fields) {
      const now = new Date();
      const info = { majorEventType: 5, subEventType: 1, serialNo: ++serial, deviceName: "Simulateur", ...fields };
      sim.events.push({ ...info, major: info.majorEventType, minor: info.subEventType, time: localIso(now) });
      if (sim.events.length > 5000) sim.events.shift();
      if (!sim.listener) return;
      const body = JSON.stringify({
        ipAddress: "127.0.0.1", portNo: opts.port, protocol: "HTTP", macAddress: "44:19:b6:00:00:01", channelID: 1,
        dateTime: localIso(now), activePostCount: 1, eventType: "AccessControllerEvent", eventState: "active",
        eventDescription: "Access Controller Event", AccessControllerEvent: info,
      });
      try {
        await fetch(sim.listener.url, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(5000) });
      } catch { /* l'appareil réel réessaie plus tard (ANR) ; le simulateur conserve l'événement pour la recherche */ }
    },
    close: () => new Promise((resolve) => sim.server.close(() => resolve())),
  };

  const page = <T>(list: T[], cond: any) => {
    const pos = Number(cond?.searchResultPosition ?? 0);
    const max = Math.min(Number(cond?.maxResults ?? 30), 30);
    const slice = list.slice(pos, pos + max);
    return {
      searchID: cond?.searchID ?? "", numOfMatches: slice.length, totalMatches: list.length,
      responseStatusStrg: slice.length === 0 ? "NO MATCH" : pos + slice.length < list.length ? "MORE" : "OK", slice,
    };
  };

  async function handle(req: IncomingMessage, res: ServerResponse, body: Buffer): Promise<void> {
    const url = new URL(req.url ?? "/", "http://sim");
    const path = url.pathname;
    const method = req.method ?? "GET";
    const sendJson = (o: unknown, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
    const sendXml = (x: string, status = 200) => { res.writeHead(status, { "Content-Type": "application/xml" }); res.end(x); };
    const json = () => { try { return JSON.parse(body.toString("utf8") || "{}"); } catch { return {}; } };

    if (!verifyAuthorization(req.headers.authorization, method, username, password)) {
      res.writeHead(401, { "WWW-Authenticate": `Digest qop="auth", realm="DS-SIM", nonce="${nonce}", opaque="sim"` });
      res.end();
      return;
    }
    sim.requests.push(`${method} ${path}`);

    if (path === "/ISAPI/System/deviceInfo") {
      return sendXml(`<?xml version="1.0" encoding="UTF-8"?><DeviceInfo version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema"><deviceName>Access Controller</deviceName><deviceID>sim</deviceID><model>DS-K1T804AMF</model><serialNumber>${serialNo}</serialNumber><macAddress>44:19:b6:00:00:01</macAddress><firmwareVersion>V3.2.0</firmwareVersion><firmwareReleasedDate>build 240101</firmwareReleasedDate><deviceType>ACS</deviceType></DeviceInfo>`);
    }
    if (path === "/ISAPI/AccessControl/capabilities") {
      return sendXml(`<?xml version="1.0" encoding="UTF-8"?><AccessControl version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema"><isSupportUserInfo>true</isSupportUserInfo><isSupportCardInfo>true</isSupportCardInfo><isSupportFingerPrintCfg>true</isSupportFingerPrintCfg><isSupportCaptureFingerPrint>true</isSupportCaptureFingerPrint><isSupportCaptureCardInfo>true</isSupportCaptureCardInfo><isSupportRemoteControlDoor>true</isSupportRemoteControlDoor><isSupportUserInfoDetailDelete>true</isSupportUserInfoDetailDelete><isSupportFDLib>true</isSupportFDLib><isSupportAcsEvent>true</isSupportAcsEvent></AccessControl>`);
    }
    if (path === "/ISAPI/AccessControl/AcsWorkStatus") {
      const arr = (v: number) => Array.from({ length: doors }, () => v);
      return sendJson({ AcsWorkStatus: { doorLockStatus: arr(0), doorStatus: arr(4), magneticStatus: arr(0), powerSupplyStatus: "ACPowerSupply", cardReaderOnlineStatus: [1], cardNum: sim.cards.size } });
    }
    // Personnes
    if (/\/UserInfo\/(SetUp|Record|Modify)$/.test(path)) {
      const u = json().UserInfo;
      if (!u?.employeeNo) return sendJson({ statusCode: 6, statusString: "Invalid Content", subStatusCode: "badParameters", errorMsg: "employeeNo" }, 400);
      const exists = sim.users.has(String(u.employeeNo));
      if (path.endsWith("Record") && exists) return sendJson({ statusCode: 6, statusString: "Invalid Content", subStatusCode: "employeeNoAlreadyExist" }, 400);
      if (path.endsWith("Modify") && !exists) return sendJson({ statusCode: 6, statusString: "Invalid Content", subStatusCode: "employeeNoNotExist" }, 400);
      sim.users.set(String(u.employeeNo), { ...u, employeeNo: String(u.employeeNo) });
      return sendJson(JSON_OK);
    }
    if (path.endsWith("/UserInfo/Count")) return sendJson({ UserInfoCount: { userNumber: sim.users.size } });
    if (path.endsWith("/UserInfo/Search")) {
      const cond = json().UserInfoSearchCond;
      const wanted: string[] | undefined = cond?.EmployeeNoList?.map((e: any) => String(e.employeeNo));
      const r = page([...sim.users.values()].filter((u) => !wanted || wanted.includes(u.employeeNo)), cond);
      return sendJson({ UserInfoSearch: { searchID: r.searchID, responseStatusStrg: r.responseStatusStrg, numOfMatches: r.numOfMatches, totalMatches: r.totalMatches, UserInfo: r.slice } });
    }
    if (path.endsWith("/UserInfoDetail/Delete")) {
      const d = json().UserInfoDetail;
      const list: string[] = d?.mode === "all" ? [...sim.users.keys()] : (d?.EmployeeNoList ?? []).map((e: any) => String(e.employeeNo));
      for (const no of list) {
        sim.users.delete(no); sim.fingerprints.delete(no); sim.faces.delete(no);
        for (const [card, owner] of sim.cards) if (owner === no) sim.cards.delete(card);
      }
      return sendJson(JSON_OK);
    }
    if (path.endsWith("/UserInfoDetail/DeleteProcess")) return sendJson({ UserInfoDetailDeleteProcess: { status: "success" } });
    // Cartes
    if (/\/CardInfo\/(SetUp|Record|Modify)$/.test(path)) {
      const k = json().CardInfo;
      if (!sim.users.has(String(k?.employeeNo))) return sendJson({ statusCode: 6, statusString: "Invalid Content", subStatusCode: "employeeNoNotExist" }, 400);
      sim.cards.set(String(k.cardNo), String(k.employeeNo));
      return sendJson(JSON_OK);
    }
    if (path.endsWith("/CardInfo/Search")) {
      const cond = json().CardInfoSearchCond;
      const wanted: string[] | undefined = cond?.EmployeeNoList?.map((e: any) => String(e.employeeNo));
      const all = [...sim.cards.entries()].filter(([, e]) => !wanted || wanted.includes(e)).map(([cardNo, employeeNo]) => ({ employeeNo, cardNo, cardType: "normalCard" }));
      const r = page(all, cond);
      return sendJson({ CardInfoSearch: { searchID: r.searchID, responseStatusStrg: r.responseStatusStrg, numOfMatches: r.numOfMatches, totalMatches: r.totalMatches, CardInfo: r.slice } });
    }
    if (path.endsWith("/CardInfo/Delete")) {
      for (const k of json().CardInfoDelCond?.CardNoList ?? []) sim.cards.delete(String(k.cardNo));
      return sendJson(JSON_OK);
    }
    if (path.endsWith("/CaptureCardInfo")) return sendJson({ CardInfo: { cardNo: String(1000000000 + Math.floor(Math.random() * 899999999)), cardType: "TypeA_M1" } });
    // Empreintes
    if (path.endsWith("/FingerPrint/SetUp")) {
      const f = json().FingerPrintCfg;
      if (!sim.users.has(String(f?.employeeNo))) return sendJson({ statusCode: 6, statusString: "Invalid Content", subStatusCode: "employeeNoNotExist" }, 400);
      if (!sim.fingerprints.has(String(f.employeeNo))) sim.fingerprints.set(String(f.employeeNo), new Map());
      sim.fingerprints.get(String(f.employeeNo))!.set(Number(f.fingerPrintID), String(f.fingerData));
      return sendJson({ FingerPrintStatus: { status: "success", StatusList: [{ id: 1, cardReaderRecvStatus: 1 }] } });
    }
    if (path.endsWith("/FingerPrint/Delete")) {
      const d = json().FingerPrintDelete?.EmployeeNoDetail;
      const set = sim.fingerprints.get(String(d?.employeeNo));
      for (const id of d?.fingerPrintID ?? []) set?.delete(Number(id));
      return sendJson(JSON_OK);
    }
    if (path.endsWith("/CaptureFingerPrint")) {
      const fingerNo = Number(xmlGet(parseXml(body.toString("utf8")), "CaptureFingerPrintCond.fingerNo") ?? 1);
      await new Promise((r) => setTimeout(r, 300));
      return sendXml(`<?xml version="1.0" encoding="UTF-8"?><CaptureFingerPrint version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema"><fingerData>${randomBytes(384).toString("base64")}</fingerData><fingerNo>${fingerNo}</fingerNo><fingerPrintQuality>${70 + Math.floor(Math.random() * 30)}</fingerPrintQuality></CaptureFingerPrint>`);
    }
    // Visages
    if (path.endsWith("/FDLib/FDSetUp") || path.endsWith("/FDLib/FaceDataRecord")) {
      const parts = parseMultipart(body, boundaryOf(req.headers["content-type"]) ?? "");
      const record = parts.find((p) => p.name === "FaceDataRecord");
      const img = parts.find((p) => p.contentType.startsWith("image/"));
      const fpid = record ? String(JSON.parse(record.data.toString("utf8")).FPID) : "";
      if (!fpid || !img) return sendJson({ statusCode: 6, statusString: "Invalid Content", subStatusCode: "badParameters" }, 400);
      sim.faces.set(fpid, img.data.length);
      return sendJson(JSON_OK);
    }
    if (path.endsWith("/FDLib/FDSearch/Delete")) {
      for (const f of json().FPID ?? []) sim.faces.delete(String(f.value));
      return sendJson(JSON_OK);
    }
    // Plannings
    const plan = /\/(UserRightWeekPlanCfg|UserRightPlanTemplate)\/(\d+)$/.exec(path);
    if (plan) {
      if (plan[1] === "UserRightWeekPlanCfg") sim.schedules.set(Number(plan[2]), json().UserRightWeekPlanCfg);
      return sendJson(JSON_OK);
    }
    // Portes
    const door = /\/RemoteControl\/door\/(\d+)$/.exec(path);
    if (door) {
      const cmd = xmlGet(parseXml(body.toString("utf8")), "RemoteControlDoor.cmd") ?? "open";
      const minor = { open: 0x400, close: 0x401, alwaysOpen: 0x402, alwaysClose: 0x403 }[cmd] ?? 0x400;
      void sim.emit({ majorEventType: 3, subEventType: minor, doorNo: Number(door[1]), netUser: username });
      if (cmd === "open") void sim.emit({ majorEventType: 5, subEventType: 0x15, doorNo: Number(door[1]) });
      return sendXml(XML_OK);
    }
    // Événements
    if (path.endsWith("/AccessControl/AcsEvent")) {
      const cond = json().AcsEventCond;
      const from = cond?.startTime ? Date.parse(cond.startTime) : 0;
      const to = cond?.endTime ? Date.parse(cond.endTime) : Infinity;
      const r = page(sim.events.filter((e) => { const t = Date.parse(e.time); return t >= from && t <= to; }), cond);
      return sendJson({ AcsEvent: { searchID: r.searchID, responseStatusStrg: r.responseStatusStrg, numOfMatches: r.numOfMatches, totalMatches: r.totalMatches, InfoList: r.slice } });
    }
    if (/\/Event\/notification\/httpHosts\/\d+$/.test(path) && method === "PUT") {
      const doc = parseXml(body.toString("utf8"));
      const g = (k: string) => xmlGet(doc, `HttpHostNotification.${k}`);
      const host = g("hostName") || g("ipAddress");
      sim.listener = { url: `${g("protocolType") === "HTTPS" ? "https" : "http"}://${host}:${g("portNo")}${g("url")}` };
      return sendXml(XML_OK);
    }
    if (path === "/ISAPI/System/time" || path === "/ISAPI/System/reboot") return sendXml(XML_OK);

    sendXml('<?xml version="1.0" encoding="UTF-8"?><ResponseStatus version="2.0"><statusCode>4</statusCode><statusString>Invalid Operation</statusString><subStatusCode>notSupport</subStatusCode></ResponseStatus>', 403);
  }

  sim.server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      handle(req, res, Buffer.concat(chunks)).catch((e) => { res.writeHead(500); res.end(String(e)); });
    });
  });
  await new Promise<void>((resolve) => sim.server.listen(opts.port, resolve));
  return sim;
}

// ─────────────── Ligne de commande ───────────────
if (process.argv[1]?.endsWith("simulate-device.ts")) {
  const arg = (name: string, def?: string) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : def;
  };
  const port = Number(arg("port", "8081"));
  const auto = Number(arg("auto", "0"));
  const sim = await createSimulator({ port, username: arg("user", "admin"), password: arg("password", "Demo12345"), doors: Number(arg("doors", "1")), ingestUrl: arg("ingest") });
  console.log(`Terminal simulé sur http://127.0.0.1:${port} (identifiant ${arg("user", "admin")} / ${arg("password", "Demo12345")})`);
  if (auto > 0) {
    console.log(`Événements automatiques toutes les ${auto} s pour les personnes synchronisées.`);
    setInterval(() => {
      const users = [...sim.users.values()];
      if (users.length === 0 || Math.random() < 0.1) {
        void sim.emit({ subEventType: 0x09, cardNo: String(Math.floor(Math.random() * 1e9)), doorNo: 1, cardReaderNo: 1, currentVerifyMode: "cardOrFaceOrFp" });
        return;
      }
      const u = users[Math.floor(Math.random() * users.length)];
      const minor = [0x26, 0x26, 0x4b, 0x01][Math.floor(Math.random() * 4)];
      void sim.emit({ subEventType: minor, employeeNoString: u.employeeNo, name: u.name, doorNo: 1, cardReaderNo: 1, currentVerifyMode: "cardOrFaceOrFp", attendanceStatus: "undefined" });
    }, auto * 1000);
  }
}
