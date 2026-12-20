import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { authorizePedagogicalOperation } from "@/lib/escola/disciplinas";
import { lerTerritorioEscola } from "@/lib/documentos/escolaTerritorio.server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const ROLES = ["secretaria", "admin_secretaria", "admin_secretario", "admin_escola", "admin_financeiro", "admin", "staff_admin", "diretor"] as const;
const ReviewSchema = z.object({ status: z.enum(["aprovado", "devolvido", "arquivado"]), returned_reason: z.string().trim().max(2000).nullable().optional(), expected_updated_at:z.string().datetime({offset:true}) });

async function context(req: Request) {
  const supabase = await supabaseServerTyped<any>();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { supabase, user: null, escolaId: null, authz: null };
  const scope = new URL(req.url).searchParams;
  const actor = scope.get("actor");
  const school = scope.get("school");
  if (actor !== null && (!school || actor !== auth.user.id)) return { supabase, user: auth.user, escolaId: null, authz: null };
  const escolaId = await resolveEscolaIdForUser(supabase, auth.user.id, school);
  if (!escolaId || (school && school!==escolaId)) return { supabase, user: auth.user, escolaId: null, authz: null };
  const authz = await authorizePedagogicalOperation(supabase, escolaId, auth.user.id, "lessons.review", ROLES);
  return { supabase, user: auth.user, escolaId, authz };
}

export async function GET(req: Request) {
  const { supabase, user, escolaId, authz } = await context(req);
  if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
  if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 });
  if (!authz?.allowed) return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
  const params=new URL(req.url).searchParams;
  const requestId=params.get("requestId");
  const page=z.coerce.number().int().min(1).max(10000).safeParse(params.get("page")??1);
  if (!page.success) return NextResponse.json({ok:false,error:"Página inválida."},{status:400});
  if (requestId && !z.string().uuid().safeParse(requestId).success) return NextResponse.json({ok:false,error:"Pedido inválido."},{status:400});
  const detail=params.get("detail")==="1"&&Boolean(requestId);
  const summary=params.get("summary")==="1"&&!requestId;
  const statuses=params.get("pending")==="1"&&!detail?["enviado"]:["enviado","devolvido","aprovado","arquivado"];
  const status=params.get("status");
  if(status&&!statuses.includes(status))return NextResponse.json({ok:false,error:"Estado inválido."},{status:400});
  const baseFields="id,data,status,tema,returned_reason,professor_id,turma_disciplina_id,created_by,created_at,updated_at,submitted_at,approved_at";
  const fields=detail?baseFields+",subtema,objetivos,competencias,conteudos,metodologia,recursos,atividades,avaliacao,tarefa_casa,anotacoes_alunos_avaliados,observacoes,arquivo_url":baseFields;
  let list=supabase.from("planos_aula").select(fields,{count:"exact",head:summary}).eq("escola_id",escolaId).in("status",status?[status]:statuses);
  if(requestId)list=list.eq("id",requestId);
  const offset=(page.data-1)*50;
  const {data,error,count}=await list.order("updated_at",{ascending:false}).order("id").range(offset,offset+49);
  if(error||count===null)return NextResponse.json({ok:false,error:"Não foi possível consultar os planos."},{status:503});
  const headers={"Cache-Control":"private, no-store"};
  if(summary)return NextResponse.json({ok:true,items:[],total:count},{headers});
  const rows=(data??[]) as Array<Record<string,any>>;
  if(requestId&&!rows.length)return NextResponse.json({ok:false,error:"Plano indisponível ou já decidido."},{status:404,headers});
  const ids=(field:string)=>[...new Set(rows.map(row=>row[field]).filter(Boolean))];
  // Bounded batched metadata reads under the same authenticated client/RLS.
  const [teachers,offerings]=await Promise.all([
    ids("professor_id").length?supabase.from("professores").select("id,profile_id").eq("escola_id",escolaId).in("id",ids("professor_id")):Promise.resolve({data:[],error:null}),
    ids("turma_disciplina_id").length?supabase.from("turma_disciplinas").select("id,turma_id,curso_matriz_id").eq("escola_id",escolaId).in("id",ids("turma_disciplina_id")):Promise.resolve({data:[],error:null})
  ]);
  if(teachers.error||offerings.error)return NextResponse.json({ok:false,error:"Contexto docente indisponível."},{status:503,headers});
  // professores is the legacy identity link, not a name store. Resolve only
  // the teacher profiles already admitted by the scoped plan query.
  const teacherProfiles=[...new Set((teachers.data??[]).map((row:any)=>row.profile_id).filter(Boolean))];
  const names=teacherProfiles.length?await supabase.rpc("tenant_profiles_by_ids",{p_user_ids:teacherProfiles}):{data:[],error:null};
  if(names.error)return NextResponse.json({ok:false,error:"Identificação docente indisponível."},{status:503,headers});
  const nameByProfile=new Map((names.data??[]).map((row:any)=>[row.user_id,typeof row.nome==="string"?row.nome:null]));
  const td=(offerings.data??[]) as Array<Record<string,any>>;
  const keys=(records:Array<Record<string,any>>,field:string)=>[...new Set(records.map(row=>row[field]).filter(Boolean))];
  const turmaIds=keys(td,"turma_id"),matrizIds=keys(td,"curso_matriz_id");
  const [classes,matrices]=await Promise.all([
    turmaIds.length?supabase.from("turmas").select("id,nome,turno,session_id").eq("escola_id",escolaId).in("id",turmaIds):Promise.resolve({data:[],error:null}),
    matrizIds.length?supabase.from("curso_matriz").select("id,disciplina_id").eq("escola_id",escolaId).in("id",matrizIds):Promise.resolve({data:[],error:null})
  ]);
  if(classes.error||matrices.error)return NextResponse.json({ok:false,error:"Contexto curricular indisponível."},{status:503,headers});
  const subjectIds=keys(matrices.data??[],"disciplina_id");
  const subjects=subjectIds.length?await supabase.from("disciplinas_catalogo").select("id,nome").eq("escola_id",escolaId).in("id",subjectIds):{data:[],error:null};
  if(subjects.error)return NextResponse.json({ok:false,error:"Disciplinas indisponíveis."},{status:503,headers});
  const index=(records:Array<Record<string,any>>)=>new Map(records.map(row=>[row.id,row]));
  const tm=index(teachers.data??[]),om=index(td),cm=index(classes.data??[]),mm=index(matrices.data??[]),sm=index(subjects.data??[]);
  const [schoolInfo,territorio]=detail?await Promise.all([supabase.from("escolas").select("nome,logo_url").eq("id",escolaId).maybeSingle(),lerTerritorioEscola(supabase,escolaId)]):[{data:null,error:null},{provinciaCodigo:null,municipioCodigo:null}];
  const items=rows.map(row=>{
    const teacher=tm.get(row.professor_id),offering=om.get(row.turma_disciplina_id);
    const turma=cm.get(offering?.turma_id),subject=sm.get(mm.get(offering?.curso_matriz_id)?.disciplina_id);
    const teacherName=teacher?.profile_id?nameByProfile.get(teacher.profile_id)??null:null;
    const {created_by,...plan}=row;
    return {...plan,...(detail?{escola_nome:schoolInfo.data?.nome??null,escola_logo_url:schoolInfo.data?.logo_url??null,escola_provincia_codigo:territorio.provinciaCodigo,escola_municipio_codigo:territorio.municipioCodigo}:{}),professor_nome:teacherName,turma_nome:turma?.nome??null,turno:turma?.turno??null,disciplina_nome:subject?.nome??null,
      can_review:detail&&row.status==="enviado"&&created_by!==user.id&&Boolean(teacherName&&teacher?.profile_id!==user.id&&turma?.nome&&subject?.nome)};
  });
  return NextResponse.json({ok:true,items,total:count,page:{offset,limit:50,nextOffset:offset+50<count?offset+50:null}},{headers});
}

export async function PATCH(req: Request) {
  const { supabase, user, escolaId, authz } = await context(req);
  if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
  if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 });
  if (!authz?.allowed) return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
  const parsed = ReviewSchema.safeParse(await req.json().catch(() => ({})));
  const id = new URL(req.url).searchParams.get("id");
  if (!z.string().uuid().safeParse(id).success || !parsed.success) return NextResponse.json({ ok: false, error: "Informe o plano e um estado válido" }, { status: 400 });
  if (parsed.data.status === "devolvido" && !parsed.data.returned_reason) return NextResponse.json({ ok: false, error: "Informe o motivo da devolução" }, { status: 400 });
  const update = supabase.from("planos_aula").update({ status: parsed.data.status, returned_reason: parsed.data.status === "devolvido" ? parsed.data.returned_reason : null, approved_by: parsed.data.status === "aprovado" ? user.id : null, approved_at: parsed.data.status === "aprovado" ? new Date().toISOString() : null, updated_at: new Date().toISOString() }).eq("id", id).eq("escola_id", escolaId);
  const { data, error } = await update.eq("status", "enviado").eq("updated_at",parsed.data.expected_updated_at).select("id, status, returned_reason, approved_at, updated_at").maybeSingle();
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
  if (!data) return NextResponse.json({ ok: false, error: "O plano mudou ou já foi decidido. Abra novamente para rever a versão actual." }, { status: 409 });
  return NextResponse.json({ ok: true, item: data });
}
