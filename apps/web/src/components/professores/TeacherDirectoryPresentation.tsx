"use client";
import TeacherClassDirection from "@/components/secretaria/TeacherClassDirection"
import React,{useEffect,useState} from "react";
import {UserCheck,UserX,X,CheckCircle2,RefreshCw,Eye,Pencil,KeyRound} from "lucide-react";
import type {PendenciaTipo,PendenciasResponse} from "~types/pendencia";
import TeacherOperationalSituation from "./TeacherOperationalSituation";
import TeacherCardIdentity from "./TeacherCardIdentity";
import TeacherWorkloadEditor,{type TeacherWorkloadConfig} from "./TeacherWorkloadEditor";
import {ModalShell} from "@/components/ui/ModalShell";

type TeacherAccessState = "loading" | "unavailable" | "blocked" | "confirmed" | "unconfirmed";

function TeacherAuthAccess({ escolaId, profileId }: { escolaId: string; profileId: string }) {
  const [result, setResult] = useState<{ key: string; state: TeacherAccessState }>({ key: "", state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const key = escolaId + ":" + profileId;
  const state = result.key === key ? result.state : "loading";
  useEffect(() => {
    const controller = new AbortController();
    setResult({ key, state: "loading" });
    const load = async () => {
      try {
        const response = await fetch(`/api/escolas/${encodeURIComponent(escolaId)}/professores/${encodeURIComponent(profileId)}/access-status`, { cache: "no-store", signal: controller.signal });
        const body = await response.json().catch(() => null);
        if (!response.ok || body?.ok !== true || !["blocked", "confirmed", "unconfirmed"].includes(body?.state)) throw new Error("Estado indisponível");
        if (!controller.signal.aborted) setResult({ key, state: body.state });
      } catch {
        if (!controller.signal.aborted) setResult({ key, state: "unavailable" });
      }
    };
    void load();
    return () => controller.abort();
  }, [key, escolaId, profileId, attempt]);
  const labels: Record<TeacherAccessState, string> = {
    loading: "A consultar…", unavailable: "Estado indisponível", blocked: "Acesso bloqueado",
    confirmed: "E-mail confirmado · sem bloqueio na conta", unconfirmed: "E-mail por confirmar",
  };
  return <section className="rounded-xl border border-border p-4 space-y-2">
    <h3 className="text-sm font-semibold text-foreground">Estado da conta</h3>
    <p role="status" className={state === "blocked" ? "text-sm text-red-600" : "text-sm text-muted-foreground"}>{labels[state]}</p>
    <button type="button" disabled={state === "loading"} onClick={() => setAttempt(value => value + 1)}
      className="inline-flex min-h-9 items-center gap-2 rounded-xl border border-border px-3 text-xs font-medium disabled:opacity-50">
      <RefreshCw size={14} /> Actualizar estado
    </button>
  </section>;
}

export type TeacherDirectoryAccess = "confirmed" | "blocked" | "unconfirmed" | "unavailable";
export const teacherHasLoggedIn = (prof: Pick<Professor, "has_logged_in" | "last_login">) => prof.has_logged_in ?? Boolean(prof.last_login);
export function teacherAccessLabel(state: TeacherDirectoryAccess | undefined) {
  return state === "confirmed" ? "Conta sem bloqueio" : state === "blocked" ? "Acesso bloqueado" : state === "unconfirmed" ? "E-mail por confirmar" : "Estado indisponível";
}

export type Professor = {
  access_state?: TeacherDirectoryAccess
  password_change_required?: boolean | null
  user_id:              string
  profile_revision?:    string
  nome:                 string
  email:                string
  last_login:           string | null
  has_logged_in?:       boolean | null
  credentials_allowed?: boolean
  login_history_available?: boolean
  disciplinas?:         string[]
  disciplinas_ids?:     string[]
  teacher_id?:          string | null
  carga_horaria_maxima?: number | null
  carga_lectiva_limite_minutos?: number | null
  carga_contratual_minutos?: number | null
  carga_lectiva_minutos?: number | null
  turnos_disponiveis?:  Array<"Manhã" | "Tarde" | "Noite">
  telefone_principal?:  string | null
  habilitacoes?:        string | null
  area_formacao?:       string | null
  vinculo_contratual?:  string | null
  is_diretor_turma?:    boolean | null
  genero?:              string | null
  data_nascimento?:     string | null
  numero_bi?:           string | null
  atribuicoes?:         Array<{
    turma_id:              string
    turma_nome:            string | null
    disciplina_nome:       string | null
    carga_horaria_semanal: number | null
  }>
  carga_horaria_real?:  number | null
  compliance_status?:   string | null
  pendencias_total?:    number | null
}

export type PendenciasState = {
  loading: boolean
  error:   string | null
  data:    PendenciasResponse | null
}


export function workloadLabel(value: number, hours: boolean) {
  if (!hours) return String(value)
  const total = Math.round(value)
  return `${Math.floor(total / 60)}h${total % 60 ? String(total % 60).padStart(2, "0") : ""}`
}
export function hoursInput(minutes: number | null | undefined) {
  return minutes == null ? "" : String(Number((minutes / 60).toFixed(3)))
}
export function workloadView(prof: Professor) {
  const hours = prof.carga_lectiva_limite_minutos != null
  const max = (hours ? prof.carga_lectiva_limite_minutos : prof.carga_horaria_maxima) ?? 0
  const actual = hours ? prof.carga_lectiva_minutos : prof.carga_horaria_real
  const known = actual != null && max > 0
  const real = actual ?? 0
  const pct = known ? Math.min(Math.round(real / max * 100), 100) : null
  const label = known
    ? `${workloadLabel(real, hours)} / ${workloadLabel(max, hours)}${hours ? "" : " tempos"}`
    : max > 0 ? `Carga a confirmar · referência ${workloadLabel(max, hours)}${hours ? "" : " tempos"}` : "Carga a confirmar"
  return { max, real, pct, label }
}



export function ComplianceBadge({ status }: { status: string }) {
  const s = status.toUpperCase()
  const cfg = s === "CRITICAL"
    ? { label: "Crítico",  dot: "bg-rose-500",     text: "text-rose-600",    ring: "ring-rose-200" }
    : s === "PENDING_MAC"
    ? { label: "Pendente", dot: "bg-amber-400",    text: "text-amber-600",   ring: "ring-amber-200" }
    : s === "OK" ? { label: "OK",       dot: "bg-klasse-green",   text: "text-klasse-green dark:text-klasse-green-300",  ring: "ring-klasse-green/20" }
    : { label: "Indisponível", dot: "bg-muted-foreground", text: "text-muted-foreground", ring: "ring-border" }

  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ring-1 ${cfg.ring} ${cfg.text}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </span>
  )
}

export function PendenciasResumoBadge({ total }: { total: number }) {
  const hasPendencias = total > 0
  const cfg = hasPendencias
    ? { label: `Pendências: ${total}`, dot: "bg-amber-400", text: "text-amber-600", ring: "ring-amber-200" }
    : { label: "Sem pendências", dot: "bg-klasse-green", text: "text-klasse-green dark:text-klasse-green-300", ring: "ring-klasse-green/20" }

  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ring-1 ${cfg.ring} ${cfg.text}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </span>
  )
}

// ─── Status badge (pendências) ────────────────────────────────────────────────

export function PendenciaBadge({ status, label, count, total }: {
  status: PendenciaTipo["status"]; label: string; count: number; total: number
}) {
  const cfg = status === "ok"
    ? { dot: "bg-klasse-green",  text: "text-klasse-green dark:text-klasse-green-300",  ring: "ring-klasse-green/20" }
    : status === "pendente"
    ? { dot: "bg-amber-400",   text: "text-amber-600",   ring: "ring-amber-200" }
    : status === "sem_avaliacao"
    ? { dot: "bg-rose-500",    text: "text-rose-600",    ring: "ring-rose-200" }
    : { dot: "bg-muted",   text: "text-muted-foreground",   ring: "ring-ring" }

  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ring-1 ${cfg.ring} ${cfg.text}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot}`} />
      {label}{count > 0 ? ` ${count}/${total}` : " OK"}
    </span>
  )
}


export function ProfDetailDrawer({ prof, pendenciasState, onClose, onEdit, onRecovery, onResetPassword, onRequirePasswordChange, escolaId, onWorkloadSaved, academicOnly=false, pedagogical=false, canManageWorkload=true }: {
  escolaId: string
  academicOnly?: boolean
  pedagogical?: boolean
  canManageWorkload?: boolean
  onWorkloadSaved: (config: TeacherWorkloadConfig) => void
  prof:            Professor
  pendenciasState: PendenciasState | undefined
  onClose:         () => void
  onEdit?:         () => void
  onRecovery?:     () => void
  onResetPassword?: () => void
  onRequirePasswordChange?: () => void
}) {
  const atribuicoes = prof.atribuicoes ?? []
  const [busy,setBusy]=useState(false)
  const [dirty,setDirty]=useState(false)
  const close=()=>{if(busy||(dirty&&!window.confirm("Descartar as alterações da carga lectiva?")))return false;onClose();return true;}
  const { max: cargaMax, pct: cargaPct, label: cargaLabel } = workloadView(prof)
  const cargaColor = "bg-klasse-green"

  const infoRows: Array<{ label: string; value: string | null | undefined }> = [
    { label: "BI",          value: prof.numero_bi },
    { label: "Telefone",    value: prof.telefone_principal },
    { label: "Nascimento",  value: prof.data_nascimento },
    { label: "Género",      value: prof.genero === "M" ? "Masculino" : prof.genero === "F" ? "Feminino" : null },
    { label: "Habilitações",value: prof.habilitacoes },
    { label: "Formação",    value: prof.area_formacao },
    { label: "Vínculo",     value: prof.vinculo_contratual },
    { label: "Carga contratual", value: prof.carga_contratual_minutos != null ? `${workloadLabel(prof.carga_contratual_minutos, true)}/semana` : null },
    { label: "Turnos",      value: prof.turnos_disponiveis?.join(", ") || null },
  ]

  return (
    <ModalShell open title={prof.nome || "Professor"} description={academicOnly ? "Formação e docência" : "Dados, formação e docência"} presentation="drawer" mobileFullscreen closeDisabled={busy} onClose={close}>
        {/* ── Drawer header — green identity ──────────────────────────────── */}
        <div className="bg-klasse-green text-white px-6 pt-6 pb-5 flex-shrink-0">
          <div className="flex items-start justify-between gap-3 mb-4">
            <div className="flex items-center gap-4">
              <div aria-hidden="true" className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border-2 border-current/30 bg-current/10 text-xl font-bold text-white">{(prof.nome || "?").trim().charAt(0).toUpperCase()}</div>
              <div className="min-w-0">
                <h2 className="text-lg font-black text-white truncate">{prof.nome || "Sem nome"}</h2>
                <p className="text-xs text-white/60 truncate mt-0.5">{academicOnly ? prof.area_formacao : prof.email}</p>
                {!academicOnly && <div className="flex items-center gap-2 mt-2">
                  <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    teacherHasLoggedIn(prof)
                      ? "bg-current/20 text-white"
                      : "bg-amber-400/20 text-amber-200"
                  }`}>
                    {prof.login_history_available === false ? "Último acesso indisponível" : teacherHasLoggedIn(prof)
                      ? <><UserCheck size={9} /> Já entrou</>
                      : <><UserX size={9} /> Nunca entrou</>
                    }
                  </span>
                  <ComplianceBadge status={prof.compliance_status ?? "UNAVAILABLE"} />
                </div>}
              </div>
            </div>
            <button aria-label="Fechar perfil do professor" disabled={busy} onClick={close}
              className="p-2 rounded-xl bg-current/10 text-white/70 hover:text-white hover:bg-current/20 transition-colors flex-shrink-0 mt-0.5">
              <X size={17} />
            </button>
          </div>

          {/* Carga horária bar */}
          {cargaMax > 0 && (
            <div className="bg-current/10 rounded-xl p-3">
              <div className="flex justify-between text-[10px] font-bold text-white/70 mb-1.5">
                <span>Carga horária</span>
                <span className="text-white/80">
                  {cargaLabel}{cargaPct !== null ? ` · ${cargaPct}%` : ""}
                </span>
              </div>
              <div className="h-1.5 w-full bg-current/20 rounded-full overflow-hidden">
                <div className={`h-full rounded-full transition-all ${cargaColor}`} style={{ width: `${cargaPct ?? 0}%` }} />
              </div>
            </div>
          )}
        </div>

        {/* ── Body ────────────────────────────────────────────────────────── */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">

          <section className="space-y-2 rounded-xl border border-border p-4">
            <h3 className="text-sm font-semibold text-foreground">Carga lectiva semanal</h3>
            <p className="text-sm text-muted-foreground">{cargaLabel}</p>
            {canManageWorkload && <TeacherWorkloadEditor key={prof.user_id} escolaId={escolaId} profileId={prof.user_id} academicOnly={academicOnly || pedagogical} onBusyChange={setBusy} onDirtyChange={setDirty} onSaved={onWorkloadSaved}/>}
          </section>

          {!academicOnly && <div className="space-y-2">
            {!pedagogical && <TeacherAuthAccess key={escolaId+":"+prof.user_id} escolaId={escolaId} profileId={prof.user_id}/>}
            {(onRecovery || onResetPassword || onRequirePasswordChange) && <div className="flex flex-wrap gap-2">
              {onRecovery && Boolean(prof.email) && <button type="button" disabled={busy} onClick={() => { if (close()) onRecovery(); }}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border px-3 text-sm font-medium disabled:opacity-50"><RefreshCw size={16}/> Enviar link para alterar senha</button>}
              {onResetPassword && <button type="button" disabled={busy} onClick={() => { if (close()) onResetPassword(); }}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border px-3 text-sm font-medium disabled:opacity-50"><KeyRound size={16}/> Redefinir palavra-passe</button>}
              {onRequirePasswordChange && <button type="button" disabled={busy} onClick={() => { if (close()) onRequirePasswordChange(); }}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border px-3 text-sm font-medium disabled:opacity-50"><KeyRound size={16}/> Pedir alteração da senha</button>}
            </div>}
          </div>}

          {(academicOnly || pedagogical) && <TeacherOperationalSituation key={escolaId+":"+prof.user_id} schoolId={escolaId} profileId={prof.user_id}/>}

          {/* Dados pessoais + formação */}
          <section>
            <h3 className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-3">
              {academicOnly ? "Formação e disponibilidade" : "Dados pessoais e formação"}
            </h3>
            <div className="rounded-xl border border-border bg-muted divide-y divide-border">
              {infoRows.filter((r) => (!academicOnly || ["Habilitações","Formação","Turnos"].includes(r.label)) && r.value).map(({ label, value }) => (
                <div key={label} className="flex items-center justify-between px-4 py-2.5">
                  <span className="text-xs text-muted-foreground font-medium">{label}</span>
                  <span className="text-xs font-semibold text-foreground">{value}</span>
                </div>
              ))}
              {infoRows.filter(r=>!academicOnly || ["Habilitações","Formação","Turnos"].includes(r.label)).every((r) => !r.value) && (
                <p className="px-4 py-3 text-xs text-muted-foreground">Sem dados registados.</p>
              )}
            </div>
          </section>

          {!academicOnly && !pedagogical && <TeacherClassDirection key={escolaId+":"+prof.user_id} escolaId={escolaId} profileId={prof.user_id} nome={prof.nome || prof.email}/>}

          {/* Turmas atribuídas */}
          {!academicOnly && !pedagogical && <section>
            <h3 className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-3">
              Turmas e disciplinas {(!academicOnly || prof.atribuicoes!==undefined) && "("+atribuicoes.length+")"}
            </h3>
            {atribuicoes.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                {academicOnly && prof.atribuicoes===undefined ? "Consulte as atribuições docentes por turma." : "Sem turmas atribuídas."}
              </div>
            ) : (
              <div className="space-y-2">
                {atribuicoes.map((a, i) => (
                  <div key={i} className="flex items-center justify-between rounded-xl border border-border bg-card px-4 py-3">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-foreground truncate">{a.turma_nome ?? "Turma"}</p>
                      <p className="text-[10px] text-muted-foreground truncate">{a.disciplina_nome ?? "Disciplina"}</p>
                    </div>
                    {a.carga_horaria_semanal != null && (
                      <span className="text-[10px] font-bold text-muted-foreground flex-shrink-0 ml-3">
                        {a.carga_horaria_semanal}t/sem
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>}

          {/* Pendências de pauta */}
          {!academicOnly && !pedagogical && <section>
            <h3 className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-3">
              Pendências de pauta
            </h3>
            {!pendenciasState || pendenciasState.loading ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                <RefreshCw size={13} className="animate-spin" /> A carregar…
              </div>
            ) : pendenciasState.error ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                {pendenciasState.error}
              </div>
            ) : !pendenciasState.data || pendenciasState.data.items.length === 0 ? (
              <div className="flex items-center gap-2 rounded-xl bg-klasse-green/8 border border-klasse-green/20 px-4 py-3">
                <CheckCircle2 size={15} className="text-klasse-green dark:text-klasse-green-300 flex-shrink-0" />
                <p className="text-xs font-semibold text-klasse-green dark:text-klasse-green-300">Sem pendências no momento.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {/* Summary strip */}
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { label: "Pendências",      value: pendenciasState.data.resumo.total_pendencias, color: "text-klasse-gold-700 dark:text-klasse-gold-300" },
                    { label: "Turmas afetadas", value: pendenciasState.data.resumo.turmas_afetadas,   color: "text-foreground" },
                  ].map(({ label, value, color }) => (
                    <div key={label} className="rounded-xl border border-border bg-muted px-3 py-2.5">
                      <p className="text-[9px] uppercase font-bold text-muted-foreground mb-0.5">{label}</p>
                      <p className={`text-base font-black ${color}`}>{value}</p>
                    </div>
                  ))}
                </div>
                {/* Items */}
                {pendenciasState.data.items.map((item) => (
                  <div key={item.turma_disciplina_id} className="rounded-xl border border-border bg-card p-4">
                    <p className="text-xs font-bold text-foreground mb-1">
                      {item.turma_nome ?? "Turma"} · {item.disciplina_nome ?? "Disciplina"}
                    </p>
                    <div className="flex items-center gap-1.5 mb-2.5">
                      <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[9px] font-semibold text-muted-foreground">
                        Trim. {item.trimestre ?? "—"}
                      </span>
                      <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[9px] font-semibold text-muted-foreground">
                        {item.total_alunos} alunos
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {item.tipos.map((tipo) => (
                        <PendenciaBadge key={`${item.turma_disciplina_id}-${tipo.tipo}`}
                          status={tipo.status} label={tipo.tipo}
                          count={tipo.pendentes} total={item.total_alunos} />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>}

        </div>

        {/* ── Footer actions ───────────────────────────────────────────────── */}
        <div className="flex-shrink-0 border-t border-border px-6 py-4 bg-muted flex justify-between items-center">
          <button disabled={busy} onClick={close}
            className="rounded-xl border border-border px-4 py-2 text-sm font-semibold text-muted-foreground hover:bg-muted transition-colors">
            Fechar
          </button>
          {!academicOnly && onEdit && <button disabled={busy} onClick={() => { if(close())onEdit() }}
            className="rounded-xl bg-klasse-gold px-5 py-2 text-sm font-bold text-klasse-gold-900 hover:brightness-95 transition-all active:scale-95">
            Editar professor
          </button>}
        </div>
    </ModalShell>
  )
}


export function ProfCard({ prof, onView, onEdit, onResend, onReset, academicOnly=false }: {
  prof:    Professor
  academicOnly?: boolean
  onView:  () => void
  onEdit?:  () => void
  onResend?: () => void
  onReset?:  () => void
}) {
  const atribuicoes = prof.atribuicoes ?? []
  const totalTurmas = new Set(atribuicoes.map((a) => a.turma_id).filter(Boolean)).size
  const labels      = Array.from(new Set(
    atribuicoes.map((a) => `${a.turma_nome ?? "Turma"} · ${a.disciplina_nome ?? "Disciplina"}`)
  ))
  const visible     = labels.slice(0, 2)
  const remaining   = labels.length - visible.length

  const { pct: cargaPct, label: cargaLabel } = workloadView(prof)
  const cargaBarCls = cargaPct === null ? "bg-muted-foreground/15" : "bg-klasse-green"
  const cargaPctCls = "text-muted-foreground"

  return (
    <div className="group rounded-xl border bg-card p-4 transition-all hover:shadow-md hover:border-border">
      {/* Card header */}
      <div className="flex items-start justify-between gap-3 mb-3">
        <button onClick={onView} className="flex items-center gap-3 min-w-0 text-left hover:opacity-80 transition-opacity">
          <TeacherCardIdentity name={prof.nome} subtitle={academicOnly ? prof.area_formacao : prof.email} initialFallback={academicOnly ? undefined : prof.email}/>
        </button>
        {!academicOnly && prof.compliance_status && <ComplianceBadge status={prof.compliance_status} />}
      </div>

      {/* Carga horária */}
      <div className="mb-3">
        <div className="flex justify-between text-[10px] font-bold mb-1">
          <span className="text-muted-foreground">Carga horária</span>
          <span className={cargaPctCls}>{cargaPct === null ? "—" : `${cargaPct}%`}</span>
        </div>
        <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden">
          <div
            className={`h-full rounded-full transition-all ${cargaBarCls}`}
            style={{ width: `${cargaPct ?? 0}%` }}
          />
        </div>
        <p className="mt-1 text-[10px] font-semibold text-muted-foreground">{cargaLabel}</p>
      </div>

      {!academicOnly && <>
      {/* Status + pendências */}
      <div className="flex items-center justify-between text-xs mb-3">
        <div className="flex items-center gap-1.5">
          {prof.login_history_available === false ? <span className="text-muted-foreground">Último acesso indisponível</span> : teacherHasLoggedIn(prof)
            ? <><UserCheck size={12} className="text-klasse-green dark:text-klasse-green-300" /><span className="text-klasse-green dark:text-klasse-green-300 font-semibold">Já entrou</span></>
            : <><UserX size={12} className="text-amber-500" /><span className="text-amber-600 font-semibold">Nunca entrou</span></>
          }
          <span className="text-muted-foreground">·</span>
          <span className="text-muted-foreground">
            {prof.atribuicoes === undefined ? "Consultar atribuições" : totalTurmas > 0 ? `${totalTurmas} turma(s)` : "Sem turmas neste ano"}
          </span>
        </div>
        {prof.pendencias_total != null && <PendenciasResumoBadge total={prof.pendencias_total} />}
      </div>

      {/* Turmas */}
      {visible.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 mb-3">
          {visible.map((l) => (
            <span key={l} className="rounded-full border border-border bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
              {l}
            </span>
          ))}
          {remaining > 0 && (
            <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
              +{remaining}
            </span>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground mb-3">{prof.atribuicoes === undefined ? "Atribuições no perfil do professor." : "Sem turmas atribuídas."}</p>
      )}

      </>}
      {!academicOnly && <p className="mb-2 text-xs font-medium text-muted-foreground">{teacherAccessLabel(prof.access_state)}{prof.password_change_required === true ? " · Alterar senha no próximo acesso" : ""}</p>}
      {academicOnly && <p className="mb-3 text-xs text-muted-foreground">{prof.habilitacoes || "Habilitações por confirmar"} · {prof.turnos_disponiveis?.join(", ") || "Disponibilidade por confirmar"}</p>}
      {/* Actions — visible on hover */}
      <div className="flex items-center gap-1 pt-3 border-t border-border opacity-100 transition-opacity">
        <button onClick={onView} title="Ver detalhes" aria-label={"Consultar professor "+prof.nome}
          className="p-1.5 text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:bg-green-50 rounded-lg transition-colors">
          <Eye size={14} /><span className="ml-1 text-xs">Consultar</span>
        </button>
        {!academicOnly && <>{onEdit && <button onClick={onEdit} title="Editar"
          className="p-1.5 text-muted-foreground hover:text-klasse-gold-700 dark:hover:text-klasse-gold-300 hover:bg-amber-50 rounded-lg transition-colors">
          <Pencil size={14} />
        </button>}
        {onResend && (Boolean(prof.email) || prof.credentials_allowed === true) && (
          <button onClick={onResend} title="Enviar link para alterar senha" aria-label="Enviar link para alterar senha"
            className="p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted rounded-lg transition-colors">
            <RefreshCw size={14} />
          </button>
        )}
        {onReset && <button onClick={onReset} title="Nova senha"
          className="p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted rounded-lg transition-colors">
          <KeyRound size={14} />
        </button>}</>}
      </div>
    </div>
  )
}
