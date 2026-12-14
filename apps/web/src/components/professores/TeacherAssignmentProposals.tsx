"use client";
import {useState,useRef,useEffect,useLayoutEffect,type MutableRefObject} from "react";
import {UserCheck,RefreshCw,Trash2} from "lucide-react";
type Candidate={professorId:string;profileId:string;name:string;titular:boolean;assignedPeriods:number;assignedMinutes:number|null;limitPeriods:number|null;limitMinutes:number|null;capacity:"within"|"above"|"unknown";hasTimeRestrictions:boolean};
type Item={matrixId:string;subject:string;weeklyPeriods:number|null;candidates:Candidate[];subjectId?:string;currentProfessorId?:string;currentProfessorName?:string|null;synchronizesOfficial?:boolean};
type AssignedItem=Item & {subjectId:string;currentProfessorId:string};
function isAssignedItem(item:unknown):item is AssignedItem {
 if (!item || typeof item!=="object")return false;
 const i=item as Partial<AssignedItem>;
 return typeof i.matrixId==="string" && typeof i.subjectId==="string" && typeof i.currentProfessorId==="string" && typeof i.subject==="string" && Array.isArray(i.candidates);
}
export default function TeacherAssignmentProposals({escolaId,yearId,turma,onSaved,closeGuardRef}:{escolaId:string;yearId:string;turma:{id:string;nome?:string|null};onSaved:()=>void;closeGuardRef?:MutableRefObject<(()=>boolean)|null>}){
 const [items,setItems]=useState<Item[]|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState(""),[selected,setSelected]=useState<{item:Item;candidate:Candidate}|null>(null);
 const [assigned,setAssigned]=useState<AssignedItem[]>([]);
 const [feedback,setFeedback]=useState("");
 const [removal,setRemoval]=useState<AssignedItem|null>(null);
 const lock=useRef(false);
 const saving=useRef(false);
 useLayoutEffect(()=>{if(!closeGuardRef)return;const guard=()=>saving.current;closeGuardRef.current=guard;return()=>{if(closeGuardRef.current===guard)closeGuardRef.current=null;};},[closeGuardRef]);
 const primary="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-3 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50";
 const secondary="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm disabled:opacity-50";
 useEffect(()=>{void load();},[escolaId,yearId,turma.id]);
 async function load(){
  if(lock.current)return;lock.current=true;setLoading(true);setError("");setSelected(null);setRemoval(null);
  try{
   const params=new URLSearchParams({year:yearId,turma:turma.id});
   const res=await fetch(`/api/escola/${encodeURIComponent(escolaId)}/admin/setup/teacher-proposals?${params}`,{cache:"no-store"});
   const json=await res.json().catch(()=>null);
   if(!res.ok||!json?.ok||!Array.isArray(json.items))throw new Error(json?.error??"Propostas indisponíveis.");
   setItems(json.items);
   setAssigned(Array.isArray(json.assignedItems)?json.assignedItems.filter(isAssignedItem):[]);
  }catch(e){setItems(null);setAssigned([]);setError(e instanceof Error?e.message:"Propostas indisponíveis.");}
  finally{lock.current=false;setLoading(false);}
 }
 async function confirm(){
  if((!selected&&!removal)||lock.current)return;
  lock.current=true;saving.current=true;setLoading(true);setError("");
  let committed=false;
  const syncOfficial=removal?.synchronizesOfficial===true||selected?.item.synchronizesOfficial===true;
  setFeedback("");
  try{
   const school=encodeURIComponent(escolaId), classId=encodeURIComponent(turma.id);
   const res=removal
     ? await fetch(`/api/escolas/${school}/turmas/${classId}/disciplinas/${encodeURIComponent(removal.subjectId)}`,{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({professor_anterior_id:removal.currentProfessorId,scope:"subject"})})
     : selected?.item.currentProfessorId
       ? await fetch(`/api/escolas/${school}/professores/trocar-atribuicao`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({turma_id:turma.id,curso_matriz_id:selected.item.matrixId,professor_anterior_id:selected.item.currentProfessorId,professor_novo_user_id:selected.candidate.profileId})})
       : await fetch(`/api/escolas/${school}/turmas/${classId}/atribuir-professor`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({curso_matriz_id:selected!.item.matrixId,professor_user_id:selected!.candidate.profileId,replace_existing:false,proposal_year_id:yearId})});
   const json=await res.json().catch(()=>null);
   if(!res.ok||!json?.ok)throw new Error(json?.error??"Não foi possível atribuir o professor.");
   setItems(null);setAssigned([]);setSelected(null);setRemoval(null);committed=true;
  }catch(e){setItems(null);setAssigned([]);setSelected(null);setRemoval(null);setError(e instanceof Error?e.message:"Actualize as propostas.");}
  finally{lock.current=false;saving.current=false;setLoading(false);}
  if(committed){await load();setFeedback(syncOfficial?"Atribuição guardada. O horário oficial está sincronizado.":"Alteração docente guardada.");}
 }
 return <section className="space-y-3 rounded-xl border border-border p-3 text-sm">
  <h3 className="font-semibold text-klasse-green">Propostas para {turma.nome??"a turma"}</h3>
  <p className="text-muted-foreground">Seleccione o professor. Competências, turnos e carga são referências para a decisão da escola.</p>
  <button type="button" className={secondary} disabled={loading} onClick={()=>void load()}><RefreshCw size={16}/>{loading?"A consultar…":items?"Actualizar propostas":"Gerar propostas"}</button>
  {feedback&&<p role="status" className="font-medium text-klasse-green">{feedback}</p>}
  {error&&<p role="alert" className="text-destructive">{error}</p>}
  {items?.length===0&&<p>Não há disciplinas sem vínculo que possam ser propostas neste fluxo.</p>}
  {[...(items??[]),...assigned].map(item=><article key={item.matrixId} className="space-y-2 border-t border-border pt-3"><p className="font-semibold">{item.subject}{item.weeklyPeriods!=null?" · "+item.weeklyPeriods+" tempos/semana":""}</p>
   {item.synchronizesOfficial===true&&<p className="text-muted-foreground">Horário oficial publicado. A alteração republicará apenas os vínculos docentes necessários, preservando os tempos e salas.</p>}
   {item.currentProfessorId&&<div className="space-y-2 rounded-xl bg-muted/30 p-3">
    <p className="font-medium">Docente actual: {item.currentProfessorName??"Docente atribuído"}</p>
    {removal?.matrixId===item.matrixId?<div className="space-y-2"><p>Remover apenas o vínculo docente? A disciplina e os registos académicos são preservados.{item.synchronizesOfficial===true?" Os tempos desta disciplina ficarão sem docente na nova versão oficial.":""}</p><div className="flex flex-wrap gap-2"><button type="button" disabled={loading} className={secondary} onClick={()=>setRemoval(null)}>Cancelar</button><button type="button" disabled={loading} className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-3 py-2 font-medium text-white disabled:opacity-50" onClick={()=>void confirm()}><Trash2 size={16}/>Confirmar remoção</button></div></div>:<button type="button" disabled={loading||!!selected||!!removal} className={secondary+" text-destructive"} onClick={()=>{if(isAssignedItem(item))setRemoval(item);}}><Trash2 size={16}/>Remover vínculo</button>}
   </div>}
   {!item.candidates.length&&<p className="text-muted-foreground">Nenhum professor activo disponível.</p>}
   {item.candidates.length>3&&<label className="block space-y-1 font-medium">Todos os professores<select value={selected?.item.matrixId===item.matrixId?selected.candidate.professorId:""} disabled={loading||!!removal||!!selected&&selected.item.matrixId!==item.matrixId} className="block w-full rounded-xl border border-border bg-card px-3 py-2 text-sm" onChange={e=>{const candidate=item.candidates.find(c=>c.professorId===e.target.value);setSelected(candidate?{item,candidate}:null);}}><option value="">Seleccione um professor</option>{item.candidates.map(c=><option key={c.professorId} value={c.professorId}>{c.name}</option>)}</select></label>}
   {item.candidates.filter((c,i)=>i<3||selected?.item.matrixId===item.matrixId&&selected.candidate.professorId===c.professorId).map((candidate,i)=><div key={candidate.professorId} className="space-y-1 rounded-xl border border-border p-3">
    <p className="font-medium">{candidate.name}{candidate.titular?" · Titular":""}{i===0?" · Sugerido":""}</p>
    <p className="text-muted-foreground">{candidate.assignedPeriods} tempos atribuídos · {candidate.capacity==="within"?"Dentro da referência de carga":candidate.capacity==="above"?"Acima da referência após atribuição":"Carga por verificar"}.</p>
    {candidate.hasTimeRestrictions&&<p className="text-muted-foreground">Tem restrições ou preferências de horário registadas.</p>}
    {selected?.item.matrixId===item.matrixId&&selected.candidate.professorId===candidate.professorId?<div className="space-y-2"><p>{item.currentProfessorId?"Confirma a substituição do docente por ":"Confirma a atribuição desta disciplina a "}{candidate.name}?</p><div className="flex flex-wrap gap-2"><button type="button" disabled={loading} className={secondary} onClick={()=>setSelected(null)}>Cancelar</button><button type="button" disabled={loading} className={primary} onClick={()=>void confirm()}><UserCheck size={16}/>Confirmar</button></div></div>:<button type="button" disabled={loading||!!selected||!!removal} className={secondary} onClick={()=>setSelected({item,candidate})}>{item.currentProfessorId?"Substituir docente":"Seleccionar professor"}</button>}
   </div>)}
  </article>)}
  <button type="button" className={secondary} disabled={loading||!!selected||!!removal} onClick={onSaved}>Concluir revisão</button>
 </section>;
}
