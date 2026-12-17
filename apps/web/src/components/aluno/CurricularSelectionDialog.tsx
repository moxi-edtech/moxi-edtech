"use client";
import { useState } from "react";
import { Pencil, Check, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { CurricularSelection } from "@/lib/academico/matricula-curricular";

export function CurricularSelectionDialog({selection,school,student,enrollment,onSaved}:{
 selection:CurricularSelection; school:string; student:string; enrollment:string; onSaved:()=>void;
}) {
 const [open,setOpen]=useState(false);
 const [selected,setSelected]=useState<string[]>([]);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState<string|null>(null);
 const options=selection.items.filter(item=>!item.obrigatoria);
 async function save() {
   if(saving) return;
   setSaving(true);setError(null);
   try {
     const res=await fetch("/api/secretaria/alunos/"+encodeURIComponent(student)+"/curriculo",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({escolaId:school,matriculaId:enrollment,revision:selection.revision,selected})});
     const body=await res.json().catch(()=>null);
     if(!res.ok || !body?.ok) throw new Error(body?.error ?? "Não foi possível guardar.");
     setOpen(false);onSaved();
   } catch(e) {setError(e instanceof Error?e.message:"Não foi possível guardar.");}
   finally {setSaving(false);}
 }
 if(!selection.enabled || !options.length) return null;
 return <Dialog open={open} onOpenChange={next=>{if(saving)return;if(next){setSelected(options.filter(item=>item.selected).map(item=>item.offering_id));setError(null);}setOpen(next);}}>
   <DialogTrigger asChild><button type="button" className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium text-foreground"><Pencil className="h-4 w-4" /> Editar opções</button></DialogTrigger>
   <DialogContent className="max-h-[85dvh] w-[calc(100vw-2rem)] overflow-y-auto rounded-xl bg-card p-5" closeButton={!saving}>
     <DialogTitle>Disciplinas optativas</DialogTitle>
     <DialogDescription>Seleccione as disciplinas que o aluno frequenta.</DialogDescription>
     <div className="divide-y divide-border rounded-xl border border-border px-3">
       {options.map(item=><label key={item.offering_id} className="flex min-h-12 items-center justify-between gap-3 py-2 text-sm">
         <span>{item.nome}</span>
         <input type="checkbox" checked={selected.includes(item.offering_id)} disabled={saving} className="h-4 w-4 accent-klasse-gold" onChange={e=>setSelected(prev=>e.target.checked?[...prev,item.offering_id]:prev.filter(id=>id!==item.offering_id))}/>
       </label>)}
     </div>
     <p className="text-xs text-muted-foreground">{selected.length} seleccionadas · Obrigatórias mantidas</p>
     {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
     <div className="flex justify-end gap-2">
       <button type="button" disabled={saving} onClick={()=>setOpen(false)} className="rounded-xl border border-border px-4 py-2 text-sm">Cancelar</button>
       <button type="button" disabled={saving} onClick={()=>void save()} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving?<Loader2 className="h-4 w-4 animate-spin"/>:<Check className="h-4 w-4"/>} Guardar</button>
     </div>
   </DialogContent>
 </Dialog>;
}
