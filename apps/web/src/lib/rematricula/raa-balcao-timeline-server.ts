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
          .select("id,tipo,numero,data_inicio,data_fim,offering_id")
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
          .select("status,pdf_path,periodo_letivo_id")
          .eq("escola_id", escolaId).eq("turma_id", matriculaOrigem.turma_id).limit(100),
        supabase.from("reapreciacao_pedidos")
          .select("id", { count: "exact", head: true })
          .eq("escola_id", escolaId).eq("matricula_id", matriculaOrigem.id),
      ]);
      // A capped result must never be shown as a complete school timetable.
      if (!periodsResult.error && !eventsResult.error && !examsResult.error && !pautasResult.error
        && (periodsResult.data?.length ?? 0) < 100
        && (eventsResult.data?.length ?? 0) < 300) {
        type PeriodRecord = { id: string; tipo: string; numero: number; data_inicio: string; data_fim: string; offering_id: string | null };
        type EventRecord = { id:string; tipo: string; nome: string; data_inicio: string; data_fim: string; offering_id: string | null; source_item_id: string | null; source_template_id:string|null;source_version:string|null };
        const sessoes = examsResult.data ?? [];
        const { data: resultados, error: resultsError } = sessoes.length
          ? await supabase.from("exame_resultados")
              .select("exame_sessao_id,nota,estado")
              .eq("escola_id", escolaId).eq("matricula_id", matriculaOrigem.id)
              .in("exame_sessao_id", sessoes.map((sessao: any) => sessao.id)).limit(200)
          : { data: [], error: null };
        if (!resultsError) {
          const now=new Date();
          academicTimeline = summarizeRaaBalcaoTimeline({
            hoje: now.toLocaleDateString("sv-SE", { timeZone: "Africa/Luanda" }),
            planoActividades:annualProfile?projectMedActivityPlan(annualProfile,{gradeCode:sourceClass.classe_num==null?null:String(sourceClass.classe_num),isExamClass:sourceClass.is_classe_exame===true},now):undefined,
            periodos: annualProfile ? (periodsResult.data??[] as PeriodRecord[]).filter((p:PeriodRecord)=>p.offering_id===null) : selectApplicablePeriods((periodsResult.data ?? []) as PeriodRecord[], sourceOfferingId),
            eventos: selectApplicableCalendarRecords(annualProfile ? selectAnnualMedEvents((eventsResult.data ?? []) as EventRecord[],annualProfile,sourceClass.classe_num==null?null:String(sourceClass.classe_num),sourceClass.is_classe_exame===true) : (eventsResult.data ?? []) as EventRecord[], sourceOfferingId),
            sessoes,
            resultados: resultados ?? [],
            pautas: pautasResult.data ?? [],
            pedidosReapreciacao: petitionsResult.error ? null : petitionsResult.count ?? 0,
          });
        }
      }
    }
  } catch {
    return null;
  }
  return academicTimeline;
}
