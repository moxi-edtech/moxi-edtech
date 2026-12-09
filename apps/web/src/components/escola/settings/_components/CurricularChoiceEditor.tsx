"use client";
import {useState} from "react";
import {Check} from "lucide-react";
import {newCohortGroupKey,cohortGroupsFromDisciplines} from "@/lib/admission/curricular-cohort";
export type ChoiceSubject={id:string;nome:string;grupo_opcao_turma?:string|null};
export type GroupExit="core"|"complementar"|"optativa"|"remove";
export function CurricularChoiceEditor({subjects,onSave,onClose,submitLabel="Guardar escolha",allowRemoval=false}:{subjects:ChoiceSubject[];submitLabel?:string;allowRemoval?:boolean;onSave:(group:string,ids:string[],exits?:Record<string,GroupExit>)=>Promise<void>|void;onClose:()=>void}) {
 const groups=cohortGroupsFromDisciplines(subjects);
 const [selectedGroup,setSelectedGroup]=useState("");
 const [name,setName]=useState("");
 const [ids,setIds]=useState<string[]>([]);
 const [exits,setExits]=useState<Record<string,GroupExit>>({});
 const [dissolve,setDissolve]=useState(false);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState("");
 const key=selectedGroup==="__new"?newCohortGroupKey(name):selectedGroup;
 const existing=subjects.filter(s=>selectedGroup!=="__new"&&s.grupo_opcao_turma===key&&Boolean(key));
 const remaining=dissolve?[]:ids;
 const outgoing=existing.filter(s=>!remaining.includes(s.id));
 const valid=Boolean(key)&&(remaining.length>=2||(allowRemoval&&dissolve&&existing.length>=2))&&
  !(selectedGroup==="__new"&&groups.some(g=>g.key===key))&&(!allowRemoval||outgoing.every(s=>Boolean(exits[s.id])));
 return <section className="rounded-xl border border-border bg-card p-4 space-y-3">
  <h3 className="text-sm font-semibold text-foreground">Escolhas da turma</h3>
  <p className="text-xs text-muted-foreground">Cada turma lecciona apenas uma alternativa por escolha. Componentes distintos do currículo, como Língua Estrangeira e Língua Estrangeira II, não são alternativas entre si.</p>
  <label className="block text-sm font-medium">Escolha
   <select disabled={saving} value={selectedGroup} onChange={e=>{setSelectedGroup(e.target.value);setIds(e.target.value==="__new"?[]:subjects.filter(s=>s.grupo_opcao_turma===e.target.value).map(s=>s.id));setExits({});setDissolve(false);setError("");}} className="mt-1 w-full rounded-xl border border-border bg-card p-3 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20">
    <option value="">Seleccionar</option>{groups.map(g=><option key={g.key} value={g.key}>{g.label}</option>)}<option value="__new">Nova escolha</option>
   </select>
  </label>
  {selectedGroup==="__new"&&<label className="block text-sm font-medium">Nome<input disabled={saving} maxLength={64} value={name} onChange={e=>setName(e.target.value)} placeholder="Língua estrangeira" className="mt-1 w-full rounded-xl border border-border bg-card p-3 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/></label>}
  {allowRemoval&&existing.length>=2&&<label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-klasse-gold" disabled={saving} checked={dissolve} onChange={e=>{setDissolve(e.target.checked);setExits({});setError("");}}/> Dissolver esta escolha</label>}
  {key&&!dissolve&&<fieldset className="space-y-2"><legend className="text-sm font-medium">Disciplinas disponíveis</legend>{subjects.filter(s=>!s.grupo_opcao_turma||s.grupo_opcao_turma===key).map(s=><label key={s.id} className="flex items-center gap-3 rounded-xl border border-border p-3 text-sm"><input type="checkbox" className="accent-klasse-gold" checked={ids.includes(s.id)} disabled={saving||(!allowRemoval&&s.grupo_opcao_turma===key)} onChange={e=>{setIds(prev=>e.target.checked?[...prev,s.id]:prev.filter(id=>id!==s.id));setExits(prev=>{const next={...prev};delete next[s.id];return next;});setError("");}}/>{s.nome}</label>)}</fieldset>}
  {allowRemoval&&!dissolve&&key&&remaining.length<2&&existing.length>0&&<p className="text-sm text-muted-foreground">Uma escolha precisa de pelo menos duas alternativas. Para terminar esta escolha, seleccione Dissolver.</p>}
  {allowRemoval&&outgoing.length>0&&<div className="space-y-2 rounded-xl border border-border p-3">
   <p className="text-sm font-medium">Destino das disciplinas retiradas</p>
   <p className="text-xs text-muted-foreground">Escolha explicitamente o destino de cada disciplina. O KLASSE bloqueia alterações incompatíveis com turmas activas e preserva o histórico.</p>
   {outgoing.map(s=><label key={s.id} className="block text-sm">{s.nome}<select disabled={saving} value={exits[s.id]??""} onChange={e=>{const value=e.target.value as GroupExit|"";setExits(prev=>{const next={...prev};if(value)next[s.id]=value;else delete next[s.id];return next;});}} className="mt-1 w-full rounded-xl border border-border bg-card p-2.5 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"><option value="">Seleccionar destino</option><option value="core">Disciplina obrigatória</option><option value="complementar">Disciplina complementar</option><option value="optativa">Disciplina facultativa</option><option value="remove">Retirar do currículo desta classe</option></select></label>)}
  </div>}
  {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
  <div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={saving} onClick={onClose} className="rounded-xl border border-border px-4 py-2 text-sm">Cancelar</button><button type="button" disabled={!valid||saving} onClick={async()=>{if(!key||!valid)return;setSaving(true);setError("");try{await onSave(key,remaining,allowRemoval?Object.fromEntries(outgoing.map(s=>[s.id,exits[s.id]])):undefined);onClose();}catch(e){setError(e instanceof Error?e.message:"Não foi possível guardar.");}finally{setSaving(false);}}} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50"><Check size={16}/>{saving?"A guardar…":dissolve?"Dissolver escolha":submitLabel}</button></div>
 </section>;
}
