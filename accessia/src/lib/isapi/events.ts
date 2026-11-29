// Normalisation et classification des événements de contrôle d'accès (EventNotificationAlert / AcsEvent).
import { EVENT_CODES } from "./event-codes.ts";
import { parseXml, type XmlNode } from "./xml.ts";

export type Category = "access_granted" | "access_denied" | "door" | "alarm" | "exception" | "operation" | "other";
export type Severity = "info" | "warning" | "critical";

export const CATEGORY_LABELS: Record<Category, string> = {
  access_granted: "Accès autorisé",
  access_denied: "Accès refusé",
  door: "Porte",
  alarm: "Alarme",
  exception: "Anomalie",
  operation: "Opération",
  other: "Autre",
};

// Libellés français des codes les plus fréquents (clé "majeur:mineur"). Les autres gardent le libellé constructeur.
const FR: Record<string, string> = {
  "5:1": "Badge valide", "5:2": "Badge + code valides", "5:3": "Badge + code refusés", "5:6": "Aucune autorisation",
  "5:7": "Hors plage horaire autorisée", "5:8": "Badge expiré", "5:9": "Badge inconnu", "5:21": "Porte déverrouillée",
  "5:22": "Porte verrouillée", "5:23": "Bouton de sortie pressé", "5:24": "Bouton de sortie relâché",
  "5:25": "Porte ouverte (contact)", "5:26": "Porte fermée (contact)", "5:27": "Ouverture anormale de porte",
  "5:28": "Porte restée ouverte trop longtemps", "5:38": "Empreinte reconnue", "5:39": "Empreinte non reconnue",
  "5:40": "Badge + empreinte valides", "5:75": "Visage reconnu", "5:76": "Visage non reconnu",
  "5:101": "Matricule + code valides", "5:151": "Code incorrect", "5:153": "Authentification combinée réussie",
  "1:1029": "Sabotage du lecteur", "1:1030": "Sabotage du lecteur rétabli", "1:1034": "Alarme sous contrainte",
  "1:1036": "Trop d'échecs d'authentification", "1:1028": "Sabotage de zone", "1:1032": "Entrée d'alarme déclenchée",
  "1:1033": "Entrée d'alarme rétablie", "2:39": "Réseau déconnecté", "2:1024": "Mise sous tension",
  "2:1031": "Réseau rétabli", "3:1024": "Porte ouverte à distance", "3:1025": "Porte fermée à distance",
  "3:1026": "Maintien ouvert à distance", "3:1027": "Maintien fermé à distance", "3:1028": "Mise à l'heure à distance",
  "3:80": "Connexion locale", "3:112": "Connexion à distance",
};

export function eventLabel(major: number, minor: number): string {
  return FR[`${major}:${minor}`] ?? EVENT_CODES[major]?.[minor] ?? `Événement ${major}/0x${minor.toString(16)}`;
}

const GRANTED = /(authentication completed|fingerprint matched|authenticated|verified|authentication passed|passed$)/i;
const DENIED = /(fail|mismatch|no permission|not exist|expired|invalid|timed out|blocklist|anti-passing|not closed|unauthori|denied|stranger)/i;
const DOOR = /(door|exit button|lock|button|interlock)/i;
const RESTORED = /(restor|stops?$|resumed|recover|online|connected|power on|normal$|ended$|completed$)/i;

export function classify(major: number, minor: number): { category: Category; severity: Severity; raisesAlarm: boolean } {
  const label = EVENT_CODES[major]?.[minor] ?? "";
  if (major === 1) {
    const restored = RESTORED.test(label);
    const soft = /quality|pos |printer/i.test(label);
    const severity: Severity = restored ? "info" : soft ? "warning" : "critical";
    return { category: "alarm", severity, raisesAlarm: severity === "critical" };
  }
  if (major === 2) return { category: "exception", severity: RESTORED.test(label) && !/disconnect|offline|exception/i.test(label) ? "info" : "warning", raisesAlarm: false };
  if (major === 3) return { category: "operation", severity: "info", raisesAlarm: false };
  if (major === 5) {
    if (minor === 0x1b) return { category: "door", severity: "critical", raisesAlarm: true };  // ouverture anormale
    if (minor === 0x1c) return { category: "door", severity: "warning", raisesAlarm: true };   // porte restée ouverte
    if (DENIED.test(label)) return { category: "access_denied", severity: "warning", raisesAlarm: false };
    if (GRANTED.test(label)) return { category: "access_granted", severity: "info", raisesAlarm: false };
    if (DOOR.test(label)) return { category: "door", severity: "info", raisesAlarm: false };
  }
  return { category: "other", severity: "info", raisesAlarm: false };
}

export type NormalizedEvent = {
  occurredAt: Date;
  major: number;
  minor: number;
  employeeNo?: string;
  personName?: string;
  cardNo?: string;
  doorNo?: number;
  readerNo?: number;
  verifyMode?: string;
  attendanceStatus?: string;
  serialNo?: number;
  temperature?: number;
  mask?: string;
  raw: Record<string, unknown>;
};

const num = (v: unknown): number | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};
const str = (v: unknown): string | undefined => (v === undefined || v === null || v === "" ? undefined : String(v));

/** Champs communs à AccessControllerEvent (push) et aux entrées InfoList (recherche AcsEvent). */
function fromFields(e: Record<string, any>, when: unknown): NormalizedEvent | null {
  const major = num(e.majorEventType ?? e.major);
  const minor = num(e.subEventType ?? e.minor);
  const at = new Date(String(when ?? ""));
  if (major === undefined || minor === undefined || Number.isNaN(at.getTime())) return null;
  const { picture, pictureData, ...raw } = e;
  void picture; void pictureData;
  return {
    occurredAt: at, major, minor,
    employeeNo: str(e.employeeNoString ?? e.employeeNo),
    personName: str(e.name ?? e.employeeName),
    cardNo: str(e.cardNo),
    doorNo: num(e.doorNo),
    readerNo: num(e.cardReaderNo),
    verifyMode: str(e.currentVerifyMode),
    attendanceStatus: str(e.attendanceStatus),
    serialNo: num(e.serialNo),
    temperature: num(e.currTemperature),
    mask: str(e.mask),
    raw,
  };
}

export type ParsedNotification =
  | { kind: "event"; event: NormalizedEvent }
  | { kind: "heartbeat" }
  | { kind: "ignored"; eventType: string };

/** Interprète le corps d'une notification (texte JSON ou XML). */
export function parseNotification(text: string): ParsedNotification {
  const t = text.trim();
  let doc: Record<string, any>;
  if (t.startsWith("{")) {
    doc = JSON.parse(t);
    if (doc.EventNotificationAlert && typeof doc.EventNotificationAlert === "object") doc = doc.EventNotificationAlert;
  } else if (t.startsWith("<")) {
    const xml = parseXml(t) as Record<string, XmlNode>;
    doc = (xml.EventNotificationAlert ?? {}) as Record<string, any>;
    if (typeof doc !== "object") doc = {};
  } else {
    return { kind: "ignored", eventType: "vide" };
  }
  const eventType = String(doc.eventType ?? "");
  if (/heartbeat/i.test(eventType) || (eventType === "videoloss" && doc.eventState === "inactive")) return { kind: "heartbeat" };
  const acs = doc.AccessControllerEvent;
  if (eventType !== "AccessControllerEvent" || !acs || typeof acs !== "object") return { kind: "ignored", eventType: eventType || "inconnu" };
  const event = fromFields(acs, doc.dateTime);
  return event ? { kind: "event", event } : { kind: "ignored", eventType: "AccessControllerEvent invalide" };
}

/** Entrée de la recherche d'historique POST /ISAPI/AccessControl/AcsEvent. */
export function normalizeSearchItem(item: Record<string, any>): NormalizedEvent | null {
  return fromFields(item, item.time);
}
