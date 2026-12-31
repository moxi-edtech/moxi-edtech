import "server-only";
import { schoolDocumentUrl } from "@/lib/documentos/revocable-school-document";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { buildPautaVerification, pautaVerificationMetadata } from "./pauta-validation";
import { prepareStudentPautaSnapshot } from "./pauta-aluno-snapshot";
import type { PautaGeralPayload } from "./pauta-geral-types";
import { officialQuarterlySnapshot } from "./pauta-pendencias";
import { curricularSelectionEnabled } from "@/lib/academico/matricula-curricular";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireFeature } from "@/lib/plan/requireFeature";
import { resolveAcademicYearContext, assertAcademicYearEntity } from "@/lib/academic-year/context";
import { readVerifiedAcademicTrimesters, requireVerifiedTrimester } from "@/lib/academico/read-verified-academic-trimesters";
import { resolveRegimeAcademico } from "@/lib/academico/regime-academico";
import { getOfficialRaaPublicationAt } from "@/lib/academico/raa-pauta-publication";
import type { BalcaoAcademicOperation } from "@/lib/rematricula/balcao-academic-operation";

type PublicationInput = {
  db: SupabaseClient; escolaId: string; key: string;
  source: { id: string; turma_id: string; session_id: string };
  body: Extract<BalcaoAcademicOperation, { acao: "publicar_pauta" }>;
};
export function publicationError(message: string, code = "PAUTA_NOT_PUBLISHED", status = 409) {
  return Object.assign(new Error(message), { code, status });
}
export async function publishBalcaoPauta({ db, escolaId, source, body, key }: PublicationInput) {
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) throw publicationError("A sessão expirou. Entre novamente antes de publicar.", "UNAUTHENTICATED", 401);
  await requireFeature("doc_qr_code");
  const year = await resolveAcademicYearContext(db, { userId: auth.user.id, requestedAcademicYearId: source.session_id, operation: "WRITE" });
  await assertAcademicYearEntity(db, { table: "turmas", entityId: source.turma_id, escolaId, anoLetivoId: year.anoLetivoId });
  const periods = await readVerifiedAcademicTrimesters(db, { escolaId, anoLetivoId: source.session_id, yearBase: Number(year.anoLetivoLabel.split("/")[0]) });
  const period = requireVerifiedTrimester(periods, { id: body.periodo_id });
  const periodNumber = period.numero;
  if (periodNumber == null) throw publicationError("O trimestre precisa de configuração oficial.");
  const regime = await resolveRegimeAcademico(db, source.turma_id);
  if (regime.escala === "qualitativa" && body.tipo !== "anual") throw publicationError("A avaliação qualitativa oficial é anual. Selecione a pauta anual.");
  return publishReservedPauta({db,escolaId,source,key,periodId:body.periodo_id,periodNumber,type:body.tipo,reason:body.motivo,reuseExisting:false});
}

// Class-facing routes select an actual active enrollment in the exact school,
// class and year solely as the anchor required by the existing Balcão RPC.
export async function publishClassPauta({db,escolaId,turmaId,sessionId,periodId,periodNumber,type}:{
 db:SupabaseClient;escolaId:string;turmaId:string;sessionId:string;periodId:string;periodNumber:number;type:"anual"|"trimestral";
}) {
 await requireFeature("doc_qr_code");
 const {data:existing,error:readError}=await db.from("pautas_oficiais").select("id,status,pdf_path,generated_at,updated_at")
  .eq("escola_id",escolaId).eq("turma_id",turmaId).eq("periodo_letivo_id",periodId).eq("tipo",type).maybeSingle();
 if(readError) throw publicationError("Não foi possível consultar a publicação.");
 if(existing && getOfficialRaaPublicationAt(existing)) {
   return {ok:true,status:"SUCCESS",id:existing.id,download_url:schoolDocumentUrl("pautas_oficiais_fechadas",existing.pdf_path)};
 }
 const {data:anchor,error}=await db.from("matriculas").select("id,turma_id,session_id")
   .eq("escola_id",escolaId).eq("turma_id",turmaId).eq("session_id",sessionId).eq("ativo",true).eq("status","ativo")
   .order("id").limit(1).maybeSingle();
 if(error||!anchor?.id) throw publicationError("Não existe matrícula activa para emitir a pauta.");
 const regime=await resolveRegimeAcademico(db,turmaId);
 if(regime.escala==="qualitativa"&&type!=="anual") throw publicationError("A avaliação qualitativa oficial é anual.");
 return publishReservedPauta({db,escolaId,source:anchor,key:randomUUID(),periodId,periodNumber,type,reason:"Emissão oficial da pauta da turma",reuseExisting:true});
}

type ReservedInput={
 db:SupabaseClient;escolaId:string;source:{id:string;turma_id:string;session_id:string};key:string;
 periodId:string;periodNumber:number;type:"anual"|"trimestral";reason:string;reuseExisting:boolean;
};
export async function publishReservedPauta({db,escolaId,source,key,periodId,periodNumber,type,reason,reuseExisting}:ReservedInput) {
  const { data: claim, error: claimError } = await db.rpc("balcao_resolver_academico", {
    p_escola_id: escolaId, p_matricula_id: source.id, p_acao: "preparar_publicacao", p_chave: key,
    p_payload: { motivo: reason, periodo_id: periodId, tipo: type, ...(type === "trimestral" || !reuseExisting ? {publicar_alunos:true}:{}), ...(reuseExisting ? {reuse_existing:true,expected_turma_id:source.turma_id,expected_session_id:source.session_id}: {}) },
  });
  if (claimError || !claim?.id) throw publicationError("Existe uma publicação em curso ou o contexto mudou. Aguarde e tente novamente.");
  if (claim.busy) throw publicationError("A pauta está em processamento. Aguarde e confirme novamente.", "PAUTA_PROCESSING");
  let finalized = claim;
  if (claim.status !== "SUCCESS") {
    try {
      if (curricularSelectionEnabled() && typeof claim.source_version !== "string") throw publicationError("Versão da fonte académica indisponível.");
      if(!z.string().uuid().safeParse(claim.token).success || !z.string().uuid().safeParse(key).success
        || claim.pdf_path !== [escolaId,source.turma_id,periodId,"balcao",key,claim.token+".pdf"].join("/"))
        throw publicationError("Reserva documental inválida.");
      let verification = buildPautaVerification({publicationId:claim.id,token:claim.token,pdfPath:claim.pdf_path,partial:false});
      let studentSnapshot:PautaGeralPayload|null=null;
      const pdf = type === "anual" ? await (async () => {
        const { buildPautaAnualPayload, renderPautaAnualBuffer } = await import("./pauta-anual");
        const payload = await buildPautaAnualPayload({ supabase: db, escolaId, turmaId: source.turma_id });
        if (payload.metadata.documentMode || !payload.alunos.length || !payload.disciplinas.length || !verification) throw publicationError("Pauta oficial inválida ou verificação indisponível.");
        return renderPautaAnualBuffer(payload, verification);
      })() : await (async () => {
        const { buildPautaGeralPayload, renderPautaGeralBuffer } = await import("./pauta-geral");
        const payload = officialQuarterlySnapshot(await buildPautaGeralPayload({ supabase: db, escolaId, turmaId: source.turma_id, periodoNumero: periodNumber }));
        const partial=Boolean(payload.metadata.pendingStudents);
        verification=buildPautaVerification({publicationId:claim.id,token:claim.token,pdfPath:claim.pdf_path,partial});
        if(!verification)throw publicationError("Verificação da pauta indisponível.");
        studentSnapshot=payload;
        return renderPautaGeralBuffer(payload, verification);
      })();
      if (pdf.length < 800) throw new Error("O documento gerado é inválido.");
      const { error: uploadError } = await supabaseServerRole().storage.from("pautas_oficiais_fechadas").upload(claim.pdf_path, Buffer.from(pdf), { upsert: false, contentType: "application/pdf", ...pautaVerificationMetadata(verification,pdf) });
      if (uploadError) throw uploadError;
      await prepareStudentPautaSnapshot(supabaseServerRole(),{publicationId:claim.id,token:claim.token,pdfPath:claim.pdf_path,pdf,verification,payload:studentSnapshot,publishPartial:type === "trimestral"});
      const { data: completion, error: completionError } = await db.rpc("balcao_concluir_publicacao", {
        p_escola_id: escolaId, p_matricula_id: source.id, p_chave: key, p_token: claim.token, p_sucesso: true,
      });
      if (completionError || completion?.status !== "SUCCESS") throw new Error("O PDF foi enviado, mas a publicação ainda não foi confirmada. Repita a confirmação.");
      finalized=completion;
    } catch (error) {
      // Failure does not erase an earlier official PDF. The claimed path is
      // unique to this attempt; a retry receives a new ownership token.
      await db.rpc("balcao_concluir_publicacao", { p_escola_id: escolaId, p_matricula_id: source.id, p_chave: key, p_token: claim.token, p_sucesso: false });
      throw publicationError(error instanceof Error ? error.message : "A pauta não foi publicada.");
    }
  }
  if(finalized.partial===true) {
    // A successful partial official edition is not the definitive class
    // publication. Its audited operation and Storage RLS authorize download.
    const {data:readable,error:readError}=await db.rpc("pauta_direct_partial_read_v1",{p_path:finalized.pdf_path});
    if(readError||readable!==true)throw publicationError("A edição parcial ainda não está disponível.");
    return {ok:true,status:"SUCCESS",partial:true,id:finalized.id,download_url:schoolDocumentUrl("pautas_oficiais_fechadas",finalized.pdf_path)};
  }
  const { data: persisted, error } = await db.from("pautas_oficiais")
    .select("id,status,pdf_path,generated_at,updated_at").eq("escola_id", escolaId).eq("id", claim.id).maybeSingle();
  if (error || !persisted || persisted.pdf_path !== claim.pdf_path || !getOfficialRaaPublicationAt(persisted)) throw publicationError("A publicação oficial ainda não foi confirmada.");
  return { ok: true, status: "SUCCESS", id: claim.id, download_url: schoolDocumentUrl("pautas_oficiais_fechadas",persisted.pdf_path) };
}
