import { executarValidacoesFechamento } from "@/app/api/secretaria/fechamento-academico/validacoes/engine";
import { assertAuthorizedClosurePreflight } from "@/lib/secretaria/fechamento-execution-contract";
import { readCanonicalCutoverTargetReview } from "@/lib/academico/validate-canonical-cutover";
import { readClosureEnrollments } from "./closure-enrollments.server";

export const ESTADOS_FECHAMENTO = {
  PENDING_VALIDATION: "PENDING_VALIDATION",
  CLOSING_PERIOD: "CLOSING_PERIOD",
  FINALIZING_ENROLLMENTS: "FINALIZING_ENROLLMENTS",
  GENERATING_HISTORY: "GENERATING_HISTORY",
  OPENING_NEXT_PERIOD: "OPENING_NEXT_PERIOD",
  DONE: "DONE",
  FAILED: "FAILED",
} as const;

export type EstadoFechamento = (typeof ESTADOS_FECHAMENTO)[keyof typeof ESTADOS_FECHAMENTO];

type SupabaseClient = any;

export type ClosureQueueStep = {
    run_id: string;
    escola_id: string;
    executor_user_id: string;
    etapa: EstadoFechamento;
    status: "STARTED" | "DONE" | "FAILED";
    contexto?: Record<string, unknown>;
    error_message?: string | null;
  };

export interface ClosureQueueWriter {
  setState(state: EstadoFechamento, patch?: Record<string, unknown>): Promise<void>;
  step(payload: ClosureQueueStep): Promise<void>;
}

export async function insertStep(
  supabase: SupabaseClient,
  payload: ClosureQueueStep,
  queue?: ClosureQueueWriter,
) {
  if (queue) return queue.step(payload);
  const {error:stepError}=await supabase.from("fechamento_academico_job_steps").insert({
    run_id: payload.run_id,
    escola_id: payload.escola_id,
    executor_user_id: payload.executor_user_id,
    etapa: payload.etapa,
    status: payload.status,
    contexto: payload.contexto ?? {},
    error_message: payload.error_message ?? null,
  });

  if(stepError)throw stepError;
  const {error:auditError}=await supabase.from("audit_logs").insert({
    escola_id: payload.escola_id,
    actor_id: payload.executor_user_id,
    action: "FECHAMENTO_ACADEMICO_STEP",
    entity: "fechamento_academico_jobs",
    entity_id: payload.run_id,
    portal: "secretaria",
    details: {
      etapa: payload.etapa,
      status: payload.status,
      ...(payload.contexto ?? {}),
      ...(payload.error_message ? { error: payload.error_message } : {}),
    },
  });
  if(auditError)throw auditError;
}

export async function setJobState(
  supabase: SupabaseClient,
  scope: {runId:string;escolaId:string},
  estado: EstadoFechamento,
  patch?: Record<string, unknown>,
  queue?: ClosureQueueWriter,
) {
  if (queue) return queue.setState(estado, patch);
  const {data,error}=await supabase
    .from("fechamento_academico_jobs")
    .update({ estado, updated_at: new Date().toISOString(), ...(patch ?? {}) })
    .eq("escola_id",scope.escolaId).eq("run_id",scope.runId).select("run_id").maybeSingle();
  if(error||!data)throw error??new Error("O estado do fecho não foi actualizado.");
}

export async function runFechamentoOrchestration(params: {
  supabase: SupabaseClient;
  runId: string;
  escolaId: string;
  executorUserId: string;
  acao: "fechar_trimestre" | "fechar_ano";
  anoLetivoId: string;
  periodoLetivoId?: string;
  turmaIds: string[];
  matriculaIds: string[];
  motivo?: string;
  allowReabertoOverride?: boolean;
  approvedCriticalKeys?: string[];
  queue?: ClosureQueueWriter;
}) {
  const { supabase, runId, escolaId, executorUserId, acao, anoLetivoId, periodoLetivoId } = params;
  // Business reads/RPCs always use the live actor client. Only queue metadata
  // flows through the optional machine writer bound to this claimed job.
  const writeState=(state:EstadoFechamento,patch?:Record<string,unknown>)=>setJobState(supabase,{runId,escolaId},state,patch,params.queue);
  const writeStep=(payload:ClosureQueueStep)=>insertStep(supabase,payload,params.queue);
  let turmaIds=[...params.turmaIds];
  if(!turmaIds.length){
    const {data,error,count}=await supabase.from("turmas").select("id",{count:"exact"})
      .eq("escola_id",escolaId).eq("session_id",anoLetivoId).eq("ano_letivo_id",anoLetivoId)
      .order("id",{ascending:true}).limit(1000);
    if(error||!data?.length||count!==data.length)throw new Error("Não foi possível confirmar todas as turmas do fecho.");
    turmaIds=data.map((t:{id:string})=>t.id);
  }

  let annualTarget: { id: string; ano: number } | null = null;
  // Check the next MED year before closing *any* student records. A late
  // failure to activate the next session would otherwise leave this run
  // partially finalized with no usable course calendar.
  if (acao === "fechar_ano") {
    const { data: source, error: sourceError } = await supabase.from("anos_letivos")
      .select("ano,ativo").eq("escola_id", escolaId).eq("id", anoLetivoId).single();
    if (sourceError || !source || !source.ativo) throw sourceError ?? new Error("Ano de origem não encontrado.");
    const { data: next, error: nextError } = await supabase.from("anos_letivos")
      .select("id,ano,ativo,arquivado_em").eq("escola_id", escolaId).eq("ano", source.ano + 1).maybeSingle();
    if (nextError) throw nextError;
    if (!next || next.ativo || next.arquivado_em) throw new Error("O ano lectivo de destino ainda não está disponível para a virada.");
    const { data: released, error: releaseError } = await supabase.rpc("academic_year_transition_is_released", {
      p_escola_id: escolaId, p_ano_base: next.ano, p_from_session_id: anoLetivoId,
    });
    if (releaseError) throw releaseError;
    if (released !== true) throw new Error("Aguarde a liberação da virada do ano lectivo pelo KLASSE.");
    annualTarget = { id: next.id, ano: next.ano };
    if (next.ano >= 2026) {
      const review = await readCanonicalCutoverTargetReview(supabase as any, {
        escolaId, targetYearId: next.id,
      });
      if (!review.ready) {
        throw new Error(`O calendário do ano seguinte exige conciliação: ${review.blockers.join("; ")}`);
      }
    }
  }

  const preflight = await executarValidacoesFechamento({
    supabase,
    escolaId,
    acao,
    anoLetivoId,
    periodoLetivoId,
    turmaIds,
    runId,
    allowReabertoOverride: params.allowReabertoOverride,
    strict:Boolean(params.queue),
  });

  const legalSnapshotBlockers = preflight.pendencias.filter((p) => p.regra === "SNAPSHOT_LEGAL_CONFLITO");
  if (legalSnapshotBlockers.length > 0) {
    await writeState(ESTADOS_FECHAMENTO.FAILED, {
      finished_at: new Date().toISOString(),
      errors: legalSnapshotBlockers.map((p) => ({
        stage: ESTADOS_FECHAMENTO.PENDING_VALIDATION,
        matricula_id: p.matricula_id,
        error: p.mensagem,
      })),
    });

    throw new Error("Snapshot legal já congelado para uma ou mais matrículas. Reabertura auditada é obrigatória.");
  }

  assertAuthorizedClosurePreflight(preflight, params.approvedCriticalKeys);

  let matriculaIds = [...params.matriculaIds];

  await writeState(ESTADOS_FECHAMENTO.CLOSING_PERIOD);
  await writeStep({
    run_id: runId,
    escola_id: escolaId,
    executor_user_id: executorUserId,
    etapa: ESTADOS_FECHAMENTO.CLOSING_PERIOD,
    status: "STARTED",
    contexto: { turma_ids: turmaIds, periodo_letivo_id: periodoLetivoId ?? null },
  });

  const fechamentoErrors: Array<{ stage: string; turma_id?: string; matricula_id?: string; error: string }> = [];
  if (acao === "fechar_trimestre") {
    if (!periodoLetivoId) throw new Error("periodo_letivo_id é obrigatório para fechar_trimestre.");
    for (const turmaId of turmaIds) {
      const { error } = await supabase.rpc("fechar_periodo_academico", {
        p_escola_id: escolaId,
        p_turma_id: turmaId,
        p_periodo_letivo_id: periodoLetivoId,
      });
      if (error) fechamentoErrors.push({ stage: ESTADOS_FECHAMENTO.CLOSING_PERIOD, turma_id: turmaId, error: error.message });
    }
  }

  await writeStep({
    run_id: runId,
    escola_id: escolaId,
    executor_user_id: executorUserId,
    etapa: ESTADOS_FECHAMENTO.CLOSING_PERIOD,
    status: fechamentoErrors.length > 0 ? "FAILED" : "DONE",
    contexto: { failed_turmas: fechamentoErrors.filter((x) => x.turma_id).length },
    error_message: fechamentoErrors.length > 0 ? "Falha ao fechar uma ou mais turmas." : null,
  });

  if (fechamentoErrors.length > 0) {
    await writeState(ESTADOS_FECHAMENTO.FAILED, {
      finished_at: new Date().toISOString(), errors: fechamentoErrors,
    });
    throw new Error("O fecho do período falhou. Nenhuma matrícula será finalizada nesta execução.");
  }

  // A trimester consolidates its period; only the annual path finalises
  // enrolments, freezes legal history and opens the next academic year.
  if(acao==="fechar_trimestre"){
    await writeState(ESTADOS_FECHAMENTO.DONE,{
      finished_at:new Date().toISOString(),errors:[],counters:{total_turmas:turmaIds.length,turmas_fechadas:turmaIds.length},
    });
    if (!params.queue) await writeStep({run_id:runId,escola_id:escolaId,executor_user_id:executorUserId,
      etapa:ESTADOS_FECHAMENTO.DONE,status:"DONE",contexto:{acao,total_turmas:turmaIds.length}});
    return {failed:false,errors:[],matriculaIds:[]};
  }

  await writeState(ESTADOS_FECHAMENTO.FINALIZING_ENROLLMENTS);
  await writeStep({
    run_id: runId,
    escola_id: escolaId,
    executor_user_id: executorUserId,
    etapa: ESTADOS_FECHAMENTO.FINALIZING_ENROLLMENTS,
    status: "STARTED",
  });

  if (matriculaIds.length === 0) {
    const matriculas = await readClosureEnrollments(supabase, {escolaId,anoLetivoId,turmaIds});
    matriculaIds = matriculas.map(m => m.id);
  }

  const finalizeErrors: Array<{ stage: string; turma_id?: string; matricula_id?: string; error: string }> = [];
  for (const matriculaId of matriculaIds) {
    const { data, error } = await supabase.rpc("finalizar_matricula_blindada", {
      p_escola_id: escolaId,
      p_matricula_id: matriculaId,
      p_motivo: params.motivo ?? "Fechamento académico pelo GradeEngine.",
      p_is_override_manual: false,
      p_status_override: null,
    });
    // RPCs return { ok:false, status:"incompleto" } for missing evidence:
    // an HTTP 200 without a PostgREST error is not a successful close.
    if (error || data?.ok !== true || data?.status === "incompleto") {
      const motivos = Array.isArray(data?.motivos) ? data.motivos.join("; ") : null;
      finalizeErrors.push({
        stage: ESTADOS_FECHAMENTO.FINALIZING_ENROLLMENTS,
        matricula_id: matriculaId,
        error: error?.message ?? motivos ?? data?.message ?? "Resultado académico incompleto; conferir pautas e disciplinas.",
      });
    }
  }

  await writeStep({
    run_id: runId,
    escola_id: escolaId,
    executor_user_id: executorUserId,
    etapa: ESTADOS_FECHAMENTO.FINALIZING_ENROLLMENTS,
    status: finalizeErrors.length > 0 ? "FAILED" : "DONE",
    contexto: { failed_matriculas: finalizeErrors.length, total_matriculas: matriculaIds.length },
    error_message: finalizeErrors.length > 0 ? "Falha ao finalizar uma ou mais matrículas." : null,
  });

  // A single unverified result blocks the legal freeze and year rollover.
  // Preserve valid previous progress in the job, but never report a partial
  // batch as DONE or mutate the active academic-year pointer.
  if (fechamentoErrors.length > 0 || finalizeErrors.length > 0) {
    const errors = [...fechamentoErrors, ...finalizeErrors];
    await writeState(ESTADOS_FECHAMENTO.FAILED, {
      finished_at: new Date().toISOString(),
      errors,
      counters: {
        total_matriculas: matriculaIds.length,
        matriculas_finalizadas: matriculaIds.length - finalizeErrors.length,
        historicos_gerados: 0,
        motivo: "Academic evidence verification failed; year rollover and legal snapshot are blocked",
      },
    });
    return { failed: true, errors, matriculaIds };
  }

  await writeState(ESTADOS_FECHAMENTO.GENERATING_HISTORY);
  await writeStep({
    run_id: runId,
    escola_id: escolaId,
    executor_user_id: executorUserId,
    etapa: ESTADOS_FECHAMENTO.GENERATING_HISTORY,
    status: "STARTED",
  });

  const historyErrors: Array<{ stage: string; turma_id?: string; matricula_id?: string; error: string }> = [];
  for (const matriculaId of matriculaIds) {
    const { error } = await supabase.rpc("gerar_historico_anual", { p_matricula_id: matriculaId });
    if (error) historyErrors.push({ stage: ESTADOS_FECHAMENTO.GENERATING_HISTORY, matricula_id: matriculaId, error: error.message });
  }

  if (historyErrors.length === 0 && matriculaIds.length > 0) {
    const { error: snapshotLockError } = await supabase.rpc("historico_set_snapshot_state", {
      p_escola_id: escolaId,
      p_matricula_ids: matriculaIds,
      p_ano_letivo_id: anoLetivoId,
      p_novo_estado: "fechado",
      p_motivo: params.motivo ?? "Congelamento legal após geração do histórico.",
      p_run_id: runId,
    });
    if (snapshotLockError) {
      historyErrors.push({ stage: ESTADOS_FECHAMENTO.GENERATING_HISTORY, error: `Falha ao congelar snapshot legal: ${snapshotLockError.message}` });
    }
  }

  await writeStep({
    run_id: runId,
    escola_id: escolaId,
    executor_user_id: executorUserId,
    etapa: ESTADOS_FECHAMENTO.GENERATING_HISTORY,
    status: historyErrors.length > 0 ? "FAILED" : "DONE",
    contexto: { failed_matriculas: historyErrors.length },
    error_message: historyErrors.length > 0 ? "Falha ao gerar histórico anual de uma ou mais matrículas." : null,
  });

  if (historyErrors.length > 0) {
    const errors = [...fechamentoErrors, ...finalizeErrors, ...historyErrors];
    await writeState(ESTADOS_FECHAMENTO.FAILED, {
      finished_at: new Date().toISOString(),
      errors,
      counters: {
        total_matriculas: matriculaIds.length,
        matriculas_finalizadas: matriculaIds.length,
        historicos_gerados: Math.max(0, matriculaIds.length - historyErrors.length),
        motivo: "Legal history snapshot incomplete; year rollover blocked",
      },
    });
    return { failed: true, errors, matriculaIds };
  }

  await writeState(ESTADOS_FECHAMENTO.OPENING_NEXT_PERIOD);
  await writeStep({
    run_id: runId,
    escola_id: escolaId,
    executor_user_id: executorUserId,
    etapa: ESTADOS_FECHAMENTO.OPENING_NEXT_PERIOD,
    status: "STARTED",
  });

  // Closing a trimester never changes the next trimester's grade deadline.
  // This also protects legacy years: an explicit deadline adjustment must
  // use the existing authorized period RPC, not a direct table write.
  if (acao === "fechar_ano") {
    if (!annualTarget) throw new Error("O ano lectivo de destino não foi validado.");
    if (annualTarget.ano >= 2026) {
      const review = await readCanonicalCutoverTargetReview(supabase as any, {
        escolaId, targetYearId: annualTarget.id,
      });
      if (!review.ready) throw new Error(review.blockers.join("; "));
    }
    // Use exactly the target checked before closure; the RPC revalidates
    // both year identities, current status and readiness under the school lock.
    const { data: transition, error: transitionError } = await supabase.rpc("cutover_ano_letivo_v3", {
      p_escola_id: escolaId,
      p_from_session_id: anoLetivoId,
      p_to_session_id: annualTarget.id,
    });
    if (transitionError) throw transitionError;
    if ((transition as { ok?: boolean } | null)?.ok !== true) {
      throw new Error("Não foi possível concluir a transição do ano lectivo.");
    }
  }

  await writeStep({
    run_id: runId,
    escola_id: escolaId,
    executor_user_id: executorUserId,
    etapa: ESTADOS_FECHAMENTO.OPENING_NEXT_PERIOD,
    status: "DONE",
  });

  const allErrors = [...fechamentoErrors, ...finalizeErrors, ...historyErrors];
  const failed = allErrors.length > 0;
  await writeState(failed ? ESTADOS_FECHAMENTO.FAILED : ESTADOS_FECHAMENTO.DONE, {
    finished_at: new Date().toISOString(),
    counters: {
      total_turmas: turmaIds.length,
      turmas_fechadas: turmaIds.length - fechamentoErrors.filter((e) => e.turma_id).length,
      total_matriculas: matriculaIds.length,
      matriculas_finalizadas: matriculaIds.length - finalizeErrors.length,
      historicos_gerados: matriculaIds.length - historyErrors.length,
    },
    errors: allErrors,
    matricula_ids: matriculaIds,
  });

  if (!params.queue) await supabase.from("audit_logs").insert({
    escola_id: escolaId,
    actor_id: executorUserId,
    action: "FECHAMENTO_ACADEMICO_FINISHED",
    entity: "fechamento_academico_jobs",
    entity_id: runId,
    portal: "secretaria",
    details: {
      acao,
      estado_final: failed ? ESTADOS_FECHAMENTO.FAILED : ESTADOS_FECHAMENTO.DONE,
      total_erros: allErrors.length,
    },
  });

  return { failed, errors: allErrors, matriculaIds };
}
