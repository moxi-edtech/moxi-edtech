"use client";
import {useState} from "react";
import {Check} from "lucide-react";
import {cohortGroupLabel,newCohortGroupKey,cohortGroupsFromDisciplines} from "@/lib/admission/curricular-cohort";
export type ChoiceSubject={id:string;nome:string;grupo_opcao_turma?:string|null};
export function CurricularChoiceEditor({subjects,onSave,onClose,submitLabel="Guardar escolha"}:{subjects:ChoiceSubject[];submitLabel?:string;onSave:(group:string,ids:string[])=>Promise<void>|void;onClose:()=>void}) {
 const groups=cohortGroupsFromDisciplines(subjects);
 const [selectedGroup,setSelectedGroup]=useState("");
 const [name,setName]=useState("");
 const [ids,setIds]=useState<string[]>([]);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState("");
 const key=selectedGroup==="__new"?newCohortGroupKey(name):selectedGroup;
 const valid=Boolean(key)&&ids.length>=2&&!(selectedGroup==="__new"&&groups.some(g=>g.key===key));
 return <section className="rounded-xl border border-border bg-card p-4 space-y-3">
  <h3 className="text-sm font-semibold text-foreground">Escolhas da turma</h3>
  <label className="block text-sm font-medium">Escolha
   <select value={selectedGroup} onChange={e=>{setSelectedGroup(e.target.value);setIds(e.target.value==="__new"?[]:subjects.filter(s=>s.grupo_opcao_turma===e.target.value).map(s=>s.id));setError("");}} className="mt-1 w-full rounded-xl border border-border bg-card p-3 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20">
    <option value="">Seleccionar</option>{groups.map(g=><option key={g.key} value={g.key}>{g.label}</option>)}<option value="__new">Nova escolha</option>
   </select>
  </label>
  {selectedGroup==="__new"&&<label className="block text-sm font-medium">Nome<input maxLength={64} value={name} onChange={e=>setName(e.target.value)} placeholder="Língua estrangeira" className="mt-1 w-full rounded-xl border border-border bg-card p-3 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/></label>}
  {key&&<fieldset className="space-y-2"><legend className="text-sm font-medium">Disciplinas disponíveis</legend>{subjects.filter(s=>!s.grupo_opcao_turma||s.grupo_opcao_turma===key).map(s=><label key={s.id} className="flex items-center gap-3 rounded-xl border border-border p-3 text-sm"><input type="checkbox" className="accent-klasse-gold" checked={ids.includes(s.id)} disabled={saving||s.grupo_opcao_turma===key} onChange={e=>setIds(prev=>e.target.checked?[...prev,s.id]:prev.filter(id=>id!==s.id))}/>{s.nome}</label>)}</fieldset>}
  {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
  <div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={saving} onClick={onClose} className="rounded-xl border border-border px-4 py-2 text-sm">Cancelar</button><button type="button" disabled={!valid||saving} onClick={async()=>{if(!key||!valid)return;setSaving(true);setError("");try{await onSave(key,ids);onClose();}catch(e){setError(e instanceof Error?e.message:"Não foi possível guardar.");}finally{setSaving(false);}}} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50"><Check size={16}/>{saving?"A guardar…":submitLabel}</button></div>
 </section>;
}
