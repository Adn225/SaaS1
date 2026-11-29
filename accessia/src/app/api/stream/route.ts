// Flux temps réel (Server-Sent Events) des événements de l'organisation courante.
import { getCtx } from "@/lib/server/auth";
import { eventsAfter } from "@/lib/server/util";
import { q1 } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: Request) {
  const ctx = await getCtx();
  if (!ctx) return new Response("Non authentifié", { status: 401 });
  const url = new URL(req.url);
  let cursor = Number(url.searchParams.get("after") ?? req.headers.get("last-event-id") ?? 0) || 0;
  if (!cursor) cursor = (await q1<{ id: number }>("select coalesce(max(id), 0) as id from events where org_id = $1", [ctx.orgId]))?.id ?? 0;

  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const started = Date.now();
      let idle = 0;
      const tick = async () => {
        if (closed) return;
        try {
          const batch = await eventsAfter(ctx.orgId, cursor);
          if (batch.length) {
            cursor = batch[batch.length - 1].id;
            controller.enqueue(encoder.encode(`id: ${cursor}\ndata: ${JSON.stringify(batch)}\n\n`));
            idle = 0;
          } else if (++idle % 15 === 0) {
            controller.enqueue(encoder.encode(": ping\n\n"));
          }
          // Reconnexion périodique côté client : borne la durée des connexions (plateformes serverless)
          if (Date.now() - started > 240_000) { closed = true; controller.close(); return; }
        } catch { closed = true; try { controller.close(); } catch { /* déjà fermé */ } return; }
        timer = setTimeout(tick, 1000);
      };
      controller.enqueue(encoder.encode("retry: 2000\n\n"));
      void tick();
    },
    cancel() { closed = true; if (timer) clearTimeout(timer); },
  });
  req.signal.addEventListener("abort", () => { closed = true; if (timer) clearTimeout(timer); });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" } });
}
