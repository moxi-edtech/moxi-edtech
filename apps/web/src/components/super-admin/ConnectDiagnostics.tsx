"use client";
import { useEffect, useState } from "react";
import { Eye, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { ModalShell } from "@/components/ui/ModalShell";
import { Button } from "@/components/ui/Button";

type Health = {school_id:string;school_name:string;modem_status:string;last_seen_at:string|null;hosts_online:number;hosts_paired:number;automation_enabled:boolean;daily_limit:number|null;daily_remaining:number|null;queue_pending:number;oldest_pending_at:string|null;not_sent_24h:number;uncertain_24h:number;expired_24h:number;accepted_24h:number;invalidated_24h:number;signal_failed_24h:number;signal_retrying_24h:number;prequeue_failed_24h:number;capture_recovery_pending?:number;capture_recovery_exhausted?:number};
type Incident={id:string;operation:string;stage:string;reason:string;status:string;occurred_at:string;sqlstate:string|null;attempts:number;modem_code?:string|null};
type Transition={transition_id:string;job_id:string;gateway_id:string|null;epoch:string|null;operation:string;previous_state:string|null;state:string;reason:string|null;modem_code:string|null;occurred_at:string};
type Payload={ok:boolean;schools?:Health[];next_cursor?:string|null;school?:Health;incidents?:Incident[];transitions?:Transition[];error?:string};
const modem:Record<string,string>={ready:"Disponível",offline:"Sem heartbeat",unbound:"Sem modem associado",fingerprint_mismatch:"Modem diferente do associado",modem_absent:"Modem ausente",modem_not_ready:"Modem não preparado",provider_ready:"Fornecedor externo disponível",provider_refused:"Fornecedor externo recusou a ligação"};
const reasons:Record<string,[string,string]> = {
 business_invalidated:["Revalidação de negócio bloqueou o envio","Verificar origem e política. Cancelamento preventivo; não reenviar."],
 orphaned_sending:["Envio sem confirmação do agente","Verificar agente e ledger local. Nunca reenviar automaticamente."],
 modem_not_sent:["Agente confirmou que não enviou","Verificar modem, SIM e ligação."],
 provider_not_sent:["O fornecedor não aceitou a mensagem","Verificar conta, saldo e remetente no fornecedor."],
 provider_uncertain:["Resposta do fornecedor perdida","Confirmar no fornecedor; não reenviar."],
 modem_uncertain:["Resultado físico incerto","Confirmar no ledger local; não reenviar."],
 expired:["Mensagem expirou antes de START","Verificar disponibilidade e pressão da fila."],
 prequeue_fault:["Falha antes de criar a mensagem","Consultar SQLSTATE e origem; não existe SMS para reenviar."],
 signal_failed:["Tentativas de processamento esgotadas","Consultar SQLSTATE e adaptador."],
 signal_retrying:["Falha transitória no processamento","Acompanhar nova tentativa automática."],
 capture_recovery_pending:["Falha de captura com recuperação pendente","Acompanhar recuperação automática da origem."],
 capture_recovery_exhausted:["Recuperação da captura esgotada","Investigar a fonte e SQLSTATE; não reenviar SMS."],
 unknown:["Motivo não registado","Correlacionar o ID com os logs."],
};
const detailed:Record<string,string>={invalid_payload:"Conteúdo incompatível com o transporte SMS",authorization_expired:"Autorização expirou antes da submissão",port_open_failed:"Não foi possível abrir a porta do modem",submit_missing_reference:"Modem não devolveu referência válida após submissão"};
for(const [prefix,label] of [["setup","Configuração AT"],["prompt","Pedido de prompt SMS"],["submit","Submissão física"]]){
 for(const [suffix,cause] of [["timeout","tempo limite excedido"],["rejected","comando rejeitado"],["io_error","erro de comunicação serial"],["protocol_error","resposta de protocolo inválida"]]){
  detailed[prefix+"_"+suffix]=label+" · "+cause;
 }
}
const states:Record<string,string>={queued:"Na fila",leased:"Reservado",sending:"Submissão autorizada",accepted:"Aceite pelo modem",not_sent:"Não enviado",uncertain:"Incerto"};
const transitionReasons:Record<string,string>={lease_released:"Reserva libertada"};
const stages:Record<string,string>={start:"START / revalidação",reconciliation:"Reconciliação",queue:"Fila",ack:"Confirmação do agente",enqueue:"Criação do job",capture:"Captura da origem",discovery:"Descoberta de destinatários",signal_drain:"Processamento de sinais"};
const fmt=(x:string|null)=>x?new Date(x).toLocaleString("pt-PT",{timeZone:"Africa/Luanda"}):"—";
function issues(s:Health){return s.not_sent_24h+s.uncertain_24h+s.expired_24h+s.signal_failed_24h+s.signal_retrying_24h+(s.prequeue_failed_24h??0);}
export function ConnectDiagnostics(){
 const [open,setOpen]=useState(false),[school,setSchool]=useState<string|null>(null),[cursors,setCursors]=useState<(string|null)[]>([null]),[revision,setRevision]=useState(0);
 const [data,setData]=useState<Payload|null>(null),[error,setError]=useState<string|null>(null),[loading,setLoading]=useState(false);
 const after=cursors[cursors.length-1]??null;
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();
  setData(null);setError(null);setLoading(true);
  const params=new URLSearchParams({view:"sms"});
  if(school)params.set("school",school);else if(after)params.set("after",after);
  void (async()=>{try{
   const res=await fetch("/api/super-admin/diagnostics?"+params.toString(),{signal:controller.signal,cache:"no-store"});
   const json=await res.json() as Payload;
   if(controller.signal.aborted)return;
   if(!res.ok||!json.ok)throw new Error(json.error||"Diagnóstico indisponível");
   setData(json);
  }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Diagnóstico indisponível");}
  finally{if(!controller.signal.aborted)setLoading(false);}})();
  return ()=>controller.abort();
 },[open,school,after,revision]);
 const close=()=>{setOpen(false);setSchool(null);setCursors([null]);setData(null);};
 return <div className="mt-4">
  <Button variant="secondary" onClick={()=>setOpen(true)}><Eye className="size-4"/> Diagnóstico por escola</Button>
  <ModalShell open={open} title={data?.school?.school_name??"Diagnóstico KLASSE Connect"} onClose={close}>
   <div className="space-y-4 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
     {school?<Button variant="secondary" onClick={()=>setSchool(null)}><ChevronLeft className="size-4"/> Escolas</Button>:<span className="text-muted-foreground">Escolas associadas · página {cursors.length}</span>}
     <Button variant="secondary" disabled={loading} onClick={()=>setRevision(v=>v+1)}><RefreshCw className="size-4"/> Actualizar</Button>
    </div>
    {loading&&<p role="status" className="text-muted-foreground">A carregar diagnóstico…</p>}
    {error&&<p role="alert" className="text-destructive">{error}</p>}
    {!school&&data?.schools&&<>
     <div className="divide-y divide-border">
      {data.schools.map(s=><div key={s.school_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
       <div className="min-w-0 flex-1"><p className="font-medium break-words">{s.school_name}</p><p className="text-xs text-muted-foreground">{modem[s.modem_status]??s.modem_status} · {s.queue_pending} na fila · {issues(s)} indicadores de falha</p></div>
       <Button variant="secondary" onClick={()=>setSchool(s.school_id)}><Eye className="size-4"/> Ver</Button>
      </div>)}
      {data.schools.length===0&&<p className="py-4 text-muted-foreground">Nenhuma escola associada nesta página.</p>}
     </div>
     <div className="flex justify-between gap-2">
      <Button variant="secondary" disabled={cursors.length<2} onClick={()=>setCursors(v=>v.slice(0,-1))}><ChevronLeft className="size-4"/> Anterior</Button>
      <Button variant="secondary" disabled={!data.next_cursor} onClick={()=>{if(data.next_cursor)setCursors(v=>[...v,data.next_cursor!]);}}>Seguinte <ChevronRight className="size-4"/></Button>
     </div>
    </>}
    {school&&data?.school&&<>
     <div className="grid grid-cols-2 gap-2">
      {[["Modem",modem[data.school.modem_status]??data.school.modem_status],["Computadores activos",data.school.hosts_online+"/"+data.school.hosts_paired],["Último heartbeat",fmt(data.school.last_seen_at)],["Fila pendente",data.school.queue_pending],["Mais antigo",fmt(data.school.oldest_pending_at)],...(data.school.daily_limit==null?[]:[["Limite da escola · restante",data.school.daily_remaining??"—"]]),["Falhas antes da fila (24h)",data.school.prequeue_failed_24h??0],["Capturas a recuperar",data.school.capture_recovery_pending??0],["Recuperações esgotadas",data.school.capture_recovery_exhausted??0],["Cancelados pela política (24h)",data.school.invalidated_24h],["Aceites pelo modem (24h)",data.school.accepted_24h]].map(([k,v])=><div key={k} className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">{k}</p><p className="font-medium break-words">{v}</p></div>)}
     </div>
     <h3 className="font-semibold">Incidentes recentes</h3>
     <div className="divide-y divide-border">
      {(data.incidents??[]).map((i,index)=>{const [reason,action]=detailed[i.reason]?[detailed[i.reason],i.status==="uncertain"?"Consultar ledger local. Não reenviar automaticamente.":"Verificar agente, modem e autorização."]:reasons[i.reason]??reasons.unknown;return <div key={[i.id,i.operation,i.stage,i.occurred_at,index].join(":")} className="space-y-1 py-3">
       <div className="flex flex-wrap justify-between gap-1"><p className="font-medium break-all">{i.operation}</p><span className="text-xs text-muted-foreground">{fmt(i.occurred_at)}</span></div>
       <p>{stages[i.stage]??i.stage} · {reason}</p>
       {i.sqlstate&&<p className="font-mono text-xs">SQLSTATE {i.sqlstate}{i.attempts>0?` · ${i.attempts} tentativas`:""}</p>}
       {i.modem_code&&<p className="font-mono text-xs">Código do modem {i.modem_code}</p>}
       <p className="break-all font-mono text-xs text-muted-foreground">ID {i.id}</p>
       <p className="text-xs text-muted-foreground">{action}</p>
      </div>;})}
      {!data.incidents?.length&&<p className="text-muted-foreground py-3">Sem incidentes registados nas últimas 24 horas.</p>}
     </div>
     <h3 className="font-semibold">Histórico de transições</h3>
     <div className="divide-y divide-border">
      {(data.transitions??[]).map(t=><div key={t.transition_id} className="space-y-1 py-3">
       <div className="flex flex-wrap justify-between gap-1"><p className="font-medium break-all">{t.operation}</p><span className="text-xs text-muted-foreground">{fmt(t.occurred_at)}</span></div>
       <p>{t.previous_state?(states[t.previous_state]??t.previous_state)+" → ":""}{states[t.state]??t.state}</p>
       {t.reason&&<p>{detailed[t.reason]??reasons[t.reason]?.[0]??transitionReasons[t.reason]??t.reason}{t.modem_code?" · "+t.modem_code:""}</p>}
       <p className="break-all font-mono text-xs text-muted-foreground">SMS {t.job_id} · Transição {t.transition_id}{t.epoch?" · Epoch "+t.epoch:""}</p>
       {t.gateway_id&&<p className="break-all font-mono text-xs text-muted-foreground">Agente {t.gateway_id}</p>}
      </div>)}
      {!data.transitions?.length&&<p className="py-3 text-muted-foreground">Sem transições registadas nas últimas 24 horas.</p>}
     </div>
     <p className="text-xs text-muted-foreground">Até 50 incidentes e 50 transições nas últimas 24 horas. Datas de Angola.</p>
    </>}
   </div>
  </ModalShell>
 </div>;
}
