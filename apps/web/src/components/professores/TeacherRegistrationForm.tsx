"use client";
import React,{useRef,useState} from "react";
import {UserPlus,CheckCircle2} from "lucide-react";
import {isTeacherBiValid} from "@/lib/escola/teacher-bi";
import {DEFAULT_TEACHER_WORKLOAD,parseTeacherWorkload,type TeacherWorkloadDraft} from "@/lib/professores/teacher-workload-form";
const inputCls="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
const selectCls=inputCls+" cursor-pointer";
function StepIndicator({ step, labels }: { step: number; labels: string[] }) {
  return (
    <div className="flex items-center gap-2 mb-6">
      {labels.map((label, idx) => (
        <React.Fragment key={label}>
          <div className="flex items-center gap-2">
            <span className={`
              flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold border transition-all
              ${step === idx
                ? "border-klasse-gold bg-klasse-gold text-klasse-gold-900"
                : step > idx
                ? "border-klasse-green bg-klasse-green/10 text-klasse-green dark:text-klasse-green-300"
                : "border-border text-muted-foreground"}
            `}>
              {step > idx ? <CheckCircle2 size={12} /> : idx + 1}
            </span>
            <span className={`text-xs font-semibold hidden sm:block ${
              step === idx ? "text-klasse-gold-700 dark:text-klasse-gold-300" : step > idx ? "text-klasse-green dark:text-klasse-green-300" : "text-muted-foreground"
            }`}>
              {label}
            </span>
          </div>
          {idx < labels.length - 1 && (
            <div className={`h-px flex-1 transition-colors ${step > idx ? "bg-klasse-green/30" : "bg-muted-foreground/15"}`} />
          )}
        </React.Fragment>
      ))}
    </div>
  )
}


export type CreatedTeacherCredentials={email:string;senha:string};
export default function TeacherRegistrationForm({escolaId,disciplinasCatalogo,onCreated,academicOnly=false,onBusyChange}:{escolaId:string;disciplinasCatalogo:{id:string;nome:string}[];onCreated:(creds:CreatedTeacherCredentials|null,delivered:boolean,userId:string|null)=>void|Promise<void>;academicOnly?:boolean;onBusyChange?:(busy:boolean)=>void}){
 const [notice,setNotice]=useState<{message:string;type:"success"|"error"}|null>(null);
 const submitting=useRef(false);
 const showToast=(message:string,type:"success"|"error")=>setNotice({message,type});
  const [teacherStep,       setTeacherStep]       = useState(0)
  const [teacherSubmitting, setTeacherSubmitting] = useState(false)
  const TEACHER_FORM_DEFAULT = {
    nome_completo: "", genero: "M" as "M" | "F", data_nascimento: "",
    numero_bi: "", email: "", telefone_principal: "",
    habilitacoes: "Licenciatura" as "Ensino Médio" | "Bacharelato" | "Licenciatura" | "Mestrado" | "Doutoramento",
    area_formacao: "",
    vinculo_contratual: "Efetivo" as "Efetivo" | "Colaborador" | "Eventual",
    carga_horaria_maxima: 20,
    turnos_disponiveis: [] as Array<"Manhã" | "Tarde" | "Noite">,
    disciplinas_habilitadas: [] as string[],
    is_diretor_turma: false,
  }
  const [teacherForm, setTeacherForm] = useState(TEACHER_FORM_DEFAULT)
  const [teacherWorkload, setTeacherWorkload] = useState<TeacherWorkloadDraft>(DEFAULT_TEACHER_WORKLOAD)
  const updateTeacher = (key: keyof typeof TEACHER_FORM_DEFAULT, value: any) =>
    setTeacherForm((prev) => ({ ...prev, [key]: value }))

  const validateStep = (step: number) => {
    if (step === 0) {
      if (!teacherForm.nome_completo.trim()) return "Informe o nome completo"
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(teacherForm.email.trim())) return "Informe o email"
      if (!teacherForm.data_nascimento) return "Informe a data de nascimento"
      if (!isTeacherBiValid(teacherForm.numero_bi)) return "Informe um BI válido ou deixe em branco"
      if (!teacherForm.telefone_principal.trim()) return "Informe o telefone"
    }
    if (step === 1) {
      if (!teacherForm.habilitacoes) return "Informe as habilitações"
      if (!teacherForm.vinculo_contratual) return "Informe o vínculo contratual"
    }
    if (step === 2) {
      try { parseTeacherWorkload(teacherWorkload) } catch (err) { return err instanceof Error ? err.message : "Informe a carga lectiva." }
      if (teacherForm.turnos_disponiveis.length === 0) return "Selecione ao menos um turno"
    }
    return null
  }

  const handleCreateProfessor = async () => {
    if (submitting.current) return
    submitting.current = true
    setTeacherSubmitting(true)
    onBusyChange?.(true)
    try {
      const workload = parseTeacherWorkload(academicOnly?{...teacherWorkload,contratual:""}:teacherWorkload)
      const res  = await fetch(`/api/escolas/${escolaId}/professores/create`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...teacherForm,
          carga_horaria_maxima: workload.carga_lectiva_unidade === "tempos" ? workload.carga_lectiva_limite : teacherForm.carga_horaria_maxima,
          ...workload }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.ok) throw new Error(json?.code === "EMAIL_ALREADY_REGISTERED" ? "Já existe uma conta com este e-mail. Consulte Gerenciar e use Nova senha se for um professor desta escola. Não repita o cadastro." : json?.error || "Cadastro não confirmado. Consulte Gerenciar antes de repetir.")
      const senhaTemp = json?.senha_temp as string | null
      const creds = senhaTemp ? { email: typeof json.email === "string" ? json.email : teacherForm.email.trim(), senha: senhaTemp } : null
      showToast(json?.emailStatus?.ok === true ? "Professor registado. Envio aceite." : "Professor registado. Envio não confirmado.", "success")
      setTeacherForm(TEACHER_FORM_DEFAULT)
      setTeacherWorkload(DEFAULT_TEACHER_WORKLOAD)
      setTeacherStep(0)
      await onCreated(creds, json?.emailStatus?.ok === true, typeof json.userId === "string" ? json.userId : null)
    } catch (e) { showToast(e instanceof Error && e.name !== "TypeError" ? e.message : "Cadastro não confirmado. Consulte Gerenciar antes de repetir.", "error") }
    finally { submitting.current=false;setTeacherSubmitting(false);onBusyChange?.(false) }
  }


 return (
        <div className="rounded-xl border border-border bg-card p-4 sm:p-6">
          <div className="flex items-center gap-3 mb-6 pb-4 border-b border-border">
            <div className="p-2 rounded-xl bg-klasse-gold/10">
              <UserPlus className="w-5 h-5 text-klasse-gold-700 dark:text-klasse-gold-300" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-foreground">Novo Professor</h2>
              <p className="text-xs text-muted-foreground">Registe os dados do professor.</p>
            </div>
          </div>

          <StepIndicator step={teacherStep} labels={["Dados pessoais", "Formação", "Disponibilidade"]} />

          <fieldset disabled={teacherSubmitting} className="space-y-4">
          {teacherStep === 0 && (
            <div className="grid gap-4 md:grid-cols-2">
              <input className={inputCls} aria-label="Nome completo" placeholder="Nome completo" value={teacherForm.nome_completo}
                onChange={(e) => updateTeacher("nome_completo", e.target.value)} />
              <select className={selectCls} aria-label="Sexo" value={teacherForm.genero}
                onChange={(e) => updateTeacher("genero", e.target.value)}>
                <option value="M">Masculino</option>
                <option value="F">Feminino</option>
              </select>
              <input className={inputCls} type="date" aria-label="Data de nascimento" value={teacherForm.data_nascimento}
                onChange={(e) => updateTeacher("data_nascimento", e.target.value)} />
              <div>
                <input className={inputCls} aria-label="Número do BI (opcional)" placeholder="Número do BI (opcional)" value={teacherForm.numero_bi}
                  maxLength={14} onChange={(e) => updateTeacher("numero_bi", e.target.value.toUpperCase())} />
                <p className="text-[10px] text-muted-foreground mt-1 ml-1">Se ainda não tiver o BI, deixe em branco.</p>
              </div>
              <input className={inputCls} type="email" aria-label="Email institucional" placeholder="Email institucional" value={teacherForm.email}
                onChange={(e) => updateTeacher("email", e.target.value)} />
              <input className={inputCls} type="tel" aria-label="Telefone principal" placeholder="Telefone principal" value={teacherForm.telefone_principal}
                onChange={(e) => updateTeacher("telefone_principal", e.target.value)} />
            </div>
          )}

          {teacherStep === 1 && (
            <div className="grid gap-4 md:grid-cols-2">
              <select className={selectCls} aria-label="Habilitações" value={teacherForm.habilitacoes}
                onChange={(e) => updateTeacher("habilitacoes", e.target.value)}>
                {["Ensino Médio","Bacharelato","Licenciatura","Mestrado","Doutoramento"].map((o) => (
                  <option key={o} value={o}>{o}</option>
                ))}
              </select>
              <input className={inputCls} aria-label="Área de formação" placeholder="Área de formação" value={teacherForm.area_formacao}
                onChange={(e) => updateTeacher("area_formacao", e.target.value)} />
              <select className={selectCls} aria-label="Vínculo contratual" value={teacherForm.vinculo_contratual}
                onChange={(e) => updateTeacher("vinculo_contratual", e.target.value)}>
                {["Efetivo","Colaborador","Eventual"].map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </div>
          )}

          {teacherStep === 2 && (
            <div className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <section className="md:col-span-2 rounded-xl border border-border p-4 space-y-3">
                  <h3 className="text-sm font-semibold text-foreground">Carga lectiva semanal</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-muted-foreground">Referência semanal</span>
                      <input className={inputCls} type="number" min={teacherWorkload.unidade === "tempos" ? 1 : 0.01}
                        step={teacherWorkload.unidade === "tempos" ? 1 : "any"}
                        value={teacherWorkload.limite} disabled={teacherSubmitting}
                        onChange={(e) => setTeacherWorkload(p => ({ ...p, limite: e.target.value }))} />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-muted-foreground">Unidade</span>
                      <select className={selectCls} value={teacherWorkload.unidade} disabled={teacherSubmitting}
                        onChange={(e) => setTeacherWorkload(p => ({ ...p, unidade: e.target.value as TeacherWorkloadDraft["unidade"], limite: "" }))}>
                        <option value="tempos">Tempos</option>
                        <option value="minutos">Horas</option>
                      </select>
                    </label>
                  </div>
                  <p className="text-xs text-muted-foreground">{teacherWorkload.unidade === "tempos" ? "Número de aulas por semana." : "Horas efectivas de aula por semana."}</p>
                  {!academicOnly&&<label className="block space-y-1">
                    <span className="text-xs font-semibold text-muted-foreground">Carga contratual (horas por semana, opcional)</span>
                    <input className={inputCls} type="number" min={0.01} step="any"
                      placeholder="Ex.: 40" value={teacherWorkload.contratual} disabled={teacherSubmitting}
                      onChange={(e) => setTeacherWorkload(p => ({ ...p, contratual: e.target.value }))} />
                  </label>}
                </section>
                <div className="flex flex-wrap gap-4 items-center rounded-xl border border-border px-3 py-2.5 bg-card">
                  {(["Manhã","Tarde","Noite"] as const).map((turno) => (
                    <label key={turno} className="flex items-center gap-2 text-sm cursor-pointer">
                      <input type="checkbox" className="accent-klasse-gold"
                        checked={teacherForm.turnos_disponiveis.includes(turno)}
                        onChange={(e) => {
                          const next = new Set(teacherForm.turnos_disponiveis)
                          e.target.checked ? next.add(turno) : next.delete(turno)
                          updateTeacher("turnos_disponiveis", Array.from(next))
                        }} />
                      {turno}
                    </label>
                  ))}
                </div>
              </div>
              <div className="rounded-xl border border-border bg-muted p-4">
                <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground mb-1">Disciplinas recomendadas</p>
                <p className="mb-3 text-xs text-muted-foreground">Opcional. Use para melhorar as recomendações automáticas de atribuição.</p>
                {disciplinasCatalogo.length === 0
                  ? <p className="text-xs text-muted-foreground">Nenhuma disciplina disponível.</p>
                  : <div className="grid gap-2 md:grid-cols-2">
                      {disciplinasCatalogo.map((d) => (
                        <label key={d.id} className="flex items-center gap-2 text-sm cursor-pointer">
                          <input type="checkbox" className="accent-klasse-gold"
                            checked={teacherForm.disciplinas_habilitadas.includes(d.id)}
                            onChange={(e) => {
                              const next = new Set(teacherForm.disciplinas_habilitadas)
                              e.target.checked ? next.add(d.id) : next.delete(d.id)
                              updateTeacher("disciplinas_habilitadas", Array.from(next))
                            }} />
                          {d.nome}
                        </label>
                      ))}
                    </div>
                }
              </div>
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input type="checkbox" className="accent-klasse-gold"
                  checked={teacherForm.is_diretor_turma}
                  onChange={(e) => updateTeacher("is_diretor_turma", e.target.checked)} />
                Professor pode ser Diretor de Turma
              </label>
            </div>
          )}

          </fieldset>
          {/* Step navigation */}
          <div className="mt-8 flex items-center justify-between">
            <button onClick={() => setTeacherStep((s) => Math.max(0, s - 1))}
              disabled={teacherStep === 0 || teacherSubmitting}
              className="rounded-xl border border-border px-4 py-2 text-sm font-semibold text-muted-foreground disabled:opacity-40 hover:bg-muted transition-colors">
              Voltar
            </button>
            {teacherStep < 2 ? (
              <button onClick={() => {
                const err = validateStep(teacherStep)
                if (err) return showToast(err, "error")
                setTeacherStep((s) => s + 1)
              }}
                className="rounded-xl bg-klasse-gold px-5 py-2 text-sm font-bold text-klasse-gold-900 hover:brightness-95 transition-all active:scale-95">
                Próximo
              </button>
            ) : (
              <button onClick={() => {
                const err = validateStep(teacherStep)
                if (err) return showToast(err, "error")
                handleCreateProfessor()
              }} disabled={teacherSubmitting}
                className="rounded-xl bg-klasse-gold px-5 py-2 text-sm font-bold text-klasse-gold-900 hover:brightness-95 transition-all active:scale-95 disabled:opacity-60">
                {teacherSubmitting ? "A guardar…" : "Registar professor"}
              </button>
            )}
          </div>

          {notice&&<p role={notice.type==="error"?"alert":"status"} className={notice.type==="error"?"mt-3 text-sm text-red-600":"mt-3 text-sm text-klasse-green"}>{notice.message}</p>}
        </div>
 );
}
