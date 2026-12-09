"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import AssessmentRealizationAction from "./AssessmentRealizationAction";
import type {AssessmentRealizationRecord} from "@/lib/academico/assessment-realization";
type Item=AssessmentRealizationRecord&{turma_nome:string|null;disciplina_nome:string|null;tipo:string};
export default function AssessmentRealizationPanel({escolaId,sessionId,onSaved}:{escolaId:string;sessionId?:string|null;onSaved:()=>void}){
 const endpoint=`/api/escola/${encodeURIComponent(escolaId)}/calendario-avaliacoes`;
 const [items,setItems]=useState<Item[]>([]),[cursor,setCursor]=useState<string|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState("");
 const sequence=useRef(0);
 const load=useCallback(async(next:string|null=null)=>{
   if(!sessionId){setError("Seleccione o ano lectivo activo.");setLoading(false);return;}
   const request=++sequence.current;setLoading(true);setError("");
   try{
    const q=new URLSearchParams({modo:"realizacao",ano_letivo_id:sessionId,...(next?{cursor:next}:{})});
    const res=await fetch(endpoint+"?"+q,{cache:"no-store"});
    const body=await res.json().catch(()=>null);
    if(!res.ok||!body?.ok||!Array.isArray(body.items))throw new Error(body?.error??"Não foi possível carregar as avaliações.");
    if(sequence.current!==request)return;
    setItems(prev=>next?[...prev,...body.items.filter((x:Item)=>!prev.some(p=>p.id===x.id))]:body.items);
    setCursor(body.next_cursor??null);
   }catch(e){if(sequence.current===request)setError(e instanceof Error?e.message:"Não foi possível carregar as avaliações.");}
   finally{if(sequence.current===request)setLoading(false);}
 },[sessionId,endpoint]);
 useEffect(()=>{setItems([]);setCursor(null);void load();return()=>{sequence.current++;};},[load]);
 return <section className="space-y-3 text-sm">
   <p className="text-muted-foreground">Confirme apenas avaliações que ocorreram. Agendar uma prova ou lançar notas não confirma a sua realização.</p>
   {error&&<div role="alert" className="space-y-2"><p>{error}</p><button type="button" className="rounded-xl border border-border px-3 py-2" onClick={()=>void load()}>Actualizar lista</button></div>}
   {items.map(item=><article key={item.id} className="space-y-2 rounded-xl border border-border p-3">
    <p className="font-semibold">{item.disciplina_nome??"Disciplina por identificar"} · {item.tipo}</p>
    <p>{item.turma_nome??"Turma por identificar"} · {item.data.split("-").reverse().join("/")} · {item.inicio.slice(0,5)}</p>
    {item.turma_nome&&item.disciplina_nome?<AssessmentRealizationAction row={item} endpoint={endpoint} onSaved={()=>{setItems(prev=>prev.filter(x=>x.id!==item.id));if(items.length===1&&!cursor)onSaved();}}/>:<p className="text-muted-foreground">Confirme primeiro os vínculos desta avaliação.</p>}
   </article>)}
   {loading&&<p role="status">A carregar avaliações…</p>}
   {!loading&&!error&&items.length===0&&<p>Nenhuma avaliação publicada por confirmar neste momento.</p>}
   {items.length>0&&<button type="button" className="rounded-xl border border-border px-3 py-2" onClick={onSaved}>Concluir revisão</button>}
   {cursor&&<button type="button" disabled={loading} className="rounded-xl border border-border px-3 py-2" onClick={()=>void load(cursor)}>Ver mais avaliações</button>}
 </section>;
}
