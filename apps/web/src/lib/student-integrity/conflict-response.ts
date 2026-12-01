import "server-only";
import { NextResponse } from "next/server";

type Source = "registration" | "admission" | "import" | "restore" | "edit" | "archive";
export function isIdentityConflict(message?: string | null) {
  return message === "IDENTITY_REVIEW_REQUIRED" || message === "IDENTITY_ARCHIVE_LINK_ACTIVE"
    || message === "STUDENT_IDENTITY_CONFLICT" || message === "ARCHIVED_STUDENT_IDENTITY_CONFLICT";
}
// Separate transaction from the rejected write. Never claim support was notified
// unless the durable report was actually stored. No names, documents or notes in logs.
export async function identityConflictResponse(
  client: { rpc: (name: any, args: any) => PromiseLike<{ data: unknown; error: unknown }> },
  escolaId: string, source: Source, contextId?: string | null,
) {
  try {
    const { data, error } = await client.rpc("student_integrity_report_block", {
      p_escola_id: escolaId, p_source: source, p_context_id: contextId ?? null,
    });
    if (!error && typeof data === "string") {
      return NextResponse.json({ok:false,code:"IDENTITY_REVIEW_REQUIRED",reference:data,
        error:"Não foi possível concluir a operação. O suporte KLASSE recebeu o caso."}, {status:409});
    }
  } catch {}
  console.error("[student-integrity] report unavailable", {source, escolaId});
  return NextResponse.json({ok:false,code:"IDENTITY_REPORT_UNAVAILABLE",
    error:"Não foi possível concluir a operação. Tente novamente mais tarde."}, {status:503});
}
