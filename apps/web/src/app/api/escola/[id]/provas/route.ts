import { NextResponse } from "next/server";
import { z } from "zod";
import { provaAccess,summaryColumns,detailColumns,revisaoColumns } from "@/lib/provas/access";
import { revisionErrorMessage } from "@/lib/provas/revision";
import { mutationSchema,blockSchema,TIPOS_PROVA } from "@/lib/provas/schema";
import { groupSummaries } from "@/lib/provas/questionTemplates";
import { EXAM_REQUEST_MAX_BYTES } from "@/lib/provas/figures";
import { singlePageForSchoolSlug,singlePageEstimatedPages,SINGLE_PAGE_MESSAGE } from "@/lib/provas/layout";
import { loadProvaInstitution } from "@/lib/provas/loadInstitution";
import { loadProvaLogo } from "@/lib/provas/loadLogo";
export const dynamic="force-dynamic";
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
type Context={params:Promise<{id:string}>};
// Pending revision read: RLS is the authority; secretaria never reaches here.
// A missing table (candidate not applied) means unavailable, never an error page.
async function readPendingRevision(access:any,provaId:string){
 if(!access.canReadRevision)return {revisao:null,disponivel:false};
 const r=await access.db.from("provas_pedagogicas_versoes").select(revisaoColumns).eq("escola_id",access.escolaId).eq("prova_id",provaId).in("estado",["revisao_rascunho","revisao_em_revisao"]).maybeSingle();
 if(r.error)return {revisao:null,disponivel:false};
 return {revisao:r.data??null,disponivel:true};
}
async function revisionAvailable(access:any){
 if(!access.canReadRevision)return false;
 const r=await access.db.from("provas_pedagogicas_versoes").select("id").eq("escola_id",access.escolaId).limit(1);
 return !r.error;
}
export async function GET(req:Request,{params}:Context){
 const access=await provaAccess((await params).id);
 if(!access.ok)return json({error:"Acesso não autorizado."},access.status);
 const {db,escolaId}=access;
 const query=new URL(req.url).searchParams;
 if(query.get("branding")==="1"){
   const school=await db.from("escolas").select("logo_url,slug").eq("id",escolaId).maybeSingle();
   if(school.error)return json({error:"Identidade institucional indisponível."},503);
   if(!school.data)return json({error:"Escola não encontrada."},404);
   const [logo,institution]=await Promise.all([
    loadProvaLogo(school.data.logo_url,escolaId,undefined,undefined,reason=>{if(school.data?.logo_url)console.warn("[provas] institutional logo unavailable",{escolaId,reason});}),
    loadProvaInstitution(access)
   ]);
   return json({logo,institution,singlePage:singlePageForSchoolSlug(school.data.slug,process.env.KLASSE_PROVAS_SINGLE_PAGE_SCHOOLS)});
 }
 if(query.get("contexto")==="1"){
   if(!access.author&&!access.reviewOnly)return json({error:"Sem autorização para elaborar provas."},403);
   const ano=query.get("ano");
   if(ano!==null&&!z.string().uuid().safeParse(ano).success)return json({error:"Ano lectivo inválido."},400);
   const result=await db.rpc("provas_contexto",{p_escola:escolaId,p_ano:ano});
   if(result.error)return json({error:"Contexto académico indisponível. Consulte a Direção."},result.error.code==="42501"?403:result.error.code==="22023"?409:500);
   return json({items:result.data??[]});
 }
 const printOnly=query.get("aprovadas")==="1";
 if(printOnly&&!access.distribute)return json({error:"Sem autorização para distribuição."},403);
 const id=query.get("prova");
 if(id){
   if(!z.string().uuid().safeParse(id).success)return json({error:"Identificador inválido."},400);
   const detail=db.from("provas_pedagogicas").select(detailColumns).eq("escola_id",escolaId).eq("id",id);
   const result=await (printOnly?detail.eq("estado","aprovada"):detail).maybeSingle();
   if(result.error)return json({error:"Não foi possível consultar a prova."},500);
   if(!result.data)return json({error:"Prova não encontrada."},404);
   if(printOnly||result.data.estado!=="aprovada")return json({prova:result.data});
   const rev=await readPendingRevision(access,id);
   return json({prova:{...result.data,revisao:rev.revisao,revisao_disponivel:rev.disponivel}});
 }
 const offset=Number(query.get("offset")??0);
 if(!Number.isSafeInteger(offset)||offset<0||offset>10000)return json({error:"Página inválida."},400);
 const filters=z.object({professor:z.string().uuid().optional(),tipo:z.enum(TIPOS_PROVA).optional(),estado:z.enum(["rascunho","em_revisao","aprovada","arquivada"]).optional(),trimestre:z.enum(["1","2","3"]).optional(),ano:z.string().regex(/^\d{4}\/\d{4}$/).optional(),classe:z.string().trim().min(1).max(80).optional(),disciplina:z.string().trim().min(1).max(120).optional(),autoria:z.enum(["sistema","utilizador"]).optional(),periodo:z.enum(["sem_data","futuras","passadas"]).optional()}).safeParse(Object.fromEntries(["professor","tipo","estado","trimestre","ano","classe","disciplina","autoria","periodo"].flatMap(k=>query.has(k)?[[k,query.get(k)]]:[])));
 if(!filters.success)return json({error:"Filtros inválidos."},400);
 const f=filters.data;
 const facet=query.get("faceta");
 if(facet!==null){
   if(!access.admin||printOnly)return json({error:"Sem autorização."},403);
   if(!["classe","disciplina","ano","trimestre","tipo","professor","periodo","autoria","estado"].includes(facet))return json({error:"Filtro inválido."},400);
   const r=await db.rpc("provas_faceta",{p_escola:escolaId,p_categoria:facet,p_filtros:f,p_historico:query.get("historico")==="1"});
   if(r.error||!Array.isArray(r.data)||r.data.length>2000)return json({error:"Opções de filtro indisponíveis."},409);
   const values=r.data as string[];
   if(facet!=="professor")return json({items:values.map(value=>({value,label:value}))});
   const teachers:{id:string;profile_id:string|null;apelido:string|null}[]=[];
   for(let i=0;i<values.length;i+=100){const result=await db.from("professores").select("id,profile_id,apelido").eq("escola_id",escolaId).in("id",values.slice(i,i+100));if(result.error)return json({error:"Catálogo docente indisponível."},409);teachers.push(...(result.data??[]));}
   const ids=[...new Set(teachers.flatMap(p=>p.profile_id?[p.profile_id]:[]))],names=new Map<string,string>();
   for(let i=0;i<ids.length;i+=100){const result=await db.rpc("tenant_profiles_by_ids",{p_user_ids:ids.slice(i,i+100)});if(result.error)return json({error:"Catálogo docente indisponível."},409);for(const p of (result.data??[]) as {user_id:string;nome:string|null}[])if(p.nome)names.set(p.user_id,p.nome);}
   return json({items:teachers.map(p=>({value:p.id,label:(p.profile_id?names.get(p.profile_id):null)||p.apelido||"Professor sem nome"})).sort((a,b)=>a.label.localeCompare(b.label,"pt")||a.value.localeCompare(b.value))});
 }
 if(f.professor&&!access.admin)return json({error:"Sem autorização para filtro docente."},403);
 let list=(f.professor?db.rpc("provas_por_professor",{p_escola:escolaId,p_professor:f.professor}).select(summaryColumns):db.from("provas_pedagogicas").select(summaryColumns)).eq("escola_id",escolaId);
 const requestId=query.get("requestId");
 if(requestId!==null){
   if(!access.admin||printOnly)return json({error:"Sem autorização."},403);
   if(!z.string().uuid().safeParse(requestId).success)return json({error:"Pedido inválido."},400);
   list=list.eq("id",requestId).eq("estado","em_revisao");
 }
 const yearId=query.get("ano_letivo_id");
 if(yearId!==null){
   if(!z.string().uuid().safeParse(yearId).success)return json({error:"Ano lectivo inválido."},400);
   list=list.eq("ano_letivo_id",yearId);
 }
 if(f.tipo)list=list.eq("tipo_prova",f.tipo);
 if(f.estado)list=list.eq("estado",f.estado);
 if(query.get("ativas")==="1")list=list.neq("estado","arquivada");
 if(f.trimestre)list=list.eq("trimestre",Number(f.trimestre));
 if(f.ano)list=list.eq("ano_lectivo",f.ano);
 if(f.classe)list=list.eq("classe",f.classe);
 if(f.disciplina)list=list.eq("disciplina",f.disciplina);
 if(f.autoria)list=f.autoria==="sistema"?list.is("autor_id",null):list.not("autor_id","is",null);
 const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Luanda",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
 const today=["year","month","day"].map(k=>parts.find(p=>p.type===k)?.value).join("-");
 if(f.periodo==="sem_data")list=list.is("data_realizacao",null);
 if(f.periodo==="futuras")list=list.gte("data_realizacao",today);
 if(f.periodo==="passadas")list=list.lt("data_realizacao",today);
 const [result,school]=await Promise.all([
   (printOnly?list.eq("estado","aprovada"):list).order("atualizado_em",{ascending:false}).order("id",{ascending:false}).range(offset,offset+29),
   db.from("escolas").select("nome").eq("id",escolaId).maybeSingle()
 ]);
 if(result.error||school.error||!school.data)return json({error:"Não foi possível consultar as provas."},500);
 const rows=(result.data??[]) as any[];
 let revisaoDisponivel=false;
 if(!printOnly&&access.canReadRevision&&rows.length){
   const rev=await db.from("provas_pedagogicas_versoes").select("prova_id,estado").eq("escola_id",escolaId).in("prova_id",rows.map(r=>r.id)).in("estado",["revisao_rascunho","revisao_em_revisao"]);
   if(!rev.error){revisaoDisponivel=true;const byId=new Map((rev.data??[]).map((r:any)=>[r.prova_id,r.estado]));for(const row of rows)row.revisao_estado=byId.get(row.id)??null;}
 }else if(!printOnly)revisaoDisponivel=await revisionAvailable(access);
 return json({provas:rows,escola:school.data.nome,permissions:{author:!printOnly&&access.author,admin:!printOnly&&access.admin,distribute:access.distribute,reviewOnly:access.reviewOnly,revisionAvailable:revisaoDisponivel,userId:access.userId}});
}
export async function POST(req:Request,{params}:Context){
 const access=await provaAccess((await params).id);
 if(!access.ok)return json({error:"Acesso não autorizado."},access.status);
 if(!access.author&&!access.reviewOnly)return json({error:"Sem autorização para editar provas."},403);
 // Only same-origin browser writes; content is never included in error logs.
 const origin=req.headers.get("origin");
 if(origin&&origin!==new URL(req.url).origin)return json({error:"Origem inválida."},403);
 if(!req.headers.get("content-type")?.includes("application/json"))return json({error:"Formato inválido."},415);
 const declared=Number(req.headers.get("content-length")??0);
 if(declared>EXAM_REQUEST_MAX_BYTES)return json({error:"Prova demasiado extensa."},413);
 const body=await req.text();
 if(new TextEncoder().encode(body).byteLength>EXAM_REQUEST_MAX_BYTES)return json({error:"Prova demasiado extensa."},413);
 let raw:unknown;
 try{raw=JSON.parse(body);}catch{return json({error:"Pedido inválido."},400);}
 const parsed=mutationSchema.safeParse(raw);
 if(!parsed.success)return json({error:"Verifique os campos e as perguntas da prova."},400);
 const data=parsed.data;
 if(access.reviewOnly&&!["aprovar","devolver","publicar_revisao","devolver_revisao"].includes(data.acao))return json({error:"Apenas revisão de provas submetidas."},403);
 // Check the persisted, tenant-scoped version, never client-provided group totals.
 // The RPC still validates permissions, state and expected version atomically.
 if(data.acao==="submeter"||data.acao==="aprovar"){
   const current=await access.db.from("provas_pedagogicas").select("conteudo,versao,tipo_prova").eq("escola_id",access.escolaId).eq("id",data.id).maybeSingle();
   if(current.error)return json({error:"Não foi possível validar os grupos da prova."},500);
   if(current.data&&current.data.versao===data.versao){
     const blocks=blockSchema.array().min(1).max(80).safeParse(current.data.conteudo);
     if(!blocks.success)return json({error:"Verifique o conteúdo da prova."},400);
     const empty=groupSummaries(blocks.data).filter(g=>g.questions===0);
     if(empty.length)return json({error:"Adicione perguntas a "+empty.map(g=>g.label).join(", ")+" antes de continuar."},400);
     const school=await access.db.from("escolas").select("slug").eq("id",access.escolaId).maybeSingle();
     if(school.error||!school.data)return json({error:"Não foi possível validar o formato da prova."},503);
     if(singlePageForSchoolSlug(school.data.slug,process.env.KLASSE_PROVAS_SINGLE_PAGE_SCHOOLS)&&singlePageEstimatedPages(blocks.data,current.data.tipo_prova==="trimestral")>1)return json({error:SINGLE_PAGE_MESSAGE},422);
   }
 }
 if(data.acao==="submeter_revisao"||data.acao==="publicar_revisao"){
   const rev=await access.db.from("provas_pedagogicas_versoes").select("conteudo,revisao_versao,tipo_prova").eq("escola_id",access.escolaId).eq("prova_id",data.id).eq("id",data.dados.revisao_id).maybeSingle();
   if(!rev.error&&rev.data&&rev.data.revisao_versao===data.dados.revisao_versao){
     const blocks=blockSchema.array().min(1).max(80).safeParse(rev.data.conteudo);
     if(!blocks.success)return json({error:"Verifique o conteúdo da revisão."},400);
     const empty=groupSummaries(blocks.data).filter(g=>g.questions===0);
     if(empty.length)return json({error:"Adicione perguntas a "+empty.map(g=>g.label).join(", ")+" antes de continuar."},400);
     const school=await access.db.from("escolas").select("slug").eq("id",access.escolaId).maybeSingle();
     if(school.error||!school.data)return json({error:"Não foi possível validar o formato da prova."},503);
     if(singlePageForSchoolSlug(school.data.slug,process.env.KLASSE_PROVAS_SINGLE_PAGE_SCHOOLS)&&singlePageEstimatedPages(blocks.data,rev.data.tipo_prova==="trimestral")>1)return json({error:SINGLE_PAGE_MESSAGE},422);
   }
 }
 const result=await access.db.rpc("provas_mutar",{p_escola:access.escolaId,p_id:"id" in data?data.id:null,p_versao:"versao" in data?data.versao:null,p_acao:data.acao,p_dados:"dados" in data?data.dados:null});
 if(result.error){
   const status=result.error.code==="40001"?409:result.error.code==="42501"?403:result.error.code?.startsWith("22")||result.error.code?.startsWith("23")?400:500;
   if(result.error.code==="22023"&&result.error.message==="invalid_exam_cotacao")return json({error:"A cotação deve corresponder à escala da classe, com valores positivos em todas as perguntas numéricas."},400);
   if(result.error.code==="22023"&&result.error.message==="unavailable_exam_scale")return json({error:"Escala indisponível ou incompatível entre turmas. Consulte a Direção."},400);
   const revisaoMsg=revisionErrorMessage(result.error.code,result.error.message);
   if(revisaoMsg)return json({error:revisaoMsg},result.error.message==="provas_revisao_disabled"||result.error.message==="invalid_action"?409:status);
   return json({error:status===409?"A prova foi alterada. Reabra a versão mais recente.":status===403?result.error.message==="invalid_academic_context"?"Seleccione um contexto académico publicado e autorizado.":"Operação não autorizada neste estado.":status===400?"Verifique os dados e o estado da prova.":"Não foi possível guardar a prova."},status);
 }
 const rev=result.data?.estado==="aprovada"?await readPendingRevision(access,result.data.id):{revisao:null,disponivel:false};
 return json({prova:{...result.data,revisao:rev.revisao,revisao_disponivel:rev.disponivel}});
}
