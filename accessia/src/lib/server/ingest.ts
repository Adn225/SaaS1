// Ingestion des événements : insertion par lot, anti-doublon, rattachement aux personnes, alarmes, webhooks.
import { exec, q } from "../db.ts";
import { hmacSha256 } from "../crypto.ts";
import { assertPublicHost } from "./netguard.ts";
import { classify, eventLabel, type NormalizedEvent } from "../isapi/events.ts";

export type IngestDevice = { id: string; org_id: string; site_id: string | null };

export type StoredEvent = {
  id: number; occurred_at: Date; major: number; minor: number; category: string; severity: string;
  person_id: string | null; employee_no: string | null; person_name: string | null; card_no: string | null; door_no: number | null;
};

const COLS = 19;

export async function ingestEvents(device: IngestDevice, events: NormalizedEvent[], picture?: { bytes: Buffer; contentType: string }): Promise<StoredEvent[]> {
  if (events.length === 0) {
    await exec("update devices set last_seen_at = now(), status = 'online' where id = $1", [device.id]);
    return [];
  }
  // Rattachement matricule → personne (une seule requête pour le lot)
  const empNos = [...new Set(events.map((e) => e.employeeNo).filter((v): v is string => !!v))];
  const persons = empNos.length
    ? await q<{ id: string; employee_no: string; name: string }>(
        "select id, employee_no, trim(first_name || ' ' || last_name) as name from persons where org_id = $1 and employee_no = any($2)",
        [device.org_id, empNos],
      )
    : [];
  const byEmp = new Map(persons.map((p) => [p.employee_no, p]));

  let pictureId: string | null = null;
  if (picture && events.length === 1 && picture.bytes.length > 0 && picture.bytes.length < 2_000_000) {
    const b = await q<{ id: string }>("insert into blobs (org_id, content_type, bytes) values ($1, $2, $3) returning id", [device.org_id, picture.contentType, picture.bytes]);
    pictureId = b[0].id;
  }

  const stored: StoredEvent[] = [];
  for (let i = 0; i < events.length; i += 500) {
    const chunk = events.slice(i, i + 500);
    const values: string[] = [];
    const params: unknown[] = [];
    chunk.forEach((e, n) => {
      const cls = classify(e.major, e.minor);
      const person = e.employeeNo ? byEmp.get(e.employeeNo) : undefined;
      const base = n * COLS;
      values.push(`(${Array.from({ length: COLS }, (_, k) => `$${base + k + 1}`).join(",")})`);
      params.push(
        device.org_id, device.id, device.site_id, e.occurredAt, e.major, e.minor, cls.category, cls.severity,
        person?.id ?? null, e.employeeNo ?? null, e.personName || person?.name || null, e.cardNo ?? null,
        e.doorNo ?? null, e.readerNo ?? null, e.verifyMode ?? null, e.attendanceStatus ?? null,
        e.serialNo ?? null, e.temperature ?? null, JSON.stringify({ ...e.raw, mask: e.mask }),
      );
    });
    const rows = await q<StoredEvent>(
      `insert into events (org_id, device_id, site_id, occurred_at, major, minor, category, severity, person_id, employee_no,
                           person_name, card_no, door_no, reader_no, verify_mode, attendance_status, serial_no, temperature, raw)
       values ${values.join(",")}
       on conflict (device_id, serial_no, occurred_at) where serial_no is not null do nothing
       returning id, occurred_at, major, minor, category, severity, person_id, employee_no, person_name, card_no, door_no`,
      params,
    );
    stored.push(...rows);
  }

  if (pictureId) {
    if (stored.length === 1) await exec("update events set picture_blob_id = $1 where id = $2", [pictureId, stored[0].id]);
    else await exec("delete from blobs where id = $1", [pictureId]); // doublon : la photo est inutile
  }

  for (const e of stored) {
    if (classify(e.major, e.minor).raisesAlarm) {
      await exec("insert into alarms (org_id, event_id, device_id, title, severity) values ($1, $2, $3, $4, $5)", [device.org_id, e.id, device.id, eventLabel(e.major, e.minor), e.severity]);
    }
  }
  await exec("update devices set last_seen_at = now(), last_event_at = now(), status = 'online', last_error = null where id = $1", [device.id]);
  return stored;
}

/** Envoi des événements aux webhooks de l'organisation (signature HMAC-SHA256 dans X-Accessia-Signature). */
export async function dispatchWebhooks(orgId: string, deviceId: string, events: StoredEvent[]): Promise<void> {
  if (events.length === 0) return;
  const hooks = await q<{ id: string; url: string; secret: string; categories: string[] }>("select id, url, secret, categories from webhooks where org_id = $1 and active", [orgId]);
  await Promise.all(hooks.map(async (h) => {
    const selected = events.filter((e) => h.categories.length === 0 || h.categories.includes(e.category));
    if (selected.length === 0) return;
    const body = JSON.stringify({
      type: "access.events",
      device_id: deviceId,
      events: selected.map((e) => ({ ...e, label: eventLabel(e.major, e.minor) })),
    });
    let status = 0;
    let error: string | null = null;
    try {
      await assertPublicHost(new URL(h.url).hostname);
      const res = await fetch(h.url, {
        redirect: "manual",
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Accessia-Signature": `sha256=${hmacSha256(h.secret, body)}` },
        body, signal: AbortSignal.timeout(8000),
      });
      status = res.status;
      if (!res.ok) error = `HTTP ${res.status}`;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    await exec("update webhooks set last_status = $1, last_error = $2, last_sent_at = now() where id = $3", [status, error, h.id]);
  }));
}
