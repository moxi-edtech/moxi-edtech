"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, KeyRound, Loader2, GraduationCap, Wallet } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { EnrollmentPostAction } from "./EnrollmentPostActions";
import { resolveIndividualGradeContract, parseStoredGradeInput, type Component, type GradeAverageMode } from "@/lib/academico/grade-completeness";

type GradePeriodOption = {
  numero: number;
  data_inicio: string | null;
  data_fim: string | null;
  estado: "current" | "future" | "past" | "locked" | "unconfigured";
  calendar_verified: boolean;
  disciplina_ativa: boolean;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  action: EnrollmentPostAction | null;
  escolaId: string;
  alunoId: string;
  alunoNome: string;
  turmaId?: string | null;
  originAnoLetivoId?: string | null;
  historicalMatriculaId?: string | null;
  initialTrimestre?: 1 | 2 | 3 | null;
  initialDisciplinaId?: string | null;
  elevated?: boolean;
  onPayment: () => void;
  onAcademicSaved?: () => void;
};

export function EnrollmentPostActionModal({
  open, onOpenChange, action, escolaId, alunoId, alunoNome, turmaId, originAnoLetivoId, historicalMatriculaId, initialTrimestre, initialDisciplinaId, onPayment, onAcademicSaved, elevated = false,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ login?: string | null; senha?: string | null; error?: string } | null>(null);
  const [disciplinas, setDisciplinas] = useState<Array<{ id: string; disciplina?: { id?: string; nome?: string } | null }>>([]);
  const [disciplinasError, setDisciplinasError] = useState<string | null>(null);
  const [disciplinasRetry, setDisciplinasRetry] = useState(0);
  const [disciplinaId, setDisciplinaId] = useState("");
  const [academicYearId, setAcademicYearId] = useState<string | null>(null);
  const [academicYearError, setAcademicYearError] = useState<string | null>(null);
  const [notaMaxima, setNotaMaxima] = useState<number | null>(null);
  const [loadedGradeContract, setLoadedGradeContract] = useState<{scope:string;components:Component[];mode:GradeAverageMode}|null>(null);
  const [notaContextError, setNotaContextError] = useState<string | null>(null);
  const [turmaDisciplinaId, setTurmaDisciplinaId] = useState("");
  const [periodo, setPeriodo] = useState("");
  const [periodos, setPeriodos] = useState<GradePeriodOption[]>([]);
  const [periodLoading, setPeriodLoading] = useState(false);
  const [periodRetry, setPeriodRetry] = useState(0);
  const [pautaRetry, setPautaRetry] = useState(0);
  const [yearRetry, setYearRetry] = useState(0);
  const [periodError, setPeriodError] = useState<string | null>(null);
  const [periodReadOnly, setPeriodReadOnly] = useState(false);
  const [nota, setNota] = useState("");
  // The school's physical pauta is the source. The database logs the
  // authenticated operator, grade, enrollment, period and this operation.
  // Do not make the secretary type a justification for each mark.
  const historicPautaReason = "Transcrição de nota conforme pauta física escolar";
  const [gradeReceipt, setGradeReceipt] = useState<{ disciplina: string; trimestre: number; tipo: string; valor: number } | null>(null);
  const [tipoAvaliacao, setTipoAvaliacao] = useState<"MAC" | "NPP" | "NPT">("MAC");
  const gradeScope=JSON.stringify([open,action,escolaId,alunoId,turmaId,academicYearId,originAnoLetivoId,historicalMatriculaId,disciplinaId,turmaDisciplinaId,periodo]);
  const activeComponents=loadedGradeContract?.scope===gradeScope ? loadedGradeContract.components : [];
  const [showPassword, setShowPassword] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) {
      setResult(null);
      setShowPassword(false);
      setCopied(false);
      setGradeReceipt(null);
    }
  }, [open, action]);

  // A ficha do aluno pode permanecer montada entre atendimentos. Nunca herdar
  // disciplina, nota ou trimestre de outra matrícula no mesmo modal.
  useEffect(() => {
    setPeriodo("");
    setPeriodos([]);
    setPeriodError(null);
    setPeriodReadOnly(false);
    setNota("");
    setGradeReceipt(null);
    setTipoAvaliacao("MAC");
    setDisciplinaId("");
    setTurmaDisciplinaId("");
    setNotaMaxima(null);
    setNotaContextError(null);
    setResult(null);
  }, [action, alunoId, escolaId, turmaId, originAnoLetivoId, open]);

  useEffect(() => {
    // Switching to another historic enrollment cannot reuse a previous
    // student's selected grade, discipline or reason.
    setPeriodo("");
    setNota("");
    setGradeReceipt(null);
    setDisciplinaId("");
    setTurmaDisciplinaId("");
    setNotaMaxima(null);
  }, [historicalMatriculaId]);

  const title = action === "portal" ? "Liberar portal" : action === "notas" ? historicalMatriculaId ? "Lançar nota do ano anterior" : "Lançar nota" : "Pagar mensalidade";
  const Icon = action === "portal" ? KeyRound : action === "notas" ? GraduationCap : Wallet;

  useEffect(() => {
    let active = true;
    setAcademicYearId(null);
    setAcademicYearError(null);
    if (!open || action !== "notas") return () => { active = false; };
    // RAA edits belong to the enrolment of origin, not the currently selected
    // destination academic year. The WRITE endpoint still checks formal locks.
    if (originAnoLetivoId) {
      setAcademicYearId(originAnoLetivoId);
      return () => { active = false; };
    }

    void fetch("/api/academic-context", { cache: "no-store" })
      .then((response) => response.json().then((payload) => ({ response, payload })))
      .then(({ response, payload }) => {
        if (!active) return;
        if (
          !response.ok || !payload.ok
          || payload.context?.mode !== "CURRENT"
          || typeof payload.context?.anoLetivoId !== "string"
          || payload.context?.escolaId !== escolaId
        ) {
          setAcademicYearError(payload.error || "O ano letivo desta escola não permite lançamento de notas.");
          return;
        }
        setAcademicYearId(payload.context.anoLetivoId);
      })
      .catch(() => {
        if (active) setAcademicYearError("Não foi possível identificar o ano letivo ativo.");
      });
    return () => { active = false; };
  }, [action, escolaId, open, originAnoLetivoId, yearRetry]);

  useEffect(() => {
    let active = true;
    setPeriodo("");
    setPeriodos([]);
    setPeriodError(null);
    setPeriodReadOnly(false);
    setPeriodLoading(false);
    if (!open || action !== "notas" || !academicYearId || !turmaId) {
      return () => { active = false; };
    }
    setPeriodLoading(true);
    const query = new URLSearchParams({ ano_letivo_id: academicYearId, turma_id: turmaId });
    if (turmaDisciplinaId) query.set("turma_disciplina_id", turmaDisciplinaId);
    void fetch("/api/secretaria/notas/periodos?" + query.toString(), { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok || !payload.ok || !Array.isArray(payload.items)) {
          throw new Error(payload.code === "OFFICIAL_CALENDAR_NOT_RECONCILED"
            ? "O calendário MED deste ano precisa de sincronização pela direção."
            : payload.error || "Não foi possível identificar os trimestres deste ano.");
        }
        return payload;
      })
      .then((payload) => {
        if (!active) return;
        const items = payload.items as GradePeriodOption[];
        setPeriodos(items);
        // Historical edit uses a different, director/staff-scoped and audited
        // SQL writer; normal grade periods remain read-only.
        setPeriodReadOnly(payload.read_only === true && !historicalMatriculaId);
        const current = items.find((item) =>
          item.numero === payload.current_trimestre && item.estado === "current" && item.disciplina_ativa);
        // A trimester passed from a verified case is merely a suggestion.
        // The canonical period API still decides what can be edited.
        const requested = initialTrimestre != null
          ? items.find((item) => item.numero === initialTrimestre && item.disciplina_ativa &&
              item.estado !== "unconfigured" && item.estado !== "future")
          : null;
        setPeriodo(initialTrimestre != null
          ? (requested ? String(requested.numero) : "")
          : (current ? String(current.numero) : ""));
      })
      .catch((cause) => {
        if (active) setPeriodError(cause instanceof Error ? cause.message : "Não foi possível confirmar o período.");
      })
      .finally(() => { if (active) setPeriodLoading(false); });
    return () => { active = false; };
  }, [action, alunoId, academicYearId, open, turmaId, turmaDisciplinaId, initialTrimestre, periodRetry, historicalMatriculaId]);

  useEffect(() => {
    if (!open || action !== "notas" || !turmaId || !academicYearId) return;
    let active = true;
    setDisciplinas([]);
    setDisciplinasError(null);
    setDisciplinaId("");
    setTurmaDisciplinaId("");
    const disciplineScope = new URLSearchParams({ aluno_id: alunoId, ano_letivo_id: academicYearId });
    fetch(`/api/secretaria/turmas/${encodeURIComponent(turmaId)}/disciplinas?${disciplineScope}`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Não foi possível consultar as disciplinas desta turma.");
        return response.json();
      })
      .then((json) => {
        if (!active) return;
        const items = Array.isArray(json?.items) ? json.items as typeof disciplinas : [];
        setDisciplinas(items);
        const found = initialDisciplinaId
          ? items.find((item) => item.disciplina?.id === initialDisciplinaId)
          : null;
        // An incoming ID is a hint, not an authorization to write to a turma.
        // Only preselect IDs returned by this authorized source-turma API.
        setDisciplinaId(found?.disciplina?.id ?? "");
        setTurmaDisciplinaId(found?.id ?? "");
      })
      .catch(() => {
        if (active) {
          setDisciplinas([]);
          setDisciplinasError("Não foi possível carregar as disciplinas.");
        }
      });
    return () => { active = false; };
  }, [open, action, turmaId, alunoId, academicYearId, initialDisciplinaId, disciplinasRetry]);

  useEffect(() => {
    let active = true;
    setNotaMaxima(null);
    setLoadedGradeContract(null);
    setNotaContextError(null);
    if (!open || action !== "notas" || !academicYearId || !turmaId || !disciplinaId || !turmaDisciplinaId || !periodo) {
      return () => { active = false; };
    }

    const params = new URLSearchParams({
      disciplinaId,
      turmaDisciplinaId,
      trimestre: periodo,
      anoLetivoId: academicYearId,
      alunoId,
    });
    void fetch("/api/secretaria/turmas/" + encodeURIComponent(turmaId) + "/pauta-grid?" + params.toString(), {
      cache: "no-store",
    })
      .then((response) => response.json().then((payload) => ({ response, payload })))
      .then(({ response, payload }) => {
        if (!active) return;
        if (!response.ok || !payload.ok || !Array.isArray(payload.items)) {
          throw new Error(payload.error || "Não foi possível confirmar a pauta deste aluno.");
        }
        const contract=resolveIndividualGradeContract(payload,{alunoId,turmaDisciplinaId,anoLetivoId:academicYearId,historicalMatriculaId});
        if (!contract) throw new Error("Não foi possível confirmar a matrícula, a escala e as componentes da pauta de origem.");
        const {components,max,mode}=contract;
        setLoadedGradeContract({scope:gradeScope,components,mode});
        setTipoAvaliacao(previous => components.includes(previous) ? previous : components[0]);
        setNotaMaxima(max);
      })
      .catch((error) => {
        if (active) setNotaContextError(error instanceof Error ? error.message : "Não foi possível confirmar a pauta.");
      });
    return () => { active = false; };
  }, [action, academicYearId, alunoId, disciplinaId, open, periodo, turmaDisciplinaId, turmaId, pautaRetry, gradeScope, historicalMatriculaId]);

  const lancarNota = async () => {
    const selected = disciplinas.find((item) => item.id === turmaDisciplinaId && item.disciplina?.id === disciplinaId);
    const selectedPeriod = periodos.find((item) => String(item.numero) === periodo);
    if (!turmaId || !selected?.disciplina?.id || !selected.id || !nota || !academicYearId || notaMaxima === null ||
      !activeComponents.includes(tipoAvaliacao) || !selectedPeriod || !selectedPeriod.disciplina_ativa || periodReadOnly || ["future", "unconfigured"].includes(selectedPeriod.estado)) {
      setResult({ error: "Selecione um trimestre válido para esta matrícula." });
      return;
    }
    let valor: number;
    try {
      const parsed=parseStoredGradeInput(nota,notaMaxima);
      if(parsed===null)throw new Error("Introduza a nota.");
      valor=parsed;
    } catch(error) {
      setResult({error:error instanceof Error?error.message:"Nota inválida."});return;
    }
    setLoading(true);
    setResult(null);
    try {
      const response = await fetch("/api/secretaria/notas", {
        method: "POST",
        headers: { "Content-Type": "application/json", "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({
          turma_id: turmaId,
          ano_letivo_id: academicYearId,
          disciplina_id: selected.disciplina.id,
          turma_disciplina_id: selected.id,
          trimestre: Number(periodo),
          tipo_avaliacao: tipoAvaliacao,
          notas: [{ aluno_id: alunoId, valor }],
          ...(historicalMatriculaId ? {
            historical_matricula_id: historicalMatriculaId,
            historical_motivo: historicPautaReason,
          } : {}),
        }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json?.ok) throw new Error(json?.error || "Não foi possível lançar a nota.");
      setGradeReceipt({
        disciplina: selected.disciplina.nome ?? "Disciplina",
        trimestre: Number(periodo), tipo: tipoAvaliacao, valor,
      });
      onAcademicSaved?.();
    } catch (error) {
      setResult({ error: error instanceof Error ? error.message : "Não foi possível lançar a nota." });
    } finally {
      setLoading(false);
    }
  };

  const selectedPeriod = periodos.find((item) => String(item.numero) === periodo);
  const periodClosed = selectedPeriod?.estado === "past" || selectedPeriod?.estado === "locked";
  const periodUnavailable = periodLoading || Boolean(periodError) || periodReadOnly ||
    !selectedPeriod || !selectedPeriod.disciplina_ativa || ["future", "unconfigured"].includes(selectedPeriod.estado);

  const liberarPortal = async () => {
    setLoading(true);
    setResult(null);
    try {
      const response = await fetch("/api/secretaria/alunos/liberar-acesso", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ escolaId, alunoIds: [alunoId], canal: "whatsapp", gerarCredenciais: true }),
      });
      const json = await response.json().catch(() => ({}));
      const detail = Array.isArray(json?.detalhes) ? json.detalhes[0] : null;
      if (!response.ok || !json?.ok) throw new Error(json?.error || "Não foi possível liberar o portal.");
      setResult({ login: detail?.login ?? null, senha: detail?.senha ?? null });
    } catch (error) {
      setResult({ error: error instanceof Error ? error.message : "Não foi possível liberar o portal." });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!loading) onOpenChange(next); }}>
      <DialogContent overlayClassName={elevated ? "z-[110]" : undefined} className={`max-w-xl rounded-2xl border-border bg-card text-foreground ${elevated ? "z-[110]" : ""}`}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-foreground"><Icon className="h-5 w-5 text-primary" />{title}</DialogTitle>
          <DialogDescription>{alunoNome} · atendimento continua nesta ficha.</DialogDescription>
        </DialogHeader>

        {action === "portal" && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">Gere as credenciais agora e entregue-as ao encarregado.</p>
            {result?.error && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{result.error}</p>}
            {result?.login ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                <div className="flex items-center gap-2 text-sm font-bold text-emerald-800"><CheckCircle2 className="h-4 w-4" /> Portal liberado</div>
                <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                  <div><span className="block text-xs text-emerald-700/70">Login</span><strong>{result.login}</strong></div>
                  <div><span className="block text-xs text-emerald-700/70">Senha temporária</span><strong>{result.senha ? (showPassword ? result.senha : "••••••••") : "Enviada por canal configurado"}</strong></div>
                </div>
                {result.senha && <div className="mt-3 flex gap-2"><button type="button" onClick={() => setShowPassword((value) => !value)} className="rounded-lg border border-emerald-200 px-3 py-1.5 text-xs font-bold text-emerald-800">{showPassword ? "Ocultar senha" : "Mostrar senha"}</button><button type="button" onClick={() => { void navigator.clipboard.writeText(`Login: ${result.login}\nSenha: ${result.senha}`); setCopied(true); setTimeout(() => setCopied(false), 1800); }} className="rounded-lg border border-emerald-200 px-3 py-1.5 text-xs font-bold text-emerald-800">{copied ? "Copiado" : "Copiar credenciais"}</button></div>}
              </div>
            ) : (
              <button type="button" onClick={() => void liberarPortal()} disabled={loading} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-bold text-primary-foreground disabled:opacity-60">
                {loading && <Loader2 className="h-4 w-4 animate-spin" />} {loading ? "A gerar credenciais…" : "Liberar portal agora"}
              </button>
            )}
          </div>
        )}

        {action === "notas" && (
          <div className="space-y-3">
            <p className="text-sm font-medium text-foreground">{alunoNome} · {historicalMatriculaId ? "Pauta do ano anterior" : "Lançamento de nota"}</p>
            {!turmaId && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-700">A turma desta matrícula não foi identificada.</p>}
            {academicYearError && (
              <div role="alert" className="space-y-2 rounded-xl border border-border bg-card p-3 text-sm text-foreground">
                <p>{academicYearError}</p>
                <button type="button" onClick={() => setYearRetry((value) => value + 1)}
                  className="rounded-lg border border-border px-3 py-2 text-xs font-semibold hover:bg-muted">
                  Verificar ano letivo novamente
                </button>
              </div>
            )}
            {notaContextError && (
              <div role="alert" className="space-y-2 rounded-xl border border-border bg-card p-3 text-sm text-foreground">
                <p>{notaContextError}</p>
                <button type="button" onClick={() => setPautaRetry((value) => value + 1)}
                  className="rounded-lg border border-border px-3 py-2 text-xs font-semibold hover:bg-muted">
                  Atualizar pauta nesta ficha
                </button>
              </div>
            )}
            {!academicYearId && !academicYearError && <p className="text-xs text-muted-foreground">A confirmar o ano letivo ativo...</p>}
            {disciplinasError && (
              <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-foreground">
                <span>{disciplinasError}</span>
                <button type="button" onClick={() => setDisciplinasRetry((v) => v + 1)}
                  className="rounded-xl border border-border px-3 py-2 font-semibold">Tentar novamente</button>
              </div>
            )}
            <select aria-label="Disciplina" value={turmaDisciplinaId} onChange={(event) => { setTurmaDisciplinaId(event.target.value); setDisciplinaId(disciplinas.find((item) => item.id === event.target.value)?.disciplina?.id ?? ""); setNota(""); setResult(null); }} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm" disabled={!turmaId || loading || Boolean(gradeReceipt)}>
              <option value="">Selecionar disciplina</option>
              {disciplinas.map((item) => <option key={item.id} value={item.id}>{item.disciplina?.nome ?? "Disciplina"}</option>)}
            </select>
            {periodLoading && <p role="status" className="text-xs text-muted-foreground">A confirmar o trimestre da matrícula...</p>}
            {periodError && (
              <div role="alert" className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-foreground">
                <p>{periodError}</p>
                <button type="button" onClick={() => setPeriodRetry((value) => value + 1)}
                  disabled={periodLoading}
                  className="rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50">
                  Verificar trimestres novamente
                </button>
              </div>
            )}
            {periodReadOnly && (
              <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/20 p-3">
                <p className="text-xs text-muted-foreground">Ano letivo encerrado. Solicite a reabertura à direção antes de lançar notas.</p>
                <button type="button" onClick={() => setPeriodRetry((value) => value + 1)}
                  disabled={periodLoading} className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted">
                  Verificar novamente
                </button>
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <select aria-label="Trimestre da matrícula de origem" value={periodo}
                onChange={(event) => { setPeriodo(event.target.value); setNota(""); setResult(null); }}
                className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
                disabled={loading || periodLoading || Boolean(periodError) || periodReadOnly || Boolean(gradeReceipt)}>
                <option value="">Selecionar trimestre</option>
                {periodos.map((item) => <option key={item.numero} value={String(item.numero)}
                  disabled={!item.disciplina_ativa || item.estado === "future" || item.estado === "unconfigured"}>
                  {item.numero}.º período{!item.disciplina_ativa ? " · não lecionada" :
                    item.estado === "current" ? " · atual" :
                    item.estado === "future" ? " · ainda não iniciado" :
                    item.estado === "locked" ? " · encerrado" : ""}
                </option>)}
              </select>
              <select aria-label="Tipo de avaliação" value={tipoAvaliacao}
                onChange={(event) => { setTipoAvaliacao(event.target.value as "MAC" | "NPP" | "NPT"); setNota(""); setResult(null); }}
                disabled={loading || periodUnavailable || !activeComponents.length || Boolean(gradeReceipt)}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm">
                {!activeComponents.length && <option value="">Avaliação indisponível</option>}
                {activeComponents.map(code => <option key={code} value={code}>{code} · {code==="MAC"?"Avaliação contínua":code==="NPP"?"Prova do professor":"Prova trimestral"}</option>)}
              </select>
              <input aria-label="Nota do aluno" type="number" min="0" max={notaMaxima ?? 20} step="0.01" value={nota} onChange={(event) => { setNota(event.target.value); setResult(null); }} placeholder="Nota" className="rounded-xl border border-border bg-background px-3 py-2 text-sm" disabled={loading || periodUnavailable || !activeComponents.includes(tipoAvaliacao) || Boolean(gradeReceipt)} />
            </div>
            {!periodLoading && !periodError && !periodReadOnly && periodos.length > 0 &&
              periodos.every((item) => !item.disciplina_ativa || ["future", "unconfigured"].includes(item.estado)) && (
                <p role="status" className="rounded-xl border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                  Esta disciplina ainda não tem um trimestre disponível para lançamento. Verifique o calendário académico.
                </p>
              )}
            {periodClosed && !historicalMatriculaId && (
              <p role="status" className="rounded-xl border border-amber/40 bg-amber/10 p-3 text-xs text-foreground">
                {historicalMatriculaId
                  ? "Período encerrado. A pauta histórica deste aluno pode ser corrigida com autorização e motivo auditável, sem reabrir o ano."
                  : "Período encerrado. O lançamento normal exige reabertura autorizada pela direção."}
                <button type="button" onClick={() => setPeriodRetry((value) => value + 1)}
                  disabled={periodLoading}
                  className="ml-2 inline-flex rounded-xl border border-border bg-card px-2 py-1 text-xs font-semibold text-foreground hover:bg-muted">
                  Atualizar período
                </button>
              </p>
            )}
            {result?.error && <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/10 p-3 text-sm text-foreground">{result.error}</p>}
            {gradeReceipt ? (
              <div role="status" aria-live="polite" className="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
                <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <CheckCircle2 className="h-4 w-4 text-emerald" aria-hidden="true" /> Nota registada
                </p>
                <p className="text-sm text-foreground">
                  {gradeReceipt.disciplina} · {gradeReceipt.trimestre}.º trimestre · {gradeReceipt.tipo} · {gradeReceipt.valor}
                </p>
                
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => onOpenChange(false)}
                    className="rounded-xl bg-amber px-4 py-2 text-xs font-semibold text-white hover:brightness-95">{historicalMatriculaId ? "Voltar à rematrícula" : "Concluir"}</button>
                  <button type="button" onClick={() => { setGradeReceipt(null); setNota(""); setDisciplinaId(""); setTurmaDisciplinaId(""); setPeriodo(""); setResult(null); }}
                    className="rounded-xl border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted">
                    Lançar outra avaliação
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" onClick={() => void lancarNota()}
                disabled={loading || periodUnavailable || !turmaId || !academicYearId || Boolean(academicYearError) ||
                  Boolean(notaContextError) || notaMaxima === null || !activeComponents.includes(tipoAvaliacao) || !disciplinaId || !turmaDisciplinaId || !nota}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber px-4 py-3 text-sm font-semibold text-white hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50">
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                {loading ? "A guardar nota…" : historicalMatriculaId ? "Guardar nota" : periodClosed ? "Guardar com autorização" : "Guardar nota"}
              </button>
            )}
          </div>
        )}

        {action === "mensalidade" && (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">O pagamento será aberto mantendo o aluno e o atendimento em contexto.</p>
            <button type="button" onClick={onPayment} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber px-4 py-3 text-sm font-bold text-amber-950">Adicionar ao pagamento do balcão</button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
