// Opérations métier ISAPI pour terminaux de contrôle d'accès (séries Value / MinMoe) :
// personnes, cartes, empreintes, visages, plannings d'accès, portes, événements, écoute HTTP.
import { IsapiClient, IsapiError } from "./client.ts";
import { buildXml, xmlGet, type XmlNode } from "./xml.ts";
import { buildMultipart } from "./multipart.ts";

const PAGE = 30;
const J = "format=json";

export type DeviceInfo = { name?: string; model?: string; serialNo?: string; mac?: string; firmware?: string; deviceType?: string };

export async function getDeviceInfo(c: IsapiClient): Promise<DeviceInfo> {
  const doc = await c.xml("GET", "/ISAPI/System/deviceInfo");
  const g = (k: string) => xmlGet(doc, `DeviceInfo.${k}`);
  return {
    name: g("deviceName"), model: g("model"), serialNo: g("serialNumber"), mac: g("macAddress"),
    firmware: [g("firmwareVersion"), g("firmwareReleasedDate")].filter(Boolean).join(" "), deviceType: g("deviceType"),
  };
}

export type AcsCapabilities = Record<string, boolean>;

/** GET /ISAPI/AccessControl/capabilities : drapeaux isSupportXxx utilisés pour adapter les fonctions proposées. */
export async function getCapabilities(c: IsapiClient): Promise<AcsCapabilities> {
  const caps: AcsCapabilities = {};
  try {
    const doc = await c.xml("GET", "/ISAPI/AccessControl/capabilities");
    const root = (doc.AccessControl ?? {}) as Record<string, XmlNode>;
    if (typeof root === "object") {
      for (const [k, v] of Object.entries(root)) if (k.startsWith("isSupport") && typeof v === "string") caps[k] = v === "true";
    }
  } catch (e) {
    if (!(e instanceof IsapiError)) throw e;
  }
  return caps;
}

export type WorkStatus = {
  doorLockStatus?: number[]; doorStatus?: number[]; magneticStatus?: number[];
  powerSupplyStatus?: string; cardReaderOnlineStatus?: number[]; cardNum?: number;
};

export async function getWorkStatus(c: IsapiClient): Promise<WorkStatus> {
  const j = await c.json("GET", `/ISAPI/AccessControl/AcsWorkStatus?${J}`);
  return (j.AcsWorkStatus ?? {}) as WorkStatus;
}

// ─────────────── Personnes ───────────────

export type DoorRight = { doorNo: number; templates: number[] };

export type UserSpec = {
  employeeNo: string;
  name: string;
  userType: "normal" | "visitor" | "blackList";
  gender?: "male" | "female";
  beginTime: string;   // heure locale de l'appareil, AAAA-MM-JJTHH:MM:SS
  endTime: string;
  doors: DoorRight[];
  pin?: string;
  admin?: boolean;
};

function userBody(u: UserSpec) {
  const info: Record<string, unknown> = {
    employeeNo: u.employeeNo,
    name: u.name.slice(0, 32),
    userType: u.userType,
    Valid: { enable: true, beginTime: u.beginTime, endTime: u.endTime, timeType: "local" },
    doorRight: u.doors.map((d) => d.doorNo).join(","),
    RightPlan: u.doors.map((d) => ({ doorNo: d.doorNo, planTemplateNo: d.templates.slice(0, 4).join(",") })),
    localUIRight: !!u.admin,
  };
  if (u.gender) info.gender = u.gender;
  if (u.pin) info.password = u.pin;
  return { UserInfo: info };
}

/** Applique une personne (création ou mise à jour). SetUp si disponible, sinon Record puis Modify. */
export async function upsertUser(c: IsapiClient, u: UserSpec): Promise<void> {
  const body = userBody(u);
  try {
    await c.json("PUT", `/ISAPI/AccessControl/UserInfo/SetUp?${J}`, { json: body });
    return;
  } catch (e) {
    if (!(e instanceof IsapiError) || e.httpStatus === 401) throw e;
  }
  try {
    await c.json("POST", `/ISAPI/AccessControl/UserInfo/Record?${J}`, { json: body });
  } catch (e) {
    if (!(e instanceof IsapiError) || e.httpStatus === 401) throw e;
    await c.json("PUT", `/ISAPI/AccessControl/UserInfo/Modify?${J}`, { json: body });
  }
}

/** Supprime personnes + identifiants liés. La suppression est asynchrone côté appareil : on suit DeleteProcess. */
export async function deleteUsers(c: IsapiClient, employeeNos: string[]): Promise<void> {
  for (let i = 0; i < employeeNos.length; i += 50) {
    await c.json("PUT", `/ISAPI/AccessControl/UserInfoDetail/Delete?${J}`, {
      json: { UserInfoDetail: { mode: "byEmployeeNo", EmployeeNoList: employeeNos.slice(i, i + 50).map((employeeNo) => ({ employeeNo })) } },
    });
    for (let n = 0; n < 40; n++) {
      let status = "success";
      try {
        const p = await c.json("GET", `/ISAPI/AccessControl/UserInfoDetail/DeleteProcess?${J}`);
        status = p?.UserInfoDetailDeleteProcess?.status ?? "success";
      } catch (e) {
        if (!(e instanceof IsapiError)) throw e;
      }
      if (status === "failed") throw new IsapiError("L'appareil a signalé un échec de suppression", 200);
      if (status !== "processing") break;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}

export type DeviceUser = {
  employeeNo: string; name: string; userType?: string; gender?: string;
  beginTime?: string; endTime?: string; cards: string[]; numOfFP?: number; numOfFace?: number;
};

async function searchAll<T>(c: IsapiClient, path: string, condKey: string, resultKey: string, listKey: string, extra: Record<string, unknown> = {}, max = 20000): Promise<T[]> {
  const out: T[] = [];
  const searchID = `acx${Date.now()}`;
  for (;;) {
    const j = await c.json("POST", path, { json: { [condKey]: { searchID, searchResultPosition: out.length, maxResults: PAGE, ...extra } } });
    const r = j?.[resultKey] ?? {};
    const list: T[] = r[listKey] ?? [];
    out.push(...list);
    if (r.responseStatusStrg !== "MORE" || list.length === 0 || out.length >= max) break;
  }
  return out;
}

export async function listUsers(c: IsapiClient): Promise<DeviceUser[]> {
  const users = await searchAll<any>(c, `/ISAPI/AccessControl/UserInfo/Search?${J}`, "UserInfoSearchCond", "UserInfoSearch", "UserInfo");
  let cards: any[] = [];
  try {
    cards = await searchAll<any>(c, `/ISAPI/AccessControl/CardInfo/Search?${J}`, "CardInfoSearchCond", "CardInfoSearch", "CardInfo");
  } catch (e) {
    if (!(e instanceof IsapiError)) throw e;
  }
  const byEmp = new Map<string, string[]>();
  for (const k of cards) {
    const list = byEmp.get(String(k.employeeNo)) ?? [];
    list.push(String(k.cardNo));
    byEmp.set(String(k.employeeNo), list);
  }
  return users.map((u) => ({
    employeeNo: String(u.employeeNo), name: String(u.name ?? ""), userType: u.userType, gender: u.gender,
    beginTime: u.Valid?.beginTime, endTime: u.Valid?.endTime, numOfFP: u.numOfFP, numOfFace: u.numOfFace,
    cards: byEmp.get(String(u.employeeNo)) ?? [],
  }));
}

// ─────────────── Cartes ───────────────

export async function syncCards(c: IsapiClient, employeeNo: string, desired: string[]): Promise<void> {
  let existing: string[] = [];
  try {
    const found = await searchAll<any>(c, `/ISAPI/AccessControl/CardInfo/Search?${J}`, "CardInfoSearchCond", "CardInfoSearch", "CardInfo", { EmployeeNoList: [{ employeeNo }] }, 200);
    existing = found.map((k) => String(k.cardNo));
  } catch (e) {
    if (!(e instanceof IsapiError) || e.httpStatus === 401) throw e;
  }
  const toDelete = existing.filter((k) => !desired.includes(k));
  if (toDelete.length) {
    await c.json("PUT", `/ISAPI/AccessControl/CardInfo/Delete?${J}`, { json: { CardInfoDelCond: { CardNoList: toDelete.map((cardNo) => ({ cardNo })) } } });
  }
  for (const cardNo of desired) {
    const body = { CardInfo: { employeeNo, cardNo, cardType: "normalCard" } };
    try {
      await c.json("PUT", `/ISAPI/AccessControl/CardInfo/SetUp?${J}`, { json: body });
    } catch (e) {
      if (!(e instanceof IsapiError) || e.httpStatus === 401) throw e;
      if (!existing.includes(cardNo)) await c.json("POST", `/ISAPI/AccessControl/CardInfo/Record?${J}`, { json: body });
    }
  }
}

/** Lecture d'une carte présentée sur le lecteur du terminal (enrôlement). */
export async function captureCard(c: IsapiClient): Promise<{ cardNo: string; cardType?: string }> {
  const j = await c.json("GET", `/ISAPI/AccessControl/CaptureCardInfo?${J}`, { timeoutMs: 45_000 });
  if (!j?.CardInfo?.cardNo) throw new IsapiError("Aucune carte lue", 200);
  return { cardNo: String(j.CardInfo.cardNo), cardType: j.CardInfo.cardType };
}

// ─────────────── Empreintes ───────────────

export type FingerSpec = { fingerNo: number; template: string };

export async function syncFingerprints(c: IsapiClient, employeeNo: string, fingers: FingerSpec[]): Promise<void> {
  // Retire d'abord les doigts qui ne sont plus souhaités (sans erreur si absents de l'appareil)
  const keep = fingers.map((f) => f.fingerNo);
  const drop = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].filter((n) => !keep.includes(n));
  try {
    await c.json("PUT", `/ISAPI/AccessControl/FingerPrint/Delete?${J}`, {
      json: { FingerPrintDelete: { mode: "byEmployeeNo", EmployeeNoDetail: { employeeNo, fingerPrintID: drop } } },
    });
  } catch (e) {
    if (!(e instanceof IsapiError) || e.httpStatus === 401) throw e;
  }
  for (const f of fingers) {
    const cfg = { employeeNo, enableCardReader: [1], fingerPrintID: f.fingerNo, fingerType: "normalFP", fingerData: f.template };
    try {
      await c.json("POST", `/ISAPI/AccessControl/FingerPrint/SetUp?${J}`, { json: { FingerPrintCfg: cfg } });
    } catch (e) {
      if (!(e instanceof IsapiError) || e.httpStatus === 401) throw e;
      // Anciens micrologiciels : ajout asynchrone FingerPrintDownload + suivi FingerPrintProgress
      await c.json("POST", `/ISAPI/AccessControl/FingerPrintDownload?${J}`, { json: { FingerPrintCfg: cfg } });
      for (let n = 0; n < 20; n++) {
        const p = await c.json("GET", `/ISAPI/AccessControl/FingerPrintProgress?${J}`);
        if (p?.FingerPrintStatus?.totalStatus === 1 || p?.FingerPrintStatus?.totalStatus === undefined) break;
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }
}

/** Capture d'une empreinte sur le capteur du terminal : bloque jusqu'à la pose du doigt. */
export async function captureFingerprint(c: IsapiClient, fingerNo: number): Promise<{ fingerNo: number; template: string; quality: number }> {
  const doc = await c.xml("POST", "/ISAPI/AccessControl/CaptureFingerPrint", {
    xml: buildXml("CaptureFingerPrintCond", { fingerNo }), timeoutMs: 60_000,
  });
  const template = xmlGet(doc, "CaptureFingerPrint.fingerData");
  if (!template) throw new IsapiError("Aucune empreinte capturée", 200);
  return { fingerNo, template, quality: Number(xmlGet(doc, "CaptureFingerPrint.fingerPrintQuality") ?? 0) };
}

// ─────────────── Visages ───────────────

export async function setFace(c: IsapiClient, employeeNo: string, image: Buffer): Promise<void> {
  const record = JSON.stringify({ faceLibType: "blackFD", FDID: "1", FPID: employeeNo });
  const mp = () => buildMultipart([
    { name: "FaceDataRecord", contentType: "application/json", data: record },
    { name: "img", filename: "face.jpg", contentType: "image/jpeg", data: image },
  ]);
  try {
    const m = mp();
    await c.request("PUT", `/ISAPI/Intelligent/FDLib/FDSetUp?${J}`, { body: m.body, contentType: m.contentType, timeoutMs: 30_000 });
  } catch (e) {
    if (!(e instanceof IsapiError) || e.httpStatus === 401) throw e;
    const m = mp();
    await c.request("POST", `/ISAPI/Intelligent/FDLib/FaceDataRecord?${J}`, { body: m.body, contentType: m.contentType, timeoutMs: 30_000 });
  }
}

export async function deleteFace(c: IsapiClient, employeeNo: string): Promise<void> {
  try {
    await c.json("PUT", `/ISAPI/Intelligent/FDLib/FDSearch/Delete?${J}&FDID=1&faceLibType=blackFD`, { json: { FPID: [{ value: employeeNo }] } });
  } catch (e) {
    if (!(e instanceof IsapiError) || e.httpStatus === 401) throw e;
  }
}

// ─────────────── Plannings d'accès ───────────────

export type WeekSchedule = Partial<Record<"mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun", [string, string][]>>;
const WEEK: [keyof WeekSchedule, string][] = [
  ["mon", "Monday"], ["tue", "Tuesday"], ["wed", "Wednesday"], ["thu", "Thursday"], ["fri", "Friday"], ["sat", "Saturday"], ["sun", "Sunday"],
];

/** Écrit le planning hebdomadaire n° templateNo puis le modèle (UserRightPlanTemplate) qui le référence. */
export async function setSchedule(c: IsapiClient, templateNo: number, name: string, week: WeekSchedule): Promise<void> {
  const WeekPlanCfg: unknown[] = [];
  for (const [key, label] of WEEK) {
    const segs = (week[key] ?? []).slice(0, 8);
    for (let i = 0; i < 8; i++) {
      const seg = segs[i];
      WeekPlanCfg.push({
        week: label, id: i + 1, enable: !!seg,
        TimeSegment: { beginTime: `${seg?.[0] ?? "00:00"}:00`, endTime: `${seg?.[1] ?? "00:00"}:00` },
      });
    }
  }
  await c.json("PUT", `/ISAPI/AccessControl/UserRightWeekPlanCfg/${templateNo}?${J}`, { json: { UserRightWeekPlanCfg: { enable: true, WeekPlanCfg } } });
  await c.json("PUT", `/ISAPI/AccessControl/UserRightPlanTemplate/${templateNo}?${J}`, {
    json: { UserRightPlanTemplate: { enable: true, templateName: name.slice(0, 32), weekPlanNo: templateNo, holidayGroupNo: "" } },
  });
}

// ─────────────── Portes ───────────────

export type DoorCommand = "open" | "close" | "alwaysOpen" | "alwaysClose";

export async function controlDoor(c: IsapiClient, doorNo: number, cmd: DoorCommand): Promise<void> {
  await c.request("PUT", `/ISAPI/AccessControl/RemoteControl/door/${doorNo}`, { xml: buildXml("RemoteControlDoor", { cmd }) });
}

// ─────────────── Événements ───────────────

/** Recherche d'historique (rattrapage après coupure réseau). major=0/minor=0 : tous les types. */
export async function searchEvents(c: IsapiClient, startTime: string, endTime: string, max = 3000): Promise<any[]> {
  return searchAll<any>(c, `/ISAPI/AccessControl/AcsEvent?${J}`, "AcsEventCond", "AcsEvent", "InfoList", { major: 0, minor: 0, startTime, endTime, picEnable: false }, max);
}

export type ListenerSpec = { host: string; port: number; https: boolean; path: string };

/** Configure l'hôte d'écoute n° 1 : l'appareil pousse ensuite ses événements vers le cloud (traverse le NAT). */
export async function configureListener(c: IsapiClient, l: ListenerSpec): Promise<void> {
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(l.host);
  const xml = buildXml("HttpHostNotification", {
    id: 1,
    url: l.path,
    protocolType: l.https ? "HTTPS" : "HTTP",
    parameterFormatType: "JSON",
    addressingFormatType: isIp ? "ipaddress" : "hostname",
    hostName: isIp ? undefined : l.host,
    ipAddress: isIp ? l.host : undefined,
    portNo: l.port,
    httpAuthenticationMethod: "none",
  });
  await c.request("PUT", "/ISAPI/Event/notification/httpHosts/1", { xml });
}

// ─────────────── Système ───────────────

/** Règle l'horloge en mode manuel. offsetMin = décalage du fuseau par rapport à UTC (ex. +60 pour UTC+1). */
export async function setTime(c: IsapiClient, localTime: string, offsetMin: number): Promise<void> {
  const sign = offsetMin >= 0 ? "-" : "+"; // notation POSIX : signe inversé
  const a = Math.abs(offsetMin);
  const tz = `CST${sign}${Math.floor(a / 60)}:${String(a % 60).padStart(2, "0")}:00`;
  await c.request("PUT", "/ISAPI/System/time", { xml: buildXml("Time", { timeMode: "manual", localTime, timeZone: tz }) });
}

export async function reboot(c: IsapiClient): Promise<void> {
  await c.request("PUT", "/ISAPI/System/reboot");
}
