import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { curricularSelectionEnabled, curricularSelectionSchema } from "@/lib/academico/matricula-curricular";

const Body = z.object({
 escolaId: z.string().uuid(), matriculaId: z.string().uuid(),
 revision: z.string().uuid().nullable(), selected: z.array(z.string().uuid()).max(100),
}).strict().refine(v => new Set(v.selected).size === v.selected.length);
const reply = (body: unknown,status=200) => NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
export async function PATCH(req: Request, {params}: {params:Promise<{id:string}>}) {
 if (!curricularSelectionEnabled()) return reply({ok:false,error:"Funcionalidade indisponível."},404);
 const {id} = await params;
 const parsed = Body.safeParse(await req.json().catch(()=>null));
 if (!z.string().uuid().safeParse(id).success || !parsed.success) return reply({ok:false,error:"Selecção inválida."},400);
 const body=parsed.data;
 const db=await supabaseServer();
 const {data:{user}}=await db.auth.getUser();
 if (!user) return reply({ok:false,error:"Sessão expirada."},401);
 const school=await resolveEscolaIdForUser(db,user.id,body.escolaId);
 if (!school || school!==body.escolaId) return reply({ok:false,error:"Sem permissão."},403);
 const {data:enrollment,error:readError}=await db.from("matriculas").select("id").eq("id",body.matriculaId).eq("escola_id",school).eq("aluno_id",id).maybeSingle();
 if(readError || !enrollment) return reply({ok:false,error:"Matrícula indisponível."},404);
 // Final authorization, session, revision, evidence and context are checked
 // transactionally in the same canonical writer, not trusted from the UI.
 const {data,error}=await (db as any).rpc("matricula_curricular_set_v1",{p_escola_id:school,p_matricula_id:enrollment.id,p_revision:body.revision,p_selected:body.selected});
 if(error) {
   if(error.code==="42501") return reply({ok:false,error:"Sem permissão."},403);
   if(error.code==="40001" || error.code==="55P03") return reply({ok:false,error:"A matrícula foi actualizada. Reabra a ficha e tente novamente."},409);
   if(error.code==="23514" || error.code==="55000") return reply({ok:false,error:"Não é possível alterar estas disciplinas neste momento. Verifique a matrícula e a situação académica."},409);
   return reply({ok:false,error:"Não foi possível guardar as disciplinas."},500);
 }
 const result=curricularSelectionSchema.safeParse(data);
 if(!result.success) return reply({ok:false,error:"Não foi possível confirmar a selecção. Actualize a ficha."},500);
 return reply({ok:true,selection:result.data});
}
