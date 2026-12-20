"use client";
import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { PortalDrawerPushButton, usePortalDrawerNavigation } from "@/components/portal/ui/PortalDrawerNavigator";
import { ProfessorStudentGrades } from "@/components/professor/ProfessorStudentGrades";

type Student = { matricula_id: string; id: string | null; nome: string | null };
type Attendance = { periodoId: string | null; periodos: { id: string; numero: number | null }[]; resumo: { matricula_id: string; registos: number; presencas: number; faltas: number; atrasos: number; percentual: number | null; abaixo_minimo: boolean | null }[] };
type Result = { ok: boolean; turmaId?: string; items?: Student[]; assiduidade?: Attendance };
export function ProfessorTurmaRoster({ turmaId, academicYearId = "", subjects = [], directionSchool, attendance = false }: { turmaId: string; academicYearId?: string; subjects?: { id: string; nome: string | null }[]; directionSchool?: string; attendance?: boolean }) {
  const navigation = usePortalDrawerNavigation();
  const read = directionSchool ? undefined : navigation?.read;
  const [periodId, setPeriodId] = useState("");
  const scope = JSON.stringify([turmaId, academicYearId, directionSchool, attendance, periodId]);
  const [result, setResult] = useState<{ scope: string; items: Student[]; attendance?: Attendance } | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setResult(null);
    setError(false);
    void (async () => {
      try {
        const params = new URLSearchParams();
        if (academicYearId) params.set("ano_letivo_id", academicYearId);
        if (directionSchool) { params.set("scope", "direccao"); params.set("escola_id", directionSchool); }
        if (attendance) { params.set("view", "assiduidade"); if (periodId) params.set("periodo_letivo_id", periodId); }
        const response = await (read ? read(`/api/professor/turmas/${encodeURIComponent(turmaId)}/alunos${params.size ? "?" + params.toString() : ""}`, { signal: ctrl.signal, fresh: retry > 0 }) : fetch(`/api/professor/turmas/${encodeURIComponent(turmaId)}/alunos${params.size ? "?" + params.toString() : ""}`, { cache: "no-store", signal: ctrl.signal }));
        const payload = await response.json() as Result;
        if (!response.ok || !payload.ok || payload.turmaId !== turmaId || !Array.isArray(payload.items) || (attendance && !payload.assiduidade)) throw new Error("Turma indisponível");
        if (!ctrl.signal.aborted) setResult({ scope, items: payload.items, attendance: payload.assiduidade });
      } catch {
        if (!ctrl.signal.aborted) setError(true);
      }
    })();
    return () => ctrl.abort();
  }, [turmaId, academicYearId, directionSchool, attendance, periodId, scope, retry, read]);
  const items = result?.scope === scope ? result.items : null;
  const summary = result?.scope === scope ? result.attendance : undefined;
  const byMatricula = new Map(summary?.resumo.map(row => [row.matricula_id, row]) ?? []);
  return <section className="space-y-3" aria-label={attendance ? "Assiduidade" : "Alunos da turma"}>
    <h3 className="text-sm font-semibold text-foreground">{attendance ? "Assiduidade" : "Alunos da turma"}</h3>
    {summary && <label className="block text-sm font-medium">Trimestre
      <select value={summary.periodoId ?? ""} onChange={event => setPeriodId(event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm">
        <option value="" disabled>Seleccione o trimestre</option>
        {summary.periodos.map(p => <option key={p.id} value={p.id}>{p.numero}.º trimestre</option>)}
      </select>
    </label>}
    {summary && !summary.periodoId && <p className="text-sm text-muted-foreground">Seleccione um trimestre para consultar os registos.</p>}
    {error ? <div role="alert" className="rounded-xl border border-border p-3 text-sm"><p>Não foi possível consultar os alunos.</p><button type="button" onClick={() => setRetry(n => n + 1)} className="min-h-11 text-primary underline">Tentar novamente</button></div>
      : !items ? <p role="status" className="text-sm text-muted-foreground">A carregar alunos…</p>
      : attendance && !summary?.periodoId ? null
      : items.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum aluno encontrado.</p>
      : <><ul className="divide-y divide-border rounded-xl border border-border px-3">{items.map(item => <li key={item.matricula_id} className="break-words py-1 text-sm">{navigation && item.id && (!directionSchool || !attendance) ? <PortalDrawerPushButton frame={{ id: `${scope}:student:${item.matricula_id}`, title: item.nome || "Aluno", description: directionSchool ? "Classificações por disciplina" : "Consulta individual do aluno nesta turma.", content: <ProfessorStudentGrades turmaId={turmaId} academicYearId={academicYearId} studentId={item.id} matriculaId={item.matricula_id} subjects={subjects} directionSchool={directionSchool} /> }} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-2 text-left font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"><span className="min-w-0 break-words">{item.nome || "Nome indisponível"}</span><ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" /></PortalDrawerPushButton> : <div className="py-2"><span className="font-medium">{item.nome || "Nome indisponível"}</span>
      {attendance && (() => { const row = byMatricula.get(item.matricula_id); return row && row.registos > 0 ?
        <div className="mt-1 space-y-1 text-xs text-muted-foreground"><p>{row.presencas} presenças · {row.faltas} faltas · {row.atrasos} atrasos</p><p>{row.percentual ?? "—"}% de presença{row.abaixo_minimo && <span className="ml-2 font-semibold text-red-600">Abaixo do mínimo</span>}</p></div>
        : <p className="mt-1 text-xs text-muted-foreground">Sem registos de frequência</p>; })()}</div>}</li>)}</ul>{items.length >= 200 && <p className="text-xs text-muted-foreground">A lista pode estar limitada.</p>}</>}
  </section>;
}
