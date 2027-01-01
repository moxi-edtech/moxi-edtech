import { curricularSelectionEnabled } from "@/lib/academico/matricula-curricular";
import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { createHash } from "crypto"
import archiver from "archiver"
import fs from "fs"
import path from "path"
import { tmpdir } from "os"
import { finished } from "stream/promises"
import { PassThrough } from "stream"
import type { Database } from "~types/supabase"
import { inngest } from "@/inngest/client"
import { renderBoletimPdfBuffer, renderCertificadoPdfBuffer } from "@/lib/documentos/oficiaisBatchServer"
import { renderListaNominalPdfBuffer } from "@/lib/documentos/listaNominalPdf"
import { progressoLote, statusFinalLote, parcialLote } from "@/lib/documentos/rosterBatchPolicy"
import { nominalExportFilename, type NominalOrder } from "@/lib/documentos/nominalExportOptions"

import { pautaZipFilenames } from "@/lib/documentos/pauta-filename"

type PautaLoteTipo = "trimestral" | "anual" | "boletim_trimestral" | "certificado" | "lista_nominal" | "attendance"

type PautasLoteEventData = {
  job_id: string
  actor_id?: string
  executor_access_token?: string
  escola_id: string
  turma_ids: string[]
  tipo: PautaLoteTipo
  documento_tipo?: string | null
  periodo_letivo_id?: string | null
  month?: string | null
  year?: string | null
  is_album?: boolean
  include_all_status?: boolean
  mode?: "ano_letivo" | "operacional"
  order?: NominalOrder
}

const getSupabaseAdmin = () => {
  const url = (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim()
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim()
  if (!url || !key) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY ausente")
  }
  return createClient<Database>(url, key)
}

type BatchStep = { run<T>(id:string, work:()=>Promise<T>):Promise<T> }
type DirectBatch = { lease:string; createdAt:string }

export async function executePautasLote({event,step,runId,direct}: {
  event:{data:PautasLoteEventData}; step:BatchStep; runId:string; direct?:DirectBatch
}) {
    const supabase = getSupabaseAdmin()
    const { job_id, escola_id, turma_ids, tipo, periodo_letivo_id } = event.data as PautasLoteEventData

    const documentoTipo = resolveDocumentoTipoForLote(tipo)
    const officialBatch = curricularSelectionEnabled() && (tipo === "trimestral" || tipo === "anual")
    let actorClient:SupabaseClient<Database>|undefined
    let markedActorClient:SupabaseClient<Database>|undefined
    let mayWriteFailure=false
    const verifyActorClass=async(turmaId:string)=>{
      if(!actorClient)return
      const {data,error}=await (actorClient as any).rpc("klasse_pedagogical_document_verify_v1",{p_school:escola_id,p_job:job_id,p_turma:turmaId})
      if(error||data!==true)throw new Error("DOCUMENT_ACTOR_SCOPE_REVOKED")
    }

    // Use the existing FAILED terminal contract for cancelled batches. Never
    // revoke an official artifact already committed by its canonical writer.
    const finishRequestedCancellation = async () => {
      const { data, error } = await (supabase as any).rpc("pautas_lote_cancel_v1", {
        p_job_id: job_id, p_escola_id: escola_id, p_request: false,
      })
      if (error) throw error
      return data?.status === "CANCELLED"
    }
    const finishItem = async (turmaId: string, success: boolean, pdfPath: string | null, checksum: string | null, message: string | null) => {
      const { data, error } = await (supabase as any).rpc("pautas_lote_finish_item_v1", {
        p_job_id: job_id, p_escola_id: escola_id, p_turma_id: turmaId, p_run: runId,
        p_success: success, p_pdf_path: pdfPath, p_checksum: checksum,
        p_expires_at: success ? new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString() : null,
        p_error: message,
      })
      if (error) throw error
      return data === true
    }

    let scopeVerified = false
    try {
      // The attestation is metadata only; the existing worker keeps its legacy
      // contract when the optional schema has not been installed.
      const { readPedagogicalBackendContract } = await import("@/lib/institutional-access/backend-contract.server")
      const backend = await readPedagogicalBackendContract(supabase, escola_id, null, true)
      const jobQuery = backend.documentJobsYear
        ? supabase.from("pautas_lote_jobs").select("id,status,cancel_requested_at,escola_id,tipo,created_by,ano_letivo_id,idempotency_key,periodo_letivo_id")
        : supabase.from("pautas_lote_jobs").select("id,status,cancel_requested_at,escola_id,tipo,created_by,idempotency_key,periodo_letivo_id");
      const { data: currentJob } = await jobQuery
        .eq("id", job_id)
        .maybeSingle()

      if (!currentJob?.id) throw new Error("Job não encontrado")
      if (currentJob.escola_id !== escola_id || currentJob.tipo !== tipo) {
        throw new Error("Lote fora do âmbito autorizado")
      }
      // The optional HTTP transport takes exclusive ownership before rendering.
      // Older untouched environments retain the original Inngest contract.
      if(tipo==="trimestral"){
        const transport = await (supabase as any).rpc("pautas_lote_http_mode_v1",{p_job:job_id,p_school:escola_id})
        if(transport.error && transport.error.code!=="PGRST202")throw new Error("DOCUMENT_BATCH_TRANSPORT")
        if(direct && (transport.error||transport.data!==true))throw new Error("DOCUMENT_BATCH_TRANSPORT")
        if(!direct && transport.data===true)return {ok:false,skipped:true}
      }else if(direct)throw new Error("DOCUMENT_BATCH_TRANSPORT")
      const pedagogical=currentJob.idempotency_key?.startsWith("pedagogical-doc-v1:")===true
      if(!pedagogical)mayWriteFailure=true
      if(pedagogical){
        mayWriteFailure=false
        const token=event.data.executor_access_token
        const url=(process.env.SUPABASE_URL??process.env.NEXT_PUBLIC_SUPABASE_URL??"").trim()
        const key=(process.env.SUPABASE_ANON_KEY??process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY??"").trim()
        if(!token||!url||!key||!["trimestral","anual","boletim_trimestral","certificado"].includes(tipo))throw new Error("DOCUMENT_ACTOR_REQUIRED")
        actorClient=createClient<Database>(url,key,{global:{headers:{Authorization:"Bearer "+token}},auth:{persistSession:false,autoRefreshToken:false}})
        const {data,error}=await actorClient.auth.getUser(token)
        if(error||!data.user||data.user.id!==currentJob.created_by||data.user.id!==event.data.actor_id)
          throw new Error("DOCUMENT_ACTOR_MISMATCH")
        if((currentJob.periodo_letivo_id??null)!==(periodo_letivo_id??null))throw new Error("DOCUMENT_PERIOD_IMMUTABLE")
        if((tipo==="trimestral"||tipo==="anual")&&!officialBatch)throw new Error("DOCUMENT_CANONICAL_CUTOVER_REQUIRED")
        if(currentJob.status!=="PROCESSING")return {ok:true,skipped:true}
      }
      // Marked quarterly jobs must use an authenticated original actor.
      if (!pedagogical && tipo === "trimestral" && event.data.executor_access_token) {
        const token=event.data.executor_access_token
        const url=(process.env.SUPABASE_URL??process.env.NEXT_PUBLIC_SUPABASE_URL??"").trim()
        const key=(process.env.SUPABASE_ANON_KEY??process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY??"").trim()
        if(!url||!key)throw new Error("DOCUMENT_ACTOR_REQUIRED")
        markedActorClient=createClient<Database>(url,key,{global:{headers:{Authorization:"Bearer "+token}},auth:{persistSession:false,autoRefreshToken:false}})
        const {data,error}=await markedActorClient.auth.getUser(token)
        if(error||!data.user||data.user.id!==currentJob.created_by||data.user.id!==event.data.actor_id)
          throw new Error("DOCUMENT_ACTOR_MISMATCH")
        if((currentJob.periodo_letivo_id??null)!==(periodo_letivo_id??null))throw new Error("DOCUMENT_PERIOD_IMMUTABLE")
        const { authorizeTurmasManage } = await import("@/lib/escola/disciplinas")
        if(!(await authorizeTurmasManage(markedActorClient,escola_id,data.user.id)).allowed)
          throw new Error("DOCUMENT_ACTOR_SCOPE_REVOKED")
      }
      const scopedYear = backend.documentJobsYear && "ano_letivo_id" in currentJob &&
        typeof currentJob.ano_letivo_id === "string" ? currentJob.ano_letivo_id : null
      // Mesmo usando service_role, confirmar os itens autorizados na escola do job.
      // Consultas agrupadas, não uma consulta extra por turma.
      const { data: registered, error: registeredError } = await supabase
        .from("pautas_lote_itens").select("turma_id,status").eq("job_id", job_id)
      const permitted = new Set((registered ?? []).map(item => item.turma_id))
      if (registeredError || turma_ids.some(id => !permitted.has(id))) {
        throw new Error("Turmas não autorizadas neste lote")
      }
      if(pedagogical && (turma_ids.length===0 || turma_ids.length>1000 ||
        new Set(turma_ids).size!==turma_ids.length ||
        (registered??[]).some(item=>["QUEUED","PROCESSING"].includes(item.status)&&!turma_ids.includes(item.turma_id)))){
        throw new Error("DOCUMENT_DISPATCH_INCOMPLETE")
      }
      const { data: schoolTurmas, error: scopeError } = await supabase
        .from("turmas").select("id,nome,turma_codigo,turma_code,ano_letivo,session_id,ano_letivo_id").eq("escola_id", escola_id).in("id", turma_ids)
      if (scopeError || schoolTurmas?.length !== new Set(turma_ids).size) {
        throw new Error("Turmas fora da escola do lote")
      }
      // New jobs carry immutable academic scope; legacy null-year jobs retain their worker path.
      if (scopedYear && schoolTurmas.some(turma =>
        turma.session_id !== scopedYear || turma.ano_letivo_id !== scopedYear)) {
        throw new Error("Turmas fora do ano lectivo do lote")
      }
      if(pedagogical){
        // The direct SQL increment attests the verifier that checks every
        // item in this job. Avoid N redundant full-scope reads per request.
        if(!scopedYear)throw new Error("DOCUMENT_ACADEMIC_YEAR_REQUIRED")
        if(!currentJob.cancel_requested_at)for(const turmaId of direct?turma_ids.slice(0,1):turma_ids)await verifyActorClass(turmaId)
        mayWriteFailure=true
      }
      scopeVerified = true
      if (currentJob.cancel_requested_at) {
        const cancelled = await finishRequestedCancellation()
        return { ok: false, cancelled, processing: !cancelled }
      }

      // Only the human-facing start/reprocess API may open a job. Old events
      // must never resurrect a terminal cancelled batch.
      if (currentJob.status !== "PROCESSING") return { ok: false, skipped: true }

      const periodoContext = await step.run("resolve-periodo", async () => {
        if (tipo === "trimestral") {
          if (!periodo_letivo_id) throw new Error("Período letivo é obrigatório")
          const { data: periodo } = await supabase
            .from("periodos_letivos")
            .select("id,numero")
            .eq("escola_id", escola_id)
            .eq("id", periodo_letivo_id)
            .maybeSingle()
          if (!periodo?.id) throw new Error("Período letivo inválido")
          return { id: periodo.id, numero: periodo.numero ?? null }
        }

        if (tipo === "anual") {
          if (periodo_letivo_id) return { id: periodo_letivo_id, numero: null }

          const { data: turmaRef } = await supabase
            .from("turmas")
            .select("session_id")
            .eq("escola_id", escola_id)
            .in("id", turma_ids)
            .not("session_id", "is", null)
            .limit(1)
            .maybeSingle()

          if (!turmaRef?.session_id) {
            throw new Error("Não foi possível resolver o ano letivo das turmas para pauta anual")
          }

          const { data: periodo } = await supabase
            .from("periodos_letivos")
            .select("id")
            .eq("escola_id", escola_id)
            .eq("ano_letivo_id", turmaRef.session_id)
            .order("data_fim", { ascending: false })
            .limit(1)
            .maybeSingle()

          if (!periodo?.id) {
            throw new Error("Ano letivo sem período final para pauta anual")
          }

          return { id: periodo.id, numero: null }
        }

        return { id: periodo_letivo_id ?? null, numero: null }
      })

      if ((tipo === "trimestral" || tipo === "anual") && periodoContext.id && periodoContext.id !== periodo_letivo_id) {
        await step.run("sync-job-periodo", async () => {
          await supabase
            .from("pautas_lote_jobs")
            .update({ periodo_letivo_id: periodoContext.id })
            .eq("id", job_id)
        })
      }

      const periodoNumero = periodoContext.numero
      const pautaPeriodoLetivoId = periodoContext.id

      // A browser request processes at most one class. The SQL lease serializes
      // requests and the canonical item claim fences ownership; other queued
      // classes remain durable in the existing batch ledger.
      const executionIds = direct
        ? (registered??[]).filter(item=>item.status==="QUEUED").map(item=>item.turma_id).sort().slice(0,1)
        : turma_ids
      const results = await Promise.all(
        executionIds.map((turmaId) =>
          step.run(`turma-${turmaId}`, async () => {
            let pdfPath = ""
            let claimed = false
            try {
              await verifyActorClass(turmaId)
              const { data: item, error: claimError } = await (supabase as any).rpc("pautas_lote_claim_item_v1", {
                p_job_id: job_id, p_escola_id: escola_id, p_turma_id: turmaId, p_tipo: tipo, p_run: runId,
              })
              if (claimError) throw claimError
              if (item?.status === "BUSY") return { turmaId, ok: false, deferred: true as const }
              if (item?.status !== "CLAIMED") return { turmaId, ok: false, skipped: true as const }
              claimed = true

              let pdfBuffer: Buffer
              let filePrefix = "pauta"
               const nominalRows: { value: number | null } = {value:null}
              if ((tipo === "trimestral" || tipo === "anual") && !officialBatch) {
                const { publishLegacyBatchPauta } = await import("@/lib/pedagogico/legacy-pauta-publication")
                const legacy = await publishLegacyBatchPauta({supabase, escola_id, job_id, turmaId, pautaPeriodoLetivoId, periodoNumero, tipo, markedDocumentClient:markedActorClient})
                pdfBuffer = legacy.pdf
                pdfPath = legacy.path
              } else if (tipo === "trimestral" || tipo === "anual") {
                if (!pautaPeriodoLetivoId || !event.data.actor_id || (tipo === "trimestral" && !periodoNumero)) {
                  throw new Error("DOCUMENT_BATCH_AUTHORIZED_DISPATCH_REQUIRED")
                }
                const { publishBatchPauta } = await import("@/lib/pedagogico/pauta-lote-publication")
                const official = await publishBatchPauta({supabase, jobId: job_id, escolaId: escola_id, turmaId,
                  periodId: pautaPeriodoLetivoId, periodNumber: periodoNumero, tipo, actorId: event.data.actor_id,authorityClient:actorClient,markedDocumentClient:actorClient??markedActorClient})
                pdfBuffer = official.pdf
                pdfPath = official.path
                filePrefix = tipo === "anual" ? "pauta_anual" : "pauta_geral"
              } else if (tipo === "lista_nominal" || tipo === "attendance") {
                pdfBuffer = await renderListaNominalPdfBuffer({
                  supabase,
                  escolaId: escola_id,
                  turmaId,
                  month: event.data.month,
                  year: event.data.year,
                  isAlbum: event.data.is_album,
                  includeAllStatus: event.data.include_all_status,
                  mode: event.data.mode,
                  order: event.data.order,
                   onRowsCount: (count) => { nominalRows.value = count },
                })
                filePrefix = tipo
              } else if (tipo === "boletim_trimestral") {
                pdfBuffer = await renderBoletimPdfBuffer({ supabase, escolaId: escola_id, turmaId, jobId: job_id,emissionClient:actorClient })
                filePrefix = "boletim"
              } else {
                pdfBuffer = await renderCertificadoPdfBuffer({ supabase, escolaId: escola_id, turmaId, jobId: job_id,emissionClient:actorClient })
                filePrefix = "certificado"
              }

              if (pdfBuffer.length < 800) throw new Error(`PDF inválido (tamanho ${pdfBuffer.length})`)

              const checksum = createHash("sha256").update(pdfBuffer).digest("hex")
              if (tipo !== "trimestral" && tipo !== "anual") {
                pdfPath = `${escola_id}/${job_id}/${turmaId}/${filePrefix}.pdf`
                const { error: uploadError } = await supabase.storage
                  .from("pautas_oficiais_fechadas")
                  .upload(pdfPath, pdfBuffer, { upsert: true, contentType: "application/pdf" })
                if (uploadError) throw new Error(uploadError.message)
              }

              if (!await finishItem(turmaId, true, pdfPath, checksum, null)) {
                return { turmaId, ok: false, skipped: true as const }
              }
              return { turmaId, ok: true, pdfPath, checksum, nominalRows: nominalRows.value }
            } catch (err) {
              // Another execution owns this exact item. Do not mark its
              // claim or the job failed; its owner will reconcile the ZIP.
              if (officialBatch && err && typeof err === "object" && "message" in err &&
                err.message === "DOCUMENT_BATCH_ITEM_IN_PROGRESS") return { turmaId, ok: false, deferred: true as const }
              const { code, isDomainError } = classifyBatchFailure(err)
              console.error("[documents-batch] item generation failed", { jobId: job_id, turmaId, tipo, code, officialBatch })
              const message = isDomainError ? "Emissão incompleta: regularize documentos pendentes da turma e reprocesse o lote." : "Falha ao gerar o documento desta turma"
              if (!claimed) throw err
              if (!await finishItem(turmaId, false, null, null, message)) {
                return { turmaId, ok: false, skipped: true as const }
              }
              return { turmaId, ok: false, error: message }
            }
          })
        )
      )

      // Uma inserção auditável para todas as turmas desta execução.
      // Nunca guardar conteúdo, notas, nomes, BI ou erros não sanitizados.
      if (tipo === "lista_nominal") {
        const newlyProduced = results.filter(item => item.ok && "nominalRows" in item);
        if (newlyProduced.length) {
          const { error: auditError } = await supabase
            .from("audit_logs")
            .insert(newlyProduced.map(item => ({
              escola_id,
              portal: "secretaria",
              acao: "LISTA_NOMINAL_LOTE_EXPORTADA",
              tabela: "turmas",
              entity: "turmas",
              entity_id: item.turmaId,
              details: {
                job_id,
                turma_id: item.turmaId,
                emissor_id: currentJob.created_by ?? null,
                ano: event.data.year ?? "sessao_da_turma",
                modo: event.data.mode ?? "conforme_sessao",
                ordem: event.data.order ?? "chamada",
                linhas: "nominalRows" in item && typeof item.nominalRows === "number" ? item.nominalRows : 0,
                campos_sensiveis: false,
              },
            })))
          if (auditError) {
            await supabase.from("pautas_lote_itens").update({
              status: "FAILED",
              error_message: "Auditoria indisponível",
              pdf_path: null,
              checksum_sha256: null,
            }).eq("job_id", job_id).in("turma_id", newlyProduced.map(item => item.turmaId))
            throw new Error("Auditoria do lote indisponível")
          }
        }
      }

      // Depois do reprocessamento das falhas, reconstruir o ZIP com TODOS
      // os itens bem-sucedidos do job, inclusive os de execuções anteriores.
      const { data: allItems, error: stateError } = await supabase
        .from("pautas_lote_itens")
        .select("turma_id,status,pdf_path,checksum_sha256")
        .eq("job_id", job_id)
      if (stateError || !allItems) throw new Error("Falha ao reconciliar o lote")
      if (await finishRequestedCancellation()) return { ok: false, cancelled: true }
      if (results.some(item => "deferred" in item && item.deferred)) {
        return { ok: false, processing: true }
      }
      if (allItems.some(item => item.status === "PROCESSING" || item.status === "QUEUED")) {
        return { ok: false, processing: true }
      }
      const metrics = progressoLote(allItems)
      if(direct)allItems.sort((a,b)=>a.turma_id.localeCompare(b.turma_id))
      const successItems = allItems.filter(
        item => item.status === "SUCCESS" && Boolean(item.pdf_path) && Boolean(item.checksum_sha256)
      ).map(item => ({
        turmaId: item.turma_id, ok: true as const,
        pdfPath: String(item.pdf_path), checksum: String(item.checksum_sha256),
      }))
      const failedItems = allItems.filter(item => item.status === "FAILED")

      // Client-writable item metadata is not an authority for service-role
      // downloads. Official batch files must resolve to the canonical row.
      if (officialBatch && successItems.length) {
        if (!pautaPeriodoLetivoId) throw new Error("DOCUMENT_BATCH_PERIOD_SCOPE")
        const officialPaths = new Map<string,string>()
        for (let offset=0;offset<successItems.length;offset+=200) {
          const group=successItems.slice(offset,offset+200)
          const {data,error}=await supabase.from("pautas_oficiais")
            .select("turma_id,pdf_path").eq("escola_id",escola_id).eq("tipo",tipo)
            .eq("periodo_letivo_id",pautaPeriodoLetivoId).eq("status","SUCCESS")
            .in("turma_id",group.map(item=>item.turmaId))
          if(error||!data) throw new Error("DOCUMENT_BATCH_ARTIFACT_SCOPE")
          for(const row of data) officialPaths.set(row.turma_id,row.pdf_path)
        }
        const unmatched=successItems.filter(item=>officialPaths.get(item.turmaId)!==item.pdfPath)
        const partialPaths=new Map<string,string>()
        if(tipo==="trimestral"&&unmatched.length){
          const {data,error}=await (supabase as any).rpc("pauta_lote_partial_paths_v1",{p_school:escola_id,p_job:job_id})
          if(error||!Array.isArray(data)||data.length>successItems.length)throw new Error("DOCUMENT_BATCH_ARTIFACT_SCOPE")
          for(const row of data){
            if(partialPaths.has(row.turma_id))throw new Error("DOCUMENT_BATCH_ARTIFACT_SCOPE")
            partialPaths.set(row.turma_id,row.pdf_path)
          }
        }
        if(successItems.some(item=>!item.pdfPath.startsWith(escola_id+"/")||(officialPaths.get(item.turmaId)!==item.pdfPath&&partialPaths.get(item.turmaId)!==item.pdfPath)))
          throw new Error("DOCUMENT_BATCH_ARTIFACT_SCOPE")
      }

      if (successItems.length === 0) {
        if(direct){
          const {data,error}=await (supabase as any).rpc("pautas_lote_http_finish_v1",{p_job:job_id,p_school:escola_id,p_lease:direct.lease,p_checksum:null})
          if(error)throw error
          return {ok:false,processing:data!==true}
        }
        const { data: failed, error: emptyError } = await supabase.from("pautas_lote_jobs").update({
          status: "FAILED",
          error_message: "Nenhum ficheiro válido gerado",
          processed: metrics.processed,
          success_count: 0,
          failed_count: failedItems.length,
        }).eq("id", job_id).eq("escola_id", escola_id).eq("status", "PROCESSING").is("cancel_requested_at", null).select("id").maybeSingle()
        if (emptyError) throw emptyError
        if (!failed) await finishRequestedCancellation()
        return { ok: false }
      }

      const turmaMap = new Map((schoolTurmas ?? []).map(turma => [turma.id, turma]))
      // Uma tentativa de reprocessamento pode incluir apenas turmas falhadas,
      // enquanto o ZIP inclui também as já concluídas. Recuperar os nomes
      // dessas turmas numa única consulta, limitada à escola do próprio job.
      if (tipo === "lista_nominal" || tipo === "trimestral" || tipo === "anual") {
        const missingTurmaIds = successItems
          .map(item => item.turmaId)
          .filter(turmaId => !turmaMap.has(turmaId))
        for (let offset = 0; offset < missingTurmaIds.length; offset += 200) {
          const group = missingTurmaIds.slice(offset, offset + 200);
          const { data: previousTurmas, error: namesError } = await supabase
            .from("turmas")
            .select("id,nome,turma_codigo,turma_code,ano_letivo,session_id,ano_letivo_id")
            .eq("escola_id", escola_id)
            .in("id", group)
          if (namesError || previousTurmas?.length !== group.length) {
            throw new Error("Não foi possível identificar todas as turmas do lote")
          }
          if (scopedYear && previousTurmas.some(turma =>
            turma.session_id !== scopedYear || turma.ano_letivo_id !== scopedYear)) {
            throw new Error("Turmas anteriores fora do ano lectivo do lote")
          }
          for (const turma of previousTurmas) turmaMap.set(turma.id, turma)
        }
      }
      const namedPautas = tipo === "trimestral" || tipo === "anual"
        ? pautaZipFilenames(successItems, turmaMap) : null;

      const manifest = {
        job_id,
        escola_id,
        documento_tipo: documentoTipo,
        periodo_letivo_id: periodoContext.id,
        generated_at: direct ? direct.createdAt : new Date().toISOString(),
        total: allItems.length,
        success_count: successItems.length,
        failed_count: failedItems.length,
        files: successItems.map(item => ({
          turma_id: item.turmaId,
          pdf_path: item.pdfPath,
          checksum_sha256: item.checksum,
          ...(namedPautas ? { filename: namedPautas.get(item.turmaId)! } : {}),
        })),
      }

      const archive = archiver("zip", { zlib: { level: direct ? 3 : 9 } })
      const tmpPath = path.join(tmpdir(), `pautas_${job_id}_${Date.now()}.zip`)
      // Direct Cloudflare execution does not depend on a durable local file.
      const output = direct ? new PassThrough() : fs.createWriteStream(tmpPath)
      const compressed:Buffer[]=[]
      let compressedBytes=0
      if(direct)output.on("data",(chunk:Buffer)=>{compressedBytes+=chunk.length;compressed.push(Buffer.from(chunk))})
      archive.on("warning", (err) => { if (err.code !== "ENOENT") throw err })
      archive.on("error", (err) => { throw err })
      archive.pipe(output)

      let directInputBytes=0
      for (const [index, item] of successItems.entries()) {
        const { data, error } = await supabase.storage.from("pautas_oficiais_fechadas").download(item.pdfPath)
        if (error) throw new Error(error.message)
        const buffer = Buffer.from(await data.arrayBuffer())
        if(direct){directInputBytes+=buffer.length;if(directInputBytes>32*1024*1024){archive.abort();output.destroy();throw new Error("DOCUMENT_BATCH_ZIP_SIZE")}}
        if (officialBatch && createHash("sha256").update(buffer).digest("hex") !== item.checksum)
          throw new Error("DOCUMENT_BATCH_ARTIFACT_CHECKSUM")
        const turma = turmaMap.get(item.turmaId)
        const ano = turma?.ano_letivo
        const filename = tipo === "lista_nominal"
          ? `${String(index + 1).padStart(2, "0")} - ${nominalExportFilename({ scope: "turma", turma: turma?.nome ?? "Turma", ano: ano ? `${ano}-${ano + 1}` : undefined, extension: "pdf" })}`
          : namedPautas?.get(item.turmaId) ?? item.pdfPath.split("/").slice(-2).join("_")
        archive.append(buffer, { name: filename, ...(direct?{date:new Date(direct.createdAt)}:{}) })
      }

      archive.append(JSON.stringify(manifest, null, 2), { name: "manifest.json", ...(direct?{date:new Date(direct.createdAt)}:{}) })
      await archive.finalize()
      await finished(output)

      const zipBuffer = direct ? Buffer.concat(compressed,compressedBytes) : await fs.promises.readFile(tmpPath)
      if(!direct)await fs.promises.unlink(tmpPath).catch(() => null)
      if (zipBuffer.length < 4 || zipBuffer.slice(0, 2).toString("ascii") !== "PK") {
        throw new Error("ZIP inválido gerado")
      }

      const zipChecksum = createHash("sha256").update(zipBuffer).digest("hex")
      // Revalidate after rendering/packing as well; a revoked actor cannot
      // publish the final protected artifact from an earlier successful step.
      if(pedagogical)for(const turmaId of direct?turma_ids.slice(0,1):turma_ids)await verifyActorClass(turmaId)
      const zipPath = `${escola_id}/${job_id}/documentos_oficiais_${tipo}.zip`
      const manifestPath = `${escola_id}/${job_id}/manifest.json`

      if(direct){
        // Fixed existing storage paths are immutable for this emergency
        // transport; on an ambiguous upload compare exact bytes, never replace.
        const bucket=supabase.storage.from("pautas_zip")
        const writeImmutable=async(storagePath:string,data:Buffer,contentType:string)=>{
          const result=await bucket.upload(storagePath,data,{upsert:false,contentType})
          if(!result.error)return
          const existing=await bucket.download(storagePath)
          if(existing.error||!existing.data||!Buffer.from(await existing.data.arrayBuffer()).equals(data))
            throw new Error("DOCUMENT_BATCH_ARTIFACT_CHECKSUM")
        }
        const {data:owns,error:ownershipError}=await (supabase as any).rpc("pautas_lote_http_owns_v1",{p_job:job_id,p_school:escola_id,p_run:runId})
        if(ownershipError||owns!==true)return {ok:false,processing:true}
        await writeImmutable(zipPath,zipBuffer,"application/zip")
        await writeImmutable(manifestPath,Buffer.from(JSON.stringify(manifest)),"application/json")
        const {data,error}=await (supabase as any).rpc("pautas_lote_http_finish_v1",{p_job:job_id,p_school:escola_id,p_lease:direct.lease,p_checksum:zipChecksum})
        if(error)throw error
        return {ok:data===true,processing:data!==true,parcial:failedItems.length>0}
      }

      const { error: zipUploadError } = await supabase.storage.from("pautas_zip").upload(zipPath, zipBuffer, {
        upsert: true,
        contentType: "application/zip",
      })
      if (zipUploadError) throw new Error(zipUploadError.message)

      const { error: manifestUploadError } = await supabase.storage.from("pautas_zip").upload(manifestPath, JSON.stringify(manifest), {
        upsert: true,
        contentType: "application/json",
      })
      if (manifestUploadError) throw new Error(manifestUploadError.message)

      const { data: completed, error: completionError } = await supabase.from("pautas_lote_jobs").update({
        status: statusFinalLote(successItems.length),
        error_message: parcialLote(successItems.length, failedItems.length) ? "Lote parcial: consulte as turmas que falharam" : null,
        zip_path: zipPath,
        manifest_path: manifestPath,
        zip_checksum_sha256: zipChecksum,
        processed: metrics.processed,
        success_count: successItems.length,
        failed_count: failedItems.length,
      }).eq("id", job_id).eq("escola_id", escola_id).eq("status", "PROCESSING").is("cancel_requested_at", null).select("id").maybeSingle()
      if (completionError) throw completionError
      if (!completed) {
        const cancelled = await finishRequestedCancellation()
        return { ok: false, cancelled, skipped: !cancelled }
      }

      return { ok: true, parcial: failedItems.length > 0 }
    } catch {
      if (scopeVerified && mayWriteFailure && !direct) {
        if (await finishRequestedCancellation()) return { ok: false, cancelled: true }
        const { error: failError } = await supabase.from("pautas_lote_jobs").update({
          status: "FAILED", error_message: "Não foi possível concluir o lote",
        }).eq("id", job_id).eq("escola_id", escola_id).eq("status", "PROCESSING").is("cancel_requested_at", null)
        if (failError) console.error("[documents-batch] failure state update failed", { jobId: job_id, code: failError.code })
      }
      throw new Error("Não foi possível concluir o lote")
    }
}

export const pautasLote = inngest.createFunction(
  { id: "pautas-lote", concurrency: [{ limit: 2 }, { limit: 1, key: "event.data.job_id" }], triggers: [{ event: "docs/pautas-lote.requested" }] },
  async ({event,step,runId}) => executePautasLote({
    event:{data:event.data as PautasLoteEventData},
    runId,
    step:{run:async <T>(id:string,work:()=>Promise<T>)=>await step.run(id,work) as unknown as T},
  })
)

// Do not include exception details, document contents, names, or secrets in logs.
export function classifyBatchFailure(err: unknown): { code: string; isDomainError: boolean } {
  const message = err && typeof err === "object" && "message" in err ? err.message : null
  const rawCode = err && typeof err === "object" && "code" in err ? err.code : null
  const domainCode = typeof message === "string" && /^(DOCUMENT_BATCH_[A-Z_]{1,80}|PAUTA_SOURCE_CHANGED|ACADEMIC_PUBLICATION_FILE_MISSING|LEGACY_PAUTA_PUBLICATION_DISABLED)$/.test(message) ? message : null
  return {
    code: domainCode ?? (typeof rawCode === "string" && /^[0-9A-Z]{5}$/.test(rawCode) ? rawCode : "UNCLASSIFIED"),
    isDomainError: Boolean(domainCode?.startsWith("DOCUMENT_BATCH_")),
  }
}

export function resolveDocumentoTipoForLote(tipo: PautaLoteTipo) {
  if (tipo === "trimestral") return "pauta_trimestral"
  if (tipo === "anual") return "pauta_anual"
  if (tipo === "boletim_trimestral") return "boletim_trimestral"
  if (tipo === "lista_nominal") return "lista_nominal"
  if (tipo === "attendance") return "mapa_frequencia"
  return "certificado"
}
