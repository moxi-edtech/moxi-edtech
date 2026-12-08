import { projectMedOperationalEvidence } from "@/lib/academic-calendar/med-activity-evidence";
import { verifyCanonicalPeriodsRead, type MedPeriod } from "@/lib/academico/verify-canonical-periods-read";
import { projectMedActivityPlan } from "@/lib/academic-calendar/med-activity-plan";
import { readAnnualMedCalendarProfiles, selectAnnualMedEvents, type AnnualMedCourse } from "@/lib/academic-calendar/annual-med-profile-reader";
import { selectApplicableCalendarRecords, selectApplicablePeriods, summarizeRaaBalcaoTimeline, type RaaBalcaoTimeline } from "@/lib/rematricula/raa-balcao-timeline";

/**
 * Read-only academic overview. It is deliberately separate from the RAA
 * eligibility decision and optional: a calendar lookup must never break the
 * payment/matrícula state endpoint.
 */
export async function loadRaaBalcaoAcademicTimeline(
  supabase: any,
  escolaId: string,
  matriculaOrigem: { id: string; session_id: string | null; turma_id: string | null },
): Promise<RaaBalcaoTimeline | null> {
  let academicTimeline: RaaBalcaoTimeline | null = null;
  try {
    if (matriculaOrigem.session_id && matriculaOrigem.turma_id) {
      const { data: sourceClass, error: sourceClassError } = await supabase.from("turmas")
        .select("curso_id,ano_letivo,classe_num,is_classe_exame,session_id").eq("escola_id", escolaId)
        .eq("id", matriculaOrigem.turma_id).maybeSingle();
      // Never present another course's timetable when the source offer is unknown.
      if (sourceClassError || !sourceClass?.curso_id || sourceClass.session_id!==matriculaOrigem.session_id) return null;
      let annualProfile:AnnualMedCourse|undefined;
      let sourceOfferingId:string;
      if(Number(sourceClass.ano_letivo)>=2026){
        annualProfile=(await readAnnualMedCalendarProfiles(supabase,{
          escolaId,anoLetivoId:matriculaOrigem.session_id,yearBase:Number(sourceClass.ano_letivo),
          cursoIds:[sourceClass.curso_id],
        })).get(sourceClass.curso_id);
        if(!annualProfile)return null;
        sourceOfferingId=annualProfile.offering_id;
      }else{
        const {data:sourceOfferings,error:sourceOfferingsError}=await supabase
          .from("school_education_offerings").select("id")
          .eq("escola_id",escolaId).eq("course_id",sourceClass.curso_id).limit(2);
        if(sourceOfferingsError||sourceOfferings?.length!==1)return null;
        sourceOfferingId=sourceOfferings[0].id;
      }
      const offeringScope = sourceOfferingId
        ? "offering_id.is.null,offering_id.eq." + sourceOfferingId : "offering_id.is.null";
      const [periodsResult, eventsResult, examsResult, pautasResult, petitionsResult] = await Promise.all([
        supabase.from("periodos_letivos")
          .select("id,tipo,numero,data_inicio,data_fim,offering_id,peso,source_template_id,source_item_id,source_version")
          .eq("escola_id", escolaId).eq("ano_letivo_id", matriculaOrigem.session_id)
          .or(offeringScope).limit(100),
        supabase.from("calendario_eventos")
          .select("id,tipo,nome,data_inicio,data_fim,offering_id,source_item_id,source_template_id,source_version")
          .eq("escola_id", escolaId).eq("ano_letivo_id", matriculaOrigem.session_id)
          .or(offeringScope)
          .in("tipo", ["PROVA_TRIMESTRAL", "EXAME_NACIONAL", "EXAME_ORAL", "EXAME_ESCRITO", "EXAME_EXTRAORDINARIO", "PUBLICACAO_PAUTA", "CONSELHO_CLASSE"])
          .limit(300),
        supabase.from("exame_sessoes")
          .select("id,estado,data_inicio,data_fim")
          .eq("escola_id", escolaId).eq("ano_letivo_id", matriculaOrigem.session_id)
          .or("turma_id.is.null,turma_id.eq." + matriculaOrigem.turma_id).limit(40),
        supabase.from("pautas_oficiais")
          .select("tipo,status,pdf_path,periodo_letivo_id,generated_at,updated_at")
          .eq("escola_id", escolaId).eq("turma_id", matriculaOrigem.turma_id).limit(100),
        supabase.from("reapreciacao_pedidos")
          .select("id", { count: "exact", head: true })
          .eq("escola_id", escolaId).eq("matricula_id", matriculaOrigem.id),
      ]);
      // A capped result must never be shown as a complete school timetable.
      if (!periodsResult.error && !eventsResult.error && !examsResult.error && !pautasResult.error
        && (periodsResult.data?.length ?? 0) < 100
        && (eventsResult.data?.length ?? 0) < 300
        && (examsResult.data?.length ?? 0) < 40 && (pautasResult.data?.length ?? 0) < 100) {
        type PeriodRecord = MedPeriod & { id:string; tipo:string; numero:number; data_inicio:string; data_fim:string };
        type EventRecord = { id:string; tipo: string; nome: string; data_inicio: string; data_fim: string; offering_id: string | null; source_item_id: string | null; source_template_id:string|null;source_version:string|null };
        const scopedPeriods:PeriodRecord[]=annualProfile ? ((periodsResult.data??[]) as PeriodRecord[]).filter(p=>p.offering_id===null) : selectApplicablePeriods((periodsResult.data??[]) as PeriodRecord[],sourceOfferingId);
        if(annualProfile) await verifyCanonicalPeriodsRead(supabase,{escolaId,anoLetivoId:matriculaOrigem.session_id,yearBase:Number(sourceClass.ano_letivo),periods:scopedPeriods});
        const sessoes = examsResult.data ?? [];
        const { data: resultados, error: resultsError } = sessoes.length
          ? await supabase.from("exame_resultados")
              .select("exame_sessao_id,nota,estado")
              .eq("escola_id", escolaId).eq("matricula_id", matriculaOrigem.id)
              .in("exame_sessao_id", sessoes.map((sessao: any) => sessao.id)).limit(200)
          : { data: [], error: null };
        if (!resultsError && (resultados?.length??0)<200) {
          const now=new Date();
          academicTimeline = summarizeRaaBalcaoTimeline({
            hoje: now.toLocaleDateString("sv-SE", { timeZone: "Africa/Luanda" }),
            planoActividades:annualProfile?projectMedActivityPlan(annualProfile,{gradeCode:sourceClass.classe_num==null?null:String(sourceClass.classe_num),isExamClass:sourceClass.is_classe_exame===true},now):undefined,
            periodos: scopedPeriods,
            eventos: selectApplicableCalendarRecords(annualProfile ? selectAnnualMedEvents((eventsResult.data ?? []) as EventRecord[],annualProfile,sourceClass.classe_num==null?null:String(sourceClass.classe_num),sourceClass.is_classe_exame===true) : (eventsResult.data ?? []) as EventRecord[], sourceOfferingId),
            sessoes,
            resultados: resultados ?? [],
            pautas: pautasResult.data ?? [],
            pedidosReapreciacao: petitionsResult.error ? null : petitionsResult.count ?? 0,
          });
          // Only the opt-in source-year timeline asks for these compact facts.
          // No extra network request from the client, no service role or writes.
          if(annualProfile) {
            try {
              const periodIds=scopedPeriods.map(p=>p.id);
              const finalPeriodId=scopedPeriods.find(p=>p.numero===3)?.id??null;
              const [frequency,scheduled,realized,grades,history,councils]=await Promise.all([
                supabase.from("frequencias").select("id",{count:"exact",head:true})
                  .eq("escola_id",escolaId).eq("matricula_id",matriculaOrigem.id).in("periodo_letivo_id",periodIds),
                supabase.from("calendario_avaliacoes").select("id",{count:"exact",head:true})
                  .eq("escola_id",escolaId).eq("ano_letivo_id",matriculaOrigem.session_id)
                  .eq("turma_id",matriculaOrigem.turma_id).in("periodo_letivo_id",periodIds).eq("estado","publicado").not("published_at","is",null),
                supabase.from("calendario_avaliacoes").select("id",{count:"exact",head:true})
                  .eq("escola_id",escolaId).eq("ano_letivo_id",matriculaOrigem.session_id)
                  .eq("turma_id",matriculaOrigem.turma_id).in("periodo_letivo_id",periodIds).eq("estado","publicado").not("published_at","is",null)
                  .not("realizacao_confirmada_em","is",null),
                supabase.from("notas").select("id,avaliacoes!notas_avaliacao_id_fkey!inner(escola_id,periodo_letivo_id,turma_disciplinas!inner(escola_id,turma_id))",{count:"exact",head:true})
                  .eq("escola_id",escolaId).eq("matricula_id",matriculaOrigem.id)
                  .eq("avaliacoes.escola_id",escolaId).in("avaliacoes.periodo_letivo_id",periodIds)
                  .eq("avaliacoes.turma_disciplinas.escola_id",escolaId).eq("avaliacoes.turma_disciplinas.turma_id",matriculaOrigem.turma_id)
                  .or("valor.not.is.null,is_isento.eq.true"),
                supabase.from("historico_anos").select("snapshot_status,snapshot_locked_at,resultado_final,data_fechamento")
                  .eq("escola_id",escolaId).eq("matricula_id",matriculaOrigem.id)
                  .eq("ano_letivo_id",matriculaOrigem.session_id).eq("turma_id",matriculaOrigem.turma_id).limit(2),
                (supabase as any).rpc("school_council_minutes_v1",{p_escola_id:escolaId,p_year:matriculaOrigem.session_id,p_action:"evidence",p_turma:matriculaOrigem.turma_id,p_period:null,p_payload:null}),
              ]);
              const count=(r:{error:unknown;count:number|null})=>r.error?null:r.count;
              const h=!history.error&&history.data?.length===1?history.data[0]:null;
              const locked=h?.snapshot_status==="fechado"&&Boolean(h.snapshot_locked_at&&h.data_fechamento)
                &&["aprovado","reprovado"].includes(h.resultado_final);
              academicTimeline.evidenciasOperacionais=projectMedOperationalEvidence({
                frequencias:count(frequency),avaliacoesPublicadas:count(scheduled),avaliacoesRealizadas:count(realized),notas:count(grades),conselhosDocumentados:!councils.error&&councils.data?.ok&&Number.isSafeInteger(councils.data.count)?councils.data.count:null,
                pautas:pautasResult.data??[],periodIds,finalPeriodId,
                resultadosExame:academicTimeline.notasExameRegistadas,pedidosReapreciacao:academicTimeline.pedidosReapreciacao,
                encerramentoDocumentado:h?locked:null,
              });
            } catch { /* Optional evidence must not invalidate an RAA status. */ }
          }
        }
      }
    }
  } catch {
    return null;
  }
  return academicTimeline;
}
