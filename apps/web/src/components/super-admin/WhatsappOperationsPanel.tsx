"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { parseAngolaDateTimeInput } from "@/lib/crm/school-implementation";

const endpoint="/api/super-admin/crm/whatsapp";
const statusLabels:Record<string,string>={aberto:"Pedido recebido",em_atendimento:"Em atendimento",aguardando_cliente:"A aguardar a escola",escalado_klasse:"Em análise",resolvido:"Resolvido"};
type Ticket={id:string;referencia:string;escola_nome:string;nome_contacto:string;phone_norm:string;categoria:string;descricao:string;status:string;feedback_rating:number|null;created_at:string;updated_at:string};
type Slot={id:string;kind:"demonstracao"|"formacao";starts_at:string;ends_at:string;state:"open"|"booked";escola:string|null;contacto:string|null;telefone:string|null};
type Data={tickets:Ticket[];agenda:Slot[];area:string};
const button="rounded-xl border border-border bg-card px-3 py-2 text-sm font-semibold disabled:opacity-50";
const field="rounded-xl border border-border bg-background px-3 py-2 text-sm";
const hora=(s:string)=>new Date(s).toLocaleString("pt-PT",{timeZone:"Africa/Luanda",dateStyle:"short",timeStyle:"short"});
export default function WhatsappOperationsPanel(){
 const [data,setData]=useState<Data|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true);
 const load=useCallback(async(signal?:AbortSignal)=>{
   setLoading(true);setError("");
   try{const res=await fetch(endpoint,{cache:"no-store",signal});const json=await res.json();if(signal?.aborted)return;if(!res.ok){setData(null);setError(json.error??"Não foi possível carregar.");return;}setData(json);}
   catch{if(!signal?.aborted){setData(null);setError("Não foi possível carregar.");}}
   finally{if(!signal?.aborted)setLoading(false);}
 },[]);
 useEffect(()=>{const ctrl=new AbortController();void load(ctrl.signal);return()=>ctrl.abort();},[load]);
 async function send(body:Record<string,unknown>){
   if(busy)return;
   setBusy(true);setError("");
   try{const res=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const j=await res.json();if(!res.ok){setError(j.error??"Não foi possível guardar.");return;}await load();}
   catch{setError("Não foi possível guardar.");}finally{setBusy(false);}
 }
 const support=data?.area==="admin"||data?.area==="suporte";
 const agenda=["admin","comercial","implementacao"].includes(data?.area??"");
 function publish(ev:FormEvent<HTMLFormElement>){ev.preventDefault();const fd=new FormData(ev.currentTarget);const starts=parseAngolaDateTimeInput(String(fd.get("date")??""));if(!starts){setError("Escolha uma data e hora.");return;}void send({action:"publish",kind:fd.get("kind"),starts_at:starts});}
 return <section className="space-y-4" aria-label="Atendimento WhatsApp">
   <div className="flex items-center justify-between gap-2"><div><h2 className="font-semibold text-foreground">Atendimento WhatsApp</h2><p className="text-muted-foreground">Pedidos das escolas e sessões agendadas.</p></div><button type="button" className={button} onClick={()=>void load()} disabled={busy||loading}>Actualizar</button></div>
   {error&&<p role="alert" className="rounded-xl border border-red-300 p-3 text-red-600">{error}</p>}
   {loading&&<p role="status">A carregar…</p>}
   {data&&support&&<div className="space-y-2"><h3 className="font-semibold">Pedidos de apoio ({data.tickets.filter(t=>t.status!=="resolvido").length})</h3>
     {!data.tickets.length&&<p className="text-muted-foreground">Nenhum pedido recebido.</p>}
     {data.tickets.map(t=><article key={t.id} className="rounded-xl border border-border bg-card p-3 space-y-2"><div className="flex flex-wrap justify-between gap-2"><div><strong>{t.escola_nome}</strong><p className="text-xs text-muted-foreground">{t.referencia} · {t.nome_contacto} · {t.phone_norm}</p></div><div className="text-right"><p>{statusLabels[t.status]??"Estado indisponível"}</p>{t.feedback_rating!==null&&<p className="text-xs text-muted-foreground">Avaliação: {t.feedback_rating}/5</p>}</div></div><details><summary className="cursor-pointer text-sm">Ver pedido</summary><p className="mt-2 whitespace-pre-wrap break-words">{t.descricao}</p></details>{/^2449[0-9]{8}$/.test(t.phone_norm)&&<a className={button+" inline-block"} href={"https://wa.me/"+t.phone_norm} target="_blank" rel="noopener noreferrer">Responder no WhatsApp</a>}
       <form key={t.updated_at} onSubmit={ev=>{ev.preventDefault();const v=new FormData(ev.currentTarget).get("status");if(v&&v!==t.status)void send({action:"ticket",id:t.id,status:v,updated_at:t.updated_at});}} className="flex flex-wrap items-end gap-2">
         <label className="flex flex-col gap-1 text-xs text-muted-foreground">Estado<select aria-label={"Estado "+t.referencia} name="status" defaultValue={t.status} className={field} disabled={busy}>{Object.entries(statusLabels).map(([k,v])=><option key={k} value={k} disabled={k==="aberto"}>{v}</option>)}</select></label><button className={button} disabled={busy}>Guardar estado</button>
       </form></article>)}</div>}
   {data&&agenda&&<div className="space-y-2"><h3 className="font-semibold">Agenda</h3>
     <form onSubmit={publish} className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-3">
       <label className="flex flex-col gap-1 text-xs text-muted-foreground">Sessão<select name="kind" className={field}>{(data.area==="admin"||data.area==="comercial")&&<option value="demonstracao">Demonstração (30 min)</option>}{(data.area==="admin"||data.area==="implementacao")&&<option value="formacao">Formação (60 min)</option>}</select></label>
       <label className="flex flex-col gap-1 text-xs text-muted-foreground">Dia e hora (Angola)<input type="datetime-local" step="900" name="date" required className={field}/></label><button className={button} disabled={busy}>Abrir horário</button>
     </form>
     {!data.agenda.length&&<p className="text-muted-foreground">Ainda não há horários disponíveis. Abra horários para as escolas escolherem.</p>}
     {data.agenda.map(s=><article key={s.id} className="flex flex-wrap justify-between gap-2 rounded-xl border border-border bg-card p-3"><div><strong>{s.kind==="demonstracao"?"Demonstração":"Formação"} · {hora(s.starts_at)}</strong><p className="text-xs text-muted-foreground">{s.state==="booked"?[s.escola,s.contacto,s.telefone].filter(Boolean).join(" · "):"Disponível"}</p></div>{s.state==="open"?<button disabled={busy} type="button" className={button} onClick={()=>void send({action:"withdraw",id:s.id})}>Retirar horário</button>:<span className="text-sm font-medium text-klasse-green">Confirmado</span>}</article>)}
   </div>}
 </section>;
}
