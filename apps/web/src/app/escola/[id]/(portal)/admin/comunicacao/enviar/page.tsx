"use client";
import { use, useState, useRef, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, Search, Send, Check } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ModalShell } from "@/components/ui/ModalShell";
import { fieldControlClass,fieldFocusClass } from "@/components/ui/fieldStyles";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { buildContextualPortalHref } from "@/lib/navigation";
type Kind="student"|"classroom"|"class"|"course";
type Template="notice"|"meeting"|"contact";
type Item={id:string;label:string};
type Preview={total:number;remaining:number;preview:string;body:string;can_send:boolean};
type Batch={id:string;template_key:string;total:number;created_at:string;accepted:number;pending:number;uncertain:number;not_sent:number};
const templates:Record<string,string>={notice:"Novo comunicado",meeting:"Convocatória de reunião",contact:"Contactar a secretaria"};
const field=fieldControlClass+" "+fieldFocusClass;
export default function ComposePage({params}:{params:Promise<{id:string}>}){
 const {id}=use(params);return <Composer key={id} school={id}/>;
}
function Composer({school}:{school:string}){
 const path=usePathname();
 const [kind,setKind]=useState<Kind>("student");
 const [query,setQuery]=useState("");
 const [items,setItems]=useState<Item[]>([]);
 const [selected,setSelected]=useState<Item|null>(null);
 const [template,setTemplate]=useState<Template>("notice");
 const [preview,setPreview]=useState<Preview|null>(null);
 const [key,setKey]=useState("");
 const [busy,setBusy]=useState(false);
 const [attempted,setAttempted]=useState(false);
 const [message,setMessage]=useState("");
 const [error,setError]=useState("");
 const [history,setHistory]=useState<Batch[]|null>(null);
 const [searched,setSearched]=useState(false);
 const lock=useRef(false);
 const active=useRef<AbortController|null>(null);
 useEffect(()=>()=>{active.current?.abort();},[]);
 const endpoint="/api/escola/"+encodeURIComponent(school)+"/admin/comunicacao/sms/manual";
 const back=buildContextualPortalHref(school,"/admin/comunicacao",path);
 async function run(body:Record<string,unknown>,apply:(data:any)=>void){
  if(lock.current)return;
  lock.current=true;setBusy(true);setError("");setMessage("");
  const controller=new AbortController();active.current=controller;
  try{
   const res=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store",signal:controller.signal});
   const payload=await res.json();if(controller.signal.aborted)return;
   if(!res.ok||!payload.ok)throw new Error(payload.error??"Pedido indisponível.");
   apply(payload.data);
  }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Sem confirmação. Repita o mesmo pedido.");}
  finally{lock.current=false;if(!controller.signal.aborted)setBusy(false);}
 }
 function reset(){setPreview(null);setKey("");setAttempted(false);setError("");}
 function search(){setItems([]);setSelected(null);setSearched(false);reset();void run({action:"search",kind,search:query.trim()},d=>{setItems(d.items??[]);setSearched(true);});}
 function review(){if(!selected)return;void run({action:"preview",kind,scope:selected.id,template},d=>{setPreview(d);setKey(crypto.randomUUID());setAttempted(false);});}
 function enqueue(){if(!selected||!preview?.can_send||!key)return;setAttempted(true);void run({action:"enqueue",kind,scope:selected.id,template,key,preview:preview.preview},d=>{reset();setSelected(null);setItems([]);setSearched(false);setHistory(null);setQuery("");setMessage(d.total+" SMS registado(s) na fila. Ainda não confirma entrega.");});}
 return <main className={PORTAL_PAGE_INSET+" space-y-4"}>
  <Link href={back} className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft className="size-4"/> Comunicações</Link>
  <h1 className="text-2xl font-semibold text-klasse-green">Enviar SMS</h1>
  <section className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5">
   <fieldset disabled={busy||preview!==null} className="space-y-3">
    <label className="block text-sm font-medium">Destinatários<select className={field+" mt-1 w-full"} value={kind} onChange={e=>{setKind(e.target.value as Kind);setItems([]);setSelected(null);setSearched(false);setQuery("");reset();}}>
      <option value="student">Encarregado de um aluno</option><option value="classroom">Turma</option><option value="class">Classe</option><option value="course">Curso</option></select></label>
    <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();if(query.trim().length>=2)search();}}>
     <input aria-label="Pesquisar destinatários" className={field+" min-w-0 flex-1"} placeholder="Pesquisar pelo nome" maxLength={80} value={query} onChange={e=>{setQuery(e.target.value);setItems([]);setSelected(null);setSearched(false);reset();}}/>
     <Button variant="outline" type="submit" disabled={query.trim().length<2||busy}><Search/> Pesquisar</Button>
    </form>
    {items.length>0&&<div className="max-h-60 space-y-1 overflow-y-auto" role="group" aria-label="Resultados">
      {items.map(item=><button key={item.id} type="button" aria-pressed={selected?.id===item.id} onClick={()=>{setSelected(item);reset();}} className={"flex w-full items-center justify-between gap-2 rounded-xl border p-3 text-left text-sm "+(selected?.id===item.id?"border-klasse-gold bg-muted":"border-border")}>{item.label}{selected?.id===item.id&&<Check className="size-4 shrink-0 text-klasse-green"/>}</button>)}
    </div>}
    {searched&&!items.length&&<p role="status" className="text-sm text-muted-foreground">Nenhum destinatário encontrado.</p>}
    {selected&&<p className="text-sm font-medium">Seleccionado: {selected.label}</p>}
    <label className="block text-sm font-medium">Modelo<select className={field+" mt-1 w-full"} value={template} onChange={e=>{setTemplate(e.target.value as Template);reset();}}><option value="notice">Novo comunicado</option><option value="meeting">Convocatória de reunião</option><option value="contact">Contactar a secretaria</option></select></label>
   </fieldset>
   <p className="text-xs text-muted-foreground">Apenas contactos autorizados do ano lectivo activo. O conteúdo detalhado permanece no portal.</p>
   <Button tone="gold" loading={busy&&!preview} disabled={!selected||busy||preview!==null} onClick={review}><Send/> Rever envio</Button>
   {message&&<p role="status" className="text-sm">{message}</p>}
   {!preview&&error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  </section>
  <section className="space-y-3 rounded-xl border border-border bg-card p-4">
   <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Os meus envios</h2><Button variant="outline" disabled={busy||preview!==null} onClick={()=>void run({action:"history",kind:"student"},d=>setHistory(d.items??[]))}>Consultar histórico</Button></div>
   {history?.length===0&&<p className="text-sm text-muted-foreground">Ainda não existem envios.</p>}
   {history?.map(batch=><div key={batch.id} className="space-y-1 border-t border-border pt-3"><p className="text-sm font-medium">{templates[batch.template_key]??"Comunicação"}</p><p className="text-xs text-muted-foreground">{new Intl.DateTimeFormat("pt-PT",{dateStyle:"short",timeStyle:"short",timeZone:"Africa/Luanda"}).format(new Date(batch.created_at))} · {batch.total} SMS registados</p><p className="text-xs">{batch.accepted} aceites · {batch.pending} pendentes · {batch.uncertain} por confirmar · {batch.not_sent} não enviados</p></div>)}
  </section>
  <ModalShell open={preview!==null} title="Confirmar envio" onClose={()=>{if(!busy&&!attempted)reset();}} mobileFullscreen>
   {preview&&<div className="space-y-4 text-sm">
    <p className="font-medium">{selected?.label}</p><p className="rounded-xl bg-muted p-3">{preview.body}</p>
    <dl className="grid grid-cols-2 gap-3"><div><dt className="text-muted-foreground">Contactos únicos / SMS</dt><dd className="text-xl font-semibold">{preview.total}</dd></div><div><dt className="text-muted-foreground">Quota disponível</dt><dd className="text-xl font-semibold">{preview.remaining}</dd></div></dl>
    {!preview.can_send&&<p role="status">Sem contactos elegíveis ou capacidade insuficiente. Seleccione um grupo menor.</p>}
    {error&&<p role="alert" className="text-destructive">{error}</p>}
    {attempted&&<p>Se perdeu a confirmação, repita o mesmo pedido; não serão criadas mensagens duplicadas.</p>}
    <div className="flex flex-wrap gap-2"><Button tone="gold" loading={busy} disabled={!preview.can_send} onClick={enqueue}><Send/> {attempted?"Verificar / repetir pedido":"Confirmar envio"}</Button><Button variant="outline" disabled={busy} onClick={()=>{reset();setMessage(attempted?"Pedido encerrado. Consulte o histórico antes de criar outro.":"");}}>{attempted?"Encerrar pedido":"Voltar"}</Button></div>
   </div>}
  </ModalShell>
 </main>;
}
