"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import { useEffect, useMemo, useState } from "react";
import { BarChart3, Filter, Download } from "lucide-react";
import { formatTurmaNomeHumano, formatTurnoDisplay } from "@/utils/formatters";

type TurmaOption = { id: string; nome: string; codigo: string | null; turno: string | null };
type PeriodoOption = { id: string; numero: number | null; tipo: string | null };
type Coluna = { id: string; key: string; sigla: string; nome: string };
type Linha = {
  matricula_id: string;
  numero_processo: string | null;
  nome_aluno: string;
  notas: Record<string, number | null>;
  estatisticas: { media_geral: number | null; qtd_negativas: number; status: string };
};

type ApiData = {
  ok: boolean;
  escola?: { nome: string | null; logo_url: string | null; provincia_codigo: string | null; municipio_codigo: string | null };
  error?: string;
  filtros?: { turmas: TurmaOption[]; periodos: PeriodoOption[] };
  report?: { colunas: Coluna[]; linhas: Linha[] } | null;
};

export default function MapaAproveitamentoClient({escolaId,embedded=false}:{escolaId?:string;embedded?:boolean}={}) {
  const [turmaId, setTurmaId] = useState("");
  const [periodoId, setPeriodoId] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportingEstatistico, setExportingEstatistico] = useState(false);
  const [reportKey, setReportKey] = useState("");
  const [data, setData] = useState<ApiData | null>(null);

  useEffect(() => { void carregar(false); // filtros (turmas/períodos) visíveis à entrada
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const turmas = data?.filtros?.turmas ?? [];
  const periodos = data?.filtros?.periodos ?? [];
  const colunas = data?.report?.colunas ?? [];
  const linhas = data?.report?.linhas ?? [];

  const statusTone = useMemo(
    () => ({
      Reprovado: "bg-red-100 text-red-700",
      Recurso: "bg-amber-100 text-amber-700",
      Aprovado: "bg-emerald-100 text-emerald-700",
    }),
    []
  );

  async function carregar(incluirDados: boolean) {
    setReportKey("");
    setLoading(true);
    setError(null);

    const params = new URLSearchParams();
    if(escolaId)params.set("escola_id",escolaId);
    if (incluirDados && turmaId) params.set("turma_id", turmaId);
    if (incluirDados && periodoId) params.set("periodo_letivo_id", periodoId);

    try {
      const res = await fetch(`/api/secretaria/relatorios/mapa-aproveitamento?${params.toString()}`, {
        cache: "no-store",
      });
      const json = (await res.json()) as ApiData;
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Falha ao carregar mapa de aproveitamento.");
      }
      setData(json);
      setReportKey(incluirDados && json.report ? JSON.stringify([escolaId, turmaId, periodoId]) : "");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro inesperado.");
      if (!data) setData({ ok: false, filtros: { turmas: [], periodos: [] }, report: null });
    } finally {
      setLoading(false);
    }
  }

  const reportReady = !loading && !!data?.report && reportKey === JSON.stringify([escolaId, turmaId, periodoId]);

  async function exportarPdf() {
    if (!reportReady || exporting) return;
    setExporting(true);
    setError(null);
    try {
      const { pdf } = await import("@react-pdf/renderer");
      const { MapaAproveitamentoPdf } = await import("@/templates/pdf/MapaAproveitamento");
      const turma = turmas.find(t => t.id === turmaId);
      const periodo = periodos.find(p => p.id === periodoId);
      const blob = await pdf(
        <MapaAproveitamentoPdf natureza="oficial"
          escola={data?.escola?.nome}
          logoUrl={data?.escola?.logo_url}
          provinciaCodigo={data?.escola?.provincia_codigo}
          municipioCodigo={data?.escola?.municipio_codigo}
          turma={turma ? formatTurmaNomeHumano(turma) : null}
          periodo={periodo ? [periodo.numero, periodo.tipo].filter(Boolean).join(" - ") : "Todos"}
          colunas={colunas}
          linhas={linhas}
          emissao={new Date().toLocaleString("pt-PT")}
        />
      ).toBlob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "Mapa_Aproveitamento_" + turmaId + ".pdf";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError("Não foi possível gerar o PDF do mapa. Tente novamente.");
    } finally {
      setExporting(false);
    }
  }

  async function exportarEstatisticoPdf() {
    if (exportingEstatistico) return;
    setExportingEstatistico(true);
    setError(null);
    try {
      const params = new URLSearchParams({ estatistico: "1" });
      if (escolaId) params.set("escola_id", escolaId);
      if (periodoId) params.set("periodo_letivo_id", periodoId);
      const res = await fetch(`/api/secretaria/relatorios/mapa-aproveitamento?${params.toString()}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Falha ao carregar o mapa estatístico.");
      const { pdf } = await import("@react-pdf/renderer");
      const { MapaEstatisticoPdf } = await import("@/templates/pdf/MapaEstatistico");
      const periodo = (json.filtros?.periodos ?? periodos).find((p: PeriodoOption) => p.id === periodoId);
      const blob = await pdf(
        <MapaEstatisticoPdf natureza="oficial"
          escola={json.escola?.nome ?? data?.escola?.nome}
          logoUrl={json.escola?.logo_url ?? data?.escola?.logo_url}
          provinciaCodigo={json.escola?.provincia_codigo ?? data?.escola?.provincia_codigo}
          municipioCodigo={json.escola?.municipio_codigo ?? data?.escola?.municipio_codigo}
          periodo={periodo ? `${periodo.numero ? `${periodo.numero}.º` : ""} ${periodo.tipo ?? ""}`.trim() : "Todos os períodos"}
          anoLectivo={json.context?.anoLetivoLabel ?? null}
          linhas={json.estatistico?.linhas ?? []}
          emissao={new Date().toLocaleString("pt-PT")}
        />
      ).toBlob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "Mapa_Estatistico_Aproveitamento.pdf";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(e instanceof Error && e.message.startsWith("Não foi possível") ? e.message : "Não foi possível gerar o mapa estatístico. Tente novamente.");
    } finally {
      setExportingEstatistico(false);
    }
  }

  return (
    <div className={`${embedded?"":PORTAL_PAGE_INSET} space-y-4`}>
      <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
        <div className="mb-1 flex items-center gap-2 text-klasse-green dark:text-klasse-green-300">
          <BarChart3 className="h-5 w-5" />
          <h1 className="text-lg font-semibold">Mapa Estatístico de Aproveitamento</h1>
        </div>
        <p className="mb-4 text-sm text-muted-foreground">A escola toda no trimestre, por área, classe e turma: matriculados, avaliados, positivas, negativas, desistidos, anulados, transferidos, aproveitamento e rendimento.</p>
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-sm font-medium text-foreground">Período letivo</label>
            <select value={periodoId} onChange={(e) => setPeriodoId(e.target.value)} className="w-full rounded-xl border border-border px-3 py-2 text-sm focus:border-amber focus:ring-4 focus:ring-amber/20">
              <option value="">Todos</option>
              {periodos.map((periodo) => (
                <option key={periodo.id} value={periodo.id}>
                  {periodo.numero ? `${periodo.numero}º` : "Período"} {periodo.tipo ? `• ${periodo.tipo}` : ""}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end">
            <button type="button" disabled={exportingEstatistico} onClick={() => void exportarEstatisticoPdf()} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber px-4 py-2 text-sm font-medium text-white hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-60"><Download className="h-4 w-4" />{exportingEstatistico ? "A gerar mapa estatístico..." : "Descarregar mapa estatístico (PDF)"}</button>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
        <div className="mb-4 flex items-center gap-2 text-klasse-green dark:text-klasse-green-300">
          <BarChart3 className="h-5 w-5" />
          <h1 className="text-lg font-semibold">Mapa de Aproveitamento da Turma</h1>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-sm font-medium text-foreground">Turma</label>
            <select
              value={turmaId}
              onFocus={() => {
                if (!data) void carregar(false);
              }}
              onChange={(e) => setTurmaId(e.target.value)}
              className="w-full rounded-xl border border-border px-3 py-2 text-sm focus:border-amber focus:ring-4 focus:ring-amber/20"
            >
              <option value="">Selecione a turma</option>
              {turmas.map((turma) => (
                <option key={turma.id} value={turma.id}>
                  {formatTurmaNomeHumano(turma)}
                  {turma.turno ? ` - ${formatTurnoDisplay(turma.turno)}` : ""}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-foreground">Período letivo</label>
            <select
              value={periodoId}
              onFocus={() => {
                if (!data) void carregar(false);
              }}
              onChange={(e) => setPeriodoId(e.target.value)}
              className="w-full rounded-xl border border-border px-3 py-2 text-sm focus:border-amber focus:ring-4 focus:ring-amber/20"
            >
              <option value="">Todos</option>
              {periodos.map((periodo) => (
                <option key={periodo.id} value={periodo.id}>
                  {periodo.numero ? `${periodo.numero}º` : "Período"} {periodo.tipo ? `• ${periodo.tipo}` : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end">
            <button
              type="button"
              disabled={!turmaId || loading}
              onClick={() => void carregar(true)}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber px-4 py-2 text-sm font-medium text-white hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Filter className="h-4 w-4" />
              {loading ? "A carregar..." : "Gerar mapa"}
            </button>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!reportReady || exporting} onClick={() => void exportarPdf()} className="inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2 text-sm font-medium disabled:opacity-50"><Download className="h-4 w-4" />{exporting ? "A gerar PDF..." : "Descarregar PDF da turma"}</button>
      </div>

      {error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
        <table className="min-w-full text-sm">
          <thead className="bg-klasse-green text-white">
            <tr>
              <th className="px-3 py-2 text-left">Aluno</th>
              <th className="px-3 py-2 text-left">Processo</th>
              {colunas.map((coluna) => (
                <th key={coluna.key} className="px-3 py-2 text-center" title={coluna.nome}>
                  {coluna.sigla}
                </th>
              ))}
              <th className="px-3 py-2 text-center">Média</th>
              <th className="px-3 py-2 text-center">Negativas</th>
              <th className="px-3 py-2 text-center">Status</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((linha) => (
              <tr key={linha.matricula_id} className="border-t border-border">
                <td className="px-3 py-2 text-foreground">{linha.nome_aluno}</td>
                <td className="px-3 py-2 text-muted-foreground">{linha.numero_processo || "—"}</td>
                {colunas.map((coluna) => (
                  <td key={`${linha.matricula_id}-${coluna.key}`} className="px-3 py-2 text-center text-foreground">
                    {typeof linha.notas?.[coluna.key] === "number" ? Number(linha.notas[coluna.key]).toFixed(1) : "—"}
                  </td>
                ))}
                <td className="px-3 py-2 text-center font-medium text-foreground">
                  {typeof linha.estatisticas.media_geral === "number" ? linha.estatisticas.media_geral.toFixed(1) : "—"}
                </td>
                <td className="px-3 py-2 text-center text-foreground">{linha.estatisticas.qtd_negativas}</td>
                <td className="px-3 py-2 text-center">
                  <span
                    className={`inline-flex rounded-full px-2 py-1 text-xs font-medium ${
                      statusTone[linha.estatisticas.status as keyof typeof statusTone] || "bg-muted text-foreground"
                    }`}
                  >
                    {linha.estatisticas.status}
                  </span>
                </td>
              </tr>
            ))}
            {linhas.length === 0 ? (
              <tr>
                <td colSpan={6 + colunas.length} className="px-3 py-8 text-center text-muted-foreground">
                  Selecione a turma e clique em "Gerar mapa" para visualizar o relatório.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
