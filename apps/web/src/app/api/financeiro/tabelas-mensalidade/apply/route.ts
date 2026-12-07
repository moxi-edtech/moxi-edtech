import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabaseServer";
import { requireRoleInSchool } from "@/lib/authz";

const schema = z.object({
  escolaId: z.string().uuid(),
  sessionId: z.string().uuid(),
  tabelaId: z.string().uuid(),
  valor: z.number().finite().positive().max(99999999999.99),
  scope: z.enum(["future","all"]),
  dry_run: z.boolean(),
  token: z.string().regex(/^[a-f0-9]{32}$/).optional(),
  motivo: z.string().trim().max(300).optional(),
  inicio_financeiro: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-01$/).optional(),
}).strict();

export async function POST(req: Request) {
  try {
    const db = await supabaseServer();
    const { data: { user } } = await db.auth.getUser();
    if (!user) return NextResponse.json({ok:false,error:"Não autenticado"},{status:401});
    const parsed = schema.safeParse(await req.json().catch(()=>null));
    if (!parsed.success) return NextResponse.json({ok:false,error:"Abra Propinas e preços e faça a pré-visualização no ano lectivo seleccionado."},{status:422});
    const p = parsed.data;
    const auth = await requireRoleInSchool({supabase:db as any,escolaId:p.escolaId,roles:["admin","admin_escola","staff_admin","admin_financeiro","financeiro"],productContext:"k12"});
    if (auth.error) return auth.error;
    if (!p.dry_run && (!p.token || (p.scope==="all" && (p.motivo?.length??0)<10))) {
      return NextResponse.json({ok:false,error:"Confirme a pré-visualização e indique o motivo quando incluir competências vencidas."},{status:422});
    }
    const {data,error} = await (db as any).rpc("financeiro_reaplicar_preco_v1",{
      p_escola_id:p.escolaId,p_session_id:p.sessionId,p_tabela_id:p.tabelaId,p_valor:p.valor,p_scope:p.scope,
      p_confirmacao:p.dry_run?null:p.token,p_motivo:p.motivo??null,
      ...(p.inicio_financeiro?{p_inicio_financeiro:p.inicio_financeiro}:{}),
    });
    if (error) {
      const unavailable = ["PGRST202","42883"].includes(error.code);
      return NextResponse.json({ok:false,error:unavailable?"A reaplicação segura ainda não está disponível neste ambiente.":error.message},{status:unavailable?503:error.code==="42501"?403:409});
    }
    if (!data?.ok) return NextResponse.json({ok:false,error:"Operação não confirmada."},{status:409});
    return NextResponse.json(data,{headers:{"Cache-Control":"no-store"}});
  } catch {
    return NextResponse.json({ok:false,error:"Não foi possível concluir a reaplicação."},{status:500});
  }
}
