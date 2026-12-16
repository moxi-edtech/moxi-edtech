"use client";

import { useEffect, useMemo, useState } from "react";
import { usePortalDrawerNavigation } from "@/components/portal/ui/PortalDrawerNavigator";
import { currentGradePeriod, type GradePeriodRow } from "@/lib/academico/grade-period-context";
import { averageState, directedGradeLabel, failureMessage } from "@/lib/academico/experience-presentation";

type Subject = { id: string; nome: string | null };
type Grade = { aluno_id: string; matricula_id: string; mac?: number | null; npp?: number | null; npt?: number | null; mt?: number | null };

type StudentGradesProps = {
  turmaId: string; academicYearId?: string; studentId: string; matriculaId: string; subjects: Subject[]; directionSchool?: string;
};

export function ProfessorStudentGrades(props: StudentGradesProps) {
  return props.directionSchool ? <DirectedStudentGrades {...props} directionSchool={props.directionSchool} />
    : <AssignedStudentGrades {...props} />;
}

function AssignedStudentGrades({ turmaId, academicYearId, studentId, matriculaId, subjects }: StudentGradesProps) {
  const read = usePortalDrawerNavigation()?.read;
  const [subject, setSubject] = useState(subjects[0]?.id ?? "");
  const [period, setPeriod] = useState<number | null>(null);
  const [periods, setPeriods] = useState<number[]>([]);
  const [periodError, setPeriodError] = useState<string | null>(null);
  const [periodReady, setPeriodReady] = useState(false);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ scope: string; row: Grade | null; components: string[]; maximum: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scope = JSON.stringify([turmaId, academicYearId, studentId, matriculaId, subject, period]);
  const selectedSubject = subjects.find(item => item.id === subject);
  useEffect(() => {
    const ctrl = new AbortController();
    setPeriodReady(false); setPeriodError(null); setPeriods([]); setPeriod(null);
    const params = new URLSearchParams({ turma_id: turmaId });
    if (academicYearId) params.set("ano_letivo_id", academicYearId);
    void (async () => {
      try {
        const response = await (read ? read(`/api/professor/periodos?${params}`, { signal: ctrl.signal, fresh: retry > 0 }) : fetch(`/api/professor/periodos?${params}`, { cache: "no-store", signal: ctrl.signal }));
        const body = await response.json();
        if (!response.ok || !body?.ok || !Array.isArray(body.items)) throw new Error(failureMessage(response.status, "Não foi possível consultar os períodos."));
        if (ctrl.signal.aborted) return;
        const items = body.items as GradePeriodRow[];
        const numbers = Array.from(new Set(items.map(item => Number(item.numero)).filter(n => [1, 2, 3].includes(n)))).sort((a,b) => a-b);
        setPeriods(numbers);
        const current = currentGradePeriod(items);
        setPeriod(current && numbers.includes(current) ? current : numbers[0] ?? null);
        setPeriodReady(true);
      } catch (cause) { if (!ctrl.signal.aborted) setPeriodError(cause instanceof Error ? cause.message : "Não foi possível consultar os períodos."); }
    })();
    return () => ctrl.abort();
  }, [turmaId, academicYearId, retry, read]);
  useEffect(() => {
    setResult(null); setError(null);
    if (!periodReady || period === null || !subject || !selectedSubject) return;
    const ctrl = new AbortController();
    const params = new URLSearchParams({ turmaId, disciplinaId: subject, detalhado: "1", trimestre: String(period) });
    if (academicYearId) params.set("ano_letivo_id", academicYearId);
    void (async () => {
      try {
        const response = await (read ? read(`/api/professor/pauta?${params}`, { signal: ctrl.signal, fresh: retry > 0 }) : fetch(`/api/professor/pauta?${params}`, { cache: "no-store", signal: ctrl.signal }));
        const body = await response.json();
        if (!response.ok || !Array.isArray(body)) throw new Error(failureMessage(response.status, "Não foi possível consultar as notas nesta disciplina."));
        if (ctrl.signal.aborted) return;
        const row = (body as Grade[]).find(item => item.aluno_id === studentId && item.matricula_id === matriculaId) ?? null;
        const max = Number(response.headers.get("x-klasse-grade-max"));
        const components = (response.headers.get("x-klasse-grade-components") ?? "").split(",").map(item => item.trim().toUpperCase()).filter(Boolean);
        setResult({ scope, row, components, maximum: Number.isFinite(max) && max > 0 ? max : null });
      } catch (cause) { if (!ctrl.signal.aborted) setError(cause instanceof Error ? cause.message : "Consulta indisponível."); }
    })();
    return () => ctrl.abort();
  }, [scope, turmaId, academicYearId, studentId, matriculaId, subject, period, periodReady, selectedSubject, retry, read]);
  const data = result?.scope === scope ? result : null;
  const average = useMemo(() => data?.row ? averageState(data.components, data.row) : null, [data]);
  const columns = useMemo(() => data?.row && average ? [
    { label: "MAC", value: data.row.mac, active: average.activeComponents.includes("MAC") },
    { label: "NPP", value: data.row.npp, active: average.activeComponents.includes("NPP") },
    { label: "NPT", value: data.row.npt, active: average.activeComponents.includes("NPT") || average.activeComponents.includes("PT") },
    { label: average.kind === "provisional" ? "Média trimestral (provisória)" : "Média trimestral", value: data.row.mt, active: true },
  ].filter(item => item.active) : [], [data, average]);
  return <div className="min-w-0 space-y-4">
    <p className="text-sm text-muted-foreground">Consulta individual · Apenas disciplinas atribuídas ao professor. Sem acesso ao dossier administrativo ou financeiro.</p>
    <label className="block text-sm font-medium">Disciplina<select aria-label="Disciplina" value={subject} onChange={event => setSubject(event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base">{subjects.map(item => <option key={item.id} value={item.id}>{item.nome ?? "Disciplina"}</option>)}</select></label>
    <label className="block text-sm font-medium">Trimestre<select aria-label="Trimestre" value={period ?? ""} disabled={!periodReady || periods.length === 0} onChange={event => setPeriod(Number(event.target.value))} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base"><option value="" disabled>Selecciona o período</option>{periods.map(item => <option key={item} value={item}>{item}.º trimestre</option>)}</select></label>
    {!subjects.length ? <p className="text-sm text-muted-foreground">Sem disciplinas atribuídas.</p> : periodError || error ? <div role="alert" className="space-y-2 rounded-xl border border-border p-3 text-sm"><p>{error ?? periodError}</p><button type="button" onClick={() => setRetry(n => n+1)} className="min-h-11 rounded-xl border border-border px-3 font-semibold text-primary">Tentar novamente</button></div>
    : periodReady && periods.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum trimestre configurado.</p>
    : !data ? <p role="status" className="text-sm text-muted-foreground">A carregar informação académica…</p>
    : !data.row ? <p className="rounded-xl border border-border p-3 text-sm text-muted-foreground">Sem registo para esta matrícula no período seleccionado.</p>
    : data.maximum === null ? <p className="text-sm text-muted-foreground">Esta disciplina não tem uma escala quantitativa disponível.</p>
    : <><dl className="grid grid-cols-2 gap-3">{columns.map(item => <div key={item.label} className="rounded-xl border border-border bg-card p-3"><dt className="text-xs text-muted-foreground">{item.label}</dt><dd className="mt-1 text-lg font-semibold tabular-nums text-primary">{typeof item.value === "number" && Number.isFinite(item.value) ? `${item.value} / ${data.maximum}` : "Sem valor"}</dd></div>)}</dl>{average && <p role="status" className="text-sm text-muted-foreground">{average.label}</p>}</>}
  </div>;
}

type DirectedGrade = {
  disciplina_id: string; disciplina_nome: string | null; nota_final: number | null;
  status: string | null; needs_config: boolean; has_missing: boolean;
};
type DirectedGradesResult = {
  ok: boolean; turmaId: string; matriculaId: string; periodoId: string | null;
  periodos: { id: string; numero: number }[]; items: DirectedGrade[];
};

function DirectedStudentGrades({ turmaId, academicYearId, matriculaId, directionSchool }: StudentGradesProps & { directionSchool: string }) {
  const [period, setPeriod] = useState("");
  const [retry, setRetry] = useState(0);
  const baseScope = JSON.stringify([directionSchool, academicYearId, turmaId, matriculaId]);
  const scope = JSON.stringify([baseScope, period, retry]);
  const [result, setResult] = useState<{ baseScope: string; scope: string; payload: DirectedGradesResult } | null>(null);
  const [errorScope, setErrorScope] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState("Não foi possível consultar as classificações.");
  useEffect(() => {
    const ctrl = new AbortController();
    const params = new URLSearchParams({ escola_id: directionSchool, scope: "direccao", view: "notas", matricula_id: matriculaId });
    if (academicYearId) params.set("ano_letivo_id", academicYearId);
    if (period) params.set("periodo_letivo_id", period);
    void (async () => {
      try {
        const response = await fetch(`/api/professor/turmas/${encodeURIComponent(turmaId)}/alunos?${params}`, { cache: "no-store", signal: ctrl.signal });
        const payload = await response.json() as DirectedGradesResult;
        if (!response.ok || !payload.ok || payload.turmaId !== turmaId || payload.matriculaId !== matriculaId ||
            !Array.isArray(payload.items) || !Array.isArray(payload.periodos)) throw new Error(failureMessage(response.status, "Não foi possível consultar as classificações."));
        if (!ctrl.signal.aborted) setResult({ baseScope, scope, payload });
      } catch (cause) {
        if (!ctrl.signal.aborted) { setErrorMessage(cause instanceof Error ? cause.message : "Não foi possível consultar as classificações."); setErrorScope(scope); }
      }
    })();
    return () => ctrl.abort();
  }, [baseScope, scope, directionSchool, academicYearId, turmaId, matriculaId, period]);
  const options = result?.baseScope === baseScope ? result.payload.periodos : [];
  const data = result?.scope === scope ? result.payload : null;
  return <div className="min-w-0 space-y-4">
    <h3 className="text-sm font-semibold text-foreground">Classificações por disciplina</h3>
    {options.length > 0 && <label className="block text-sm font-medium">Trimestre
      <select value={period || data?.periodoId || ""} onChange={event => setPeriod(event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base">
        <option value="" disabled>Seleccione o trimestre</option>
        {options.map(p => <option key={p.id} value={p.id}>{p.numero}.º trimestre</option>)}
      </select>
    </label>}
    {errorScope === scope ? <div role="alert" className="rounded-xl border border-border p-3 text-sm"><p>{errorMessage}</p><button type="button" onClick={() => setRetry(n => n + 1)} className="min-h-11 px-2 text-primary underline">Tentar novamente</button></div>
      : !data ? <p role="status" className="text-sm text-muted-foreground">A carregar classificações…</p>
      : !data.periodoId ? <p className="text-sm text-muted-foreground">{options.length === 0 ? "Nenhum trimestre configurado para esta turma." : "Seleccione um trimestre."}</p>
      : !data.items.length ? <p className="text-sm text-muted-foreground">Sem classificações no resumo calculado deste período.</p>
      : <><p className="text-xs text-muted-foreground">Último resumo académico calculado. A nota máxima (escala) e a data deste resumo não vêm nesta consulta, por isso a média pode não incluir lançamentos recentes.</p><ul className="divide-y divide-border rounded-xl border border-border bg-card px-3">
        {data.items.map(row => {
          const note = typeof row.nota_final === "number" && Number.isFinite(row.nota_final) ? row.nota_final : null;
          const label = directedGradeLabel(row);
          return <li key={row.disciplina_id} className="flex min-h-14 items-center justify-between gap-3 py-3">
            <span className="min-w-0 break-words text-sm font-medium">{row.disciplina_nome || "Disciplina"}</span>
            <span className="shrink-0 text-right">{note !== null && <span className="block font-semibold tabular-nums text-primary">{note}</span>}{label && <span className="block text-xs text-muted-foreground">{label}</span>}{note === null && !label && <span className="text-sm text-muted-foreground">Sem classificação neste resumo</span>}</span>
          </li>;
        })}
      </ul></>}
  </div>;
}
