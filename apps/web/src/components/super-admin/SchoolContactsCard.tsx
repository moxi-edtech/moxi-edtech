"use client";
import { useState } from "react";
import { Pencil, Check, UserCheck } from "lucide-react";
import { contactPositionLabel, suggestedAccessProfiles, readSchoolContacts, schoolContactsSchema, type SchoolContact } from "@/lib/crm/school-contacts";
import { SchoolContactsFields } from "./SchoolContactsFields";
export function SchoolContactsCard({id,utilizadores,updatedAt,onSaved,disabled=false}:{id:string;utilizadores:unknown;updatedAt:string|null;onSaved:(data:{utilizadores:unknown;updated_at:string})=>void;disabled?:boolean}) {
  const contacts=readSchoolContacts(utilizadores);
  const [draft,setDraft]=useState<SchoolContact[]|null>(null);
  const [draftRevision,setDraftRevision]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  async function save(){
    const parsed=schoolContactsSchema.safeParse(draft);
    if(!parsed.success){setError("Confira nome, e-mail individual e telefone de cada responsável.");return;}
    setBusy(true);setError("");
    try{
      const res=await fetch(`/api/super-admin/onboarding/${id}/contacts`,{method:"PATCH",headers:{"Content-Type":"application/json"},cache:"no-store",body:JSON.stringify({contacts:parsed.data,updated_at:draftRevision})});
      const result=await res.json();
      if(!res.ok)throw new Error(result.error||"Não foi possível guardar.");
      onSaved(result);setDraft(null);
    }catch(e){setError(e instanceof Error?e.message:"Não foi possível guardar.");}finally{setBusy(false);}
  }
  return <section className="space-y-3 rounded-xl border border-border p-4">
    <div className="flex items-center justify-between gap-2"><h4 className="flex items-center gap-2 font-semibold text-klasse-green"><UserCheck size={20}/> Responsáveis e acessos</h4>{!draft&&!disabled&&<button type="button" onClick={()=>{setDraft(contacts);setDraftRevision(updatedAt);setError("");}} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm"><Pencil size={16}/> Editar</button>}</div>
    <p className="text-xs text-muted-foreground">Confirme os contactos com a escola antes de criar as contas. Guardar aqui não cria acessos.</p>
    {draft?<><SchoolContactsFields value={draft} onChange={setDraft} disabled={busy}/>{error&&<p role="alert" className="text-red-600">{error}</p>}<div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={busy} onClick={()=>setDraft(null)} className="rounded-xl border border-border px-3 py-2">Cancelar</button><button type="button" disabled={busy} onClick={()=>void save()} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-3 py-2 font-semibold text-white"><Check size={16}/> {busy?"A guardar…":"Guardar"}</button></div></>:contacts.length?contacts.map(c=><div key={c.email} className="rounded-xl bg-muted p-3 text-sm"><strong>{c.nome}</strong><p className="break-words">{contactPositionLabel(c)}{c.departamento ? " · "+c.departamento : ""}</p><p className="text-muted-foreground">Perfil pretendido: {c.perfil_sugerido ? suggestedAccessProfiles[c.perfil_sugerido] : "Por definir"}</p><p className="break-all">{c.email}</p><p>{c.telefone}</p></div>):<p className="text-sm text-muted-foreground">Ainda não há responsáveis indicados.</p>}
  </section>;
}
