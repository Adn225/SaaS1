// Aides communes aux pages et aux actions serveur.
import { after } from "next/server";
import { redirect } from "next/navigation";
import { q } from "../db.ts";
import { CATEGORY_LABELS, eventLabel, type Category } from "../isapi/events.ts";
import { runDirectTasks } from "./tasks.ts";

/** Lance l'exécution des commandes « connexion directe » après l'envoi de la réponse. */
export function kick(): void {
  after(async () => {
    try { await runDirectTasks({ budgetMs: 25_000 }); } catch (e) { console.error("runDirectTasks", e); }
  });
}

export function s(fd: FormData, name: string): string {
  const v = fd.get(name);
  return typeof v === "string" ? v.trim() : "";
}
export function n(fd: FormData, name: string, def = 0): number {
  const v = Number(s(fd, name));
  return Number.isFinite(v) && s(fd, name) !== "" ? v : def;
}
export function nOrNull(fd: FormData, name: string): number | null {
  return s(fd, name) === "" ? null : n(fd, name);
}
export function uuidOrNull(v: string): string | null {
  return /^[0-9a-f-]{36}$/i.test(v) ? v : null;
}

/** Redirige avec un message de retour (?ok= / ?err=). */
export function back(path: string, kind: "ok" | "err", message: string): never {
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}${kind}=${encodeURIComponent(message)}`);
}

export function errMsg(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (/duplicate key/.test(m)) return "Cette valeur existe déjà.";
  return m;
}

export type LiveEvent = {
  id: number; at: string; label: string; category: string; categoryLabel: string; severity: string;
  person: string | null; personId: string | null; device: string; door: number | null; picture: string | null;
};

const EVENT_SELECT = `select e.id, e.occurred_at, e.major, e.minor, e.category, e.severity, e.person_id, e.person_name, e.employee_no, e.card_no,
                             e.door_no, e.picture_blob_id, e.verify_mode, d.name as device_name
                        from events e join devices d on d.id = e.device_id`;

export function toLive(r: any): LiveEvent {
  return {
    id: r.id, at: new Date(r.occurred_at).toISOString(), label: eventLabel(r.major, r.minor), category: r.category,
    categoryLabel: CATEGORY_LABELS[r.category as Category] ?? r.category, severity: r.severity,
    person: r.person_name || r.employee_no || (r.card_no ? `Carte ${r.card_no}` : null), personId: r.person_id,
    device: r.device_name, door: r.door_no, picture: r.picture_blob_id ? `/api/blobs/${r.picture_blob_id}` : null,
  };
}

export async function recentEvents(orgId: string, limit = 30): Promise<LiveEvent[]> {
  return (await q(`${EVENT_SELECT} where e.org_id = $1 order by e.occurred_at desc, e.id desc limit $2`, [orgId, limit])).map(toLive);
}

export async function eventsAfter(orgId: string, afterId: number, limit = 100): Promise<LiveEvent[]> {
  return (await q(`${EVENT_SELECT} where e.org_id = $1 and e.id > $2 order by e.id asc limit $3`, [orgId, afterId, limit])).map(toLive);
}

export { EVENT_SELECT };
