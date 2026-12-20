import { NextResponse } from "next/server";
import { z } from "zod";
import { POST as registerStudent } from "../novo/route";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { hasPermission } from "@/lib/permissions";

const Body=z.object({nome:z.string().trim().min(1),email:z.string().trim().email(),alunoId:z.string().uuid().nullish()});
export async function POST(req:Request,context:{params:Promise<{id:string}>}) {
 const parsed=Body.safeParse(await req.json().catch(()=>null));
 if(!parsed.success) return NextResponse.json({ok:false,error:"Dados inválidos"},{status:400});
 const {alunoId,nome,email}=parsed.data;
 if(!alunoId) return registerStudent(new Request(req.url,{method:"POST",headers:req.headers,body:JSON.stringify({nome,email:email.toLowerCase()})}),context);
 const s=await supabaseServer();
 const {data:{user},error:authError}=await s.auth.getUser();
 if(authError||!user)return NextResponse.json({ok:false,error:"Não autenticado"},{status:401});
 const {id}=await context.params;
 const school=await resolveEscolaIdForUser(s as any,user.id,id);
 if(!school)return NextResponse.json({ok:false,error:"Sem permissão"},{status:403});
 const {data:member,error:memberError}=await s.from("escola_users").select("papel").eq("escola_id",school).eq("user_id",user.id).maybeSingle();
 if(memberError||!hasPermission(member?.papel,"criar_matricula"))return NextResponse.json({ok:false,error:"Sem permissão"},{status:403});
 const {data:student,error}=await s.from("alunos").select("id,email").eq("escola_id",school).eq("id",alunoId).is("deleted_at",null).maybeSingle();
 if(error||!student||student.email?.trim().toLowerCase()!==email.toLowerCase())return NextResponse.json({ok:false,error:"Aluno não encontrado ou e-mail divergente."},{status:409});
 // Existing dossier: queue the official access release; do not register or adopt an email.
 const {data,error:releaseError}=await s.rpc("request_liberar_acesso",{p_escola_id:school,p_aluno_ids:[alunoId],p_canal:"email"});
 if(releaseError||!Array.isArray(data)||data.length!==1)return NextResponse.json({ok:false,error:"Não foi possível solicitar o acesso. Consulte a gestão de acessos."},{status:409});
 return NextResponse.json({ok:true,id:alunoId,auth_pending:true},{status:202});
}
