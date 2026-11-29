// Point d'entrée des terminaux en mode « écoute HTTP » (ISAPI httpHosts) : l'appareil pousse ses événements ici.
// Corps accepté : JSON, XML, ou multipart/form-data (événement + photo).
import { after } from "next/server";
import { q1 } from "@/lib/db";
import { parseNotification, type NormalizedEvent } from "@/lib/isapi/events";
import { boundaryOf, parseMultipart } from "@/lib/isapi/multipart";
import { dispatchWebhooks, ingestEvents } from "@/lib/server/ingest";

export const dynamic = "force-dynamic";
const OK = () => new Response(null, { status: 200, headers: { "Content-Length": "0", Connection: "keep-alive" } });

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const device = await q1<{ id: string; org_id: string; site_id: string | null }>("select id, org_id, site_id from devices where ingest_token = $1", [token]);
  if (!device) return new Response(null, { status: 404 });

  const body = Buffer.from(await req.arrayBuffer());
  if (body.length > 12_000_000) return new Response(null, { status: 413 });
  const contentType = req.headers.get("content-type") ?? "";
  const texts: string[] = [];
  let picture: { bytes: Buffer; contentType: string } | undefined;

  const boundary = boundaryOf(contentType);
  if (boundary && /multipart/i.test(contentType)) {
    for (const part of parseMultipart(body, boundary)) {
      if (part.contentType === "image/jpeg" || part.contentType === "image/png") picture ??= { bytes: Buffer.from(part.data), contentType: part.contentType };
      else if (!part.contentType.startsWith("image/")) texts.push(part.data.toString("utf8"));
    }
  } else {
    texts.push(body.toString("utf8"));
  }

  const events: NormalizedEvent[] = [];
  for (const text of texts) {
    try {
      const parsed = parseNotification(text);
      if (parsed.kind === "event") events.push(parsed.event);
    } catch { /* message illisible : on acquitte quand même pour ne pas bloquer la file de l'appareil */ }
  }
  const stored = await ingestEvents(device, events, picture);
  if (stored.length) after(() => dispatchWebhooks(device.org_id, device.id, stored).catch(() => {}));
  return OK();
}

// Certains micrologiciels testent l'hôte d'écoute par un GET
export async function GET() { return OK(); }
