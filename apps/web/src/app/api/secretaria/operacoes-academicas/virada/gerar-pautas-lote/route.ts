// @kf2 allow-scan
// apps/web/src/app/api/secretaria/operacoes-academicas/virada/gerar-pautas-lote/route.ts
import { NextResponse } from "next/server";
import { authorizeEscolaAction } from "@/lib/escola/disciplinas";
import { readPedagogicalBackendContract } from "@/lib/institutional-access/backend-contract.server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { inngest } from "@/inngest/client";
import type { Database } from "~types/supabase";

import { AcademicYearContextError, resolveAcademicYearContext } from "@/lib/academic-year/context";
import { recordAuditServer } from "@/lib/audit";
import { CanonicalPeriodReadError } from "@/lib/academico/verify-canonical-periods-read";
import { readVerifiedAcademicTrimesters, requireVerifiedTrimester } from "@/lib/academico/read-verified-academic-trimesters";


export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const supabase = await supabaseServerTyped<Database>();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const escolaId = await resolveEscolaIdForUser(supabase, user.id);
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não identificada" }, { status: 403 });
    const authz = await authorizeEscolaAction(supabase as any, escolaId, user.id, ["configurar_escola"]);
    if (!authz.allowed) {
      return NextResponse.json({ ok: false, error: authz.reason || "Sem permissão" }, { status: 403 });
    }

    const backend = await readPedagogicalBackendContract(supabase, escolaId, user.id);
    const body = await request.json().catch(() => ({}));

    // 1. Resolver e validar o contexto académico para geração de pautas (P0 WRITE)
    let academicContext;
    try {
      academicContext = await resolveAcademicYearContext(supabase as any, {
        userId: user.id,
        requestedAcademicYearId: body.ano_letivo_id,
        operation: "WRITE",
      });
    } catch (err: any) {
      if (err instanceof AcademicYearContextError) {
        return NextResponse.json({ ok: false, error: err.message, code: err.code }, { status: err.status });
      }
      return NextResponse.json({ ok: false, error: "Erro de contexto do ano letivo" }, { status: 500 });
    }

    // 2. Obter todas as turmas da sessão resolvida
    const { data: turmas } = await supabase
      .from("turmas")
      .select("id")
      .eq("escola_id", escolaId)
      .eq("session_id", academicContext.anoLetivoId)
      .eq("status_validacao", "ativo");

    if (!turmas || turmas.length === 0) {
      return NextResponse.json({ ok: false, error: "Nenhuma turma encontrada nesta sessão." });
    }

    const verifiedPeriods = await readVerifiedAcademicTrimesters(supabase, {
      escolaId, anoLetivoId: academicContext.anoLetivoId,
      yearBase: Number(academicContext.anoLetivoLabel.split("/")[0]),
    });
    const periodoFinal = requireVerifiedTrimester(verifiedPeriods, { numero: 3 });

    const turmaIds = turmas.map(t => t.id);

    // 3. Criar Job de Lote (Pauta Anual)
    // Usamos a lógica atômica do sistema de documentos oficiais
    const documentoTipo = "pauta_anual";
    const idempotencyKey = `virada_wizard:pautas_anual:${academicContext.anoLetivoId}`;

    // Verifica se já existe
    const { data: existing } = await supabase
      .from("pautas_lote_jobs")
      .select("id, status")
      .eq("escola_id", escolaId)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();

    if (existing?.status === "PROCESSING") {
      return NextResponse.json({ ok: true, job_id: existing.id, status: "ALREADY_PROCESSING" });
    }

    const { data: job, error: jobError } = await supabase
      .from("pautas_lote_jobs")
      .insert({
        escola_id: escolaId,
        created_by: user.id,
        tipo: "anual",
        ...(backend.documentJobsYear ? { ano_letivo_id: academicContext.anoLetivoId } : {}),
        documento_tipo: documentoTipo,
        periodo_letivo_id: periodoFinal.id,
        status: "PROCESSING",
        total_turmas: turmaIds.length,
        processed: 0,
        success_count: 0,
        failed_count: 0,
        idempotency_key: idempotencyKey,
      })
      .select("id")
      .single();

    if (jobError) throw jobError;

    // 4. Inserir Itens do Lote
    const itens = turmaIds.map(id => ({ job_id: job.id, turma_id: id, status: "QUEUED" }));
    await supabase.from("pautas_lote_itens").insert(itens);

    // 5. Disparar Evento Inngest
    await inngest.send({
      name: "docs/pautas-lote.requested",
      data: {
        job_id: job.id,
        actor_id: user.id,
        escola_id: escolaId,
        turma_ids: turmaIds,
        tipo: "anual",
        documento_tipo: documentoTipo,
        periodo_letivo_id: periodoFinal.id
      },
    });

    recordAuditServer({
      escolaId,
      portal: "secretaria",
      acao: "PAUTAS_ANUAIS_GERACAO_INICIADA",
      entity: "pautas_lote_jobs",
      entityId: job.id,
      details: {
        ano_letivo_id: academicContext.anoLetivoId,
        periodo_letivo_id: periodoFinal.id,
        total_turmas: turmaIds.length,
      },
    }).catch(() => null);

    return NextResponse.json({ ok: true, job_id: job.id, status: "STARTED" });

  } catch (e: unknown) {
    if (e instanceof CanonicalPeriodReadError) {
      return NextResponse.json({ ok: false, code: e.code, error: e.message }, { status: e.status });
    }
    const message = e instanceof Error ? e.message : "Erro interno";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
