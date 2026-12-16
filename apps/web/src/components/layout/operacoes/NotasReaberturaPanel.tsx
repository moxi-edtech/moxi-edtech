"use client";

import { academicDecisionQuery } from "@/lib/portal-actions/academic";
import { failureMessage, reopeningDecisionConfirmed, reopeningDecisionImpact, reopeningDecisionMatches, reopeningStatusLabel } from "@/lib/academico/experience-presentation";
import { useEffect, useRef, useState } from "react";
import { Check, X, ShieldX, Eye, ChevronLeft, RefreshCw } from "lucide-react";

type Status="PENDENTE"|"APROVADO"|"HISTORICO";
type Decision="APROVADO"|"REJEITADO"|"EXPIRADO";
type Item={id:string;turma_nome?:string;disciplina_nome?:string;professor_nome?:string;trimestre:number;motivo:string;status:string;expira_em:string|null;created_at:string;decidido_em?:string|null;decisao_motivo?:string|null};
type Assessment={id:string;nome:string|null;tipo:string|null;nota_max:number|null};
type Review={available:boolean;reason?:string;can_approve:boolean;scope_complete?:boolean;assessments_reconciled?:boolean;revision?:string;ano?:number;total:number;assessments:Assessment[];items:{matricula_id:string;nome:string|null;numero_chamada:number|null;elegivel_actual:boolean;notas:{id:string;avaliacao_id:string;valor:number|null;is_isento:boolean|null}[]}[]};
type Props={onDecided?:()=>void;escolaId?:string;userId?:string;requestId?:string};
const btn="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium disabled:opacity-50";
const formatDate=(value:string|null|undefined)=>value&&Number.isFinite(Date.parse(value))?new Intl.DateTimeFormat("pt-AO",{dateStyle:"short",timeStyle:"short",timeZone:"Africa/Luanda"}).format(new Date(value)):"—";
export default function NotasReaberturaPanel(props:Props={}){
 return <ScopedPanel key={JSON.stringify([props.escolaId,props.userId,props.requestId])} {...props}/>;
}
function ScopedPanel({onDecided,escolaId,userId,requestId}:Props){
 const scopeQuery=escolaId&&userId?academicDecisionQuery(escolaId,userId).toString():escolaId?new URLSearchParams({escolaId}).toString():"";
 const endpoint="/api/secretaria/notas/reabertura";
 const [tab,setTab]=useState<Status>("PENDENTE");
 const [page,setPage]=useState(1);
 const [selected,setSelected]=useState<string|null>(requestId??null);
 const [detailPage,setDetailPage]=useState(1);
 const [items,setItems]=useState<Item[]>([]);
 const [total,setTotal]=useState(0);
 const [review,setReview]=useState<Review|null>(null);
 const [revision,setRevision]=useState(0);
 const [loading,setLoading]=useState(true);
 const [loadError,setLoadError]=useState<string|null>(null);
 const [message,setMessage]=useState<string|null>(null);
 const [decision,setDecision]=useState<Decision|null>(null);
 const [reason,setReason]=useState("");
 const [duration,setDuration]=useState(24);
 const [acting,setActing]=useState(false);
 const lock=useRef(false);
 const mounted=useRef(true);
 const seenRevision=useRef<string|null>(null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{
  const controller=new AbortController();let active=true;
  setLoading(true);setLoadError(null);setItems([]);setReview(null);
  const params=new URLSearchParams(scopeQuery);
  params.set("status",tab);params.set("page",String(selected?detailPage:page));
  if(selected){params.set("requestId",selected);params.set("detail","1");}
  const timer=window.setTimeout(()=>controller.abort(),15000);
  void(async()=>{
   try{
    const res=await fetch(endpoint+"?"+params,{cache:"no-store",signal:controller.signal});
    const data=await res.json().catch(()=>null);
    if(!res.ok||!data?.ok||(escolaId&&data.escolaId!==escolaId)||(userId&&data.userId!==userId))throw new Error(failureMessage(res.ok?null:res.status,data?.error??"Não foi possível consultar os pedidos."));
    if(selected&&(data.items?.length!==1||data.items[0].id!==selected||data.review?.request_id!==selected))throw new Error("Contexto do pedido indisponível.");
    if(!active||controller.signal.aborted)return;
    if(selected&&seenRevision.current&&data.review.revision!==seenRevision.current){setDecision(null);setReason("");setMessage("A pauta mudou durante a consulta. Reveja os dados actualizados.");}
    if(selected)seenRevision.current=data.review.revision??null;
    setItems(data.items??[]);setTotal(data.total??0);setReview(data.review??null);
   }catch(cause){if(active)setLoadError(controller.signal.aborted?"A consulta excedeu o tempo limite.":cause instanceof Error?cause.message:"Consulta indisponível.");}
   finally{window.clearTimeout(timer);if(active)setLoading(false);}
  })();
  return()=>{active=false;controller.abort();window.clearTimeout(timer);};
 },[scopeQuery,escolaId,userId,tab,page,selected,detailPage,revision]);
 const open=(id:string)=>{seenRevision.current=null;setReview(null);setSelected(id);setDetailPage(1);setDecision(null);setReason("");setMessage(null);};
 const back=()=>{if(lock.current)return;seenRevision.current=null;setSelected(null);setReview(null);setDecision(null);setReason("");setMessage(null);};
 const decide=async(item:Item)=>{
  if(!decision||lock.current||reason.trim().length<5||reason.trim().length>1000)return;
  const decided=decision;
  if(decision==="APROVADO"&&(!review?.can_approve||!review.revision))return;
  lock.current=true;setActing(true);setMessage(null);
  try{
   const res=await fetch(endpoint+(scopeQuery?"?"+scopeQuery:""),{
    method: "PATCH",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({id:item.id,status:decided,motivo_decisao: reason.trim(),...(decided==="APROVADO"?{duracao_horas:duration,review_revision:review?.revision}:{})})
   });
   const payload=await res.json().catch(()=>null);
   if(!mounted.current)return;
   if(!res.ok||!reopeningDecisionMatches(payload,item.id,decided)){
    setMessage(res.ok?"Não foi possível confirmar a decisão no servidor. Consulte novamente antes de repetir.":failureMessage(res.status,payload?.error??"Não foi possível decidir o pedido."));
    if(res.status===409||res.ok){setDecision(null);setReview(null);setRevision(v=>v+1);}
    return;
   }
   setMessage(reopeningDecisionConfirmed(decided,duration)+" A actualizar o estado do pedido…");
   setDecision(null);setReason("");setReview(null);setRevision(v=>v+1);
   window.dispatchEvent(new Event("klasse:reabertura-atualizada"));
   onDecided?.();
  }catch{if(mounted.current){setMessage("Não foi possível confirmar a decisão. Consulte novamente.");setDecision(null);setRevision(v=>v+1);}}
  finally{lock.current=false;if(mounted.current)setActing(false);}
 };
 const item=selected?items[0]:null;
 const valid=Boolean(item?.expira_em&&Date.parse(item.expira_em)>Date.now());
 return <section className="min-w-0 space-y-3">
  {!selected&&<div className="flex flex-wrap gap-2" role="tablist" aria-label="Estado dos pedidos">{(["PENDENTE","APROVADO","HISTORICO"] as const).map(s=><button key={s} type="button" role="tab" aria-selected={tab===s} onClick={()=>{setTab(s);setPage(1);setMessage(null);}} className={btn+(tab===s?" bg-muted border-klasse-gold":"")}>{s==="PENDENTE"?"Por decidir":s==="APROVADO"?"Autorizadas":"Histórico"}</button>)}</div>}
  {selected&&!requestId&&<button type="button" disabled={acting} onClick={back} className={btn}><ChevronLeft size={16}/>Voltar aos pedidos</button>}
  {message&&<p role="status" className="rounded-xl bg-muted p-3 text-sm">{message}</p>}
  {loading?<p role="status" className="py-5 text-sm text-muted-foreground">A consultar {selected?"pedido e pauta":"pedidos"}…</p>:loadError?<div role="alert" className="rounded-xl border border-border p-3 text-sm">{loadError}<button type="button" className="ml-3 font-semibold text-klasse-green" onClick={()=>setRevision(v=>v+1)}>Tentar novamente</button></div>:selected&&item&&review?<>
    <header className="rounded-xl border border-border p-3 space-y-2">
     <p className="text-base font-semibold text-klasse-green">{item.turma_nome} · {item.disciplina_nome}</p>
     <p className="text-sm">{item.professor_nome} · {item.trimestre}.º trimestre{review.ano? " · ano lectivo "+review.ano:" · ano lectivo não indicado"}</p>
     <p className="text-xs text-muted-foreground">Pedido em {formatDate(item.created_at)} · {reopeningStatusLabel(item.status,item.expira_em)} · {valid?"Válido até ":"Prazo terminado em "}{formatDate(item.expira_em)}</p>
     <div><h3 className="text-sm font-semibold">Motivo do pedido</h3><p className="whitespace-pre-wrap break-words text-sm">{item.motivo}</p></div>
     {item.decisao_motivo&&<p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">Decisão ({formatDate(item.decidido_em)}): {item.decisao_motivo}</p>}
    </header>
    <div className="rounded-xl border border-border p-3 text-sm"><p className="font-semibold">Âmbito da autorização</p><p className="mt-1 text-muted-foreground">Toda a disciplina nesta turma e trimestre, para o professor identificado. O pedido não contém valores de substituição nem selecciona alunos. Aprovar não altera nenhuma nota.</p></div>
    {review.available?<section className="space-y-2" aria-label="Pauta actual">
     <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">Pauta actual · {review.total} alunos no escopo</h3><button type="button" disabled={acting} className={btn} onClick={()=>setRevision(v=>v+1)}><RefreshCw size={16}/>Actualizar pauta</button></div>
     {review.assessments_reconciled===false&&<p className="text-sm text-amber-700">Existem avaliações com período por reconciliar. Não é possível aprovar.</p>}
     {!review.scope_complete&&<p className="text-sm text-amber-700">Parte dos registos está fora do seu escopo. A aprovação fica indisponível.</p>}
     <p className="text-xs text-muted-foreground">Notas registadas e alunos actualmente elegíveis; antigos alunos com registos são identificados. Não representa uma pauta oficial histórica.</p>
     {!review.assessments.length&&<p className="text-sm text-muted-foreground">Não existem avaliações registadas neste âmbito.</p>}
     <div className="overflow-x-auto rounded-xl border border-border"><table className="w-full text-left text-sm"><thead className="bg-muted"><tr><th className="p-3">Aluno</th>{review.assessments.map(a=><th key={a.id} className="min-w-20 p-3">{a.tipo??a.nome??"Avaliação"}<span className="block text-xs font-normal text-muted-foreground">{a.nome} {a.nota_max!=null?"· /"+a.nota_max:""}</span></th>)}</tr></thead><tbody>{review.items.map(row=><tr key={row.matricula_id} className="border-t border-border"><td className="min-w-40 p-3">{row.nome??"Nome indisponível"}{!row.elegivel_actual&&<span className="block text-xs text-muted-foreground">Registo fora da lista actual</span>}</td>{review.assessments.map(a=>{const marks=row.notas.filter(n=>n.avaliacao_id===a.id);return <td key={a.id} className="p-3 tabular-nums">{marks.length>1?<span className="text-amber-700">Múltiplos registos: {marks.map(n=>n.valor??"—").join(", ")}</span>:marks[0]?.is_isento?"Isento":marks[0]?.valor??"—"}</td>;})}</tr>)}</tbody></table></div>
     <footer className="flex flex-wrap justify-between gap-2 text-sm text-muted-foreground"><span>Página {detailPage} · {review.total} alunos</span><div className="flex gap-2"><button type="button" disabled={acting||detailPage===1} className={btn} onClick={()=>setDetailPage(v=>v-1)}>Anterior</button><button type="button" disabled={acting||detailPage*50>=review.total} className={btn} onClick={()=>setDetailPage(v=>v+1)}>Seguinte</button></div></footer>
    </section>:<p className="rounded-xl border border-border p-3 text-sm">{review.reason??"Pauta indisponível."}</p>}
    {item.status==="PENDENTE"&&valid&&!review.can_approve&&<p className="text-sm text-muted-foreground">Aprovação indisponível: confirme o contexto curricular, atribuição e permissões.</p>}
    {!valid&&item.status!=="REJEITADO"&&<p className="text-sm text-muted-foreground">{item.status==="APROVADO"?"O prazo desta autorização terminou; já não permite lançamento. Para nova correcção é preciso um novo pedido.":"O prazo deste pedido terminou sem decisão; já não pode ser aprovado. O professor pode apresentar um novo pedido."}</p>}
    {decision?<div className="space-y-3 border-t border-border pt-3">
     <p role="status" className="rounded-xl bg-muted p-3 text-sm">{reopeningDecisionImpact(decision,{professor:item.professor_nome,turma:item.turma_nome,disciplina:item.disciplina_nome,anoLectivo:review.ano,trimestre:item.trimestre},duration)}</p>
     {decision==="APROVADO"&&<label className="flex items-center gap-2 text-sm">Duração<select value={duration} onChange={e=>setDuration(Number(e.target.value))} disabled={acting} className="min-h-11 rounded-xl border border-border bg-card px-3 py-2">{[1,4,12,24].map(h=><option key={h} value={h}>{h} hora(s)</option>)}</select></label>}
     <label className="block text-sm font-medium">Motivo da decisão<textarea rows={3} maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)} disabled={acting} className="mt-1 w-full rounded-xl border border-border bg-card p-3 focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/></label>
     <div className="flex flex-wrap gap-2"><button type="button" disabled={acting||reason.trim().length<5||(decision==="APROVADO"&&!review.can_approve)} onClick={()=>void decide(item)} className="min-h-11 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50">{acting?"A guardar…":"Confirmar "+(decision==="APROVADO"?"autorização":decision==="EXPIRADO"?"revogação":"rejeição")}</button><button type="button" disabled={acting} className={btn} onClick={()=>{setDecision(null);setReason("");}}>Cancelar</button></div>
    </div>:<div className="flex flex-wrap justify-end gap-2">{item.status==="PENDENTE"&&valid&&<><button type="button" className={btn} onClick={()=>setDecision("REJEITADO")}><X size={16}/>Rejeitar</button><button type="button" disabled={!review.can_approve} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50" onClick={()=>setDecision("APROVADO")}><Check size={16}/>Aprovar reabertura</button></>}{item.status==="APROVADO"&&valid&&<button type="button" className={btn} onClick={()=>setDecision("EXPIRADO")}><ShieldX size={16}/>Revogar</button>}</div>}
   </>:<>
    {!items.length?<p className="text-sm text-muted-foreground">Nenhum pedido neste estado.</p>:items.map(row=><article key={row.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-3"><div className="min-w-0 flex-1"><p className="text-sm font-semibold">{row.turma_nome} · {row.disciplina_nome}</p><p className="text-xs text-muted-foreground">{row.professor_nome} · {row.trimestre}.º trimestre</p><p className="line-clamp-2 break-words text-sm">{row.motivo}</p></div><button type="button" className={btn} onClick={()=>open(row.id)}><Eye size={16}/>Abrir pedido</button></article>)}
    <footer className="flex flex-wrap justify-between gap-2 text-sm text-muted-foreground"><span>{total} pedidos · Página {page}</span><div className="flex gap-2"><button type="button" className={btn} disabled={page===1} onClick={()=>setPage(v=>v-1)}>Anterior</button><button type="button" className={btn} disabled={page*50>=total} onClick={()=>setPage(v=>v+1)}>Seguinte</button></div></footer>
   </>}
 </section>;
}
