import { loadLegacyCompetencies } from "@/lib/financeiro/legacy-competencies";
import { loadCurricularSelection } from "@/lib/academico/matricula-curricular";
import type { supabaseServer } from "@/lib/supabaseServer";
import { readStudentRecord, studentRecordPatchSchema, studentRecordChanges } from "@/lib/student-records/contract";
import { studentIntakeProjectionSchema, readIntakeContext } from "@/lib/student-records/intake-context";
import { normalizeDossier } from "@/lib/aluno/normalize";
import type { RawDossier, RawDossierMensalidade, AlunoNormalizado } from "@/lib/aluno/types";
import { loadIssuedMonthlyReceipts } from "@/lib/financeiro/issued-monthly-receipts";
import { K12_ADMIN_ROLE_GROUP } from "@/lib/roles";
import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { readPedagogicalBackendContract } from "@/lib/institutional-access/backend-contract.server";
import { extractServicosFromPagamentos, extractServicosFromPedidos } from "@/lib/financeiro/servicosPagamento";

/**
 * Same authoritative dossier pipeline for the full student route and
 * Command Center's inline profile. No edit-only model or separate
 * student-finance implementation.
 */
export class DossierReadError extends Error {
  constructor(public readonly status: 403 | 503) {
    super("Não foi possível carregar a ficha integral. Tente novamente.");
    this.name = "DossierReadError";
  }
}

export type AcademicDossierYear = {ano:number; media:number|null; resultado:string|null; matriculaId:string|null; frequencia:number|null};
export function isPedagogicalDossierRole(papel: unknown, tenant: unknown): boolean {
  return tenant === "k12" && (papel==="diretor_pedagogico" || K12_ADMIN_ROLE_GROUP.some(role=>role===papel));
}

// A restricted projection of the SAME canonical records. No financial RPC,
// no service client, no financial enrichment and no arbitrary profile JSON.
async function readAcademicDossier(supabase:Awaited<ReturnType<typeof supabaseServer>>,school:string,student:string,selectedYear?:number|null) {
  const [profile,enrollments,history]=await Promise.all([
    supabase.from("alunos").select("id,escola_id,nome,nome_completo,status,numero_processo,data_nascimento,encarregado_nome,encarregado_telefone,responsavel,telefone_responsavel").eq("escola_id",school).eq("id",student).maybeSingle(),
    supabase.from("matriculas").select("id,ano_letivo,status,numero_matricula,turma_id,percentagem_presencas").eq("escola_id",school).eq("aluno_id",student).order("ano_letivo",{ascending:false}).order("data_matricula",{ascending:false,nullsFirst:false}).order("id",{ascending:false}).limit(201),
    supabase.from("historico_anos").select("ano_letivo,matricula_id,media_geral,resultado_final").eq("escola_id",school).eq("aluno_id",student).order("ano_letivo",{ascending:false}).order("data_fechamento",{ascending:false}).order("id",{ascending:false}).limit(201),
  ]);
  if(profile.error||enrollments.error||history.error||(enrollments.data?.length??0)>200||(history.data?.length??0)>200)throw new DossierReadError(503);
  if(!profile.data)return null;
  const rows=enrollments.data??[];
  const ids=[...new Set(rows.flatMap(m=>m.turma_id?[m.turma_id]:[]))];
  const turmas=ids.length?await supabase.from("turmas").select("id,nome,turma_codigo,turno,classe_id,curso_id").eq("escola_id",school).in("id",ids):null;
  if(turmas?.error)throw new DossierReadError(503);
  const byTurma=new Map((turmas?.data??[]).map(t=>[t.id,t]));
  const classIds=[...new Set((turmas?.data??[]).flatMap(t=>t.classe_id?[t.classe_id]:[]))];
  const courseIds=[...new Set((turmas?.data??[]).flatMap(t=>t.curso_id?[t.curso_id]:[]))];
  const [classes,courses]=await Promise.all([
    classIds.length?supabase.from("classes").select("id,nome").eq("escola_id",school).in("id",classIds):null,
    courseIds.length?supabase.from("cursos").select("id,nome,codigo,course_code").eq("escola_id",school).in("id",courseIds):null,
  ]);
  if(classes?.error||courses?.error)throw new DossierReadError(503);
  const classMap=new Map((classes?.data??[]).map(c=>[c.id,c]));
  const courseMap=new Map((courses?.data??[]).map(c=>[c.id,c]));
  const rawHistory=rows.map(m=>{
    const t=m.turma_id?byTurma.get(m.turma_id):undefined;
    const c=t?.classe_id?classMap.get(t.classe_id):undefined;
    const course=t?.curso_id?courseMap.get(t.curso_id):undefined;
    return {matricula_id:m.id,ano_letivo:m.ano_letivo,status:m.status,numero_matricula:m.numero_matricula,turma:t?.nome,turma_codigo:t?.turma_codigo,turno:t?.turno,classe:c?.nome,curso:course?.nome,curso_codigo:course?.codigo??course?.course_code};
  });
  const aluno=normalizeDossier(student,{perfil:profile.data,historico:rawHistory,financeiro:{}},selectedYear);
  if(!aluno)return null;
  // The normalized legacy shape contains empty financial defaults for
  // compatibility; no financial facts or administrative pending flags.
  aluno.pendencias=aluno.pendencias.filter(p=>p.tipo==="sem_historico_matricula"||p.tipo==="responsavel_em_falta"||p.tipo==="contacto_em_falta");
  const years=new Map<number,AcademicDossierYear>();
  for(const m of rows)if(m.ano_letivo!=null&&!years.has(m.ano_letivo))years.set(m.ano_letivo,{ano:m.ano_letivo,matriculaId:m.id,media:null,resultado:null,frequencia:m.percentagem_presencas});
  const official=new Set<number>();
  for(const h of history.data??[])if(!official.has(h.ano_letivo)){
    official.add(h.ano_letivo);
    const prior=years.get(h.ano_letivo);
    years.set(h.ano_letivo,{ano:h.ano_letivo,matriculaId:h.matricula_id,media:h.media_geral,resultado:h.resultado_final,frequencia:prior?.matriculaId===h.matricula_id?prior.frequencia:null});
  }
  return {aluno,years:[...years.values()].filter(y=>selectedYear==null||y.ano===selectedYear).sort((a,b)=>b.ano-a.ano)};
}

async function readPrivateAcademicDossier(supabase:Awaited<ReturnType<typeof supabaseServer>>,school:string,student:string,actor:string,selectedYear?:number|null) {
  const authority=await readInstitutionalAuthority(supabase,school,actor);
  if(process.env.KLASSE_INSTITUTIONAL_PORTAL!=="true"||authority?.membershipRole!=="diretor_pedagogico"||!authority.capabilities.includes("students.read"))throw new DossierReadError(403);
  const contract=await readPedagogicalBackendContract(supabase,school,actor).catch(()=>null);
  if(!contract?.students)throw new DossierReadError(503);
  const {data,error}=await (supabase as any).rpc(selectedYear==null?"get_aluno_dossier":"get_aluno_dossier_contextual",{
    p_escola_id:school,p_aluno_id:student,...(selectedYear==null?{}:{p_ano_letivo:selectedYear})
  });
  if(error)throw new DossierReadError(error.code==="42501"?403:503);
  if(data==null)return null;
  if(data.academic_only!==true||data.financeiro!==null||data.perfil?.id!==student||data.perfil?.escola_id!==school||!Array.isArray(data.historico)||data.historico.length>200)throw new DossierReadError(503);
  const p=data.perfil;
  const historico=data.historico.map((m:any)=>({
    matricula_id:m.id,ano_letivo:m.ano_letivo,status:m.status,numero_matricula:m.numero_matricula,
    turma:m.turma,turma_codigo:m.turma_codigo,turno:m.turno,classe:m.classe,curso:m.curso,curso_codigo:m.curso_codigo
  }));
  const aluno=normalizeDossier(student,{perfil:{id:student,escola_id:school,nome:p.nome,nome_completo:p.nome_completo,status:p.status,numero_processo:p.numero_processo},historico,financeiro:{}},selectedYear??data.ano_letivo_ativo??null);
  if(!aluno)return null;
  aluno.matricula_atual=aluno.historico.find(m=>m.matricula_id===data.matricula_ativa?.id)??null;
  aluno.pendencias=aluno.pendencias.filter(p=>p.tipo==="sem_historico_matricula");
  const years=new Map<number,AcademicDossierYear>();
  for(const m of historico)if(Number.isInteger(m.ano_letivo)&&!years.has(m.ano_letivo))
    years.set(m.ano_letivo,{ano:m.ano_letivo,matriculaId:m.matricula_id,media:null,resultado:null,frequencia:null});
  return {aluno,servicos:[],academicYears:[...years.values()].filter(y=>selectedYear==null||y.ano===selectedYear).sort((a,b)=>b.ano-a.ano),
    academicEnrollments:data.historico.flatMap((m:any)=>typeof m.id==="string"&&typeof m.turma_id==="string"&&Number.isInteger(m.ano_letivo)?[{id:m.id,turmaId:m.turma_id,year:m.ano_letivo as number}]:[]) as {id:string;turmaId:string;year:number}[]};
}

export async function loadAlunoDossierData({
  supabase,
  escolaId: resolvedEscolaId,
  alunoId,
  selectedYear,
  pedagogical = false,
}: {
  supabase: Awaited<ReturnType<typeof supabaseServer>>;
  escolaId: string;
  alunoId: string;
  selectedYear?: number | null;
  pedagogical?: boolean;
}) {
  if(pedagogical){
    const {data:{user},error}=await supabase.auth.getUser();
    if(error||!user)throw new DossierReadError(403);
    const [membership,session]=await Promise.all([
      supabase.from("escola_users").select("papel,tenant_type").eq("escola_id",resolvedEscolaId).eq("user_id",user.id).maybeSingle(),
      (supabase as any).rpc("klasse_auth_session_live"),
    ]);
    if(membership.error||!isPedagogicalDossierRole(membership.data?.papel,membership.data?.tenant_type)||session.error||session.data!==true)throw new DossierReadError(403);
    if(membership.data?.papel==="diretor_pedagogico")return readPrivateAcademicDossier(supabase,resolvedEscolaId,alunoId,user.id,selectedYear);
    const academic=await readAcademicDossier(supabase,resolvedEscolaId,alunoId,selectedYear);
    if(!academic)return null;
    const aluno:AlunoNormalizado=academic.aluno;
    if(aluno.matricula_atual?.matricula_id && aluno.matricula_atual.is_atual){
      const selection=await loadCurricularSelection(supabase,resolvedEscolaId,aluno.matricula_atual.matricula_id);
      if(selection)aluno.curriculo_matricula=selection;
    }
    return {aluno,servicos:[],academicYears:academic.years};
  }
  const { data: raw, error } = await (supabase as any).rpc(selectedYear != null ? "get_aluno_dossier_contextual" : "get_aluno_dossier", {
    p_escola_id: resolvedEscolaId,
    p_aluno_id: alunoId,
    ...(selectedYear != null ? { p_ano_letivo: selectedYear } : {}),
  });
  if (error) throw new DossierReadError(error.code === "42501" ? 403 : 503);

  // Never enrich an academic-only response via the legacy financial pipeline.
  if(raw?.academic_only===true)throw new DossierReadError(403);
  const dossier = raw as RawDossier | null;
  let enrichedRaw: RawDossier | unknown = raw;
  const todasMensalidades = Array.isArray(dossier?.financeiro?.mensalidades)
    ? (dossier?.financeiro?.mensalidades as RawDossierMensalidade[])
    : [];
  // Os meses anteriores ao início das cobranças da escola não são propinas do aluno.
  let rawMensalidades = todasMensalidades;
  if (todasMensalidades.some((item) => item?.status === "isento")) {
    const { data: antes, error: antesError } = await supabase.from("mensalidades").select("id")
      .eq("escola_id", resolvedEscolaId).eq("aluno_id", alunoId).eq("antes_do_inicio", true).order("id");
    if (antesError) throw new DossierReadError(503);
    const fora = new Set((antes ?? []).map((item) => item.id));
    rawMensalidades = todasMensalidades.filter((item) => !fora.has(String(item?.id)));
    if (rawMensalidades.length === 0) enrichedRaw = { ...(dossier as RawDossier), financeiro: { ...(dossier?.financeiro ?? {}), mensalidades: [] } };
  }
  const mensalidadeIds = rawMensalidades
    .map((item) => (typeof item?.id === "string" ? item.id : null))
    .filter((item): item is string => Boolean(item));

  if (mensalidadeIds.length > 0) {
    const [reciboByMensalidadeId, { data: pagamentos }] = await Promise.all([
      loadIssuedMonthlyReceipts(supabase, { escolaId: resolvedEscolaId, alunoId, mensalidadeIds }),
      supabase
        .from("pagamentos")
        .select("id, mensalidade_id, status, created_at")
        .eq("escola_id", resolvedEscolaId)
        .eq("aluno_id", alunoId)
        .in("mensalidade_id", mensalidadeIds)
        .in("status", ["settled", "concluido", "pago"])
        .order("created_at", { ascending: false }),
    ]);

    const pagamentoByMensalidadeId = new Map<string, string>();
    for (const pagamento of pagamentos ?? []) {
      const mensalidadeId =
        typeof pagamento.mensalidade_id === "string" ? pagamento.mensalidade_id : null;
      if (mensalidadeId && !pagamentoByMensalidadeId.has(mensalidadeId)) {
        pagamentoByMensalidadeId.set(mensalidadeId, pagamento.id);
      }
    }

    enrichedRaw = {
      ...(dossier as RawDossier),
      financeiro: {
        ...(dossier?.financeiro ?? {}),
        mensalidades: rawMensalidades.map((mensalidade) => {
          const mensalidadeId = typeof mensalidade?.id === "string" ? mensalidade.id : null;
          return {
            ...mensalidade,
            recibo_id: mensalidadeId ? reciboByMensalidadeId.get(mensalidadeId) ?? null : null,
            pagamento_reversivel_id: mensalidadeId ? pagamentoByMensalidadeId.get(mensalidadeId) ?? null : null,
          };
        }),
      },
    };
  }

  const aluno = normalizeDossier(alunoId, enrichedRaw, selectedYear);
  if (!aluno) return null;
  if (aluno.perfil.escola_id === resolvedEscolaId) {
    aluno.financeiro.competencias_legadas = await loadLegacyCompetencies(supabase, { escolaId: resolvedEscolaId, alunoId, selectedYear });
  }
  const curricularMatricula = aluno.matricula_atual;
  if (aluno.perfil.escola_id === resolvedEscolaId && curricularMatricula?.matricula_id &&
    (selectedYear == null || String(selectedYear) === curricularMatricula.ano_letivo)) {
    const selection = await loadCurricularSelection(supabase, resolvedEscolaId, curricularMatricula.matricula_id);
    if (selection) aluno.curriculo_matricula = selection;
  }
  // Do not select campos_extras directly. Only the scoped projection may enrich
  // the dossier, and never for a student belonging to another tenant.
  if (aluno.perfil.escola_id === resolvedEscolaId) {
    let yearId: string | null = null;
    let yearResolved = selectedYear == null;
    if (selectedYear != null) {
      const { data: year, error: yearError } = await supabase.from("anos_letivos")
        .select("id").eq("escola_id", resolvedEscolaId).eq("ano", selectedYear).maybeSingle();
      if (!yearError && year?.id) { yearId = year.id; yearResolved = true; }
    }
    if (yearResolved) {
      const { data, error: recordError } = await (supabase as any).rpc("student_year_intake_get", {
        p_escola_id: resolvedEscolaId, p_aluno_id: alunoId, p_ano_letivo_id: yearId,
      });
      if (!recordError) {
        const parsed = studentIntakeProjectionSchema.safeParse(data);
        if (parsed.success && (selectedYear == null || parsed.data.ano_letivo === selectedYear)) {
          const record = readStudentRecord({ student_record_v1: parsed.data.student_record });
          // Reuse the validated contract; no arbitrary extension JSON is serialized.
          if (studentRecordPatchSchema.safeParse(studentRecordChanges(record, readStudentRecord(null))).success) {
            aluno.registo_complementar = {
              studentRecord: record,
              intake: {
                ano_letivo: parsed.data.ano_letivo,
                source: parsed.data.source,
                conflict: parsed.data.conflict === true,
                declaration: readIntakeContext(parsed.data.conflict ? null : parsed.data.declaration),
              },
            };
          }
        }
      }
    }
  }
  const { data: pagamentosServicos } = await supabase
    .from("pagamentos")
    .select("id, status, created_at, meta")
    .eq("escola_id", resolvedEscolaId)
    .eq("aluno_id", alunoId)
    .order("created_at", { ascending: false })
    .limit(100);
  const { data: pedidosServicos } = await supabase
    .from("servico_pedidos")
    .select("id, status, servico_codigo, servico_nome, valor_cobrado, created_at")
    .eq("escola_id", resolvedEscolaId)
    .eq("aluno_id", alunoId)
    .order("created_at", { ascending: false })
    .limit(100);
  const servicosPagamentos = extractServicosFromPagamentos(pagamentosServicos ?? []);
  const codigosRegistados = new Set(servicosPagamentos.map((servico) => servico.servico_codigo).filter(Boolean));
  const servicos = [
    ...servicosPagamentos,
    ...extractServicosFromPedidos(pedidosServicos ?? []).filter((servico) => !servico.servico_codigo || !codigosRegistados.has(servico.servico_codigo)),
  ];
  return { aluno, servicos };
}
