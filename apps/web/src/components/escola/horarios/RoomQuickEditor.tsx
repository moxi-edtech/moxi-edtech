"use client";
import React,{useState,useRef} from "react";
import {Button} from "@/components/ui/Button";
import {useOfflineStatus} from "@/hooks/useOfflineStatus";
import {QuickEditorFrame,quickField,quickRequest,quickJSON} from "./QuickEditorFrame";
type Room={id:string;nome:string;capacidade?:number|null};
export function RoomQuickEditor({schoolId,rooms,initialRoom,canCreate,onAssign,onCreated,onClose,onBusyChange,creationScope}:{schoolId:string;rooms:readonly Room[];initialRoom?:string|null;canCreate:boolean;creationScope?:{turmaId:string;yearId:string};onAssign:(room:Room)=>Promise<boolean>;onCreated:(room:Room)=>void;onClose:()=>void;onBusyChange?:(busy:boolean)=>void}){
 const [selected,setSelected]=useState(initialRoom??"");const [created,setCreated]=useState<Room[]>([]);const [creating,setCreating]=useState(!rooms.length&&canCreate);
 const [name,setName]=useState("");const [capacity,setCapacity]=useState("");const [error,setError]=useState("");const [busy,setBusy]=useState(false);const lock=useRef(false);const {online}=useOfflineStatus();
 const options=[...rooms,...created.filter(r=>!rooms.some(x=>x.id===r.id))];
 async function run(create:boolean){
  if(lock.current||!online)return;lock.current=true;setBusy(true);onBusyChange?.(true);setError("");
  try{
   if(create){
    const n=capacity?Number(capacity):null;
    if(!canCreate||name.trim().length<2||(n!==null&&(!Number.isInteger(n)||n<1)))throw new Error("Informe nome e capacidade válidos.");
    const existing=options.find(r=>r.nome.trim().toLocaleLowerCase()===name.trim().toLocaleLowerCase());
    if(existing){setSelected(existing.id);setCreating(false);if(!await onAssign(existing))throw new Error("Sala existente não atribuída. Tente novamente.");return;}
    const result=await quickRequest(`/api/escolas/${encodeURIComponent(schoolId)}/salas`,quickJSON({nome:name.trim(),capacidade:n,tipo:"sala",...(creationScope?{turma_id:creationScope.turmaId,ano_letivo_id:creationScope.yearId}:{})}));
    if(!result.item?.id||typeof result.item.nome!=="string")throw new Error("Sala não confirmada. Actualize antes de repetir.");
    const room:Room=result.item;setCreated(old=>[...old,room]);setSelected(room.id);setCreating(false);onCreated(room);
    if(!await onAssign(room))throw new Error("Sala criada. Falta atribuí-la à turma; tente novamente sem criar outra.");
   }else{
    const room=options.find(r=>r.id===selected);if(!room)throw new Error("Seleccione a sala.");
    if(!await onAssign(room))throw new Error("A sala não foi atribuída. Pode tentar novamente sem voltar a criá-la.");
   }
  }catch(e){setError(e instanceof Error?e.message:"Falha ao guardar.");}finally{lock.current=false;setBusy(false);onBusyChange?.(false);}
 }
 return <QuickEditorFrame title="Sala da turma" busy={busy} error={error} onClose={onClose}>
 {!online&&<p role="status">A configuração de salas requer ligação.</p>}
 {creating?<><label>Nome<input className={quickField} value={name} disabled={busy} onChange={e=>setName(e.target.value)}/></label><label>Capacidade (opcional)<input className={quickField} type="number" min={1} step={1} value={capacity} disabled={busy} onChange={e=>setCapacity(e.target.value)}/></label><div className="flex flex-wrap justify-end gap-2"><Button variant="outline" disabled={busy} onClick={()=>setCreating(false)}>Cancelar criação</Button><Button tone="gold" disabled={!online||busy||name.trim().length<2} loading={busy} onClick={()=>void run(true)}>Criar e atribuir sala</Button></div></>:<><label>Sala<select className={quickField} value={selected} disabled={busy} onChange={e=>setSelected(e.target.value)}><option value="">Seleccione uma sala</option>{options.map(r=><option key={r.id} value={r.id}>{r.nome}</option>)}</select></label>{created.some(r=>r.id===selected)&&<p role="status" className="text-muted-foreground">Sala criada. A atribuição pode ser retomada sem criar outra sala.</p>}<div className="flex flex-wrap justify-end gap-2">{canCreate&&<Button variant="outline" disabled={busy||!online} onClick={()=>setCreating(true)}>Nova sala</Button>}<Button tone="gold" disabled={!selected||!online||busy} loading={busy} onClick={()=>void run(false)}>Guardar sala</Button></div></>}
 </QuickEditorFrame>;
}
