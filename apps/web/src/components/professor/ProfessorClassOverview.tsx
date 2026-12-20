"use client";

import { useEffect, useState } from "react";
import { PortalStatCard } from "@/components/portal/ui/PortalStatCard";
import { UsersRound, ClipboardCheck, BookOpen } from "lucide-react";
import { failureMessage } from "@/lib/academico/experience-presentation";

type Discipline = {
  disciplina_id: string; nome: string; elegiveis: number; classificados: number;
  media: number | null; alunos_notas_pendentes: number; notas_pendentes: number;
  sem_resumo: number; sem_avaliacao: number; por_configurar: number;
  em_apuramento: number; sem_classificacao_aplicavel: number;
};
type Summary = { alunos: number; alunos_com_notas_pendentes: number; disciplinas_com_notas_pendentes: number; disciplinas: Discipline[] };
type Payload = { ok: boolean; turmaId: string; periodoId: string | null; periodos: { id: string; numero: number }[]; resumo: Summary | null; escala?: number | null };
const fmt = new Intl.NumberFormat("pt-AO", { maximumFractionDigits: 2 });

export function ProfessorClassOverview({ turmaId, academicYearId, directionSchool }: {
  turmaId: string; academicYearId: string; directionSchool: string;
}) {
  const [period, setPeriod] = useState("");
  const [retry, setRetry] = useState(0);
  const [filter, setFilter] = useState<"all" | "pending">("all");
  const base = JSON.stringify([directionSchool, academicYearId, turmaId]);
  const scope = JSON.stringify([base, period, retry]);
  const [result, setResult] = useState<{ base: string; scope: string; data: Payload } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState("Não foi possível carregar o resumo académico.");
  useEffect(() => {
    const ctrl = new AbortController();
    const params = new URLSearchParams({ escola_id: directionSchool, ano_letivo_id: academicYearId, scope: "direccao", view: "aproveitamento" });
    if (period) params.set("periodo_letivo_id", period);
    void (async () => {
      try {
        const response = await fetch(`/api/professor/turmas/${encodeURIComponent(turmaId)}/alunos?${params}`, { cache: "no-store", signal: ctrl.signal });
        const data = await response.json() as Payload;
        if (!response.ok || !data.ok || data.turmaId !== turmaId || !Array.isArray(data.periodos) ||
          (data.periodoId !== null && (!data.resumo || !Array.isArray(data.resumo.disciplinas)))) throw new Error(failureMessage(response.status, "Não foi possível carregar o resumo académico."));
        if (!ctrl.signal.aborted) setResult({ base, scope, data });
      } catch (cause) {
        if (!ctrl.signal.aborted) { setErrorMessage(cause instanceof Error ? cause.message : "Não foi possível carregar o resumo académico."); setError(scope); }
      }
    })();
    return () => ctrl.abort();
  }, [base, scope, turmaId, academicYearId, directionSchool, period]);

  const options = result?.base === base ? result.data.periodos : [];
  const data = result?.scope === scope ? result.data : null;
  const summary = data?.resumo;
  const disciplines = summary?.disciplinas.filter(row => filter === "all" || row.notas_pendentes > 0 || row.por_configurar > 0 || row.sem_resumo > 0 || row.sem_avaliacao > 0 || row.em_apuramento > 0) ?? [];
  return <section className="min-w-0 space-y-4" aria-label="Aproveitamento e pendências">
    {options.length > 0 && <label className="block text-sm font-medium">Trimestre
      <select value={period || data?.periodoId || ""} onChange={event => setPeriod(event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base">
        <option value="" disabled>Seleccione o trimestre</option>
        {options.map(item => <option key={item.id} value={item.id}>{item.numero}.º trimestre</option>)}
      </select>
    </label>}
    {error === scope ? <div role="alert" className="rounded-xl border border-border bg-card p-4 text-sm">
      <p>{errorMessage}</p>
      <button type="button" onClick={() => setRetry(n => n + 1)} className="min-h-11 px-2 font-semibold text-primary underline">Tentar novamente</button>
    </div> : !data ? <p role="status" className="text-sm text-muted-foreground">A carregar aproveitamento…</p>
      : !summary ? <p className="text-sm text-muted-foreground">{options.length === 0 ? "Nenhum trimestre configurado para esta turma. Isto não significa que esteja tudo lançado." : "Seleccione o trimestre para ver o aproveitamento."}</p>
      : <>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <PortalStatCard label="Alunos matriculados" value={summary.alunos} icon={<UsersRound className="h-4 w-4" />} />
          <PortalStatCard label="Alunos com notas em falta no resumo" value={summary.alunos_com_notas_pendentes} icon={<ClipboardCheck className="h-4 w-4" />} />
          <PortalStatCard label="Disciplinas com notas em falta" value={summary.disciplinas_com_notas_pendentes} icon={<BookOpen className="h-4 w-4" />} />
        </div>
        <p className="text-xs text-muted-foreground">Último resumo académico calculado. A data deste resumo não vem nesta consulta, por isso pode não incluir lançamentos recentes. A média considera apenas classificações completas; ausência de registo não equivale a zero.{data.escala ? "" : " A nota máxima (escala) também não veio neste resumo."}</p>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1" role="group" aria-label="Filtrar disciplinas">
          {([["all", "Todas"], ["pending", "Por acompanhar"]] as const).map(([id, label]) =>
            <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)} className={`min-h-11 rounded-xl px-2 text-sm font-semibold ${filter === id ? "bg-card text-primary shadow-sm" : "text-muted-foreground"}`}>{label}</button>)}
        </div>
        {disciplines.length === 0 ? <p className="text-sm text-muted-foreground">{filter === "pending" ? "Nenhuma pendência identificada neste resumo. Como a data do resumo não é conhecida, lançamentos recentes podem ainda não estar reflectidos." : "Nenhuma disciplina encontrada neste resumo."}</p>
          : <ul className="space-y-3">{disciplines.map(row => <li key={row.disciplina_id} className="rounded-xl border border-border bg-card p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0"><h3 className="break-words text-sm font-semibold">{row.nome}</h3><p className="mt-1 text-xs text-muted-foreground">{row.classificados} classificados de {row.elegiveis} elegíveis</p></div>
              <div className="shrink-0 text-right"><p className="text-xs text-muted-foreground">Média</p><p className="font-semibold tabular-nums text-primary">{row.media === null ? "Sem média completa" : data.escala ? `${fmt.format(row.media)} / ${data.escala}` : fmt.format(row.media)}</p>{row.media !== null && !data.escala && <p className="text-xs text-muted-foreground">escala não indicada</p>}</div>
            </div>
            <div className="mt-2 space-y-1 text-sm">
              {row.notas_pendentes > 0 && <p className="font-medium text-destructive">{row.notas_pendentes} notas em falta · {row.alunos_notas_pendentes} alunos</p>}
              {row.por_configurar > 0 && <p>{row.por_configurar} por configurar</p>}
              {row.sem_resumo > 0 && <p className="text-muted-foreground">{row.sem_resumo} sem resumo do trimestre</p>}
              {row.sem_avaliacao > 0 && <p className="text-muted-foreground">{row.sem_avaliacao} sem avaliação no resumo</p>}
              {row.em_apuramento > 0 && <p className="text-muted-foreground">{row.em_apuramento} em apuramento</p>}
              {row.sem_classificacao_aplicavel > 0 && <p className="text-muted-foreground">{row.sem_classificacao_aplicavel} sem classificação aplicável</p>}
              {row.elegiveis === 0 && <p className="text-muted-foreground">Sem alunos elegíveis</p>}
            </div>
          </li>)}</ul>}
      </>}
  </section>;
}
