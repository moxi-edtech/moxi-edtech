import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { readTeacherAssignments } from "@/lib/professor/read-teacher-assignments";
import { resolveReopeningSubject } from "@/lib/academico/resolve-reopening-subject";
import { resolveReopeningExpiry, REOPENING_VALIDITY_ERROR } from "@/lib/academico/reopening-validity";

export const dynamic = "force-dynamic";
const roles = ["diretor", "diretor_pedagogico", "admin_escola", "admin", "staff_admin", "admin_financeiro"];
const uuid = z.string().uuid();
const Validity = z.union([
  z.object({ tipo: z.literal("preset"), horas: z.union([z.literal(1), z.literal(4), z.literal(24)]) }),
  z.object({ tipo: z.literal("ate"), expiraEm: z.string().datetime() }),
]);
const Body = z.object({ user_id: uuid, turma_id: uuid, disciplina_id: uuid, ano_letivo_id: uuid,
  trimestre: z.number().int().min(1).max(3), validade: Validity.optional(),
  duracao_horas: z.union([z.literal(1), z.literal(4), z.literal(24)]).optional(),
  motivo: z.string().trim().min(5).max(1000) });
const fail = (error: string, status: number) => NextResponse.json({ok:false,error},{status});
async function context(req: Request) {
  const supabase = await supabaseServerTyped<any>();
  const {data:{user}} = await supabase.auth.getUser();
  if (!user) return {error:fail("A sessão terminou. Entre novamente.",401)} as const;
  const escolaId = await resolveEscolaIdForUser(supabase,user.id,new URL(req.url).searchParams.get("escolaId"));
  if (!escolaId) return {error:fail("Escola não identificada.",403)} as const;
  const {data:membership,error:membershipError}=await supabase.from("escola_users").select("user_id").eq("escola_id",escolaId).eq("user_id",user.id).in("papel",roles).limit(1);
  if (membershipError) return {error:fail("Não foi possível confirmar a autorização.",503)} as const;
  if (!membership?.length) return {error:fail("Só a Direção autorizada pode conceder uma nova exceção.",403)} as const;
  return {supabase,user,escolaId,error:null} as const;
}
export async function GET(req: Request) {
  try {
    const ctx=await context(req); if (ctx.error) return ctx.error;
    const {supabase,escolaId}=ctx;
    const {data:year,error:yearError}=await supabase.from("anos_letivos").select("id,ano").eq("escola_id",escolaId).eq("ativo",true).maybeSingle();
    if (yearError) return fail("Não foi possível consultar o ano lectivo.",503);
    if (!year) return fail("Não existe ano lectivo operacional.",409);
    const selected=new URL(req.url).searchParams.get("user_id");
    if (!selected) {
      const {data:teachers,count,error}=await supabase.from("professores").select("profile_id",{count:"exact"}).eq("escola_id",escolaId).not("profile_id","is",null).limit(1000);
      if (error || count!==(teachers??[]).length) return fail("Não foi possível consultar todos os professores.",503);
      const ids=[...new Set((teachers??[]).map((x:any)=>x.profile_id).filter(Boolean))];
      if (!ids.length) return NextResponse.json({ok:true,ano_letivo_id:year.id,professores:[]});
      const {data:members,error:memberError,count:memberCount}=await supabase.from("escola_users").select("user_id",{count:"exact"}).eq("escola_id",escolaId).eq("papel","professor").in("user_id",ids).limit(1000);
      if (memberError || memberCount!==(members??[]).length) return fail("Não foi possível confirmar os vínculos dos professores.",503);
      const memberIds=[...new Set((members??[]).map((x:any)=>x.user_id))].filter(id=>id!==ctx.user.id);
      if (!memberIds.length) return NextResponse.json({ok:true,ano_letivo_id:year.id,professores:[]});
      const {data:profiles,error:profileError}=await supabase.from("profiles").select("user_id,nome").in("user_id",memberIds).is("deleted_at",null).order("nome").limit(1000);
      if (profileError) return fail("Não foi possível identificar os professores.",503);
      return NextResponse.json({ok:true,ano_letivo_id:year.id,professores:profiles??[]});
    }
    if (!uuid.safeParse(selected).success || selected===ctx.user.id) return fail("Professor inválido.",400);
    const {data:member,error:memberError}=await supabase.from("escola_users").select("user_id").eq("escola_id",escolaId).eq("user_id",selected).eq("papel","professor").limit(1);
    if (memberError) return fail("Não foi possível consultar o vínculo.",503);
    if (!member?.length) return fail("Professor sem vínculo nesta escola.",403);
    const {items}=await readTeacherAssignments(supabase,selected,{escolaId,anoLetivoId:year.id});
    return NextResponse.json({ok:true,ano_letivo_id:year.id,atribuicoes:items});
  } catch (error) {console.error("[exception options]",error);return fail("Não foi possível carregar as opções. Tente novamente.",503);}
}
export async function POST(req: Request) {
  try {
    const ctx=await context(req); if (ctx.error) return ctx.error;
    const {supabase,escolaId,user}=ctx;
    const parsed=Body.safeParse(await req.json().catch(()=>null));
    if (!parsed.success) return fail("Seleccione o professor, turma, disciplina, trimestre, duração e motivo.",400);
    const b=parsed.data;
    if (b.user_id===user.id) return fail("Não pode conceder uma exceção a si próprio.",403);
    const {data:year,error:yearError}=await supabase.from("anos_letivos").select("id").eq("escola_id",escolaId).eq("id",b.ano_letivo_id).eq("ativo",true).maybeSingle();
    if (yearError) return fail("Não foi possível validar o ano lectivo.",503);
    if (!year) return fail("O ano lectivo mudou. Actualize as opções.",409);
    const {items}=await readTeacherAssignments(supabase,b.user_id,{escolaId,anoLetivoId:b.ano_letivo_id},b.turma_id);
    const match=items.find(x=>x.turma.id===b.turma_id && x.disciplina.id===b.disciplina_id);
    if (!match) return fail("O professor já não possui esta atribuição. Actualize as opções.",409);
    const {data:turma,error:turmaError}=await supabase.from("turmas").select("id,turma_disciplinas(id,professor_id,avaliacao_disciplina_id,curso_matriz:curso_matriz_id(disciplina_id,avaliacao_disciplina_id))").eq("id",b.turma_id).eq("escola_id",escolaId).eq("ano_letivo_id",b.ano_letivo_id).maybeSingle();
    if (turmaError || !turma) return fail("Não foi possível reconciliar a turma.",409);
    const links=(turma.turma_disciplinas??[]).map((row:any)=>({...row,curso_matriz:Array.isArray(row.curso_matriz)?(row.curso_matriz.length===1?row.curso_matriz[0]:null):row.curso_matriz}));
    const subject=resolveReopeningSubject(links,b.disciplina_id);
    if (!subject.ok || subject.link.id!==match.turma_disciplina_id) return fail("A disciplina avaliada é ambígua ou não está reconciliada.",409);
    const validity=b.validade ?? (b.duracao_horas ? {tipo:"preset" as const,horas:b.duracao_horas} : null);
    const expiry=validity ? resolveReopeningExpiry(validity) : null;
    if(!expiry) return fail(REOPENING_VALIDITY_ERROR,400);
    const now=new Date();
    const {data,error}=await supabase.from("excecoes_pauta").insert({
      escola_id:escolaId,user_id:b.user_id,turma_id:b.turma_id,disciplina_id:subject.assessedSubjectId,
      disciplina_catalogo_id:b.disciplina_id,ano_letivo_id:b.ano_letivo_id,trimestre:b.trimestre,
      motivo:b.motivo,decisao_motivo:b.motivo,criado_por:user.id,solicitado_por:null,aprovado_por:user.id,
      decidido_em:now.toISOString(),expira_em:expiry.toISOString(),status:"APROVADO"
    }).select("id,expira_em").single();
    if (error) {
      console.error("[administrative exception]",error);
      return fail(error.code==="23505"?"Já existe um pedido ou autorização neste âmbito.":error.code==="42501"?"A autorização foi recusada. Confirme o vínculo, o período bloqueado e as suas permissões.":"Não foi possível confirmar a autorização. Consulte a lista antes de repetir.",error.code==="23505"?409:error.code==="42501"?403:500);
    }
    return NextResponse.json({ok:true,item:data},{status:201});
  } catch (error) {console.error("[exception create]",error);return fail("Não foi possível concluir a operação.",503);}
}
