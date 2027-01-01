import { NextRequest, NextResponse } from "next/server";
import { dispatchAlunoNotificacao } from "@/lib/notificacoes/dispatchAlunoNotificacao";
import { supabaseServerRole } from "@/lib/supabaseServerRole";

export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ ok: false, error: "Não autorizado" }, { status: 401 });
  }

  const supabase = supabaseServerRole();

  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const venceEm3Dias = new Date(hoje);
  venceEm3Dias.setDate(venceEm3Dias.getDate() + 3);

  const { data: pendentes, error } = await supabase
    .from("mensalidades")
    .select("id, escola_id, aluno_id, data_vencimento, status")
    .in("status", ["pendente", "pago_parcial"])
    .gte("data_vencimento", new Date(hoje.getTime() - 15 * 24 * 60 * 60 * 1000).toISOString())
    .lte("data_vencimento", venceEm3Dias.toISOString());

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  const atrasos = new Map<string, { escolaId: string; alunoId: string; dias: number }>();
  const vencimentos = new Map<string, { escolaId: string; alunoId: string }>();

  (pendentes ?? []).forEach((row) => {
    if (!row.data_vencimento || !row.aluno_id || !row.escola_id) return;
    const vencimento = new Date(row.data_vencimento);
    vencimento.setHours(0, 0, 0, 0);
    const diffDays = Math.floor((hoje.getTime() - vencimento.getTime()) / (24 * 60 * 60 * 1000));

    if (diffDays > 0) {
      atrasos.set(row.id, { escolaId: row.escola_id, alunoId: row.aluno_id, dias: diffDays });
    } else if (diffDays === -3) {
      vencimentos.set(row.id, { escolaId: row.escola_id, alunoId: row.aluno_id });
    }
  });

  for (const item of atrasos.values()) {
    await dispatchAlunoNotificacao({
      supabase,
      escolaId: item.escolaId,
      key: "PROPINA_ATRASO",
      alunoIds: [item.alunoId],
      params: { dias: item.dias, actionUrl: "/aluno/financeiro" },
      actorRole: "sistema",
      agrupamentoTTLHoras: 24,
    });
  }

  for (const item of vencimentos.values()) {
    await dispatchAlunoNotificacao({
      supabase,
      escolaId: item.escolaId,
      key: "PROPINA_VENCE_3D",
      alunoIds: [item.alunoId],
      params: { actionUrl: "/aluno/financeiro" },
      actorRole: "sistema",
      agrupamentoTTLHoras: 24,
    });
  }

  // Reuse this scheduler; the queue enforces school policy and recipient refusals.
  // SMS is fail-closed even if the legacy cron has no secret configured.
  let smsQueued=0;
  let smsErrors=0;
  if(process.env.CRON_SECRET && authHeader===`Bearer ${process.env.CRON_SECRET}` &&
     process.env.KLASSE_CONNECT_ENABLED==="true" && process.env.KLASSE_CONNECT_QUEUE_ENABLED==="true" &&
     process.env.KLASSE_CONNECT_AUTOMATIONS_ENABLED==="true") {
    const groups=new Map<string,{school:string;event:string;ids:string[]}>();
    // The DB adapter independently checks Angola-local dates, debt and contact.
    // Date-only source column; calculate calendar date in the school's timezone.
    const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Luanda",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
    const localDay=parts.find(p=>p.type==="year")?.value+"-"+parts.find(p=>p.type==="month")?.value+"-"+parts.find(p=>p.type==="day")?.value;
    for(const row of pendentes??[]) {
      if(!row.id||!row.escola_id)continue;
      const diff=(Date.parse(String(row.data_vencimento).slice(0,10))-Date.parse(localDay))/86400000;
      for(const event of diff===3?["tuition.due_3d"]:diff===-1?["tuition.overdue"]:[]) {
        const key=row.escola_id+":"+event;
        const group=groups.get(key)??{school:row.escola_id,event,ids:[]};
        group.ids.push(row.id);groups.set(key,group);
      }
    }
    for(const group of groups.values()) {
      for(let offset=0;offset<group.ids.length;offset+=100) {
        const {data,error}=await (supabase as any).rpc("klasse_sms_automation_enqueue",{
          p_school:group.school,p_event:group.event,p_sources:group.ids.slice(offset,offset+100)
        });
        if(error){smsErrors++;console.error({event:"sms.automation.enqueue_failed",code:error.code??"RPC_FAILED"});}
        else smsQueued+=Number(data?.queued??0);
      }
    }
  }
  return NextResponse.json({
    ok: true,
    smsQueued,smsErrors,
    atrasos: atrasos.size,
    vencimentos: vencimentos.size,
  });
}
