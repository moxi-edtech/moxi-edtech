import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";
import type { Role } from "@/lib/authz";
import { AcademicYearContextError, assertAcademicYearEntity, resolveAcademicYearContext } from "@/lib/academic-year/context";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const Schema = z.object({ turma_id: z.string().uuid(), motivo: z.string().trim().min(10).max(300), ano_letivo_id: z.string().uuid(), confirmar_historico: z.boolean().default(false), course_transfer_revision: z.string().regex(/^[a-f0-9]{32}$/).optional() });
const roles: Role[] = ["secretaria", "admin_secretaria", "admin_secretario", "admin_financeiro", "admin", "admin_escola", "staff_admin", "diretor"];

// Separate reviewed course-transfer action; the ordinary correction context
// and its historic-evidence guard remain unchanged.
const courseRoles: Role[] = ["diretor", "diretor_pedagogico", "admin", "admin_escola", "staff_admin", "admin_financeiro"];
const courseBlockerMessages: Record<string,string> = {
 ofertas_curriculares_incompletas:"As ofertas curriculares da origem ou do destino requerem verificação.",
 outros_vinculos_academicos:"Existem actividades, ofertas ou avaliações específicas que exigem conciliação.",
 processo_academico_em_curso:"Existe um processo académico activo. Conclua ou reveja-o antes de mudar o curso.",
 fecho_academico_em_curso:"O fecho académico está em processamento. Aguarde a conclusão.",
 processo_financeiro_em_curso:"Há uma pendência financeira ou pedido de pagamento em curso.",
 historico_financeiro_protegido:"Existem mensalidades com pagamentos, documentos ou outros registos protegidos. Reveja com o Financeiro antes de mudar o curso.",
 documento_academico_emitido:"Existe um documento académico válido que exige revisão antes da mudança de curso.",
  destino_sem_vagas:"A turma de destino não tem vagas.",
  historico_adicional_requer_revisao:"Há outros registos académicos que exigem revisão.",
  pauta_oficial_ou_lote_existente:"Existe uma pauta oficial ou emissão em curso.",
  notas_sem_vinculo_ou_sem_evidencia:"Não foi possível validar a origem das avaliações.",
  equivalencias_ambiguas:"Há avaliações sem correspondência inequívoca.",
  periodo_fechado_ou_invalido:"O prazo terminou. Solicite a reabertura à Direcção.",
  matriz_destino_nao_publicada:"A matriz de destino não está publicada.",
  matriz_origem_nao_reconciliada:"O vínculo curricular de origem necessita de revisão.",
};
async function courseContext() {
  const supabase=await supabaseServerTyped<any>();
  const {data:{user}}=await supabase.auth.getUser();
  if(!user)return {error:NextResponse.json({ok:false,error:"Não autenticado"},{status:401})};
  const escolaId=await resolveEscolaIdForUser(supabase,user.id);
  if(!escolaId)return {error:NextResponse.json({ok:false,error:"Sem autorização"},{status:403})};
  const {error}=await requireRoleInSchool({supabase,escolaId,roles:courseRoles});
  if(error)return {error};
  return {supabase,user,escolaId};
}
async function previewCourse(matriculaId:string,target:string) {
  const ctx=await courseContext();
  if(ctx.error)return ctx.error;
  const {data,error}=await ctx.supabase.rpc("preview_course_transfer_v1",{p_escola_id:ctx.escolaId,p_matricula_id:matriculaId,p_turma_destino_id:target});
  if(error)return NextResponse.json({ok:false,error:error.code==="42501"?"Sem autorização para a mudança de curso.":error.message},{status:error.code==="42501"?403:409});
  if(!data || data.matricula_id!==matriculaId || data.turma_destino_id!==target || !Array.isArray(data.blockers)||!Array.isArray(data.grades)||typeof data.revision!=="string")
    return NextResponse.json({ok:false,error:"Prévia indisponível. Tente novamente."},{status:409});
  return NextResponse.json({
    allow:data.blockers.length===0,
    blockers:data.blockers.map((x:string)=>courseBlockerMessages[x]??"A alteração requer revisão."),
    avisos:["As notas equivalentes mantêm o valor original. As restantes ficam no histórico; as mensalidades não serão duplicadas."],
    requer_confirmacao_historico:true,requer_conciliacao_academica:true,
    lotada:data.blockers.includes('destino_sem_vagas'),vagas_restantes:data.vagas_restantes,mudanca_turno:data.mudanca_turno,
    financeiro:{altera_valor:false,valor_antigo:0,valor_novo:0,diferenca:0,mensagem:'Os títulos serão preservados; qualquer alteração de valores impede a operação.'},
    course_reconciliation:{revision:data.revision,session_id:data.session_id,equivalent_count:data.equivalent_count,history_only_count:data.history_only_count,
      finance_count:data.finance_count,conclusions_count:data.conclusions_count,
      grades:data.grades.map((g:any)=>({discipline_name:g.discipline_name,component:g.component,disposition:g.disposition}))},
  },{headers:{"Cache-Control":"private, no-store"}});
}

async function context(matriculaId: string) {
  const supabase = await supabaseServerTyped<any>();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 }) };
  const escolaId = await resolveEscolaIdForUser(supabase, user.id);
  if (!escolaId) return { error: NextResponse.json({ ok: false, error: "Sem permissão", }, { status: 403 }) };
  const { data: matricula, error: matriculaError } = await supabase.from("matriculas")
    .select("id,escola_id,aluno_id,turma_id,session_id,ano_letivo,status,ativo")
    .eq("escola_id", escolaId).eq("id", matriculaId).maybeSingle();
  if (matriculaError) throw matriculaError;
  if (!matricula) return { error: NextResponse.json({ ok: false, error: "Matrícula não encontrada", }, { status: 404 }) };
  const { error } = await requireRoleInSchool({ supabase, escolaId: escolaId!, roles });
  if (error) return { error };
  return { supabase, user, matricula, escolaId };
}

async function preview(supabase: any, matricula: any, escolaId: string, turmaId: string) {
  const [origin, target, notes, assessments, appeals, official, payments, charges, monthly, contracts, entries, exams, attendance, frequency, academicEvidence] = await Promise.all([
    supabase.from("turmas").select("id,classe_id,curso_id,ano_letivo,session_id,turno").eq("id",matricula.turma_id).eq("escola_id",escolaId).maybeSingle(),
    supabase.from("vw_turmas_para_matricula").select("id,classe_id,curso_id,ano_letivo,turno,capacidade_maxima,ocupacao_atual").eq("id",turmaId).eq("escola_id",escolaId).maybeSingle(),
    supabase.from("notas").select("id",{count:"exact",head:true}).eq("matricula_id",matricula.id),
    supabase.from("notas_avaliacoes").select("id",{count:"exact",head:true}).eq("matricula_id",matricula.id),
    supabase.from("melhoria_nota_pedidos").select("id",{count:"exact",head:true}).eq("matricula_id",matricula.id),
    supabase.from("pautas_oficiais").select("id",{count:"exact",head:true}).eq("turma_id",matricula.turma_id),
    supabase.from("pagamentos").select("id",{count:"exact",head:true}).eq("aluno_id",matricula.aluno_id).eq("escola_id",escolaId),
    supabase.from("financeiro_cobrancas").select("id",{count:"exact",head:true}).eq("aluno_id",matricula.aluno_id).eq("escola_id",escolaId),
    supabase.from("mensalidades").select("id",{count:"exact",head:true}).eq("matricula_id",matricula.id),
    supabase.from("financeiro_contratos").select("id",{count:"exact",head:true}).eq("matricula_id",matricula.id),
    supabase.from("financeiro_lancamentos").select("id",{count:"exact",head:true}).eq("matricula_id",matricula.id),
    supabase.from("exame_resultados").select("id",{count:"exact",head:true}).eq("matricula_id",matricula.id),
    supabase.from("frequencia_status_periodo").select("id",{count:"exact",head:true}).eq("matricula_id",matricula.id).eq("escola_id",escolaId),
    supabase.from("frequencias").select("id",{count:"exact",head:true}).eq("matricula_id",matricula.id).eq("escola_id",escolaId),
    supabase.rpc("turma_transfer_academic_evidence_v1", {p_matricula_id:matricula.id}),
  ]);
  const errors = [origin,target,notes,assessments,appeals,official,payments,charges,monthly,contracts,entries,exams,attendance,frequency,academicEvidence].filter(x=>x.error).map(x=>x.error.message);
  if (typeof academicEvidence.data?.has_evidence !== "boolean") errors.push("Histórico académico sem validação canónica");
  if (errors.length) throw new Error(`Não foi possível verificar todos os impactos: ${errors.join('; ')}`);
  if (!origin.data || !target.data) throw new Error("Turma de origem ou destino não encontrada.");
  const o=origin.data, t=target.data;
  const {data:targetSession,error:sessionError}=await supabase.from("turmas").select("session_id").eq("id",turmaId).eq("escola_id",escolaId).single();
  if(sessionError || !targetSession) throw new Error("Sessão académica não disponível.");
  const blockers:string[]=[];
  const avisos:string[]=[];
  if(o.classe_id===t.classe_id) blockers.push("Para a mesma classe, utilize Trocar turma.");
  if (matricula.session_id !== o.session_id || matricula.session_id !== targetSession.session_id) blockers.push("Matrícula e turma não pertencem à mesma sessão.");
  if (matricula.ativo !== true || !["ativo","ativa","active"].includes(String(matricula.status).toLowerCase())) blockers.push("A correção direta exige matrícula ativa.");
  if(o.ano_letivo!==t.ano_letivo || o.session_id!==targetSession.session_id) blockers.push("Ano letivo ou sessão incompatível.");
  const requerConciliacaoAcademica = academicEvidence.data.has_evidence === true ||
    (notes.count||0)+(assessments.count||0)+(appeals.count||0)
    +(exams.count||0)+(attendance.count||0)+(frequency.count||0)>0;
  if (requerConciliacaoAcademica) blockers.push(
    "A matrícula possui notas, avaliações, exames ou frequência. A retificação exige conciliação académica antes de alterar a turma."
  );
  if ((official.count||0)>0) blockers.push(
    "A turma de origem possui pautas oficiais; não é seguro retificar a classe sem preservar o documento histórico."
  );
  if ((payments.count || 0) + (charges.count || 0) + (monthly.count || 0) + (contracts.count || 0) + (entries.count || 0) > 0) {
    avisos.push("As propinas pendentes sem pagamentos, descontos ou cobranças iniciadas serão ajustadas à tabela da nova classe. Valores já pagos ou personalizados serão preservados.");
  }
  const capacidade=Number(t.capacidade_maxima??0);
  const lotada=capacidade<=0 || Number(t.ocupacao_atual)>=capacidade;
  if (capacidade<=0) blockers.push("Configure a capacidade da turma destino.");
  else if(lotada) blockers.push("Turma destino sem vagas.");
  return { allow:blockers.length===0,
    code: requerConciliacaoAcademica ? "TRANSFER_ACADEMIC_RECONCILIATION_REQUIRED" : null,
    requer_conciliacao_academica: requerConciliacaoAcademica,
    blockers, avisos, requer_confirmacao_historico:avisos.length>0, lotada, vagas_restantes:Math.max(0,Number(t.capacidade_maxima)-Number(t.ocupacao_atual)), mudanca_turno:o.turno!==t.turno, financeiro:{altera_valor:false,valor_antigo:0,valor_novo:0,diferenca:0,mensagem:"A correção reajusta mensalidades pendentes elegíveis ao preço da classe destino na mesma operação; pagamentos, recibos e valores personalizados permanecem intactos."} };
}

export async function GET(request:Request,{params}:{params:Promise<{matriculaId:string}>}) {
 try {
  const { matriculaId } = await params;
  if (!z.string().uuid().safeParse(matriculaId).success)
    return NextResponse.json({ok:false,error:"Matrícula inválida."},{status:400});
  const search=new URL(request.url).searchParams;
  if(search.get("reconcile_course")==="1"){
    const target=search.get("target_turma_id");
    if(!z.string().uuid().safeParse(target).success)return NextResponse.json({ok:false,error:"Turma inválida."},{status:400});
    return previewCourse(matriculaId,target!);
  }
  const ctx = await context(matriculaId);
  if (ctx.error) return ctx.error;
  const { supabase, matricula, escolaId } = ctx;
  const { data: ano, error: anoError } = await supabase.from("anos_letivos")
    .select("id,ano,ativo").eq("escola_id",escolaId).eq("id",matricula.session_id).maybeSingle();
  if (anoError || !ano || ano.ativo !== true || Number(ano.ano) !== Number(matricula.ano_letivo) ||
      matricula.ativo !== true || !["ativo","ativa","active"].includes(String(matricula.status).toLowerCase()))
    return NextResponse.json({ok:false,error:"Só é possível corrigir diretamente uma matrícula ativa do ano letivo corrente."},{status:409});
  const turmaId = new URL(request.url).searchParams.get("target_turma_id");
  if (turmaId) {
    if (!z.string().uuid().safeParse(turmaId).success)
      return NextResponse.json({ok:false,error:"Turma inválida."},{status:400});
    return NextResponse.json(await preview(supabase, matricula, escolaId!, turmaId), {
      headers: {"Cache-Control":"private, no-store"},
    });
  }
  // The options are scoped to the SAME student's enrollment and year;
  // no RAA progression filter is applicable to correction of a data-entry error.
  const { data: turmas, error } = await supabase.from("turmas")
    .select("id,nome,classe_num,nivel_ensino,classe_id,curso_id,turno,capacidade_maxima")
    .eq("escola_id",escolaId).eq("session_id",matricula.session_id)
    .eq("status_validacao","ativo")
    .order("classe_num",{ascending:true}).order("nome",{ascending:true}).limit(300);
  if (error) throw error;
  if ((turmas??[]).length===300)
    return NextResponse.json({ok:false,error:"Existem demasiadas turmas; refine o catálogo antes da correção."},{status:409});
  return NextResponse.json({
    ok:true, matricula_id:matricula.id, aluno_id:matricula.aluno_id,
    turma_atual_id:matricula.turma_id, ano_letivo_id:ano.id, ano_letivo:ano.ano,
    items:turmas??[],
  },{headers:{"Cache-Control":"private, no-store"}});
 } catch(e) { return NextResponse.json({ok:false,error:e instanceof Error?e.message:"Falha ao consultar."},{status:409}); }
}
export async function PUT(request:Request,{params}:{params:Promise<{matriculaId:string}>}) {
 try { const {matriculaId}=await params; const parsed=Schema.safeParse(await request.json());
 if(!parsed.success)return NextResponse.json({ok:false,error:parsed.error.issues[0]?.message},{status:400});
 if(parsed.data.course_transfer_revision){
   if(!parsed.data.confirmar_historico)return NextResponse.json({ok:false,error:"Confirme a preservação das notas e mensalidades."},{status:409});
   const course=await courseContext();if(course.error)return course.error;
   const year=await resolveAcademicYearContext(course.supabase,{userId:course.user!.id,requestedAcademicYearId:parsed.data.ano_letivo_id,operation:"WRITE"});
   if(year.escolaId!==course.escolaId)return NextResponse.json({ok:false,error:"Sem autorização"},{status:403});
   const {data,error}=await course.supabase.rpc("reconcile_course_transfer_v1",{
     p_escola_id:course.escolaId,p_matricula_id:matriculaId,p_turma_destino_id:parsed.data.turma_id,
     p_revision:parsed.data.course_transfer_revision,p_motivo:parsed.data.motivo});
   if(error)return NextResponse.json({ok:false,code:error.code,error:error.code==="42501"?"Sem autorização para a mudança de curso.":error.message},{status:error.code==="42501"?403:409});
   if(!data?.ok||data.matricula_id!==matriculaId||data.turma_destino_id!==parsed.data.turma_id)return NextResponse.json({ok:false,error:"Resultado não confirmado."},{status:409});
   return NextResponse.json(data,{headers:{"Cache-Control":"private, no-store"}});
 }
 const ctx=await context(matriculaId);if(ctx.error)return ctx.error;
 if (!ctx.matricula || !ctx.matricula.session_id || ctx.matricula.session_id !== parsed.data.ano_letivo_id) {
   return NextResponse.json({ok:false,code:"ENROLLMENT_STALE",error:"A sessão da matrícula mudou; atualize a situação."},{status:409});
 }
 const academic=await resolveAcademicYearContext(ctx.supabase,{userId:ctx.user!.id,requestedAcademicYearId:parsed.data.ano_letivo_id,operation:"WRITE"});
 if(academic.escolaId!==ctx.escolaId)return NextResponse.json({ok:false,error:"Sem permissão"},{status:403});
 await assertAcademicYearEntity(ctx.supabase,{table:"matriculas",entityId:matriculaId,escolaId:ctx.escolaId!,anoLetivoId:academic.anoLetivoId});
 await assertAcademicYearEntity(ctx.supabase,{table:"turmas",entityId:parsed.data.turma_id,escolaId:ctx.escolaId!,anoLetivoId:academic.anoLetivoId});
 const impact=await preview(ctx.supabase,ctx.matricula,ctx.escolaId!,parsed.data.turma_id);
 if(impact.requer_confirmacao_historico && !parsed.data.confirmar_historico)return NextResponse.json({ok:false,error:"Confirme a preservação do histórico antes de avançar.",impact},{status:409});
 if(!impact.allow)return NextResponse.json({ok:false,error:impact.blockers.join(" "),impact},{status:409});
 const {data,error}=await ctx.supabase.rpc("retificar_classe_matricula",{p_matricula_id:matriculaId,p_turma_destino_id:parsed.data.turma_id,p_motivo:parsed.data.motivo,p_confirmar_historico:parsed.data.confirmar_historico});
 if(error)return NextResponse.json({
    ok:false, error:error.message,
    code: error.code === "P1050" ? "TRANSFER_ACADEMIC_RECONCILIATION_REQUIRED" : error.code,
  },{status:409});
 return NextResponse.json({ok:true,matricula_id:data});
 }catch(e){if(e instanceof AcademicYearContextError)return NextResponse.json({ok:false,error:e.message,code:e.code},{status:e.status});return NextResponse.json({ok:false,error:e instanceof Error?e.message:String(e)},{status:500});}
}
