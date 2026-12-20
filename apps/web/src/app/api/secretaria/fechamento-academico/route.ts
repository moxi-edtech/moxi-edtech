import { readTransitionYears } from "@/lib/institutional-access/academic-transition.server";
import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import type { Database } from "~types/supabase";
import { authorizePedagogicalOperation } from "@/lib/escola/disciplinas";
import { executarValidacoesFechamento } from "./validacoes/engine";
import { approvedClosureCriticalKeys, assertTrustedClosureRequest, isTrustedClosureJob, parseTrustedClosureReservation, FechamentoExecutionError, type FechamentoStoredParameters } from "@/lib/secretaria/fechamento-execution-contract";
import { CanonicalPeriodReadError } from "@/lib/academico/verify-canonical-periods-read";
import { readVerifiedAcademicTrimesters, requireVerifiedTrimester } from "@/lib/academico/read-verified-academic-trimesters";
import { AcademicYearContextError, resolveAcademicYearScope } from "@/lib/academic-year/context";
import { inngest } from "@/inngest/client";
import { runFechamentoOrchestration } from "@/lib/secretaria/fechamentoAcademicoOrchestrator";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const ESTADOS = {
  PENDING_VALIDATION: "PENDING_VALIDATION",
  CLOSING_PERIOD: "CLOSING_PERIOD",
  FINALIZING_ENROLLMENTS: "FINALIZING_ENROLLMENTS",
  GENERATING_HISTORY: "GENERATING_HISTORY",
  OPENING_NEXT_PERIOD: "OPENING_NEXT_PERIOD",
  DONE: "DONE",
  FAILED: "FAILED",
} as const;


const StartSchema = z.object({
  acao: z.enum(["fechar_trimestre", "fechar_ano"]),
  escola_id: z.string().uuid().optional(),
  ano_letivo_id: z.string().uuid(),
  periodo_letivo_id: z.string().uuid().optional(),
  turma_ids: z.array(z.string().uuid()).optional(),
  matricula_ids: z.array(z.string().uuid()).optional(),
  motivo: z.string().max(500).optional(),
  permitir_excecao_critica: z.boolean().default(false),
  excecao_justificativa: z.string().max(1000).optional(),
  excecao_pendencia_ids: z.array(z.string()).optional(),
  permitir_reaberto_override: z.boolean().default(false),
  executar_assincrono: z.boolean().default(true),
}).superRefine((data, ctx) => {
  if (data.acao === "fechar_trimestre" && !data.periodo_letivo_id) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["periodo_letivo_id"],
      message: "periodo_letivo_id é obrigatório quando acao=fechar_trimestre.",
    });
  }
});

const ACTIVE_STATES = [
  ESTADOS.PENDING_VALIDATION,
  ESTADOS.CLOSING_PERIOD,
  ESTADOS.FINALIZING_ENROLLMENTS,
  ESTADOS.GENERATING_HISTORY,
  ESTADOS.OPENING_NEXT_PERIOD,
] as const;

const RetrySchema = z.object({
  run_id: z.string().uuid(),
  retry_failed_only: z.boolean().default(true),
  turma_ids: z.array(z.string().uuid()).optional(),
  matricula_ids: z.array(z.string().uuid()).optional(),
  motivo_reabertura: z.string().max(1000).optional(),
  executar_assincrono: z.boolean().default(true),
});

async function dispatchAsyncRun(eventPayload: {
  run_id: string;
  escola_id: string;
  executor_user_id: string;
  executor_access_token: string;
}) {
  await inngest.send({
    name: "academico/fechamento.run.requested",
    data: eventPayload,
  });
}

/** A queue error must not strand a PENDING_VALIDATION job indefinitely. */
async function dispatchAcademicClosureOrFail(
  supabase: Awaited<ReturnType<typeof supabaseServerTyped<Database>>>,
  eventPayload: Parameters<typeof dispatchAsyncRun>[0],
) {
  try {
    await dispatchAsyncRun(eventPayload);
  } catch (error) {
    await supabase.from("fechamento_academico_jobs")
      .update({
        estado: ESTADOS.FAILED,
        finished_at: new Date().toISOString(),
        errors: [{ stage: ESTADOS.PENDING_VALIDATION, error: "Não foi possível agendar o fecho." }],
      })
      .eq("escola_id", eventPayload.escola_id)
      .eq("run_id", eventPayload.run_id)
      .eq("estado", ESTADOS.PENDING_VALIDATION);
    throw error;
  }
}

function trustedReservationError(error:{code?:string}) {
  const status=error.code==="42501"?403:error.code==="22023"?422:409;
  return NextResponse.json({ok:false,code:error.code,error:status===403?"Sem âmbito para o fecho escolar.":
    status===422?"O fecho pedagógico exige todas as turmas do ano.":"O fecho não pôde ser reservado ou recuperado. Confira o estado do job."},{status});
}

async function dispatchTrustedReservation(value:unknown,escolaId:string,actor:string,token:string) {
  const result=parseTrustedClosureReservation(value);
  if(result.estado===ESTADOS.FAILED) return NextResponse.json({ok:false,run_id:result.run_id,estado:result.estado,
    code:"ACADEMIC_CLOSURE_RETRY_REQUIRED",error:"O fecho anterior falhou. Utilize a recuperação do próprio job."},{status:409});
  if(result.dispatch) {
    try { await dispatchAsyncRun({run_id:result.run_id,escola_id:escolaId,executor_user_id:actor,executor_access_token:token}); }
    catch {
      // Delivery may have succeeded despite a network failure. Never mark the
      // reservation failed from the human endpoint; same run can be dispatched again.
      return NextResponse.json({ok:false,run_id:result.run_id,estado:result.estado,
        code:"ACADEMIC_CLOSURE_DISPATCH_UNCONFIRMED",error:"Envio à fila não confirmado. Tente novamente; a reserva será mantida."},{status:503});
    }
  }
  return NextResponse.json({ok:true,run_id:result.run_id,estado:result.estado,queued:result.dispatch},{status:result.dispatch?202:200});
}

async function getExecutorAccessToken(supabase: any) {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.access_token ?? null;
}

// The synchronous path must execute the same canonical closure as Inngest.
async function runOrchestration(params: Parameters<typeof runFechamentoOrchestration>[0]) {
  const { supabase, escolaId, runId, executorUserId } = params;
  const { data: claimed, error: claimError } = await supabase
    .from("fechamento_academico_jobs")
    .update({ started_at: new Date().toISOString() })
    .eq("escola_id", escolaId).eq("run_id", runId)
    .eq("executor_user_id", executorUserId).eq("estado", ESTADOS.PENDING_VALIDATION)
    .is("started_at", null).select("run_id").maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) throw new Error("Outro executor já iniciou o fecho.");
  try {
    return await runFechamentoOrchestration(params);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Não foi possível concluir o fecho.";
    const { error: stateError } = await supabase.from("fechamento_academico_jobs")
      .update({ estado: ESTADOS.FAILED, finished_at: new Date().toISOString(),
        errors: [{ stage: "EXECUTION", error: message }] })
      .eq("escola_id", escolaId).eq("run_id", runId).neq("estado", ESTADOS.DONE);
    if (stateError) console.error("ACADEMIC_CLOSURE_STATE_WRITE_FAILED", stateError.code);
    throw cause;
  }
}

export async function POST(req: Request) {
  try {
    const json = await req.json().catch(() => ({}));
    const payload = StartSchema.safeParse(json);
    if (!payload.success) return NextResponse.json({ ok: false, error: payload.error.issues[0]?.message }, { status: 400 });

    const supabase = await supabaseServerTyped<Database>();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id, payload.data.escola_id);
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola inválida" }, { status: 403 });

    const access = await authorizePedagogicalOperation(supabase, escolaId, user.id, "academic.close", ["admin", "admin_escola", "staff_admin", "admin_financeiro"]);
    if (!access.allowed) return NextResponse.json({ok:false,error:"Sem competência para o fecho académico."},{status:403});

    // A MED calendar may be reconciled while its academic year is closed.
    // Closure is a write: never select a historical or another school's year.
    await resolveAcademicYearScope(supabase as any, {
      escolaId, requestedAcademicYearId: payload.data.ano_letivo_id, operation: "WRITE",
    });

    if (access.pedagogical) {
      if (payload.data.acao === "fechar_ano") {
        if (!payload.data.motivo?.trim()) return NextResponse.json({ok:false,error:"Indique o motivo do fecho anual."},{status:400});
        const years = await readTransitionYears(supabase, escolaId, false);
        if (!years?.expired || years.current.id !== payload.data.ano_letivo_id || payload.data.periodo_letivo_id) {
          return NextResponse.json({ok:false,error:"O fecho anual exige o ano activo terminado e sem trimestre seleccionado."},{status:409});
        }
      }
      assertTrustedClosureRequest({
        async:payload.data.executar_assincrono, enrollmentCount:payload.data.matricula_ids?.length ?? 0,
        criticalOverride:payload.data.permitir_excecao_critica, reopenedOverride:payload.data.permitir_reaberto_override,
      });
      // Never approve client-supplied exceptions on this path. The worker
      // reruns the canonical preflight before claiming any business result.
      const report=await executarValidacoesFechamento({supabase,escolaId,acao:payload.data.acao,
        anoLetivoId:payload.data.ano_letivo_id,periodoLetivoId:payload.data.periodo_letivo_id,
        turmaIds:payload.data.turma_ids,allowReabertoOverride:false,strict:true});
      if(!report.ok) return NextResponse.json({ok:false,error:"Preflight bloqueado",relatorio:report},{status:422});
      const token=await getExecutorAccessToken(supabase);
      if(!token) return NextResponse.json({ok:false,error:"Sessão do executor expirada."},{status:401});
      const {data,error}=await (supabase as any).rpc("klasse_pedagogical_closure_reserve_v1",{
        p_school:escolaId,p_year:payload.data.ano_letivo_id,p_kind:payload.data.acao,p_period:payload.data.periodo_letivo_id??null,
        p_turmas:payload.data.turma_ids??[],p_motivo:payload.data.motivo??null,
      });
      if(error) return trustedReservationError(error);
      return dispatchTrustedReservation(data,escolaId,user.id,token);
    }

    const { data: activeRun } = await supabase
      .from("fechamento_academico_jobs")
      .select("run_id, estado")
      .eq("escola_id", escolaId)
      .in("estado", [...ACTIVE_STATES])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (activeRun?.run_id) {
      return NextResponse.json(
        { ok: false, error: "Já existe um fechamento em execução", run_id: activeRun.run_id, estado: activeRun.estado },
        { status: 409 }
      );
    }

    const preflight = await executarValidacoesFechamento({
      supabase,
      escolaId,
      acao: payload.data.acao,
      anoLetivoId: payload.data.ano_letivo_id,
      periodoLetivoId: payload.data.periodo_letivo_id,
      turmaIds: payload.data.turma_ids,
      allowReabertoOverride: payload.data.permitir_reaberto_override,
    });

    const exceptionAudit = preflight.ok ? null : {
      acao: payload.data.acao,
      ano_letivo_id: payload.data.ano_letivo_id,
      periodo_letivo_id: payload.data.periodo_letivo_id ?? null,
      justificativa: payload.data.excecao_justificativa ?? null,
      idempotency_key: `${payload.data.ano_letivo_id}:${payload.data.periodo_letivo_id ?? "ano"}:${payload.data.acao}`,
      pendencias: preflight.pendencias.filter((p) => p.severidade === "CRITICAL").map((p) => p.id),
    };

    if (!preflight.ok) {
      if (!payload.data.permitir_excecao_critica) {
        return NextResponse.json({ ok: false, error: "Preflight bloqueado", relatorio: preflight }, { status: 422 });
      }

      if (!payload.data.excecao_justificativa) {
        return NextResponse.json({ ok: false, error: "Justificativa obrigatória para exceção" }, { status: 422 });
      }

      const allowedIds = new Set(payload.data.excecao_pendencia_ids ?? []);
      const criticalPendencias = preflight.pendencias.filter((p) => p.severidade === "CRITICAL");
      const invalidPendencias = criticalPendencias.filter((p) => !p.pode_excecao || !allowedIds.has(p.id));
      if (invalidPendencias.length > 0) {
        return NextResponse.json(
          { ok: false, error: "Exceção insuficiente", pendencias: invalidPendencias, relatorio: preflight },
          { status: 422 }
        );
      }

    }

    const idempotencyKey = `${payload.data.ano_letivo_id}:${payload.data.periodo_letivo_id ?? "ano"}:${payload.data.acao}`;
    const { data: existing, error: existingError } = await supabase.from("fechamento_academico_jobs")
      .select("run_id,estado,counters")
      .eq("escola_id", escolaId).eq("ano_letivo_id", payload.data.ano_letivo_id)
      .eq("idempotency_key", idempotencyKey).maybeSingle();
    if (existingError) throw existingError;
    if (existing) {
      return NextResponse.json({
        ok: existing.estado !== ESTADOS.FAILED,
        idempotent: existing.estado !== ESTADOS.FAILED,
        run_id: existing.run_id, estado: existing.estado,
        ...(existing.estado === ESTADOS.FAILED
          ? { code: "ACADEMIC_CLOSURE_RETRY_REQUIRED", error: "O fecho anterior falhou. Utilize a recuperação do próprio job." }
          : {}),
      }, { status: existing.estado === ESTADOS.FAILED ? 409 : 200 });
    }

    // Persist the exact preflight-approved scope; never rely on arbitrary
    // fields later attached to an Inngest event.
    const approvedCriticalKeys = preflight.ok ? [] : approvedClosureCriticalKeys(
      preflight, payload.data.excecao_pendencia_ids ?? [],
    );
    const storedParameters: FechamentoStoredParameters = {
      motivo: payload.data.motivo,
      permitir_reaberto_override: payload.data.permitir_reaberto_override,
      approved_critical_keys: approvedCriticalKeys,
    };
    const executorToken = payload.data.executar_assincrono
      ? await getExecutorAccessToken(supabase)
      : null;
    if (payload.data.executar_assincrono && !executorToken) {
      return NextResponse.json({ ok: false, error: "Sessão do executor expirada. Autentique-se novamente." }, { status: 401 });
    }
    const runId = randomUUID();
    const { error: createError } = await supabase.from("fechamento_academico_jobs").insert({
      run_id: runId, escola_id: escolaId, executor_user_id: user.id, fechamento_tipo: payload.data.acao,
      estado: ESTADOS.PENDING_VALIDATION, ano_letivo_id: payload.data.ano_letivo_id,
      periodo_letivo_id: payload.data.periodo_letivo_id ?? null,
      turma_ids: payload.data.turma_ids ?? [], matricula_ids: payload.data.matricula_ids ?? [],
      parametros: storedParameters, idempotency_key: idempotencyKey,
      execution_mode: payload.data.executar_assincrono ? "async" : "sync",
    });
    if (createError) throw createError;

    if (exceptionAudit) {
      await supabase.from("audit_logs").insert({
        escola_id: escolaId,
        actor_id: user.id,
        action: "FECHAMENTO_EXCECAO_APLICADA",
        entity: "fechamento_academico_jobs",
        entity_id: runId,
        portal: "secretaria",
        details: exceptionAudit,
      });
    }

    if (payload.data.executar_assincrono) {
      await dispatchAcademicClosureOrFail(supabase, {
        run_id: runId, executor_access_token: executorToken!,
        executor_user_id: user.id, escola_id: escolaId,
      });
      return NextResponse.json({ ok: true, run_id: runId, estado: ESTADOS.PENDING_VALIDATION, queued: true }, { status: 202 });
    }

    const result = await runOrchestration({
      supabase, runId, escolaId, executorUserId: user.id, acao: payload.data.acao,
      anoLetivoId: payload.data.ano_letivo_id, periodoLetivoId: payload.data.periodo_letivo_id,
      turmaIds: payload.data.turma_ids ?? [], matriculaIds: payload.data.matricula_ids ?? [],
      motivo: payload.data.motivo,
      allowReabertoOverride: payload.data.permitir_reaberto_override,
      approvedCriticalKeys,
    });

    return NextResponse.json({ ok: true, run_id: runId, estado: result.failed ? ESTADOS.FAILED : ESTADOS.DONE, errors: result.errors });
  } catch (err) {
    if (err instanceof CanonicalPeriodReadError || err instanceof FechamentoExecutionError ||
        err instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, code: err.code, error: err.message }, { status: err.status });
    }
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const runId = url.searchParams.get("run_id");
    const supabase = await supabaseServerTyped<Database>();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id, url.searchParams.get("escola_id") ?? undefined);
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola inválida" }, { status: 403 });

    let q = supabase.from("fechamento_academico_jobs").select("*").eq("escola_id", escolaId).order("created_at", { ascending: false }).limit(20);
    if (runId) q = q.eq("run_id", runId);
    const access = await authorizePedagogicalOperation(supabase, escolaId, user.id, "academic.close", ["admin","admin_escola","staff_admin","admin_financeiro","secretaria","diretor"]);
    if (!access.allowed) return NextResponse.json({ok:false,error:"Sem competência para consultar o fecho académico."},{status:403});
    const { data: jobs, error: jobsError } = await q;
    if(jobsError)throw jobsError;

    const runIds = (jobs ?? []).map(j => j.run_id);
    const { data: steps, error: stepsError } = await supabase.from("fechamento_academico_job_steps").select("*").eq("escola_id",escolaId).in("run_id", runIds).order("created_at", { ascending: true }).order("id", {ascending:true});
    if(stepsError)throw stepsError;

    return NextResponse.json({
      ok: true,
      jobs: jobs?.map(j => ({ ...j, steps: steps?.filter(s => s.run_id === j.run_id) ?? [] }))
    });
  } catch (err) {
    if (err instanceof CanonicalPeriodReadError || err instanceof FechamentoExecutionError ||
        err instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, code: err.code, error: err.message }, { status: err.status });
    }
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const json = await req.json().catch(() => ({}));
    const payload = RetrySchema.safeParse(json);
    if (!payload.success) return NextResponse.json({ ok: false, error: "Payload inválido" }, { status: 400 });

    const supabase = await supabaseServerTyped<Database>();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id);
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola inválida" }, { status: 403 });
    const access = await authorizePedagogicalOperation(supabase, escolaId, user.id, "academic.close", ["admin", "admin_escola", "staff_admin", "admin_financeiro"]);
    if (!access.allowed) return NextResponse.json({ok:false,error:"Sem competência para o fecho académico."},{status:403});
    if(access.pedagogical) {
      assertTrustedClosureRequest({async:payload.data.executar_assincrono,enrollmentCount:payload.data.matricula_ids?.length??0,
        criticalOverride:!payload.data.retry_failed_only||Boolean(payload.data.turma_ids?.length),reopenedOverride:Boolean(payload.data.motivo_reabertura)});
      const token=await getExecutorAccessToken(supabase);
      if(!token) return NextResponse.json({ok:false,error:"Sessão do executor expirada."},{status:401});
      const {data,error}=await (supabase as any).rpc("klasse_pedagogical_closure_retry_v1",{p_school:escolaId,p_run:payload.data.run_id});
      if(error) return trustedReservationError(error);
      return dispatchTrustedReservation(data,escolaId,user.id,token);
    }
    const { data: job } = await supabase.from("fechamento_academico_jobs")
      .select("*").eq("escola_id", escolaId).eq("run_id", payload.data.run_id).maybeSingle();
    if (!job) return NextResponse.json({ ok: false, error: "Não encontrado" }, { status: 404 });
    if(isTrustedClosureJob(job.parametros)) return NextResponse.json({ok:false,code:"ACADEMIC_CLOSURE_TRUSTED_RECOVERY_REQUIRED",
      error:"A recuperação deve ser feita pelo executor original da fila pedagógica."},{status:409});
    await resolveAcademicYearScope(supabase as any, {
      escolaId, requestedAcademicYearId: job.ano_letivo_id, operation: "WRITE",
    });
    const { data: sourceYear, error: sourceError } = await supabase.from("anos_letivos")
      .select("ano").eq("escola_id", escolaId).eq("id", job.ano_letivo_id).single();
    if (sourceError || !sourceYear) {
      throw new CanonicalPeriodReadError("O ano letivo do fecho não pertence à escola.");
    }
    const periods = await readVerifiedAcademicTrimesters(supabase, {
      escolaId, anoLetivoId: job.ano_letivo_id, yearBase: Number(sourceYear.ano),
    });
    if (job.fechamento_tipo === "fechar_trimestre") {
      requireVerifiedTrimester(periods, { id: job.periodo_letivo_id });
    }

    if (job.estado !== ESTADOS.FAILED) {
      return NextResponse.json({
        ok: false, code: "ACADEMIC_CLOSURE_RETRY_NOT_ALLOWED",
        error: "Apenas um fecho falhado pode ser recuperado.", estado: job.estado,
      }, { status: 409 });
    }
    // Replaying a partially completed close can duplicate side effects. A
    // failed run with finished mutating stages needs a stage-aware recovery,
    // not a restart disguised as retry_failed_only.
    const { data: finishedStages, error: stageError } = await supabase
      .from("fechamento_academico_job_steps")
      .select("id").eq("escola_id", escolaId).eq("run_id", job.run_id)
      .eq("status", "DONE")
      .in("etapa", [
        ESTADOS.CLOSING_PERIOD, ESTADOS.FINALIZING_ENROLLMENTS,
        ESTADOS.GENERATING_HISTORY, ESTADOS.OPENING_NEXT_PERIOD,
      ]).limit(1);
    if (stageError) throw stageError;
    if (finishedStages?.length) {
      return NextResponse.json({
        ok: false, code: "ACADEMIC_CLOSURE_PARTIAL_RECONCILIATION_REQUIRED",
        error: "O fecho executou etapas académicas. É necessária uma recuperação por etapa.",
      }, { status: 409 });
    }
    if (!payload.data.retry_failed_only ||
        (payload.data.turma_ids &&
          JSON.stringify([...payload.data.turma_ids].sort()) !== JSON.stringify([...(job.turma_ids ?? [])].sort())) ||
        (payload.data.matricula_ids &&
          JSON.stringify([...payload.data.matricula_ids].sort()) !== JSON.stringify([...(job.matricula_ids ?? [])].sort()))) {
      return NextResponse.json({
        ok: false, code: "ACADEMIC_CLOSURE_SCOPE_IMMUTABLE",
        error: "A recuperação mantém o âmbito original do fecho.",
      }, { status: 409 });
    }
    const executorToken = payload.data.executar_assincrono
      ? await getExecutorAccessToken(supabase)
      : null;
    if (payload.data.executar_assincrono && !executorToken) {
      return NextResponse.json({ ok: false, error: "Sessão do executor expirada. Autentique-se novamente." }, { status: 401 });
    }
    const { data: reopened, error: retryError } = await supabase.from("fechamento_academico_jobs")
      .update({
        estado: ESTADOS.PENDING_VALIDATION, started_at: null, finished_at: null,
        executor_user_id: user.id,
      })
      .eq("escola_id", escolaId).eq("run_id", job.run_id)
      .eq("estado", ESTADOS.FAILED)
      .select("run_id").maybeSingle();
    if (retryError) throw retryError;
    if (!reopened?.run_id) {
      return NextResponse.json({ ok: false, error: "Outro executor já iniciou a recuperação." }, { status: 409 });
    }

    if (payload.data.executar_assincrono) {
      await dispatchAcademicClosureOrFail(supabase, {
        run_id: reopened.run_id, escola_id: escolaId,
        executor_user_id: user.id, executor_access_token: executorToken!,
      });
      return NextResponse.json({ ok: true, run_id: reopened.run_id, estado: ESTADOS.PENDING_VALIDATION, queued: true }, { status: 202 });
    }

    const acao = job.fechamento_tipo === "fechar_trimestre" || job.fechamento_tipo === "fechar_ano"
      ? job.fechamento_tipo
      : null;
    if (!acao) return NextResponse.json({ ok: false, error: "Tipo de fechamento inválido" }, { status: 400 });
    if (!job.ano_letivo_id) return NextResponse.json({ ok: false, error: "Ano letivo obrigatório" }, { status: 400 });

    const result = await runOrchestration({
      supabase,
      runId: job.run_id,
      escolaId: String(escolaId),
      executorUserId: user.id,
      acao,
      anoLetivoId: job.ano_letivo_id,
      periodoLetivoId: job.periodo_letivo_id ?? undefined,
      turmaIds: job.turma_ids ?? [],
      matriculaIds: job.matricula_ids ?? [],
      motivo: (job.parametros as FechamentoStoredParameters | null)?.motivo,
      allowReabertoOverride: (job.parametros as FechamentoStoredParameters | null)?.permitir_reaberto_override,
      approvedCriticalKeys: (job.parametros as FechamentoStoredParameters | null)?.approved_critical_keys ?? [],
    });

    return NextResponse.json({ ok: true, run_id: job.run_id, estado: result.failed ? ESTADOS.FAILED : ESTADOS.DONE });
  } catch (err) {
    if (err instanceof CanonicalPeriodReadError || err instanceof FechamentoExecutionError ||
        err instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, code: err.code, error: err.message }, { status: err.status });
    }
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
