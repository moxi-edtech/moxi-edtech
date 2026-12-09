import { NextResponse } from "next/server";
import { z } from "zod";
import { getDocumentoEmitido } from "@/app/secretaria/documentos/_print/getDocumento";
import { supabaseServerRole } from "@/lib/supabaseServerRole";

export const dynamic = "force-dynamic";
const schema = z.object({ docId: z.string().uuid(), attemptId: z.string().uuid(), requireStudentOwnership: z.boolean() }).strict();
const json = (body: object, status: number) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin ||
      request.headers.get("sec-fetch-site") === "cross-site" ||
      request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return json({ error: "Pedido inválido" }, 403);
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "Pedido inválido" }, 400);
  const { docId, attemptId, requireStudentOwnership } = parsed.data;
  const result = await getDocumentoEmitido(docId, { requireStudentOwnership });
  if ("error" in result || result.doc.tipo !== "recibo") return json({ error: "Documento indisponível" }, 403);
  const { data, error } = await supabaseServerRole<any>().rpc("record_receipt_print_attempt_v1", {
    p_doc_id: result.doc.id, p_escola_id: result.doc.escola_id,
    p_actor_id: result.actor.id, p_attempt_id: attemptId,
  });
  const row = Array.isArray(data) ? data[0] : data;
  if (error || !Number.isInteger(row?.print_count)) return json({ error: "Impressão indisponível" }, 503);
  return json({ print_count: row.print_count }, 200);
}
