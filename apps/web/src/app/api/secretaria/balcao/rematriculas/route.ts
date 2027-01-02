import { readPriorYears } from "@/lib/rematricula/prior-years";
import { NextResponse } from "next/server";
import { POST as processarPagamentoSecretaria } from "../../pagamentos/processar/route";
import { processRematriculaPayment } from "@/lib/rematricula/process-payment";
import { z } from "zod";
import { requireRoleInSchool } from "@/lib/authz";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import {
  AcademicYearContextError,
  assertAcademicYearEntity,
  resolveAcademicYearContext,
} from "@/lib/academic-year/context";
import { emitirComprovanteMatricula } from "@/lib/documentos/emitirComprovanteMatricula";
import { recordAuditServer } from "@/lib/audit";
import type { Database } from "~types/supabase";
import { normalizeAnoLetivo } from "@/lib/financeiro/tabela-preco";
import { resolveValorConfirmacao } from "@/lib/financeiro/resolve-confirmacao";
import { classifyRematriculaAcademicEligibility } from "@/lib/rematricula/eligibility";
import { isPreschoolPrimaryBridge, isPrimarySecondaryBridge } from "@/lib/rematricula/primary-secondary-bridge";
import { resolveRematriculaDebtGate } from "@/lib/rematricula/debt-gate";
import { resolveSchoolOperatingProfile } from "@/lib/school-profile/resolve-school-profile";
import { deriveSchoolFinanceCapabilities } from "@/lib/school-profile/finance-capabilities";
import { isSourceYearStillInEarlyTrimester } from "@/lib/rematricula/raa-balcao-early-trimester";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const Body = z.object({
  aluno_id: z.string().uuid(),
  matricula_id: z.string().uuid(),
  ano_letivo_id: z.string().uuid(),
  destino_turma_id: z.string().uuid().optional(),
  metodo: z.enum(["cash", "tpa", "transfer", "mcx", "kiwk"]).optional(),
  reference: z.string().trim().min(1).nullable().optional(),
  evidence_url: z.string().trim().min(1).nullable().optional(),
  gateway_ref: z.string().trim().min(1).nullable().optional(),
  contacto_encarregado: z.string().trim().min(7).max(32).regex(/^[0-9+().\-\s]+$/).optional(),
  itens: z.array(z.object({
    id: z.string().uuid(),
    tipo: z.enum(["mensalidade", "servico"]),
  })).max(50).optional(),
  mensalidades_competencias: z.array(
    z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  ).max(12).optional().default([]),
});

const SERVICE_CODE = "SERV_REMATRICULA";

function classeNumero(classe: any): number | null {
  const numero = Number(classe?.numero);
  if (Number.isFinite(numero) && numero >= 0) return numero;
  const nome = String(classe?.nome || "");
  if (/pré[\s-]*escolar/i.test(nome)) return 0;
  const match = nome.match(/(\d{1,2})\s*(?:ª|a)?/i);
  return match ? Number(match[1]) : null;
}

function errorResponse(error: unknown) {
  if (error instanceof AcademicYearContextError) {
    return NextResponse.json({ ok: false, error: error.message, code: error.code }, { status: error.status });
  }
  throw error;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  if (error && typeof error === "object") {
    const row = error as Record<string, unknown>;
    for (const key of ["message", "error", "erro", "details", "hint"]) {
      if (typeof row[key] === "string" && row[key].trim()) return row[key] as string;
    }
    try {
      return JSON.stringify(error);
    } catch {
      return "Erro estruturado não serializável";
    }
  }
  return String(error);
}

async function registrarHistoricoOrigem(
  supabase: any,
  input: {
    escolaId: string;
    matriculaOrigemId: string;
    conditional: boolean;
    disciplinaIdsPendentes: string[];
    resultadoEsperado: "aprovado" | "reprovado";
  },
) {
  // The ratified legal history has already closed the academic source.
  // Never call the RAA closure RPC on it again: doing so would attempt to
  // reopen a frozen snapshot, or overwrite a documentary decision.
  const { data: history, error: lookupError } = await supabase
    .from("historico_anos")
    .select("matricula_id,ano_letivo_id,resultado_final,snapshot_status")
    .eq("escola_id", input.escolaId)
    .eq("matricula_id", input.matriculaOrigemId)
    .maybeSingle();
  if (lookupError) return { ok: false as const, error: lookupError.message };
  if (history?.snapshot_status === "fechado") {
    if (history.matricula_id !== input.matriculaOrigemId ||
        history.resultado_final !== input.resultadoEsperado) {
      return { ok: false as const, error: "Histórico legal fechado com resultado divergente." };
    }
    return { ok: true as const };
  }
  const { data, error } = await supabase.rpc("finalizar_origem_academica", {
    p_escola_id: input.escolaId,
    p_matricula_id: input.matriculaOrigemId,
    // historico_anos mantém o contrato físico legado; a nuance condicional
    // vive no snapshot RAA + lifecycle das dependências académicas.
    p_resultado_final: input.resultadoEsperado,
    p_fonte: "raa",
    p_motivo: input.conditional
      ? "Progressão condicional autorizada pelo RAA"
      : null,
    p_observacao: input.conditional
      ? `Disciplinas pendentes: ${input.disciplinaIdsPendentes.join(", ")}`
      : null,
  });

  if (error || data?.ok === false) {
    return { ok: false as const, error: error?.message ?? data?.error ?? "Falha no registo académico da origem." };
  }
  return { ok: true as const };
}

async function garantirVinculoFinanceiro(
  supabase: any,
  escolaId: string,
  matriculaId: string,
  anoLetivoId: string,
) {
  const { data, error } = await supabase.rpc("garantir_vinculo_financeiro_rematricula", {
    p_escola_id: escolaId,
    p_matricula_id: matriculaId,
    p_ano_letivo_id: anoLetivoId,
  });
  if (error || data?.ok !== true) {
    return { ok: false as const, error: error?.message ?? data?.erro ?? "FINANCIAL_LINK_REQUIRED" };
  }
  return {
    ok: true as const,
    inicio: String(data.inicio_financeiro),
    mensalidades_geradas: Number(data.mensalidades_geradas ?? 0),
  };
}

export async function POST(request: Request) {
  const idempotencyKey = request.headers.get("Idempotency-Key") ?? request.headers.get("idempotency-key");
  if (!idempotencyKey) {
    return NextResponse.json({ ok: false, error: "Idempotency-Key header é obrigatório" }, { status: 400 });
  }

  try {
    const supabase = await supabaseServerTyped<Database>();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const escolaId = await resolveEscolaIdForUser(supabase, user.id);
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não identificada" }, { status: 403 });
    const authz = await requireRoleInSchool({
      supabase,
      escolaId,
      roles: ["secretaria", "admin_secretaria", "admin_secretario", "secretaria_financeiro", "admin_financeiro", "admin", "admin_escola", "staff_admin", "diretor"],
    });
    if (authz.error) return authz.error;

    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: parsed.error.issues[0]?.message || "Payload inválido" }, { status: 400 });
    }
    const body = parsed.data;
    if (new Set(body.mensalidades_competencias).size !== body.mensalidades_competencias.length) {
      return NextResponse.json({
        ok: false,
        error: "Existem mensalidades duplicadas na seleção.",
        code: "DUPLICATE_MONTHLY_SELECTION",
      }, { status: 400 });
    }

    // A rematrícula normal não decide o resultado académico. O resultado vem
    // exclusivamente do RAA e precisa estar fechado como aprovado.
    if (!body.destino_turma_id) {
      return NextResponse.json({ ok: false, error: "Seleccione a turma destino antes de concluir.", code: "REMATRICULA_DESTINATION_REQUIRED" }, { status: 400 });
    }
    const operatingProfile = await resolveSchoolOperatingProfile(supabase as any, escolaId, { bypassCache: true });
    if (operatingProfile.missing) return NextResponse.json({ ok: false, error: "Defina o perfil da escola antes de continuar.", code: "SCHOOL_PROFILE_REQUIRED" }, { status: 409 });
    const capabilities = deriveSchoolFinanceCapabilities(operatingProfile);
    const freeRenewal = !capabilities.emoluments;
    const hasMonthlyItems = body.mensalidades_competencias.length > 0 || body.itens?.some(item => item.tipo === "mensalidade");
    const hasPaymentInput = body.metodo || body.reference || body.evidence_url || body.gateway_ref || body.itens?.length || body.mensalidades_competencias.length;
    if ((freeRenewal && hasPaymentInput) || (!capabilities.recurringTuition && hasMonthlyItems)) {
      return NextResponse.json({ ok: false, error: "A operação não admite essas cobranças. Actualize o atendimento.", code: "FINANCE_MODEL_NOT_SUPPORTED" }, { status: 409 });
    }
    if (!freeRenewal && !body.metodo) {
      return NextResponse.json({ ok: false, error: "Seleccione o método de pagamento.", code: "PAYMENT_METHOD_REQUIRED" }, { status: 400 });
    }

    let academicContext;
    try {
      academicContext = await resolveAcademicYearContext(supabase as any, {
        userId: user.id,
        requestedAcademicYearId: body.ano_letivo_id,
        operation: "WRITE",
      });
      if (body.destino_turma_id) {
        await assertAcademicYearEntity(supabase as any, {
          table: "turmas",
          entityId: body.destino_turma_id,
          escolaId,
          anoLetivoId: academicContext.anoLetivoId,
        });
      }
    } catch (error) {
      return errorResponse(error);
    }

    let { data: matricula } = await supabase
      .from("matriculas")
      .select("id, aluno_id, turma_id, status, session_id, ano_letivo")
      .eq("escola_id", escolaId)
      .eq("id", body.matricula_id)
      .eq("aluno_id", body.aluno_id)
      .in("status", ["ativo", "ativa", "active", "pendente", "aprovado", "aprovada", "transferido", "concluido", "concluida"])
      .maybeSingle();
    if (!matricula) {
      return NextResponse.json({ ok: false, error: "Matrícula de origem do aluno não encontrada.", code: "REMATRICULA_SOURCE_INVALID" }, { status: 409 });
    }

    const contactoEncarregado = body.contacto_encarregado?.trim() ?? null;
    if (contactoEncarregado) {
      const { data: alunoActual, error: alunoError } = await supabase
        .from("alunos")
        .select("telefone_responsavel, responsavel_contato, encarregado_telefone")
        .eq("escola_id", escolaId)
        .eq("id", body.aluno_id)
        .maybeSingle();
      if (alunoError || !alunoActual) {
        return NextResponse.json({ ok: false, error: "Não foi possível validar o contacto do encarregado.", code: "GUARDIAN_CONTACT_REQUIRED" }, { status: 409 });
      }
      const contactoActual = alunoActual.telefone_responsavel ?? alunoActual.responsavel_contato ?? alunoActual.encarregado_telefone ?? null;
      if (contactoActual !== contactoEncarregado) {
        const { error: contactoError } = await supabase
          .from("alunos")
          .update({
            telefone_responsavel: contactoEncarregado,
            responsavel_contato: contactoEncarregado,
            encarregado_telefone: contactoEncarregado,
          })
          .eq("escola_id", escolaId)
          .eq("id", body.aluno_id);
        if (contactoError) throw contactoError;
        recordAuditServer({
          escolaId,
          portal: "secretaria",
          acao: "REMATRICULA_CONTACTO_ENCARREGADO_ATUALIZADO",
          entity: "alunos",
          entityId: body.aluno_id,
          details: { matricula_id: body.matricula_id, contacto_anterior: contactoActual, contacto_novo: contactoEncarregado },
        }).catch(() => undefined);
      }
    }

    const targetAnoLetivoAno = Number(academicContext.anoLetivoLabel.slice(0, 4));
    if (Number(matricula.ano_letivo ?? 0) >= targetAnoLetivoAno) {
      const { data: matriculaAnterior } = await supabase
        .from("matriculas")
        .select("id, aluno_id, turma_id, status, session_id, ano_letivo")
        .eq("escola_id", escolaId)
        .eq("aluno_id", body.aluno_id)
        .lt("ano_letivo", targetAnoLetivoAno)
        .in("status", ["ativo", "ativa", "active", "pendente", "aprovado", "aprovada", "transferido", "concluido", "concluida"])
        .order("ano_letivo", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!matriculaAnterior) {
        return NextResponse.json({ ok: false, error: "Não foi possível identificar a matrícula anterior para esta operação.", code: "REMATRICULA_SOURCE_INVALID" }, { status: 409 });
      }
      matricula = matriculaAnterior;
    }
    // O prazo de rematrícula não bloqueia a operação: o RPC aplica o RAA,
    // papel/tenant, turma, pagamentos e regista a conclusão fora de época.
    if (await isSourceYearStillInEarlyTrimester(supabase, escolaId, matricula)) {
      return NextResponse.json({
        ok: false, code: "ACADEMIC_YEAR_IN_PROGRESS",
        error: "O ano de origem ainda está no 1.º ou 2.º trimestre. Consulte o progresso académico.",
      }, { status: 409 });
    }
    const origemMatriculaId = String(matricula.id);
    const priorYears = await readPriorYears(supabase, escolaId, body.aluno_id, targetAnoLetivoAno);
    if (priorYears.pending) return NextResponse.json({ ok: false, code: "REMATRICULA_ACADEMIC_PENDING", error: "Conclua os anos anteriores no percurso académico." }, { status: 409 });
    let { data: matriculaDestino } = await supabase
      .from("matriculas")
      .select("id, turma_id, status, ativo")
      .eq("escola_id", escolaId)
      .eq("aluno_id", body.aluno_id)
      .eq("ano_letivo", targetAnoLetivoAno)
      .in("status", ["ativo", "ativa", "active", "pendente", "aprovado", "aprovada"])
      .limit(1)
      .maybeSingle();
    const { data: reclassificacao } = matriculaDestino
      ? await (supabase as any)
          .from("matricula_reclassificacoes")
          .select("id, tipo, status")
          .eq("escola_id", escolaId)
          .eq("matricula_id", matriculaDestino.id)
          .eq("status", "aguardando_destino")
          .maybeSingle()
      : { data: null };
    // An existing destination enrollment is immutable in a simple
    // reconfirmation. Never let a stale draft or crafted request switch turma
    // and silently turn a fee payment into a second academic progression.
    if (matriculaDestino?.turma_id && !reclassificacao &&
        body.destino_turma_id && body.destino_turma_id !== matriculaDestino.turma_id) {
      return NextResponse.json({
        ok: false, code: "REMATRICULA_TARGET_ALREADY_ENROLLED",
        error: "O aluno já tem turma no ano de destino. Atualize a ficha e confirme apenas a taxa.",
      }, { status: 409 });
    }
    // Clientes com um rascunho anterior podiam ainda enviar "concluído" sem
    // destino. Se a promoção já criou a matrícula 2026, a fonte de verdade é
    // essa matrícula: o atendimento passa a ser apenas financeiro.
    if (matriculaDestino?.turma_id && !body.destino_turma_id) {
      body.destino_turma_id = matriculaDestino.turma_id;
      if (!body.metodo) {
        return NextResponse.json({
          ok: false,
          error: "Esta matrícula já foi promovida. Actualize o atendimento e seleccione apenas o método de pagamento da taxa.",
          code: "PAYMENT_METHOD_REQUIRED",
        }, { status: 409 });
      }
    }
    // A reserved destination has a turma but is NOT yet an active matrícula.
    // It must pass through finalizar_rematricula_balcao after payment; simply
    // marking its order as granted would leave the student pending indefinitely.
    const destinoJaAtivo = Boolean(
      matriculaDestino?.ativo === true &&
      ["ativo", "ativa", "active"].includes(String(matriculaDestino.status ?? "").toLowerCase()),
    );
    const reconfirmacaoApenas = Boolean(
      destinoJaAtivo && matriculaDestino?.turma_id &&
      !reclassificacao &&
      String(matriculaDestino.turma_id) === String(body.destino_turma_id ?? ""),
    );

    // The deployed schema has nivel_ensino; the generated Supabase type
    // still omits it. Limit this cast to the two validated, tenant-scoped
    // turma reads until schema types are regenerated.
    const turmaReader = supabase as unknown as {
      from: (table: "turmas") => any;
    };
    const [{ data: turmaOrigem }, { data: turmaDestino }] = await Promise.all([
      matricula.turma_id
        ? turmaReader.from("turmas").select("id, classe_id, curso_id, nivel_ensino").eq("escola_id", escolaId).eq("id", matricula.turma_id).maybeSingle()
        : Promise.resolve({ data: null }),
      body.destino_turma_id
        ? turmaReader.from("turmas").select("id, classe_id, curso_id, nivel_ensino, status_validacao").eq("escola_id", escolaId).eq("id", body.destino_turma_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    const classeIds = [turmaOrigem?.classe_id, turmaDestino?.classe_id].filter((id): id is string => Boolean(id));
    const { data: classes } = classeIds.length > 0
      ? await supabase.from("classes").select("id, nome, numero").eq("escola_id", escolaId).in("id", classeIds)
      : { data: [] };
    const classeById = new Map((classes || []).map((classe: any) => [classe.id, classe]));
    const classeOrigem = classeById.get(turmaOrigem?.classe_id);
    const numeroOrigem = classeNumero(classeOrigem);
    const numeroDestino = classeNumero(classeById.get(turmaDestino?.classe_id));
    const preEscolarOrigem = (numeroOrigem === 0 || numeroOrigem == null)
      && classeOrigem?.nome === "Pré-Escolar"
      && turmaOrigem?.nivel_ensino === "pre_escolar";
    // A matrícula destino preexistente já passou por uma operação anterior.
    // Para uma nova rematrícula, porém, a autoridade académica é sempre o RAA.
    const { data: raaAtual, error: raaAtualError } = await (supabase as any).rpc(
      "resolve_raa_progression_for_matricula",
      {
        p_escola_id: escolaId,
        p_matricula_id: origemMatriculaId,
      },
    );
    if (raaAtualError) throw raaAtualError;

    const academicEligibility = classifyRematriculaAcademicEligibility({
      decision: String(raaAtual?.decision ?? "") as any,
      destino: raaAtual?.destino ?? null,
      efetivacaoMatriculaBloqueada: Boolean(raaAtual?.efetivacao_matricula_bloqueada),
      disciplinaIdsPendentes: Array.isArray(raaAtual?.disciplina_ids_pendentes)
        ? raaAtual.disciplina_ids_pendentes
        : [],
    });
    if (!academicEligibility.eligible) {
      const code = academicEligibility.code === "ACADEMIC_RESULT_PENDING"
        ? "REMATRICULA_ACADEMIC_PENDING"
        : academicEligibility.code === "ACADEMIC_REVIEW_REQUIRED"
          ? "REMATRICULA_ACADEMIC_REVIEW_REQUIRED"
          : academicEligibility.code === "ACADEMIC_CONDITIONAL_BLOCKED"
            ? "REMATRICULA_ACADEMIC_CONDITIONAL_BLOCKED"
            : academicEligibility.code === "ACADEMIC_ATTENDANCE_REVIEW_REQUIRED"
              ? "REMATRICULA_ACADEMIC_ATTENDANCE_REVIEW_REQUIRED"
              : academicEligibility.code === "ACADEMIC_DISCIPLINARY_REVIEW_REQUIRED"
                ? "REMATRICULA_ACADEMIC_DISCIPLINARY_REVIEW_REQUIRED"
                : academicEligibility.code === "ACADEMIC_CYCLE_COMPLETED"
                  ? "REMATRICULA_ACADEMIC_CYCLE_COMPLETED"
                  : "REMATRICULA_ACADEMIC_NOT_APPROVED";
      return NextResponse.json({
        ok: false,
        error: academicEligibility.reason,
        code,
        academic: {
          decision: raaAtual?.decision ?? null,
          destino: raaAtual?.destino ?? null,
          disciplina_ids_pendentes: academicEligibility.disciplinaIdsPendentes,
        },
      }, { status: 409 });
    }

    // Null is the canonical class number for Pré-Escolar; it is not a
    // universal bypass for arbitrary unknown classes or inter-course moves.
    if (preEscolarOrigem && (academicEligibility.mode === "repeat"
        || numeroDestino !== 1 || turmaDestino?.nivel_ensino !== "primario")) {
      return NextResponse.json({
        ok: false,
        error: "Pré-Escolar só pode prosseguir para a 1.ª classe do Ensino Primário.",
        code: "REMATRICULA_PROGRESSION_INVALID",
      }, { status: 409 });
    }
    if ((numeroOrigem == null || numeroOrigem === 0) && !preEscolarOrigem) {
      return NextResponse.json({
        ok: false,
        error: "Não foi possível identificar a classe de origem para a progressão.",
        code: "REMATRICULA_PROGRESSION_INVALID",
      }, { status: 409 });
    }
    if (numeroOrigem !== null && numeroDestino !== null) {
      if (academicEligibility.mode === "repeat") {
        if (numeroDestino !== numeroOrigem) {
          return NextResponse.json({
            ok: false,
            error: "Aluno retido deve repetir a mesma classe.",
            code: "REMATRICULA_PROGRESSION_INVALID",
          }, { status: 409 });
        }
      } else {
        if (numeroOrigem === 12) {
          return NextResponse.json({ ok: false, error: "A 12ª classe não tem uma classe seguinte configurada.", code: "REMATRICULA_PROGRESSION_INVALID" }, { status: 409 });
        }
        const esperado = numeroOrigem + 1;
        if (numeroDestino !== esperado) {
          return NextResponse.json({ ok: false, error: "Aluno aprovado deve seguir para a classe imediatamente seguinte.", code: "REMATRICULA_PROGRESSION_INVALID" }, { status: 409 });
        }
      }
    }
    // Cross-course progression is valid only for the school-confirmed 6th ->
    // 7th primary/secondary bridge. The RAA and sequential-class guards above
    // still decide the actual student's eligibility.
    const primarySecondaryBridge = isPrimarySecondaryBridge({
      sourceClass: numeroOrigem,
      destinationClass: numeroDestino,
      sourceLevel: turmaOrigem?.nivel_ensino,
      destinationLevel: turmaDestino?.nivel_ensino,
      mode: academicEligibility.mode,
    });
    const preschoolPrimaryBridge = isPreschoolPrimaryBridge({
      sourceClassName: classeOrigem?.nome,
      sourceLevel: turmaOrigem?.nivel_ensino,
      destinationClass: numeroDestino,
      destinationLevel: turmaDestino?.nivel_ensino,
      mode: academicEligibility.mode,
    });
    if (turmaOrigem?.curso_id && turmaDestino?.curso_id &&
        turmaOrigem.curso_id !== turmaDestino.curso_id &&
        !preschoolPrimaryBridge && !primarySecondaryBridge) {
      return NextResponse.json({
        ok: false,
        error: numeroOrigem != null && numeroDestino != null && numeroDestino !== numeroOrigem + 1
          ? `A matrícula de origem é da ${numeroOrigem}.ª classe. Reveja a classe anterior antes de escolher a ${numeroDestino}.ª.`
          : "A turma destino pertence a outro curso.",
        code: "REMATRICULA_PROGRESSION_INVALID",
      }, { status: 409 });
    }
    if (["arquivado","inativo","cancelado"].includes(String(turmaDestino?.status_validacao ?? "").toLowerCase())) {
      return NextResponse.json({ok:false,error:"Escolha uma turma ativa no ano de destino.",code:"REMATRICULA_DESTINATION_INACTIVE"}, {status:409});
    }

    // The existing RPC remains the single academic writer. Null payment order is
    // accepted only by the database when the current school profile forbids fees.
    if (freeRenewal) {
      if (reclassificacao) {
        return NextResponse.json({ ok: false, code: "REMATRICULA_RECLASSIFICATION_REQUIRED",
          error: "Conclua a mudança de ciclo nas operações académicas, sem cobrança." }, { status: 409 });
      }
      const { data: finalizacao, error: finalizacaoError } = await (supabase as any).rpc("finalizar_rematricula_balcao", {
        p_escola_id: escolaId, p_aluno_id: body.aluno_id, p_matricula_origem_id: origemMatriculaId,
        p_ano_letivo_id: academicContext.anoLetivoId, p_destino_turma_id: body.destino_turma_id, p_pedido_id: null,
      });
      if (finalizacaoError || !finalizacao?.ok || !finalizacao.matricula_id) {
        return NextResponse.json({ ok: false, error: finalizacaoError?.message ?? "Não foi possível concluir a rematrícula.", code: "REMATRICULA_FREE_NOT_COMPLETED" }, { status: 409 });
      }
      const matriculaDestinoId = String(finalizacao.matricula_id);
      const rematricula = { matricula_id: matriculaDestinoId, ano_letivo_id: academicContext.anoLetivoId, turma_id: body.destino_turma_id };
      const historico = await registrarHistoricoOrigem(supabase as any, {
        escolaId, matriculaOrigemId: origemMatriculaId,
        conditional: academicEligibility.mode === "conditional",
        disciplinaIdsPendentes: academicEligibility.disciplinaIdsPendentes,
        resultadoEsperado: academicEligibility.mode === "repeat" ? "reprovado" : "aprovado",
      });
      if (!historico.ok) return NextResponse.json({ ok: false, status: "pending", code: "ACADEMIC_HISTORY_PENDING",
        error: "A matrícula foi confirmada. Falta concluir o histórico académico.", rematricula }, { status: 202 });
      const comprovante = await emitirComprovanteMatricula({
        supabase, escolaId, matriculaId: matriculaDestinoId,
        dataHoraEfetivacao: new Date().toISOString(), tipoOperacao: "rematricula", itensPagos: [],
        createdBy: user.id, audit: { portal: "secretaria", acao: "REMATRICULA_COMPROVANTE_EMITIDO" },
      });
      if (!comprovante.ok) return NextResponse.json({ ok: false, status: "pending", code: "DOCUMENT_PENDING",
        error: "Matrícula confirmada. Tente novamente para emitir o comprovativo.", rematricula, comprovante }, { status: 202 });
      return NextResponse.json({ ok: true, rematricula, pagamento: null, recibo: null, comprovante });
    }

    const { data: service, error: serviceError } = await (supabase as any)
      .from("servicos_escola")
      .select("id, codigo, nome, valor_base, ativo")
      .eq("escola_id", escolaId)
      .eq("codigo", SERVICE_CODE)
      .maybeSingle();
    if (serviceError) throw serviceError;
    const targetPricing = await resolveValorConfirmacao(supabase, {
      escolaId,
      anoLetivo: normalizeAnoLetivo(academicContext.anoLetivoLabel),
      cursoId: turmaDestino?.curso_id,
      classeId: turmaDestino?.classe_id,
      valorGlobal: service?.valor_base,
    });
    const valorConfirmacao = targetPricing.valor;
    const confirmationExempt = Boolean(service?.ativo && targetPricing.origem === "classe" && valorConfirmacao === 0);
    if (!service || !service.ativo || (valorConfirmacao <= 0 && !confirmationExempt)) {
      return NextResponse.json({ ok: false, error: "O emolumento de rematrícula ainda não está configurado.", code: "REMATRICULA_PRICE_NOT_CONFIGURED" }, { status: 409 });
    }

    // Recovery takes precedence over a stale basket. A confirmed order already
    // associated with a reserved destination MUST NOT be charged again or
    // rejected because previously selected monthly fees are now paid.
    if (matriculaDestino?.id && !destinoJaAtivo) {
      const { data: pedidosJaConcedidos, error: pedidosConcedidosError } = await (supabase as any)
        .from("servico_pedidos")
        .select("id, contexto")
        .eq("escola_id", escolaId)
        .eq("aluno_id", body.aluno_id)
        .eq("servico_codigo", SERVICE_CODE)
        .eq("status", "granted")
        .order("created_at", { ascending: false })
        .limit(30);
      if (pedidosConcedidosError) throw pedidosConcedidosError;
      const pedidoDaReserva = (pedidosJaConcedidos ?? []).find((item: any) =>
        String(item.contexto?.origem_matricula_id ?? "") === origemMatriculaId &&
        String(item.contexto?.ano_letivo_id ?? "") === academicContext.anoLetivoId &&
        String(item.contexto?.destino_turma_id ?? "") === body.destino_turma_id &&
        String(item.contexto?.matricula_destino_id ?? "") === String(matriculaDestino?.id ?? ""),
      );
      if (pedidoDaReserva) {
        return NextResponse.json({
          ok: false,
          code: "REMATRICULA_RECONCILIATION_REQUIRED",
          error: "O pedido já está pago. A concluir a matrícula existente sem nova cobrança.",
          pedido_id: pedidoDaReserva.id,
        }, { status: 409 });
      }
    }

    let mensalidadesDestinoSelecionadas: any[] = [];
    let matriculaDestinoPreparadaId: string | null = matriculaDestino?.id ? String(matriculaDestino.id) : null;

    if (body.mensalidades_competencias.length > 0) {
      if (!matricula.session_id) {
        return NextResponse.json({
          ok: false,
          error: "A matrícula de origem não possui sessão académica válida para preparar o ano destino.",
          code: "REMATRICULA_SOURCE_SESSION_REQUIRED",
        }, { status: 409 });
      }

      const { data: reserva, error: reservaError } = await (supabase as any).rpc(
        "preparar_aluno_para_rematricula",
        {
          p_escola_id: escolaId,
          p_aluno_id: body.aluno_id,
          p_from_session_id: matricula.session_id,
          p_to_session_id: academicContext.anoLetivoId,
          p_turma_destino_id: body.destino_turma_id,
        },
      );
      if (reservaError || reserva?.ok !== true || !reserva?.matricula_id) {
        return NextResponse.json({
          ok: false,
          error: reservaError?.message ?? reserva?.erro ?? "Não foi possível preparar a matrícula destino.",
          code: "REMATRICULA_RESERVATION_REQUIRED",
        }, { status: 409 });
      }

      matriculaDestinoPreparadaId = String(reserva.matricula_id);
      const garantia = await garantirVinculoFinanceiro(
        supabase,
        escolaId,
        matriculaDestinoPreparadaId,
        academicContext.anoLetivoId,
      );
      if (!garantia.ok) {
        return NextResponse.json({
          ok: false,
          error: "A reserva foi preparada, mas o carnet do ano destino não pôde ser gerado.",
          code: "FINANCIAL_LINK_REQUIRED",
          details: garantia.error,
        }, { status: 409 });
      }

      const { data: mensalidadesDestino, error: mensalidadesDestinoError } = await supabase
        .from("mensalidades")
        .select("id, ano_referencia, mes_referencia, valor_previsto, valor, valor_pago_total, status, data_vencimento")
        .eq("escola_id", escolaId)
        .eq("aluno_id", body.aluno_id)
        .eq("matricula_id", matriculaDestinoPreparadaId)
        .order("ano_referencia", { ascending: true })
        .order("mes_referencia", { ascending: true });
      if (mensalidadesDestinoError) throw mensalidadesDestinoError;

      const abertas = (mensalidadesDestino ?? [])
        .map((row: any) => ({
          ...row,
          competencia: `${row.ano_referencia}-${String(row.mes_referencia).padStart(2, "0")}`,
          saldo: Math.max(
            Number(row.valor_previsto ?? row.valor ?? 0) - Number(row.valor_pago_total ?? 0),
            0,
          ),
        }))
        .filter((row: any) =>
          row.saldo > 0 &&
          !["pago", "isento", "cancelado"].includes(String(row.status ?? "").toLowerCase()),
        );

      const expectedPrefix = abertas
        .slice(0, body.mensalidades_competencias.length)
        .map((row: any) => row.competencia);
      if (
        expectedPrefix.length !== body.mensalidades_competencias.length ||
        expectedPrefix.some((competencia: string, index: number) =>
          competencia !== body.mensalidades_competencias[index],
        )
      ) {
        return NextResponse.json({
          ok: false,
          error: "As mensalidades do ano destino devem ser selecionadas em ordem cronológica, começando pela primeira competência em aberto.",
          code: "MENSALIDADES_SELECTION_ORDER_INVALID",
        }, { status: 409 });
      }

      mensalidadesDestinoSelecionadas = abertas.filter((row: any) =>
        body.mensalidades_competencias.includes(row.competencia),
      );
      if (mensalidadesDestinoSelecionadas.length !== body.mensalidades_competencias.length) {
        return NextResponse.json({
          ok: false,
          error: "Uma das mensalidades selecionadas não foi gerada na matrícula destino.",
          code: "MENSALIDADES_NOT_GENERATED",
        }, { status: 409 });
      }

      const { data: destinoAtualizado } = await supabase
        .from("matriculas")
        .select("id, turma_id, status, ativo")
        .eq("escola_id", escolaId)
        .eq("id", matriculaDestinoPreparadaId)
        .maybeSingle();
      matriculaDestino = destinoAtualizado ?? matriculaDestino;
    }

    const requestedItems = body.itens ?? [];
    const requestedKeys = new Set<string>();
    for (const item of requestedItems) {
      const key = `${item.tipo}:${item.id}`;
      if (requestedKeys.has(key)) {
        return NextResponse.json({ ok: false, error: "Existem itens duplicados no pagamento.", code: "PAYMENT_ITEMS_DUPLICATED" }, { status: 400 });
      }
      requestedKeys.add(key);
    }

    const extraMensalidadeIds = requestedItems
      .filter((item) => item.tipo === "mensalidade")
      .map((item) => item.id);
    const extraServicoIds = requestedItems
      .filter((item) => item.tipo === "servico" && item.id !== service.id)
      .map((item) => item.id);

    const [{ data: extraMensalidades }, { data: extraServicos }] = await Promise.all([
      extraMensalidadeIds.length > 0
        ? supabase
            .from("mensalidades")
            .select("id, mes_referencia, ano_referencia, valor_previsto, valor, valor_pago_total")
            .eq("escola_id", escolaId)
            .eq("aluno_id", body.aluno_id)
            .in("id", extraMensalidadeIds)
        : Promise.resolve({ data: [] }),
      extraServicoIds.length > 0
        ? supabase
            .from("servicos_escola")
            .select("id, nome, valor_base, ativo")
            .eq("escola_id", escolaId)
            .eq("ativo", true)
            .in("id", extraServicoIds)
        : Promise.resolve({ data: [] }),
    ]);

    if ((extraMensalidades ?? []).length !== extraMensalidadeIds.length || (extraServicos ?? []).length !== extraServicoIds.length) {
      return NextResponse.json({ ok: false, error: "Um ou mais itens do pagamento não pertencem ao aluno ou não estão disponíveis.", code: "PAYMENT_ITEMS_INVALID" }, { status: 409 });
    }

    const paymentItems = [
      ...mensalidadesDestinoSelecionadas.map((item: any) => ({
        id: String(item.id),
        tipo: "mensalidade" as const,
        nome: `Propina ${String(item.mes_referencia).padStart(2, "0")}/${item.ano_referencia}`,
        preco: item.saldo,
        matricula_destino_id: matriculaDestinoPreparadaId,
        competencia: item.competencia,
      })),
      ...(extraMensalidades ?? []).map((item: any) => ({
        id: String(item.id),
        tipo: "mensalidade" as const,
        nome: `Propina ${item.mes_referencia ?? ""}/${item.ano_referencia ?? ""}`.trim(),
        preco: Math.max(
          Number(item.valor_previsto ?? item.valor ?? 0) - Number(item.valor_pago_total ?? 0),
          0,
        ),
        origem_matricula_id: origemMatriculaId,
      })),
      ...(extraServicos ?? []).map((item: any) => ({
        id: String(item.id),
        tipo: "servico" as const,
        nome: String(item.nome),
        preco: Number(item.valor_base ?? 0),
      })),
      {
        id: String(service.id),
        tipo: "servico" as const,
        nome: String(service.nome),
        preco: valorConfirmacao,
      },
    ].filter((item) => item.preco > 0);

    const totalPagamento = paymentItems.reduce((total, item) => total + item.preco, 0);
    const paymentRequired = totalPagamento > 0;
    if (!confirmationExempt && !paymentRequired) {
      return NextResponse.json({ ok: false, error: "O pagamento não possui itens com valor válido.", code: "PAYMENT_ITEMS_EMPTY" }, { status: 409 });
    }

    const { data: pedidosExistentes, error: pedidosExistentesError } = await (supabase as any)
      .from("servico_pedidos")
      .select("id, status, reason_code, reason_detail, contexto")
      .eq("escola_id", escolaId)
      .eq("aluno_id", body.aluno_id)
      .eq("servico_codigo", SERVICE_CODE)
      .in("status", ["pending_payment", "granted"])
      .order("created_at", { ascending: false });
    // Se não conseguimos consultar pedidos existentes, nunca presumir
    // "não foi pago" e abrir outra cobrança.
    if (pedidosExistentesError) throw pedidosExistentesError;
    const pedidosDoAno = (pedidosExistentes ?? []).filter(
      (pedido: any) => pedido.contexto?.ano_letivo_id === academicContext.anoLetivoId
        || Number(pedido.contexto?.ano_letivo) === Number(academicContext.anoLetivoLabel.slice(0, 4)),
    );
    const pedidoExistente = pedidosDoAno.find(
      (pedido: any) => pedido.contexto?.origem === "portal_rematricula",
    ) ?? pedidosDoAno[0] ?? (pedidosExistentes ?? []).find(
      (pedido: any) => !pedido.contexto || Object.keys(pedido.contexto).length === 0,
    );
    const pedidoLegado = Boolean(
      pedidoExistente && (!pedidoExistente.contexto || Object.keys(pedidoExistente.contexto).length === 0),
    );
    if (pedidoLegado) {
      return NextResponse.json({ ok: false, error: "Existe um pedido antigo sem ano letivo identificado. Envie para reconciliação antes de criar uma nova taxa.", code: "REMATRICULA_LEGACY_REVIEW_REQUIRED", pedido_id: pedidoExistente.id }, { status: 409 });
    }
    if (pedidoExistente?.status === "granted") {
      const matriculaDestinoId = (pedidoExistente.contexto as any)?.matricula_destino_id;
      if (!matriculaDestinoId || !matriculaDestino?.id ||
          String(matriculaDestinoId) !== String(matriculaDestino.id)) {
        // Um pedido concedido não prova que a matrícula de destino foi
        // concluída para este aluno/escola/ano. Reconciliar sem recobrar.
        return NextResponse.json({
          ok: false,
          error: "Pagamento já confirmado; verifique o vínculo da matrícula de destino sem criar uma nova cobrança.",
          code: "REMATRICULA_RECONCILIATION_REQUIRED",
          pedido_id: pedidoExistente.id,
        }, { status: 409 });
      }
      if (!destinoJaAtivo) {
        return NextResponse.json({
          ok: false,
          code: "REMATRICULA_RECONCILIATION_REQUIRED",
          error: "O pagamento já existe; a matrícula ainda não foi ativada.",
          pedido_id: pedidoExistente.id,
        }, { status: 409 });
      }
      if ((pedidoExistente.contexto as any)?.academic_history_pending === true) {
        const historico = await registrarHistoricoOrigem(supabase as any, {
          escolaId,
          matriculaOrigemId: origemMatriculaId,
          conditional: academicEligibility.mode === "conditional",
          disciplinaIdsPendentes: academicEligibility.disciplinaIdsPendentes,
          resultadoEsperado: academicEligibility.mode === "repeat" ? "reprovado" : "aprovado",
        });
        if (!historico.ok) {
          return NextResponse.json({
            ok: false,
            status: "pending",
            error: "A rematrícula já foi concluída, mas o histórico académico da matrícula de origem ainda precisa ser reconciliado.",
            code: "ACADEMIC_HISTORY_PENDING",
            pedido_id: pedidoExistente.id,
            rematricula: { matricula_id: matriculaDestinoId },
            details: historico.error,
          }, { status: 202 });
        }
        await (supabase as any)
          .from("servico_pedidos")
          .update({
            reason_code: null,
            reason_detail: null,
            contexto: {
              ...(pedidoExistente.contexto ?? {}),
              academic_history_pending: false,
              academic_history_recorded_at: new Date().toISOString(),
            },
          })
          .eq("id", pedidoExistente.id)
          .eq("escola_id", escolaId);
      }

      const garantia = await garantirVinculoFinanceiro(supabase, escolaId, matriculaDestinoId, academicContext.anoLetivoId);
      if (!garantia.ok) {
        return NextResponse.json({
          ok: false,
          error: "O pagamento já foi confirmado, mas o vínculo financeiro ainda precisa de ser garantido antes de emitir o comprovativo.",
          code: "FINANCIAL_LINK_REQUIRED",
          pedido_id: pedidoExistente.id,
          details: garantia.error,
        }, { status: 409 });
      }
      const comprovante = await emitirComprovanteMatricula({
        supabase,
        escolaId,
        matriculaId: matriculaDestinoId,
        dataHoraEfetivacao: new Date().toISOString(),
        tipoOperacao: "rematricula",
        createdBy: user.id,
        audit: { portal: "secretaria", acao: "REMATRICULA_COMPROVANTE_REUTILIZADO" },
      });
      if (!comprovante.ok) {
        return NextResponse.json({
          ok: false,
          error: "O pagamento já foi confirmado, mas o comprovante ainda não foi emitido. Tente novamente sem nova cobrança.",
          code: "DOCUMENT_PENDING",
          pedido_id: pedidoExistente.id,
          comprovante,
        }, { status: 202 });
      }
      const reciboDocId = (pedidoExistente.contexto as any)?.recibo_doc_id;
      return NextResponse.json({
        ok: true,
        pedido_id: pedidoExistente.id,
        rematricula: { matricula_id: matriculaDestinoId, ano_letivo_id: academicContext.anoLetivoId, turma_id: (pedidoExistente.contexto as any)?.destino_turma_id },
        recibo: reciboDocId
          ? { ok: true, doc_id: reciboDocId, print_url: `/secretaria/documentos/${reciboDocId}/recibo/print` }
          : null,
        comprovante,
      });
    }
    if (pedidoExistente?.status === "pending_payment") {
      if (pedidoLegado) {
        return NextResponse.json({ ok: false, error: "Existe um pedido antigo sem ano letivo identificado. Envie para reconciliação antes de criar uma nova taxa.", code: "REMATRICULA_LEGACY_REVIEW_REQUIRED", pedido_id: pedidoExistente.id }, { status: 409 });
      }
      // Um pedido contextual sem reason_code e sem intent/pagamento é um
      // checkout abandonado. Pode ser encerrado com segurança antes de
      // prosseguir com o método escolhido no atendimento actual.
      let pagamentoAssociado = false;
      if (!pedidoExistente.contexto?.reason_code && !pedidoExistente.reason_code) {
        const { data: intents, error: intentsError } = await (supabase as any)
          .from("pagamento_intents")
          .select("id")
          .eq("escola_id", escolaId)
          .eq("servico_pedido_id", pedidoExistente.id)
          .limit(1);
        const { data: pagamentos, error: pagamentosError } = await (supabase as any)
          .from("pagamentos")
          .select("id, meta")
          .eq("escola_id", escolaId)
          .eq("aluno_id", body.aluno_id)
          .limit(50);
        // Nunca cancelar pedido/recomeçar cobrança quando as provas de
        // pagamento não puderam ser consultadas.
        if (intentsError || pagamentosError) throw intentsError ?? pagamentosError;
        pagamentoAssociado = Boolean(
          (intents ?? []).length > 0 ||
          (pagamentos ?? []).some((pagamento: any) =>
            pagamento.meta?.pedido_id === pedidoExistente.id ||
            pagamento.meta?.servico_pedido_id === pedidoExistente.id,
          ),
        );
        if (!pagamentoAssociado) {
          const { error: cancelError } = await (supabase as any).rpc("balcao_cancelar_pedido", {
            p_pedido_id: pedidoExistente.id,
            p_reason: "Pedido pendente sem pagamento encerrado antes de nova tentativa no Balcão",
          });
          if (cancelError) throw cancelError;
        }
      }
      if (pagamentoAssociado || pedidoExistente.reason_code) {
        return NextResponse.json({ ok: false, error: "Já existe uma rematrícula em pagamento para este aluno e ano.", code: "PAYMENT_IN_PROGRESS", pedido_id: pedidoExistente.id }, { status: 409 });
      }
    }

    // Regra financeira obrigatória: nenhuma rematrícula nova/reconfirmação
    // pode avançar enquanto existir saldo pendente na matrícula de origem.
    // A taxa de rematrícula é um serviço separado e não liquida mensalidades.
    const { data: mensalidadesOrigem, error: mensalidadesError } = await supabase
      .from("mensalidades")
      .select("status, valor_previsto, valor, valor_pago_total, data_vencimento, mes_referencia, ano_referencia")
      .eq("escola_id", escolaId)
      .eq("aluno_id", body.aluno_id)
      .in("matricula_id", priorYears.ids.length ? priorYears.ids : [origemMatriculaId]);
    if (mensalidadesError) throw mensalidadesError;

    // O gate financeiro bloqueia apenas dívida vencida da matrícula de origem.
    // Cobranças futuras podem coexistir com a rematrícula sem virar inadimplência.
    const overdueDebt = await resolveRematriculaDebtGate(supabase, escolaId, mensalidadesOrigem ?? [], operatingProfile);
    const mensalidadesPendentes = overdueDebt.rows;
    if (mensalidadesPendentes.length > 0) {
      const total = overdueDebt.total;
      return NextResponse.json({
        ok: false,
        error: "Regularize os saldos vencidos da matrícula de origem antes de rematricular.",
        code: "REMATRICULA_DEBT_REQUIRED",
        debt: { count: mensalidadesPendentes.length, total },
      }, { status: 409 });
    }

    // A matrícula já promovida mantém a turma/classe de destino. Antes de
    // cobrar a taxa, garantimos os vínculos financeiros dessa mesma matrícula:
    // início no calendário lectivo e carnê individual idempotente.
    let vinculoFinanceiro: { inicio: string; mensalidades_geradas: number } | null = null;
    if (reconfirmacaoApenas && matriculaDestino) {
      const garantia = await garantirVinculoFinanceiro(supabase, escolaId, matriculaDestino.id, academicContext.anoLetivoId);
      if (!garantia.ok) {
        return NextResponse.json({
          ok: false,
          error: "Não foi possível garantir as mensalidades da matrícula 2026 antes do pagamento.",
          code: "FINANCIAL_LINK_REQUIRED",
          details: garantia.error,
        }, { status: 409 });
      }
      vinculoFinanceiro = {
        inicio: garantia.inicio,
        mensalidades_geradas: garantia.mensalidades_geradas,
      };
    }

    const { data: pedido, error: pedidoError } = await (supabase as any)
      .from("servico_pedidos")
      .insert({
        escola_id: escolaId,
        aluno_id: body.aluno_id,
        matricula_id: origemMatriculaId,
        servico_escola_id: service.id,
        status: paymentRequired ? "pending_payment" : "granted",
        reason_code: paymentRequired ? "PAYMENT_IN_PROGRESS" : null,
        servico_codigo: SERVICE_CODE,
        servico_nome: service.nome,
        valor_cobrado: totalPagamento,
        contexto: {
          origem: "rematricula_balcao",
          origem_matricula_id: origemMatriculaId,
          ano_letivo_id: academicContext.anoLetivoId,
          destino_turma_id: body.destino_turma_id,
          destino_curso_id: turmaDestino?.curso_id ?? null,
          destino_classe_id: turmaDestino?.classe_id ?? null,
          valor_origem: targetPricing.origem,
          reconfirmacao_apenas: reconfirmacaoApenas,
          vinculo_financeiro: vinculoFinanceiro,
          regra_academica: "raa_autoriza_etapa_seguinte",
          raa_decision: raaAtual?.decision ?? null,
          raa_destino: raaAtual?.destino ?? null,
          raa_disciplina_ids_pendentes: academicEligibility.disciplinaIdsPendentes,
          mensalidades_competencias: body.mensalidades_competencias,
          matricula_destino_preparada_id: matriculaDestinoPreparadaId,
          idempotency_key: idempotencyKey,
        },
        created_by: user.id,
      })
      .select("id, contexto")
      .single();
    if (pedidoError?.code === "23505") {
      return NextResponse.json({
        ok: false,
        code: "PAYMENT_IN_PROGRESS",
        error: "Já existe uma operação de rematrícula para este aluno e ano. Atualize o atendimento antes de cobrar.",
      }, { status: 409 });
    }
    if (pedidoError) throw pedidoError;

    let paymentJson: any = { data: null };
    if (paymentRequired) {
      const result = await processRematriculaPayment(processarPagamentoSecretaria, request, idempotencyKey, {
        aluno_id: body.aluno_id,
        matricula_id: origemMatriculaId,
        ano_letivo_id: academicContext.anoLetivoId,
        pedido_id: pedido.id,
        origem: "rematricula_balcao",
        metodo_pagamento: body.metodo!,
        detalhes: {
          referencia: body.reference ?? null,
          evidencia_url: body.evidence_url ?? null,
          gateway_ref: body.gateway_ref ?? null,
        },
        itens: paymentItems,
        mensalidades_competencias: body.mensalidades_competencias,
      });
      if (result.kind !== "accepted") {
        const uncertain = result.kind === "uncertain";
        const code = uncertain ? "PAYMENT_SETTLEMENT_REQUIRED" : "PAYMENT_FAILED";
        const error = uncertain
          ? "O registo do pagamento precisa de conferência. Verifique o caixa antes de cobrar novamente."
          : "Não foi possível registar o pagamento. Confira os dados no caixa antes de tentar de novo.";
        const { error: updateError } = await (supabase as any).from("servico_pedidos")
          .update({ status: uncertain ? "pending_payment" : "canceled", reason_code: code, reason_detail: error })
          .eq("id", pedido.id).eq("escola_id", escolaId).eq("status", "pending_payment")
          .eq("reason_code", "PAYMENT_IN_PROGRESS");
        if (updateError) console.error("[REMATRICULA-BALCAO][PAYMENT_STATE]", updateError.code);
        return NextResponse.json({ ok: false, error, code, pedido_id: pedido.id }, { status: uncertain ? 503 : result.status });
      }
      paymentJson = result.payload;

      // No balcão, dinheiro em numerário foi efetivamente recebido pela
      // secretaria. A taxa não pode permanecer como pendente por ausência de
      // callback externo; eventuais falhas posteriores são reconciliação de
      // matrícula, nunca nova cobrança.
      if (body.metodo === "cash") {
        const paymentStatus = String(paymentJson?.data?.status ?? "").toLowerCase();
        if (!["settled", "confirmed", "paid", "succeeded", "confirmado", "recebido", "pago"].includes(paymentStatus)) {
          await (supabase as any).from("servico_pedidos").update({
            status: "pending_payment",
            reason_code: "CASH_SETTLEMENT_FAILED",
            reason_detail: "O recebimento em numerário não foi liquidado pelo financeiro.",
          }).eq("id", pedido.id).eq("escola_id", escolaId);
          return NextResponse.json({ ok: false, error: "O numerário não foi liquidado. Não prossiga sem confirmar o recebimento.", code: "CASH_SETTLEMENT_FAILED" }, { status: 409 });
        }
        await (supabase as any).from("servico_pedidos").update({
          status: "granted",
          reason_code: null,
          reason_detail: null,
        }).eq("id", pedido.id).eq("escola_id", escolaId).eq("status", "pending_payment");
      }

      // No Balcão, o método foi confirmado pela secretária. Métodos não-cash
      // chegam inicialmente como pending na função financeira genérica, mas a
      // rematrícula só pode concluir depois da liquidação e do recibo físico.
      const pagamentoId = String(paymentJson?.data?.id ?? "");
      if (!pagamentoId) {
        await (supabase as any).from("servico_pedidos").update({
          status: "pending_payment",
          reason_code: "PAYMENT_SETTLEMENT_REQUIRED",
          reason_detail: "O pagamento foi registado sem identificador para liquidação.",
        }).eq("id", pedido.id).eq("escola_id", escolaId);
        return NextResponse.json({
          ok: false,
          error: "O pagamento precisa de confirmação financeira antes de concluir.",
          code: "PAYMENT_SETTLEMENT_REQUIRED",
          pedido_id: pedido.id,
        }, { status: 409 });
      }
      if (String(paymentJson?.data?.status ?? "").toLowerCase() !== "settled") {
        const { data: pagamentoLiquidado, error: liquidacaoError } = await (supabase as any).rpc("financeiro_settle_pagamento", {
          p_escola_id: escolaId,
          p_pagamento_id: pagamentoId,
          p_settle_meta: {
            origem: "rematricula_balcao",
            confirmado_no_balcao: true,
            confirmado_por: user.id,
          },
        });
        if (liquidacaoError || !pagamentoLiquidado) {
          await (supabase as any).from("servico_pedidos").update({
            status: "pending_payment",
            reason_code: "PAYMENT_SETTLEMENT_REQUIRED",
            reason_detail: liquidacaoError?.message ?? "A liquidação não devolveu um pagamento válido.",
          }).eq("id", pedido.id).eq("escola_id", escolaId);
          return NextResponse.json({
            ok: false,
            error: "O pagamento foi registado, mas ainda não foi liquidado. Não é possível emitir os documentos.",
            code: "PAYMENT_SETTLEMENT_REQUIRED",
            pedido_id: pedido.id,
          }, { status: 409 });
        }
        paymentJson.data = pagamentoLiquidado;
      }

      if (!paymentJson?.recibo?.ok || !paymentJson.recibo.print_url) {
        const { data: reciboData, error: reciboError } = await (supabase as any).rpc("emitir_recibo_servicos", {
          p_pagamento_id: pagamentoId,
        });
        const recibo = reciboData as any;
        const reciboDocId = recibo?.doc_id ? String(recibo.doc_id) : null;
        if (reciboError || recibo?.ok !== true || !reciboDocId) {
          await (supabase as any).from("servico_pedidos").update({
            status: "pending_payment",
            reason_code: "RECEIPT_PENDING",
            reason_detail: reciboError?.message ?? recibo?.erro ?? "O recibo não foi emitido.",
          }).eq("id", pedido.id).eq("escola_id", escolaId);
          return NextResponse.json({
            ok: false,
            error: "Pagamento liquidado, mas o recibo ainda não foi emitido. O comprovativo não será concluído sem os dois documentos.",
            code: "RECEIPT_PENDING",
            pedido_id: pedido.id,
          }, { status: 409 });
        }
        paymentJson.recibo = {
          ok: true,
          doc_id: reciboDocId,
          public_id: recibo.public_id ?? null,
          print_url: `/secretaria/documentos/${reciboDocId}/recibo/print`,
        };
      }
    }

    // O antigo bypass "lançar notas depois" foi removido do fluxo normal.
    // Qualquer operação histórica excepcional é tratada exclusivamente pela
    // rota de reconciliação; novas rematrículas chegam aqui apenas com RAA aprovado.
    let matriculaDestinoId = "";

    let finalizacao: any;
    let finalizacaoError: any = null;

    if (reconfirmacaoApenas && matriculaDestino) {
      matriculaDestinoId = String(matriculaDestino.id);
      finalizacao = { ok: true, matricula_id: matriculaDestinoId };
      await (supabase as any).from("servico_pedidos").update({
        status: "granted",
        matricula_id: matriculaDestinoId,
        contexto: {
          ...(pedido.contexto ?? {}),
          matricula_destino_id: matriculaDestinoId,
          destino_turma_id: matriculaDestino.turma_id,
          reconfirmacao_apenas: true,
          recibo_doc_id: paymentJson.recibo?.doc_id ?? null,
          vinculo_financeiro: vinculoFinanceiro,
        },
      }).eq("id", pedido.id).eq("escola_id", escolaId);
    } else if (matriculaDestino && reclassificacao) {
      const result = await (supabase as any).rpc("finalistas_matricular_novo_ciclo", {
        p_escola_id: escolaId,
        p_reclassificacao_ids: [reclassificacao.id],
        p_turma_destino_id: body.destino_turma_id,
        p_motivo: "Continuidade confirmada e taxa de reconfirmação paga no Balcão",
      });
      finalizacao = result.data;
      finalizacaoError = result.error;
      if (finalizacao?.ok) {
        matriculaDestinoId = String(matriculaDestino.id);
        await (supabase as any)
          .from("servico_pedidos")
          .update({
            status: "granted",
            matricula_id: matriculaDestinoId,
            contexto: {
              ...(pedido.contexto ?? {}),
              matricula_destino_id: matriculaDestinoId,
              destino_turma_id: body.destino_turma_id,
              finalista: true,
              decisao: "matriculado_novo_ciclo",
            },
          })
          .eq("id", pedido.id)
          .eq("escola_id", escolaId);
      }
    } else if (matriculaDestino) {
      // A promoção cria apenas uma reserva pendente. A mesma transação que
      // confirma a taxa deve ativar a matrícula e iniciar o seu ciclo financeiro.
      const result = await (supabase as any).rpc("finalizar_rematricula_balcao", {
        p_escola_id: escolaId,
        p_aluno_id: body.aluno_id,
        p_matricula_origem_id: origemMatriculaId,
        p_ano_letivo_id: academicContext.anoLetivoId,
        p_destino_turma_id: body.destino_turma_id,
        p_pedido_id: pedido.id,
      });
      finalizacao = result.data;
      finalizacaoError = result.error;
      matriculaDestinoId = String(finalizacao?.matricula_id ?? matriculaDestino.id);
    } else {
      const result = await (supabase as any).rpc("finalizar_rematricula_balcao", {
        p_escola_id: escolaId,
        p_aluno_id: body.aluno_id,
        p_matricula_origem_id: origemMatriculaId,
        p_ano_letivo_id: academicContext.anoLetivoId,
        p_destino_turma_id: body.destino_turma_id,
        p_pedido_id: pedido.id,
      });
      finalizacao = result.data;
      finalizacaoError = result.error;
      matriculaDestinoId = String(finalizacao?.matricula_id ?? "");
    }
    if (finalizacaoError || !finalizacao?.ok) {
      const reason = finalizacaoError?.message || finalizacao?.erro || "Falha ao concluir a matrícula destino";
      await (supabase as any).from("servico_pedidos").update({ status: "pending_payment", reason_code: "REMATRICULA_RECONCILIATION_REQUIRED", reason_detail: reason }).eq("id", pedido.id).eq("escola_id", escolaId);
      return NextResponse.json({
        ok: false,
        error: "Pagamento confirmado, mas a matrícula precisa de reconciliação.",
        code: "REMATRICULA_RECONCILIATION_REQUIRED",
        reconciliation_reason: reason,
        payment: paymentJson.data ?? null,
        pedido_id: pedido.id,
      }, { status: 409 });
    }
    matriculaDestinoId = String(finalizacao.matricula_id ?? matriculaDestinoId);

    if (!reconfirmacaoApenas) {
      const historico = await registrarHistoricoOrigem(supabase as any, {
        escolaId,
        matriculaOrigemId: origemMatriculaId,
        conditional: academicEligibility.mode === "conditional",
        disciplinaIdsPendentes: academicEligibility.disciplinaIdsPendentes,
        resultadoEsperado: academicEligibility.mode === "repeat" ? "reprovado" : "aprovado",
      });
      if (!historico.ok) {
        const contextoAtual = {
          ...(pedido.contexto ?? {}),
          matricula_destino_id: matriculaDestinoId,
          academic_history_pending: true,
        };
        await (supabase as any)
          .from("servico_pedidos")
          .update({
            reason_code: "ACADEMIC_HISTORY_PENDING",
            reason_detail: historico.error,
            contexto: contextoAtual,
          })
          .eq("id", pedido.id)
          .eq("escola_id", escolaId);

        return NextResponse.json({
          ok: false,
          status: "pending",
          error: "Pagamento e matrícula confirmados, mas o histórico académico da matrícula de origem precisa de reconciliação.",
          code: "ACADEMIC_HISTORY_PENDING",
          pedido_id: pedido.id,
          payment: paymentJson.data ?? null,
          rematricula: { matricula_id: matriculaDestinoId },
          details: historico.error,
        }, { status: 202 });
      }

      await (supabase as any)
        .from("servico_pedidos")
        .update({
          reason_code: null,
          reason_detail: null,
          contexto: {
            ...(pedido.contexto ?? {}),
            matricula_destino_id: matriculaDestinoId,
            academic_history_pending: false,
            academic_history_recorded_at: new Date().toISOString(),
          },
        })
        .eq("id", pedido.id)
        .eq("escola_id", escolaId);
    }

    // Para uma matrícula criada agora, a mesma garantia é executada depois
    // da finalização, antes de qualquer comprovativo. Se houver falha, o
    // pedido concedido pode ser retomado sem nova cobrança pela ramificação
    // acima.
    if (!reconfirmacaoApenas) {
      const garantia = await garantirVinculoFinanceiro(supabase, escolaId, matriculaDestinoId, academicContext.anoLetivoId);
      if (!garantia.ok) {
        return NextResponse.json({
          ok: false,
          error: "Pagamento confirmado, mas o vínculo financeiro da matrícula destino precisa de ser concluído antes do comprovativo.",
          code: "FINANCIAL_LINK_REQUIRED",
          pedido_id: pedido.id,
          payment: paymentJson.data ?? null,
          details: garantia.error,
        }, { status: 409 });
      }
    }

    const comprovante = await emitirComprovanteMatricula({
      supabase,
      escolaId,
      matriculaId: matriculaDestinoId,
      dataHoraEfetivacao: new Date().toISOString(),
      tipoOperacao: "rematricula",
      itensPagos: paymentItems.map((item) => ({
        descricao: item.nome,
        valor: item.preco,
        tipo: item.tipo,
      })),
      createdBy: user.id,
      audit: { portal: "secretaria", acao: "REMATRICULA_COMPROVANTE_EMITIDO" },
    });
    if (!comprovante.ok) {
      return NextResponse.json({ ok: false, error: "Pagamento e recibo confirmados, mas o comprovante precisa ser emitido. Tente novamente sem nova cobrança.", code: "DOCUMENT_PENDING", pedido_id: pedido.id, payment: paymentJson.data ?? null, comprovante }, { status: 202 });
    }

    recordAuditServer({
      escolaId,
      portal: "secretaria",
      acao: "REMATRICULA_BALCAO_CONCLUIDA",
      entity: "matriculas",
      entityId: matriculaDestinoId,
      details: {
        aluno_id: body.aluno_id,
        ano_letivo_id: academicContext.anoLetivoId,
        destino_turma_id: body.destino_turma_id,
        pedido_id: pedido.id,
        pagamento_id: paymentJson.data?.id ?? null,
        documento_id: comprovante.docId,
      },
    }).catch(() => null);

    return NextResponse.json({
      ok: true,
      pedido_id: pedido.id,
      rematricula: { matricula_id: matriculaDestinoId, ano_letivo_id: academicContext.anoLetivoId, turma_id: body.destino_turma_id },
      pagamento: paymentJson.data ?? null,
      recibo: paymentJson.recibo ?? null,
      comprovante,
    });
  } catch (error) {
    if (error instanceof AcademicYearContextError) return errorResponse(error);
    const message = errorMessage(error);
    console.error("[REMATRICULA-BALCAO]", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
