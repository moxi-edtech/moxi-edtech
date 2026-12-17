import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";
import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { canUsePedagogicalCalendarSettings } from "@/lib/institutional-access/calendar-settings-release.server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const timestamp = z.string().datetime({offset:true}).nullable();
const periodSchema = z.object({
  id:z.string().uuid(), ano_letivo_id:z.string().uuid(), offering_id:z.string().uuid().nullable(),
  tipo:z.enum(["TRIMESTRE","SEMESTRE","BIMESTRE"]), numero:z.number().int().min(1).max(4),
  data_inicio:date, data_fim:date, peso:z.number().int().min(0).max(100).nullable(),
  trava_notas_em:timestamp, expected_updated_at:timestamp,
});
const bodySchema=z.object({
  ano_letivo_id:z.string().uuid(), data_inicio:date, data_fim:date,
  periodos:z.array(periodSchema).min(1).max(20), motivo:z.string().trim().min(5).max(1000),
});

export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
  try{
    const supabase=await supabaseServerTyped<any>();
    const {data:auth}=await supabase.auth.getUser();
    if(!auth.user)return NextResponse.json({ok:false,error:"Não autenticado."},{status:401});
    const {id}=await params;
    const escolaId=await resolveEscolaIdForUser(supabase,auth.user.id,id);
    if(!escolaId)return NextResponse.json({ok:false,error:"Sem permissão para esta escola."},{status:403});
    const authority=await readInstitutionalAuthority(supabase,escolaId,auth.user.id);
    if(authority?.membershipRole==="diretor_pedagogico") {
      if(!await canUsePedagogicalCalendarSettings(supabase,authority,escolaId))
        return NextResponse.json({ok:false,error:"A configuração do calendário ainda não está disponível para este âmbito."},{status:403});
    } else {
      const authz=await requireRoleInSchool({supabase,escolaId,roles:["admin","admin_escola","diretor"]});
      if(authz.error)return authz.error;
    }
    const parsed=bodySchema.safeParse(await req.json().catch(()=>null));
    if(!parsed.success)return NextResponse.json({ok:false,error:"Actualize o calendário e indique os prazos e o motivo do ajuste."},{status:400});
    const body=parsed.data;
    if(new Set(body.periodos.map(p=>p.id)).size!==body.periodos.length||body.periodos.some(p=>p.ano_letivo_id!==body.ano_letivo_id))
      return NextResponse.json({ok:false,error:"Seleccione períodos distintos do mesmo ano lectivo."},{status:400});
    // One canonical transaction owns the row locks, session/tenant/role,
    // official provenance, optimistic version check and audit record.
    const {data,error}=await supabase.rpc("upsert_bulk_periodos_letivos",{
      p_escola_id:escolaId,
      p_periodos_data:body.periodos.map(p=>({...p,motivo:body.motivo,year_start:body.data_inicio,year_end:body.data_fim})),
    });
    if(error){
      const code=error.message;
      if(code==="ACADEMIC_DEADLINE_CONFLICT"||["40001","40P01","55P03"].includes(error.code??""))
        return NextResponse.json({ok:false,code:"ACADEMIC_DEADLINE_CONFLICT",error:"O prazo foi alterado por outra pessoa. Actualize o calendário antes de guardar novamente."},{status:409});
      if(error.code==="42501")return NextResponse.json({ok:false,error:"Sem permissão para alterar estes prazos."},{status:403});
      if(code==="ACADEMIC_DEADLINE_INVALID")return NextResponse.json({ok:false,code,error:"O prazo não pode ser anterior ao fim do período."},{status:400});
      if(error.code==="23514"||error.code==="23503")return NextResponse.json({ok:false,code:"CALENDAR_RECONCILIATION_REQUIRED",error:"O período ou o ano lectivo precisa de ser conciliado. Actualize o calendário."},{status:409});
      return NextResponse.json({ok:false,error:"Não foi possível guardar o calendário."},{status:500});
    }
    return NextResponse.json({ok:true,periods:data?.data??[]});
  }catch{
    return NextResponse.json({ok:false,error:"Não foi possível guardar o calendário."},{status:500});
  }
}
