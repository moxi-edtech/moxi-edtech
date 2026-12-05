"use client";
import { Plus, Trash2 } from "lucide-react";
import { contactRoles, suggestedAccessProfiles, emptyContact, type SchoolContact } from "@/lib/crm/school-contacts";
const field = "w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
export function SchoolContactsFields({value,onChange,disabled=false}: {value:SchoolContact[];onChange:(value:SchoolContact[])=>void;disabled?:boolean}) {
  const patch = (index:number, change:Partial<SchoolContact>) => onChange(value.map((row,i)=>i===index?{...row,...change}:row));
  return <div className="space-y-3 text-sm">
    <p>Indique os responsáveis da instituição. Use o e-mail individual de cada pessoa.</p>
    {value.map((row,i)=><fieldset key={i} disabled={disabled} className="space-y-3 rounded-xl border border-border p-3">
      <div className="flex items-center justify-between gap-2"><strong>Pessoa {i+1}</strong><button type="button" className="inline-flex items-center gap-1 text-red-600" onClick={()=>onChange(value.filter((_,j)=>j!==i))}><Trash2 size={16}/> Remover</button></div>
      <label className="block">Área de actuação<select className={field} value={row.funcao} onChange={e=>patch(i,{funcao:e.target.value as SchoolContact["funcao"]})}>{Object.entries(contactRoles).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">Cargo institucional<input className={field} value={row.cargo??""} maxLength={120} placeholder="Ex.: Subdirector Pedagógico" onChange={e=>patch(i,{cargo:e.target.value})}/></label>
        <label className="block">Departamento / órgão<input className={field} value={row.departamento??""} maxLength={120} placeholder="Ex.: Direcção do Colégio" onChange={e=>patch(i,{departamento:e.target.value})}/></label>
      </div>
      <label className="block">Perfil de acesso pretendido (opcional)<select className={field} value={row.perfil_sugerido??""} onChange={e=>patch(i,{perfil_sugerido:(e.target.value||undefined) as SchoolContact["perfil_sugerido"]})}><option value="">Por definir</option>{Object.entries(suggestedAccessProfiles).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <label className="block">Nome completo<input className={field} value={row.nome} maxLength={160} onChange={e=>patch(i,{nome:e.target.value})}/></label>
      <div className="grid gap-3 sm:grid-cols-2"><label className="block">E-mail<input type="email" className={field} value={row.email} maxLength={160} onChange={e=>patch(i,{email:e.target.value})}/></label><label className="block">Telefone<input type="tel" className={field} value={row.telefone} maxLength={40} onChange={e=>patch(i,{telefone:e.target.value})}/></label></div>
    </fieldset>)}
    <button type="button" disabled={disabled||value.length>=30} onClick={()=>onChange([...value,emptyContact()])} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 font-medium disabled:opacity-50"><Plus size={16}/> Adicionar responsável</button>
  </div>;
}
