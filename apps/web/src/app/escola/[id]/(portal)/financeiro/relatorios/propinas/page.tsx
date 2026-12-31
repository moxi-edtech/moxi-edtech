"use client";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import { useEffect, useState, useMemo } from "react";
import { useParams } from "next/navigation";

type Mensal = {
  anoLetivo: number;
  ano: number;
  mes: number;
  labelMes: string;
  competenciaMes: string;
  qtdMensalidades: number;
  qtdEmAtraso: number;
  qtdPagasAdiantadas: number;
  qtdParciais: number;
  totalPrevisto: number;
  totalPago: number;
  totalPagoAdiantado: number;
  totalParcialEmAberto: number;
  totalEmAtraso: number;
  inadimplenciaPct: number;
};

type PorTurma = {
  turmaId: string;
  turmaNome: string;
  classe: string | null;
  turno: string | null;
  anoLetivo: number;
  qtdMensalidades: number;
  qtdEmAtraso: number;
  qtdPagasAdiantadas: number;
  qtdParciais: number;
  totalPrevisto: number;
  totalPago: number;
  totalPagoAdiantado: number;
  totalParcialEmAberto: number;
  totalEmAtraso: number;
  inadimplenciaPct: number;
};

type SessionItem = {
  id: string;
  nome?: string | null;
  status?: string | null;
  ano_letivo?: number | string | null;
  data_inicio?: string | null;
  data_fim?: string | null;
};

export default function Page() {
  const params = useParams();
  const escolaId = params?.id as string;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mensal, setMensal] = useState<Mensal[]>([]);
  const [porTurma, setPorTurma] = useState<PorTurma[]>([]);

  // --- Alinhamento com Sessão Acadêmica ---
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [selectedSession, setSelectedSession] = useState<string>("");

  const sessionSelecionada = useMemo(() => sessions.find((s) => s.id === selectedSession), [sessions, selectedSession]);

  const extrairAnoLetivo = (valor?: string | number | null) => {
    if (valor === null || valor === undefined) return null;
    if (typeof valor === "number" && Number.isFinite(valor)) return valor;
    const texto = String(valor);
    const match = texto.match(/(19|20)\d{2}/);
    return match ? Number(match[0]) : null;
  };

  const anoLetivoAtivo = useMemo(() => {
    const candidatos = [
      sessionSelecionada?.ano_letivo,
      sessionSelecionada?.nome,
      sessionSelecionada?.data_inicio,
      sessionSelecionada?.data_fim,
    ];

    for (const candidato of candidatos) {
      const ano = extrairAnoLetivo(candidato);
      if (ano) return ano;
    }
    return new Date().getFullYear();
  }, [sessionSelecionada]);

  useEffect(() => {
    if (!escolaId) return;
    async function fetchSessions() {
      try {
        const res = await fetch(`/api/secretaria/school-sessions?escolaId=${escolaId}`, { cache: 'no-store' });
        const json = await res.json();
        if (json.ok) {
          const sessionItems = Array.isArray(json.data)
            ? (json.data as SessionItem[])
            : Array.isArray(json.items)
              ? (json.items as SessionItem[])
              : [];
          setSessions(sessionItems);
          const activeSession = sessionItems.find((s) => s.status === "ativa");
          if (activeSession) setSelectedSession(activeSession.id);
          else if (sessionItems.length > 0) setSelectedSession(sessionItems[0].id);
        }
      } catch (error) {
        console.error("Failed to fetch sessions", error);
      }
    }
    fetchSessions();
  }, [escolaId]);
  // --- Fim do alinhamento ---

  useEffect(() => {
    if (!selectedSession || !escolaId) return;

    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/financeiro/relatorios/propinas?ano=${encodeURIComponent(anoLetivoAtivo)}&escolaId=${escolaId}`, { cache: 'no-store' });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          throw new Error(j?.error || `Erro ${res.status}`);
        }
        const j = await res.json();
        if (!cancelled) {
          setMensal(j.mensal || []);
          setPorTurma(j.porTurma || []);
        }
      } catch (e: unknown) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Erro ao carregar');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; }
  }, [selectedSession, anoLetivoAtivo, escolaId]);

  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
      <div className="flex items-end justify-between gap-4">
      <DashboardHeader title="Propinas" contextualFinancialNavigation breadcrumbs={[
        { label: "Relatórios", href: `/escola/${escolaId}/financeiro/relatorios` },
        { label: "Propinas" },
      ]} />
        <div className="flex items-center gap-2 text-sm">
          <label className="text-muted-foreground">Ano lectivo</label>
          <select
              value={selectedSession}
              onChange={(e) => setSelectedSession(e.target.value)}
              className="w-48 border rounded px-2 py-1 bg-card"
            >
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nome}
                </option>
              ))}
            </select>
        </div>
      </div>

      {loading && (
        <div className="p-4 bg-card rounded-xl shadow-sm border border-border text-muted-foreground">A carregar…</div>
      )}
      {error && (
        <div className="rounded-xl border border-border bg-card p-4 text-sm text-destructive">{error}</div>
      )}

      {!loading && !error && (
        <>
          <div className="bg-card rounded-xl shadow-sm border border-border p-4 overflow-x-auto">
            <h2 className="text-base font-semibold mb-3">Por mês</h2>
            <table className="min-w-full text-sm align-middle">
              <thead>
                <tr className="text-left text-muted-foreground border-b">
                  <th className="py-2 pr-4">Mês</th>
                  <th className="py-2 pr-4 text-right">Previsto</th>
                  <th className="py-2 pr-4 text-right">Pago</th>
                  <th className="py-2 pr-4 text-right">Adiantado</th>
                  <th className="py-2 pr-4 text-right">Parciais</th>
                  <th className="py-2 pr-4 text-right">Falta pagar</th>
                  <th className="py-2 pr-4 text-right">Em atraso</th>
                  <th className="py-2 pr-4 text-right">Em atraso (%)</th>
                </tr>
              </thead>
              <tbody>
                {mensal.map((m) => (
                  <tr key={`${m.ano}-${m.mes}`} className="border-b last:border-b-0">
                    <td className="py-2 pr-4">{m.labelMes}</td>
                    <td className="py-2 pr-4 text-right">{m.totalPrevisto.toLocaleString("pt-AO")}</td>
                    <td className="py-2 pr-4 text-right">{m.totalPago.toLocaleString("pt-AO")}</td>
                    <td className="py-2 pr-4 text-right">{m.totalPagoAdiantado.toLocaleString("pt-AO")}</td>
                    <td className="py-2 pr-4 text-right">{m.qtdParciais}</td>
                    <td className="py-2 pr-4 text-right">{m.totalParcialEmAberto.toLocaleString("pt-AO")}</td>
                    <td className="py-2 pr-4 text-right">{m.totalEmAtraso.toLocaleString("pt-AO")}</td>
                    <td className="py-2 pr-4 text-right">{m.inadimplenciaPct.toFixed(1)}%</td>
                  </tr>
                ))}
                {mensal.length === 0 && (
                  <tr><td className="py-4 text-muted-foreground" colSpan={8}>Sem dados para este ano lectivo.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="bg-card rounded-xl shadow-sm border border-border p-4 overflow-x-auto">
            <h2 className="text-base font-semibold mb-3">Por turma</h2>
            <table className="min-w-full text-sm align-middle">
              <thead>
                <tr className="text-left text-muted-foreground border-b">
                  <th className="py-2 pr-4">Turma</th>
                  <th className="py-2 pr-4">Classe</th>
                  <th className="py-2 pr-4">Turno</th>
                  <th className="py-2 pr-4 text-right">Propinas</th>
                  <th className="py-2 pr-4 text-right">Em atraso</th>
                  <th className="py-2 pr-4 text-right">Adiantadas</th>
                  <th className="py-2 pr-4 text-right">Parciais</th>
                  <th className="py-2 pr-4 text-right">Valor em atraso</th>
                  <th className="py-2 pr-4 text-right">Falta pagar</th>
                  <th className="py-2 pr-4 text-right">Em atraso (%)</th>
                </tr>
              </thead>
              <tbody>
                {porTurma.map((t) => (
                  <tr key={t.turmaId} className="border-b last:border-b-0">
                    <td className="py-2 pr-4 whitespace-nowrap">{t.turmaNome}</td>
                    <td className="py-2 pr-4">{t.classe || '—'}</td>
                    <td className="py-2 pr-4">{t.turno || '—'}</td>
                    <td className="py-2 pr-4 text-right">{t.qtdMensalidades}</td>
                    <td className="py-2 pr-4 text-right">{t.qtdEmAtraso}</td>
                    <td className="py-2 pr-4 text-right">{t.qtdPagasAdiantadas}</td>
                    <td className="py-2 pr-4 text-right">{t.qtdParciais}</td>
                    <td className="py-2 pr-4 text-right">{t.totalEmAtraso.toLocaleString("pt-AO")}</td>
                    <td className="py-2 pr-4 text-right">{t.totalParcialEmAberto.toLocaleString("pt-AO")}</td>
                    <td className="py-2 pr-4 text-right">{t.inadimplenciaPct.toFixed(1)}%</td>
                  </tr>
                ))}
                {porTurma.length === 0 && (
                  <tr><td className="py-4 text-muted-foreground" colSpan={10}>Sem dados para este ano lectivo.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
