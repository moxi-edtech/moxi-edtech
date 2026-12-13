import { NextResponse } from "next/server";
import { z } from "zod";

import {
  fiscalDocumentoActionSchema,
  type FiscalDocumentoActionInput,
} from "@/lib/schemas/fiscal-documento.schema";
import { supabaseRouteClient } from "@/lib/supabaseServer";
import { requireFiscalAccessByCompanyOrSchool } from "@/lib/server/fiscalAccess";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import type { Database } from "~types/supabase";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type JsonRecord = Record<string, unknown>;

const paramsSchema = z.object({
  documentoId: z.string().uuid(),
});

function jsonError(status: number, code: string, message: string, details?: JsonRecord) {
  return NextResponse.json(
    {
      ok: false,
      error: {
        code,
        message,
        details: details ?? null,
      },
    },
    { status }
  );
}

async function parseRequestBody(req: Request): Promise<FiscalDocumentoActionInput | null> {
  try {
    const body = await req.json();
    const parsed = fiscalDocumentoActionSchema.safeParse(body);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ documentoId: string }> }
) {
  const requestId = crypto.randomUUID();
  const rawParams = await context.params;
  const parsedParams = paramsSchema.safeParse(rawParams);

  if (!parsedParams.success) {
    return jsonError(400, "INVALID_PARAMS", "Parâmetros inválidos.", {
      request_id: requestId,
      field_errors: parsedParams.error.flatten().fieldErrors,
    });
  }

  const body = await parseRequestBody(req);
  if (!body) {
    return jsonError(400, "INVALID_PAYLOAD", "O corpo da requisição é inválido.", {
      request_id: requestId,
    });
  }

  try {
    const supabase = await supabaseRouteClient<Database>();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return jsonError(401, "UNAUTHENTICATED", "Utilizador não autenticado.", {
        request_id: requestId,
      });
    }

    const { data: documento, error: documentoError } = await supabase
      .from("fiscal_documentos")
      .select("id, empresa_id, status")
      .eq("id", parsedParams.data.documentoId)
      .maybeSingle();

    if (documentoError) {
      return jsonError(
        500,
        "FISCAL_DOCUMENTO_LOOKUP_FAILED",
        documentoError.message || "Falha ao obter documento fiscal.",
        { request_id: requestId, documento_id: parsedParams.data.documentoId }
      );
    }

    if (!documento) {
      return jsonError(404, "FISCAL_DOCUMENTO_NOT_FOUND", "Documento fiscal não encontrado.", {
        request_id: requestId,
        documento_id: parsedParams.data.documentoId,
      });
    }

    const escolaId = await resolveEscolaIdForUser(supabase, user.id);
    const access = await requireFiscalAccessByCompanyOrSchool({
      supabase,
      userId: user.id,
      empresaId: documento.empresa_id,
      escolaId,
    });
    if (!access.ok) {
      return jsonError(access.status, access.code, access.message, {
        request_id: requestId,
        escola_id: escolaId,
        empresa_id: documento.empresa_id,
      });
    }

    type SubmissionAuthorization = { id: string; documento_id: string; tipo_evento: "SUBMISSAO_AUTORIZADA"; transmission_status: "not_confirmed" };
    const authorize = supabase.rpc.bind(supabase) as unknown as (
      name: "fiscal_autorizar_submissao_sod",
      args: { p_documento_id: string; p_empresa_id: string; p_motivo: string }
    ) => Promise<{ data: SubmissionAuthorization | null; error: { code?: string; message?: string } | null }>;
    const { data: event, error: eventError } = await authorize("fiscal_autorizar_submissao_sod", {
      p_documento_id: documento.id, p_empresa_id: documento.empresa_id, p_motivo: body.motivo,
    });

    if (eventError?.code === "42501") return jsonError(403, "FISCAL_SUBMISSION_FORBIDDEN", "A autorização exige um responsável diferente do emissor, com acesso fiscal válido.", { request_id: requestId });
    if (eventError?.code === "23505") return jsonError(409, "FISCAL_SUBMISSION_ALREADY_RECORDED", "Já existe um registo de submissão para este documento.", { request_id: requestId });
    if (eventError?.code === "23514") return jsonError(409, "FISCAL_SUBMISSION_STATE_INVALID", "O documento não pode ser autorizado neste estado.", { request_id: requestId });
    if (eventError || !event) {
      return jsonError(
        500,
        "FISCAL_SUBMISSAO_CREATE_FAILED",
        eventError?.message || "Falha ao criar evento de submissão fiscal.",
        { request_id: requestId, documento_id: documento.id }
      );
    }

    // The immutable fiscal event is the transactionally persisted audit.
    // This endpoint does not transmit a document or receive an AGT receipt.
    return NextResponse.json(
      {
        ok: true,
        data: event,
        transmission_status: "not_confirmed",
        request_id: requestId,
      },
      { status: 201 }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Erro interno ao submeter documento fiscal.";
    return jsonError(500, "FISCAL_ROUTE_INTERNAL_ERROR", message, { request_id: requestId });
  }
}
