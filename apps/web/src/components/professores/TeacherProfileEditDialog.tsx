"use client";
import {useState,useRef,type ReactNode} from "react";
import {X} from "lucide-react";
import {hoursInput,type Professor} from "./TeacherDirectoryPresentation";
import {parseTeacherWorkload,type TeacherWorkloadDraft} from "@/lib/professores/teacher-workload-form";

const inputCls="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
const selectCls=inputCls+" cursor-pointer";
export default function TeacherProfileEditDialog({escolaId,editTarget,disciplinasCatalogo,onClose,onSaved,emailWritable=true,accessActions,accessBusy=false}:{
 escolaId:string;editTarget:Professor;disciplinasCatalogo:{id:string;nome:string}[];onClose:()=>void;onSaved:(message:string,success:boolean)=>void|Promise<void>;emailWritable?:boolean;accessActions?:ReactNode;accessBusy?:boolean;
}){
 const prof=editTarget;
 const [editSaving,setEditSaving]=useState(false),[message,setMessage]=useState("");
 const flight=useRef(false);
 const [editWorkload,setEditWorkload]=useState<TeacherWorkloadDraft>({unidade:prof.carga_lectiva_limite_minutos!=null?"minutos":"tempos",
 limite:prof.carga_lectiva_limite_minutos!=null?hoursInput(prof.carga_lectiva_limite_minutos):String(prof.carga_horaria_maxima??""),
 contratual:hoursInput(prof.carga_contratual_minutos)});
 const [editForm,setEditForm]=useState({
 email:prof.email||"",nome_completo:prof.nome||"",genero:prof.genero||"",data_nascimento:prof.data_nascimento||"",
 numero_bi:prof.numero_bi||"",telefone_principal:prof.telefone_principal||"",habilitacoes:prof.habilitacoes||"",
 area_formacao:prof.area_formacao||"",vinculo_contratual:prof.vinculo_contratual||"",carga_horaria_maxima:prof.carga_horaria_maxima??20,
 turnos_disponiveis:prof.turnos_disponiveis||[],disciplinas_habilitadas:prof.disciplinas_ids||[],is_diretor_turma:Boolean(prof.is_diretor_turma)
 });
 async function handleUpdateProfessor(){
  if(flight.current||accessBusy)return;
  let workload;
  try{workload=parseTeacherWorkload(editWorkload);}catch(e){setMessage(e instanceof Error?e.message:"Informe a carga lectiva.");return;}
  flight.current=true;setEditSaving(true);setMessage("");
  try{
   const body={...editForm,email:emailWritable?editForm.email:undefined,email_atual:emailWritable?editTarget.email:undefined,profile_revision:editTarget.profile_revision,...workload};
   const res=await fetch("/api/escolas/"+escolaId+"/professores/"+editTarget.user_id+"/update",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store"});
   const json=await res.json().catch(()=>null);
   if(!res.ok||!json?.ok){
    const error=json?.error||"Falha ao actualizar o professor.";
    if(["EMAIL_UPDATED_DETAILS_FAILED","EMAIL_STALE","EMAIL_UPDATE_UNCONFIRMED","TEACHER_STALE"].includes(json?.code)){await onSaved(error,false);return;}
    setMessage(error);return;
   }
   await onSaved("Professor actualizado.",true);
  }catch{setMessage("Não foi possível confirmar a alteração. Verifique o cadastro antes de repetir.");}
  finally{flight.current=false;setEditSaving(false);}
 }
 return (
        <div role="dialog" aria-modal="true" aria-label="Editar professor" className="fixed inset-0 z-[70] flex items-center justify-center bg-klasse-dark/60 backdrop-blur-sm p-4">
          <div className="bg-card rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-muted">
              <div>
                <h3 className="font-bold text-foreground">Editar Professor</h3>
                <p className="text-xs text-muted-foreground mt-0.5">{editTarget.nome || editTarget.email}</p>
              </div>
              <button disabled={editSaving||accessBusy} onClick={onClose}
                className="p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted rounded-lg transition-colors" aria-label="Fechar">
                <X size={18} />
              </button>
            </div>

            <div className="p-6 space-y-4">
              {message && <p role="alert" className="rounded-xl border border-red-200 p-3 text-sm text-red-700">{message}</p>}
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-muted-foreground">Nome completo</span>
                <input className={inputCls} maxLength={160} value={editForm.nome_completo}
                  onChange={(e) => setEditForm((p) => ({ ...p, nome_completo: e.target.value }))} />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-muted-foreground">E-mail de acesso</span>
                <input className={inputCls} type="email" autoComplete="email" required={emailWritable} disabled={!emailWritable} maxLength={254}
                  value={editForm.email}
                  onChange={(e) => setEditForm((p) => ({ ...p, email: e.target.value }))} />
                <span className="block text-xs text-muted-foreground">Alterar o e-mail também altera o acesso do professor. Se o professor utilizar a mesma conta noutra escola ou função, peça-lhe para alterar o e-mail na própria conta.</span>
              </label>
              <div className="grid gap-4 md:grid-cols-2">
                <select className={selectCls} value={editForm.genero}
                  onChange={(e) => setEditForm((p) => ({ ...p, genero: e.target.value as any }))}>
                  <option value="">Seleccione</option><option value="M">Masculino</option>
                  <option value="F">Feminino</option>
                </select>
                <input className={inputCls} type="date" value={editForm.data_nascimento}
                  onChange={(e) => setEditForm((p) => ({ ...p, data_nascimento: e.target.value }))} />
                <input className={inputCls} placeholder="Número do BI" maxLength={14} value={editForm.numero_bi}
                  onChange={(e) => setEditForm((p) => ({ ...p, numero_bi: e.target.value }))} />
                <input className={inputCls} type="tel" placeholder="Telefone principal" value={editForm.telefone_principal}
                  onChange={(e) => setEditForm((p) => ({ ...p, telefone_principal: e.target.value }))} />
                <select className={selectCls} value={editForm.habilitacoes}
                  onChange={(e) => setEditForm((p) => ({ ...p, habilitacoes: e.target.value as any }))}>
                  <option value="">Seleccione</option>{["Ensino Médio","Bacharelato","Licenciatura","Mestrado","Doutoramento"].map((o) => (
                    <option key={o} value={o}>{o}</option>
                  ))}
                </select>
                <input className={inputCls} placeholder="Área de formação" value={editForm.area_formacao}
                  onChange={(e) => setEditForm((p) => ({ ...p, area_formacao: e.target.value }))} />
                <select className={selectCls} value={editForm.vinculo_contratual}
                  onChange={(e) => setEditForm((p) => ({ ...p, vinculo_contratual: e.target.value as any }))}>
                  <option value="">Seleccione</option>{["Efetivo","Colaborador","Eventual"].map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
                <div className="space-y-1">
                  <label htmlFor="teacher-lective-limit" className="text-xs font-semibold text-muted-foreground">Referência lectiva semanal</label>
                  <div className="flex gap-2">
                    <input id="teacher-lective-limit" className={inputCls} type="number" min={0.01}
                      step={editWorkload.unidade === "tempos" ? 1 : "any"} value={editWorkload.limite}
                      onChange={(e) => setEditWorkload((p) => ({ ...p, limite: e.target.value }))}/>
                    <select aria-label="Unidade da carga lectiva" className={selectCls} value={editWorkload.unidade}
                      onChange={(e) => setEditWorkload((p) => ({ ...p, unidade: e.target.value as "tempos" | "minutos", limite: "" }))}>
                      <option value="tempos">Tempos</option><option value="minutos">Horas</option>
                    </select>
                  </div>
                  <p className="text-xs text-muted-foreground">Máximo de aulas que o professor pode leccionar.</p>
                </div>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-muted-foreground">Carga contratual semanal (opcional)</span>
                  <input className={inputCls} type="number" min={0.01} step="any" placeholder="Horas" value={editWorkload.contratual}
                    onChange={(e) => setEditWorkload((p) => ({ ...p, contratual: e.target.value }))}/>
                </label>
              </div>

              <div className="flex flex-wrap gap-4 rounded-xl border border-border px-3 py-2.5">
                {(["Manhã","Tarde","Noite"] as const).map((t) => (
                  <label key={t} className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="checkbox" className="accent-klasse-gold"
                      checked={editForm.turnos_disponiveis.includes(t)}
                      onChange={(e) => {
                        const next = new Set(editForm.turnos_disponiveis)
                        e.target.checked ? next.add(t) : next.delete(t)
                        setEditForm((p) => ({ ...p, turnos_disponiveis: Array.from(next) }))
                      }} />
                    {t}
                  </label>
                ))}
              </div>

              <div className="rounded-xl border border-border bg-muted p-4">
                <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground mb-1">Disciplinas recomendadas</p>
                <p className="mb-3 text-xs text-muted-foreground">Opcional. Ajuste isto para melhorar sugestões futuras.</p>
                <div className="grid gap-2 md:grid-cols-2">
                  {disciplinasCatalogo.map((d) => (
                    <label key={d.id} className="flex items-center gap-2 text-sm cursor-pointer">
                      <input type="checkbox" className="accent-klasse-gold"
                        checked={editForm.disciplinas_habilitadas.includes(d.id)}
                        onChange={(e) => {
                          const next = new Set(editForm.disciplinas_habilitadas)
                          e.target.checked ? next.add(d.id) : next.delete(d.id)
                          setEditForm((p) => ({ ...p, disciplinas_habilitadas: Array.from(next) }))
                        }} />
                      {d.nome}
                    </label>
                  ))}
                </div>
              </div>

              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input type="checkbox" className="accent-klasse-gold"
                  checked={editForm.is_diretor_turma}
                  onChange={(e) => setEditForm((p) => ({ ...p, is_diretor_turma: e.target.checked }))} />
                Professor pode ser Diretor de Turma
              </label>
            </div>

            <fieldset disabled={editSaving}>{accessActions}</fieldset>
            <div className="flex justify-end gap-3 px-6 py-4 border-t border-border bg-muted">
              <button disabled={editSaving||accessBusy} onClick={onClose}
                className="rounded-xl border border-border px-4 py-2 text-sm font-semibold text-muted-foreground hover:bg-muted transition-colors">
                Cancelar
              </button>
              <button onClick={handleUpdateProfessor} disabled={editSaving || accessBusy || (emailWritable && !editForm.email.trim()) || !editForm.genero || !editForm.habilitacoes || !editForm.vinculo_contratual}
                className="rounded-xl bg-klasse-gold px-5 py-2 text-sm font-bold text-klasse-gold-900 hover:brightness-95 transition-all active:scale-95">
                {editSaving ? "A guardar…" : "Guardar alterações"}
              </button>
            </div>
          </div>
        </div>
);
}
