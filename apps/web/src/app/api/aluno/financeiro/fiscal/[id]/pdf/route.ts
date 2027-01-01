import { NextResponse } from "next/server";
import { z } from "zod";
import { getAlunoContext } from "@/lib/alunoContext";
import { fetchOfficialPdf, type FiscalDocumentSource } from "@/lib/fiscal/providers/official-pdf";
import { createFiscalPlugRegistry } from "@/lib/fiscal/providers/plugs";
import { resolveSelectedStudentId } from "@/lib/portalAlunoAuth";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers });

/** The file exactly as its issuer holds it. KLASSE never draws a substitute when it is unavailable. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (process.env.FISCAL_PORTAL_SANDBOX !== "1") return fail("Documento fiscal indisponível.", 503);
  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) return fail("Documento inválido.", 400);
  const { supabase, ctx } = await getAlunoContext();
  if (!ctx?.escolaId || !ctx.userId) return fail("Não autenticado.", 401);
  if (await resolveEscolaIdForUser(supabase, ctx.userId, ctx.escolaId) !== ctx.escolaId) return fail("Escola não autorizada.", 403);
  const selectedId = new URL(request.url).searchParams.get("studentId");
  if (selectedId && !ctx.alunoIds.includes(selectedId)) return fail("Aluno não autorizado.", 403);
  const alunoId = resolveSelectedStudentId({ selectedId, authorizedIds: ctx.alunoIds, fallbackId: ctx.alunoId });
  if (!alunoId) return fail("Documento não encontrado.", 404);

  const { data, error } = await (supabase as any).rpc("fiscal_portal_document_source_sandbox", {
    p_escola: ctx.escolaId, p_aluno: alunoId, p_document: id.data,
  });
  if (error) {
    if (error.code === "42501") return fail("Sem autorização.", 403);
    return error.code === "P0002" ? fail("Documento não encontrado.", 404) : fail("Documento fiscal indisponível.", 503);
  }
  const pdf = await fetchOfficialPdf(createFiscalPlugRegistry(), data as FiscalDocumentSource);
  if (!pdf) return fail("O PDF deste documento não está disponível de momento.", 503);
  return new Response(new Uint8Array(pdf), {
    headers: { ...headers, "Content-Type": "application/pdf", "X-Content-Type-Options": "nosniff", "Content-Disposition": `attachment; filename="documento-fiscal-${id.data}.pdf"` },
  });
}
