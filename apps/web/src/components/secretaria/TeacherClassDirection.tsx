"use client";
import {useEffect,useState} from "react";
import {UserCheck} from "lucide-react";
import DiretorForm from "./DiretorForm";
import {failureKind,failureMessage} from "@/lib/academico/experience-presentation";

type Item={id:string;nome:string;turno:string|null;assigned:boolean;diretor_turma_id:string|null;diretor_nome:string|null};
type Page={professor_id:string;items:Item[];has_more:boolean};
export default function TeacherClassDirection({escolaId,profileId,nome}:{escolaId:string;profileId:string;nome:string}){
 const [open,setOpen]=useState(false),[page,setPage]=useState<Page|null>(null),[search,setSearch]=useState(""),[offset,setOffset]=useState(0),[revision,setRevision]=useState(0),[selected,setSelected]=useState<Item|null>(null),[error,setError]=useState(""),[loading,setLoading]=useState(false);
 useEffect(()=>{
  if(!open)return;
  const c=new AbortController();setLoading(true);setError("");setPage(null);
  const timer=window.setTimeout(()=>void(async()=>{
   try{
    const q=new URLSearchParams({q:search,offset:String(offset)});
    const r=await fetch(`/api/escolas/${encodeURIComponent(escolaId)}/professores/${encodeURIComponent(profileId)}/direccao-turma?${q}`,{signal:c.signal,cache:"no-store"});
    const d=await r.json();
    if(!r.ok||!d.ok||!Array.isArray(d.items))throw new Error(failureKind(r.status)==="error"?(d.error||"Não foi possível consultar as turmas."):failureMessage(r.status,"Não foi possível consultar as turmas."));
    if(!c.signal.aborted)setPage(d);
   }catch(e){if(!c.signal.aborted)setError(e instanceof Error?e.message:"Não foi possível consultar as turmas.");}
   finally{if(!c.signal.aborted)setLoading(false);}
  })(),250);
  return()=>{window.clearTimeout(timer);c.abort();};
 },[open,escolaId,profileId,search,offset,revision]);
 return <section className="space-y-3 rounded-xl border border-border p-4">
  <button type="button" aria-expanded={open} onClick={()=>{setOpen(v=>!v);setSelected(null);}} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold"><UserCheck size={16}/>Direcção de turma</button>
  {open&&<>
   <input aria-label="Pesquisar turmas" placeholder="Pesquisar turma" maxLength={100} value={search} onChange={e=>{setSearch(e.target.value);setOffset(0);setSelected(null);}} className="min-h-11 w-full rounded-xl border border-border bg-card p-3 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/>
   {loading&&<p role="status" className="text-sm text-muted-foreground">A carregar turmas…</p>}
   {error&&<div role="alert" className="text-sm text-destructive"><p>{error}</p><button type="button" onClick={()=>setRevision(v=>v+1)} className="min-h-11 px-2 font-semibold underline">Actualizar</button></div>}
   {!loading&&page&&<><div className="divide-y divide-border">{page.items.map(item=><div key={item.id} className="py-3 space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-sm font-semibold">{item.nome}</p><p className="text-xs text-muted-foreground">{item.assigned?"Director desta turma":item.diretor_nome|| (item.diretor_turma_id?"Outro director":"Sem director")}</p></div>
    <button type="button" onClick={()=>setSelected(item)} className="min-h-11 rounded-xl border border-border px-3 text-sm">{item.assigned?"Retirar":item.diretor_turma_id?"Substituir":"Atribuir"}</button></div>
    {selected?.id===item.id&&<DiretorForm key={item.id} turmaId={item.id} escolaId={escolaId} fixedProfessor={{professor_id:page.professor_id,nome}} expectedDirector={item.diretor_turma_id} currentName={item.diretor_nome??undefined} onCancel={()=>setSelected(null)} onSuccess={()=>{setSelected(null);setOffset(0);setRevision(v=>v+1);}}/>}
   </div>)}</div>
   {page.items.length===0&&<p className="text-sm text-muted-foreground">{search.trim()?"Nenhuma turma encontrada para esta pesquisa.":"Nenhuma turma disponível para atribuir direcção."}</p>}
   <div className="flex justify-between text-sm"><button type="button" disabled={!offset} onClick={()=>{setSelected(null);setOffset(v=>Math.max(0,v-30));}} className="min-h-11 min-w-11 px-3 disabled:opacity-50">Anterior</button><button type="button" disabled={!page.has_more} onClick={()=>{setSelected(null);setOffset(v=>v+30);}} className="min-h-11 min-w-11 px-3 disabled:opacity-50">Seguinte</button></div></>}
  </>}
 </section>;
}
