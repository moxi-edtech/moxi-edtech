"use client";
import {useState,useRef,useEffect,useLayoutEffect,type MutableRefObject} from "react";
import {UserCheck,RefreshCw} from "lucide-react";
type Candidate={professorId:string;profileId:string;name:string;titular:boolean;assignedPeriods:number;assignedMinutes:number|null;limitPeriods:number|null;limitMinutes:number|null;capacity:"within"|"above"|"unknown";hasTimeRestrictions:boolean};
type Item={matrixId:string;subject:string;weeklyPeriods:number|null;candidates:Candidate[]};
export default function TeacherAssignmentProposals({escolaId,yearId,turma,onSaved,closeGuardRef}:{escolaId:string;yearId:string;turma:{id:string;nome?:string|null};onSaved:()=>void;closeGuardRef?:MutableRefObject<(()=>boolean)|null>}){
 const [items,setItems]=useState<Item[]|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState(""),[selected,setSelected]=useState<{item:Item;candidate:Candidate}|null>(null);
 const lock=useRef(false);
 const saving=useRef(false);
 useLayoutEffect(()=>{if(!closeGuardRef)return;const guard=()=>saving.current;closeGuardRef.current=guard;return()=>{if(closeGuardRef.current===guard)closeGuardRef.current=null;};},[closeGuardRef]);
 const primary="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-3 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50";
 const secondary="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm disabled:opacity-50";
 useEffect(()=>{void load();},[escolaId,yearId,turma.id]);
 async function load(){
  if(lock.current)return;lock.current=true;setLoading(true);setError("");setSelected(null);
  try{
   const params=new URLSearchParams({year:yearId,turma:turma.id});
   const res=await fetch(`/api/escola/${encodeURIComponent(escolaId)}/admin/setup/teacher-proposals?${params}`,{cache:"no-store"});
   const json=await res.json().catch(()=>null);
   if(!res.ok||!json?.ok||!Array.isArray(json.items))throw new Error(json?.error??"Propostas indisponíveis.");
   setItems(json.items);
  }catch(e){setItems(null);setError(e instanceof Error?e.message:"Propostas indisponíveis.");}
  finally{lock.current=false;setLoading(false);}
 }
 async function confirm(){
  if(!selected||lock.current)return;
  lock.current=true;saving.current=true;setLoading(true);setError("");
  let committed=false;
  try{
   const res=await fetch(`/api/escolas/${encodeURIComponent(escolaId)}/turmas/${encodeURIComponent(turma.id)}/atribuir-professor`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({curso_matriz_id:selected.item.matrixId,professor_user_id:selected.candidate.profileId,replace_existing:false,proposal_year_id:yearId})});
   const json=await res.json().catch(()=>null);
   if(!res.ok||!json?.ok)throw new Error(json?.error??"Não foi possível atribuir o professor.");
   setItems(null);setSelected(null);committed=true;
  }catch(e){setItems(null);setSelected(null);setError(e instanceof Error?e.message:"Actualize as propostas.");}
  finally{lock.current=false;saving.current=false;setLoading(false);}
  if(committed)await load();
 }
 return <section className="space-y-3 rounded-xl border border-border p-3 text-sm">
  <h3 className="font-semibold text-klasse-green">Propostas para {turma.nome??"a turma"}</h3>
  <p className="text-muted-foreground">Competências e turnos registados. A carga é indicativa; os conflitos de tempos são confirmados no montador de horários.</p>
  <button type="button" className={secondary} disabled={loading} onClick={()=>void load()}><RefreshCw size={16}/>{loading?"A consultar…":items?"Actualizar propostas":"Gerar propostas"}</button>
  {error&&<p role="alert" className="text-destructive">{error}</p>}
  {items?.length===0&&<p>Não há disciplinas sem vínculo que possam ser propostas neste fluxo.</p>}
  {items?.map(item=><article key={item.matrixId} className="space-y-2 border-t border-border pt-3"><p className="font-semibold">{item.subject}{item.weeklyPeriods!=null?" · "+item.weeklyPeriods+" tempos/semana":""}</p>
   {!item.candidates.length&&<p className="text-muted-foreground">Sem candidato com competência e turno confirmados.</p>}
   {item.candidates.map((candidate,i)=><div key={candidate.professorId} className="space-y-1 rounded-xl border border-border p-3">
    <p className="font-medium">{candidate.name}{candidate.titular?" · Titular":""}{i===0?" · Sugerido":""}</p>
    <p className="text-muted-foreground">{candidate.assignedPeriods} tempos atribuídos · {candidate.capacity==="within"?"Dentro da referência de carga":candidate.capacity==="above"?"Acima da referência após atribuição":"Carga por verificar"}.</p>
    {candidate.hasTimeRestrictions&&<p className="text-muted-foreground">Tem restrições ou preferências de horário registadas.</p>}
    {selected?.item.matrixId===item.matrixId&&selected.candidate.professorId===candidate.professorId?<div className="space-y-2"><p>Confirma a atribuição desta disciplina a {candidate.name}?</p><div className="flex flex-wrap gap-2"><button type="button" disabled={loading} className={secondary} onClick={()=>setSelected(null)}>Cancelar</button><button type="button" disabled={loading} className={primary} onClick={()=>void confirm()}><UserCheck size={16}/>Confirmar</button></div></div>:<button type="button" disabled={loading||!!selected} className={secondary} onClick={()=>setSelected({item,candidate})}>Seleccionar professor</button>}
   </div>)}
  </article>)}
  <button type="button" className={secondary} disabled={loading} onClick={onSaved}>Concluir revisão</button>
 </section>;
}
