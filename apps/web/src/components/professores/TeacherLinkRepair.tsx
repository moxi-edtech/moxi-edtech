"use client";
import {useEffect,useCallback,useRef,useState} from "react";
import {Check,RefreshCw} from "lucide-react";
type Item={kind:"academic_mirror"|"assignment"|"skill"|"conflict";target:string;owner:string;professor:string;turma:string|null;disciplina:string|null;expected?:{direct:string;mirror:string;mirror_id:string;titular:string|null;regime:string;matrix:string}|null};
const titles={academic_mirror:"Recuperar vínculo académico",assignment:"Sincronizar atribuição existente",skill:"Confirmar competência",conflict:"Conciliar titular divergente"};
export default function TeacherLinkRepair({escolaId,yearId,onSaved}:{escolaId:string;yearId:string;onSaved:()=>void}){
 const [items,setItems]=useState<Item[]|null>(null),[selected,setSelected]=useState<Item|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const lock=useRef(false);
 const request=useCallback(async(payload:Record<string,unknown>,signal?:AbortSignal)=>{
  const res=await fetch(`/api/escola/${encodeURIComponent(escolaId)}/admin/setup/teacher-repair`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({year:yearId,...payload}),signal,cache:"no-store"});
  const json=await res.json().catch(()=>null);if(!res.ok||!json?.ok)throw new Error(json?.error??"Não foi possível consultar os vínculos.");return json;
 },[escolaId,yearId]);
 const load=useCallback(async(signal?:AbortSignal)=>{
  setError("");
  try{const result=await request({action:"list"},signal);if(!signal?.aborted){if(!Array.isArray(result.items))throw new Error("Lista indisponível.");setItems(result.items);}}
  catch(e){if(!signal?.aborted)setError(e instanceof Error?e.message:"Não foi possível consultar os vínculos.");}
 },[request]);
 useEffect(()=>{const controller=new AbortController();void load(controller.signal);return()=>controller.abort();},[load]);
 async function confirm(){
  if(!selected||lock.current)return;lock.current=true;setBusy(true);setError("");
  try{await request({action:"repair",kind:selected.kind,target:selected.target,owner:selected.owner,expected:selected.expected??null});setSelected(null);await load();}
  catch(e){setError(e instanceof Error?e.message:"Não foi possível guardar.");}
  finally{lock.current=false;setBusy(false);}
 }
 return <section className="space-y-3 text-sm">
  <h3 className="font-semibold">Vínculos que podem ser recuperados</h3>
  <p className="text-muted-foreground">Confirme o vínculo ou escolha expressamente o docente correcto nos casos divergentes.</p>
  {error&&<p role="alert" className="text-destructive">{error}</p>}
  {items===null&&!error&&<p role="status">A consultar vínculos…</p>}
  {items?.length===0&&<p>Não há vínculos que possam ser conciliados com segurança nesta sessão.</p>}
  {items?.map(item=><article key={item.kind+":"+item.target+":"+item.owner} className="space-y-2 rounded-xl border border-border p-3">
   <p className="font-semibold">{item.professor}</p><p>{[item.turma,item.disciplina].filter(Boolean).join(" · ")}</p>
   <p className="text-muted-foreground">{titles[item.kind]}{item.kind==="conflict"&&item.expected?(item.expected.regime==="monodocencia"?" · Titular declarado":item.expected.direct===item.owner?" · Atribuição académica":" · Vínculo complementar"):""}</p>
   {selected?.target===item.target&&selected.kind===item.kind&&selected.owner===item.owner?<div className="space-y-2"><p>{item.kind==="skill"?"Confirma que este docente está habilitado a leccionar a disciplina?":item.kind==="conflict"?`Confirma ${item.professor} como docente correcto desta disciplina? As referências históricas e os horários publicados mantêm-se.`:"Confirma a recuperação deste vínculo, mantendo o mesmo professor?"}</p><div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className="rounded-xl border border-border px-3 py-2" onClick={()=>setSelected(null)}>Cancelar</button><button type="button" disabled={busy} className="inline-flex gap-2 rounded-xl bg-klasse-gold px-3 py-2 font-medium text-klasse-gold-900" onClick={()=>void confirm()}><Check size={16}/>{busy?"A guardar…":"Confirmar"}</button></div></div>:<button type="button" disabled={busy||!!selected} className="rounded-xl border border-border px-3 py-2" onClick={()=>setSelected(item)}>Rever vínculo</button>}
  </article>)}
  <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className="inline-flex gap-2 rounded-xl border border-border px-3 py-2" onClick={()=>{setSelected(null);void load();}}><RefreshCw size={16}/> Actualizar lista</button><button type="button" disabled={busy} className="rounded-xl border border-border px-3 py-2" onClick={onSaved}>Concluir revisão</button></div>
 </section>;
}
