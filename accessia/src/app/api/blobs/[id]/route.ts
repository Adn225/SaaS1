import { getCtx } from "@/lib/server/auth";
import { q1 } from "@/lib/db";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx();
  if (!ctx) return new Response(null, { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response(null, { status: 404 });
  const blob = await q1<{ content_type: string; bytes: Buffer }>("select content_type, bytes from blobs where id = $1 and org_id = $2", [id, ctx.orgId]);
  if (!blob) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(blob.bytes), { headers: { "Content-Type": blob.content_type, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" } });
}
