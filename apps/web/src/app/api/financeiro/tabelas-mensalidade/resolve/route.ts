import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveMensalidade } from "@/lib/financeiro/pricing";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export async function GET(req:Request){
 try{
  const s=await supabaseServer();
  const {data:{user}}=await s.auth.getUser();
  if(!user)return NextResponse.json({ok:false,error:"Não autenticado"},{status:401});
  const q=new URL(req.url).searchParams;
  let escola=q.get("escola_id"),curso=q.get("curso_id"),classe=q.get("classe_id"),ano=q.get("ano_letivo")||q.get("ano");
  if(q.get("aluno_id")){
   const {data,error}=await s.from("alunos").select("escola_id").eq("id",q.get("aluno_id")!).maybeSingle();
   if(error||!data||(escola&&escola!==data.escola_id))return NextResponse.json({ok:false,error:"Aluno não encontrado"},{status:404});
   escola=data.escola_id;
  }
  const escolaId=await resolveEscolaIdForUser(s,user.id,escola);
  if(!escolaId)return NextResponse.json({ok:false,error:"Escola não encontrada"},{status:403});
  if(q.get("turma_id")){
   const {data,error}=await s.from("turmas").select("curso_id,classe_id,ano_letivo").eq("escola_id",escolaId).eq("id",q.get("turma_id")!).maybeSingle();
   if(error||!data||!data.ano_letivo||(curso&&curso!==data.curso_id)||(classe&&classe!==data.classe_id)||(ano&&Number(ano)!==data.ano_letivo))return NextResponse.json({ok:false,error:"Turma ou ano lectivo inválido"},{status:400});
   curso=data.curso_id;classe=data.classe_id;ano=String(data.ano_letivo);
  }
  if(!ano){
   const {data,error}=await s.from("anos_letivos").select("ano").eq("escola_id",escolaId).eq("ativo",true).limit(2);
   if(error||data?.length!==1)return NextResponse.json({ok:false,error:"Ano lectivo indisponível"},{status:409});
   ano=String(data[0].ano);
  }
  if(!/^\d{4}$/.test(ano))return NextResponse.json({ok:false,error:"Ano lectivo inválido"},{status:400});
  const resolved=await resolveMensalidade(s,escolaId,{anoLetivo:Number(ano),cursoId:curso,classeId:classe});
  return NextResponse.json({ok:true,...resolved});
 }catch{return NextResponse.json({ok:false,error:"Não foi possível resolver o preço."},{status:500});}
}
