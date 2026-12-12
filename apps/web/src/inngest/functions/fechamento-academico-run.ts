import { createClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { inngest } from "@/inngest/client";
import { authorizePedagogicalOperation } from "@/lib/escola/disciplinas";
import { runFechamentoOrchestration, ESTADOS_FECHAMENTO, type ClosureQueueWriter } from "@/lib/secretaria/fechamentoAcademicoOrchestrator";
import {
  FechamentoExecutionError,
  isTrustedClosureJob,
  resolveVerifiedClosureExecution,
  type FechamentoJobSnapshot,
} from "@/lib/secretaria/fechamento-execution-contract";

const EXECUTOR_ROLES = ["admin", "admin_escola", "staff_admin", "admin_financeiro"];

const getSupabaseAdmin = () => {
  const url = (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!url || !key) throw new Error("SUPABASE_SERVICE_ROLE_KEY ausente");
  return createClient<Database>(url, key);
};

const getSupabaseForExecutor = (accessToken: string) => {
  const url = (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "").trim();
  if (!url || !anonKey) throw new Error("Credenciais públicas do Supabase ausentes");
  if (!accessToken) throw new FechamentoExecutionError("Token do executor ausente.");

  return createClient<Database>(url, anonKey, {
    global: { headers: { Authorization: "Bearer " + accessToken } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
};

/**
 * Inngest event is a notification, never a source of academic parameters.
 * Verify the authenticated executor against the persisted school/run before
 * claiming the job and making any grade, frequency or enrolment changes.
 */
export const fechamentoAcademicoRun = inngest.createFunction(
  { id: "fechamento-academico-run", triggers: [{ event: "academico/fechamento.run.requested" }] },
  async ({ event }) => {
    const { run_id, escola_id, executor_user_id, executor_access_token } = event.data as {
      run_id: string;
      escola_id: string;
      executor_user_id: string;
      executor_access_token: string;
    };
    const supabaseAdmin = getSupabaseAdmin();
    let claimed = false;
    let trustedQueue:ClosureQueueWriter|undefined;

    try {
      const supabase = getSupabaseForExecutor(executor_access_token);
      const { data: auth, error: authError } = await supabase.auth.getUser(executor_access_token);
      if (authError || !auth.user || auth.user.id !== executor_user_id) {
        throw new FechamentoExecutionError("A identidade do executor não foi confirmada.");
      }

      const authenticatedActor=auth.user.id;
      // Re-evaluate the same live authority as POST/PATCH; the queue event is
      // not a capability. The authenticated read below also enforces job scope.
      const access = await authorizePedagogicalOperation(
        supabase, escola_id, auth.user.id, "academic.close", EXECUTOR_ROLES,
      );
      if (!access.allowed) {
        throw new FechamentoExecutionError("O executor não possui autorização nesta escola.");
      }

      if (!access.pedagogical) {
        // Retain the original legacy role check (no composite/global aliases).
        const {data:hasRole,error:roleError}=await supabase.rpc("user_has_role_in_school",{
          p_escola_id:escola_id,p_roles:EXECUTOR_ROLES,
        });
        if(roleError||!hasRole)throw new FechamentoExecutionError("O executor não possui autorização nesta escola.");
      }

      const { data: job, error: jobError } = await supabase
        .from("fechamento_academico_jobs")
        .select("run_id,escola_id,executor_user_id,fechamento_tipo,estado,ano_letivo_id,periodo_letivo_id,turma_ids,matricula_ids,parametros")
        .eq("escola_id", escola_id).eq("run_id", run_id).maybeSingle();
      if (jobError) throw jobError;
      if (!job) throw new FechamentoExecutionError("Job de fecho não encontrado nesta escola.");
      const trusted=isTrustedClosureJob(job.parametros);
      if(trusted!==access.pedagogical || job.executor_user_id!==auth.user.id)
        throw new FechamentoExecutionError("O executor não corresponde à reserva académica.");
      if (job.estado === ESTADOS_FECHAMENTO.DONE) return { ok: true, skipped: true };
      if(trusted) {
        const {data:verified,error}=await (supabase as any).rpc("klasse_pedagogical_closure_verify_v1",{p_school:escola_id,p_run:run_id});
        if(error||verified!==true) {
          if(job.estado!==ESTADOS_FECHAMENTO.PENDING_VALIDATION) return {ok:true,skipped:true,reason:"ALREADY_CLAIMED"};
          throw new FechamentoExecutionError("Âmbito ou reserva pedagógica não confirmados.");
        }
        // The service client is scoped to machine metadata; never supply it
        // as the academic client to the canonical orchestration.
        const write=async(operation:"state"|"step",payload:Record<string,unknown>)=>{
          const {error}=await (supabaseAdmin as any).rpc("klasse_trusted_closure_queue_write_v1",{
            p_school:escola_id,p_run:run_id,p_actor:authenticatedActor,p_operation:operation,p_payload:payload,
          });
          if(error)throw error;
        };
        trustedQueue={
          setState:(estado,patch)=>write("state",{...patch,estado}),
          step:(step)=>write("step",{etapa:step.etapa,status:step.status,contexto:step.contexto??{},error_message:step.error_message??null}),
        };
      }

      const execution = resolveVerifiedClosureExecution(
        job as FechamentoJobSnapshot,
        {
          runId: run_id, escolaId: escola_id,
          executorUserId: executor_user_id,
          authenticatedUserId: auth.user.id,
        },
      );

      // Atomic claim: a duplicated event cannot run the same irreversible
      // academic closing twice. A deliberate retry resets started_at to null.
      if(trusted) {
        const {data:acquired,error:claimError}=await (supabaseAdmin as any).rpc("klasse_trusted_closure_claim_v1",{
          p_school:execution.escolaId,p_run:execution.runId,p_actor:execution.executorUserId,
        });
        if(claimError)throw claimError;
        if(acquired!==true)return {ok:true,skipped:true,reason:"ALREADY_CLAIMED_OR_SCOPE_CHANGED"};
      } else {
        const { data: reservation, error: claimError } = await supabaseAdmin
          .from("fechamento_academico_jobs")
          .update({ started_at: new Date().toISOString() })
          .eq("escola_id", execution.escolaId).eq("run_id", execution.runId)
          .eq("executor_user_id",execution.executorUserId)
          .eq("estado", ESTADOS_FECHAMENTO.PENDING_VALIDATION)
          .is("started_at", null)
          .select("run_id").maybeSingle();
        if (claimError) throw claimError;
        if (!reservation?.run_id) return { ok: true, skipped: true, reason: "ALREADY_CLAIMED" };
      }
      claimed = true;

      const result = await runFechamentoOrchestration({
        supabase,
        ...execution,
        queue:trustedQueue,
      });

      return { ok: true, failed: result.failed, errors: result.errors.length };
    } catch (error) {
      // Never write FAILED to an unverified event's run_id. Only the run
      // explicitly claimed for the same school may be marked as failed.
      if (claimed && trustedQueue) {
        // The trusted RPC rejects terminal rewrites; do not bypass it on error.
        try { await trustedQueue.setState(ESTADOS_FECHAMENTO.FAILED,{errors:[{stage:"EXECUTION",error:error instanceof Error?error.message:"Falha do executor académico."}]}); }
        catch { console.error("TRUSTED_CLOSURE_FAILURE_WRITE_UNCONFIRMED",run_id); }
      } else if (claimed) {
        await supabaseAdmin.from("fechamento_academico_jobs")
          .update({
            estado: ESTADOS_FECHAMENTO.FAILED,
            finished_at: new Date().toISOString(),
            errors: [{
              stage: ESTADOS_FECHAMENTO.PENDING_VALIDATION,
              error: error instanceof Error ? error.message : String(error),
            }],
          })
          .eq("escola_id", escola_id).eq("run_id", run_id)
          .neq("estado", ESTADOS_FECHAMENTO.DONE);
      }
      throw error;
    }
  },
);
