"use client";

import { Fragment, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Loader2,
  Filter,
  MessageCircle,
  Search,
  BarChart3,
  Zap,
  Phone,
  MessageSquare,
  Clock3,
} from "lucide-react";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { FinanceSmsButton } from "@/components/klasse-connect/FinanceSmsButton";
import { formatTurmaDisplayName } from "@/utils/formatters";

// --- Tipos vindos da API (view vw_radar_inadimplencia) ---
type RadarRowFromApi = {
  mensalidade_id: string | null;
  aluno_id: string;
  smsTarget?: { school: string; matricula: string } | null;
  nome_aluno: string;
  numero_matricula?: string | null;
  responsavel: string | null;
  telefone: string | null;
  nome_turma: string | null;
  valor_previsto: number | null;
  valor_pago_total: number | null;
  valor_em_atraso: number | null;
  data_vencimento: string | null;
  dias_em_atraso: number | null;
  status_risco: "critico" | "atencao" | "recente";
  status_mensalidade: string;
  mensalidades?: Array<{
    mensalidade_id: string | null;
    data_vencimento: string | null;
    dias_em_atraso: number | null;
    valor_em_atraso: number | null;
    valor_previsto: number | null;
    status_mensalidade: string;
  }>;
  case_status?: "novo" | "em_contato" | "promessa" | "escalado" | "resolvido";
  case_owner_user_id?: string | null;
  score_prioridade?: number;
};

// --- Tipos usados no componente ---
export type RadarEntry = {
  id: string;
  aluno_id: string;
  smsTarget?: { school: string; matricula: string } | null;
  mensalidade_id?: string | null;
  nome_aluno: string;
  numero_matricula: string | null;
  responsavel: string;
  telefone: string;
  turma: string;
  dias_atraso: number;
  valor_divida: number;
  status: "critico" | "atencao" | "recente";
  ultimo_contato: string | null;
  ultimo_contato_data?: Date;
  mensalidades: Array<{
    mensalidade_id: string | null;
    data_vencimento: string | null;
    dias_em_atraso: number | null;
    valor_em_atraso: number | null;
    valor_previsto: number | null;
    status_mensalidade: string;
  }>;
  case_status: "novo" | "em_contato" | "promessa" | "escalado" | "resolvido";
  case_owner_user_id?: string | null;
  score_prioridade: number;
};

type Relatorio = {
  totalEnviadas: number;
  totalRespondidas: number;
  totalPagos: number;
  taxaResposta: number;
  taxaConversao: number;
  valorRecuperado: number;
  historico: Array<{
    data: string;
    enviadas: number;
    respondidas: number;
    pagos: number;
  }>;
};

type RadarInadimplenciaActiveProps = {
  onSelectionChange?: (entries: RadarEntry[]) => void;
  disableActions?: boolean;
  schoolId?: string;
};

type CaseEvent = {
  id: string;
  event_type: "status_change" | "contato" | "promessa" | "nota";
  payload: Record<string, any> | null;
  created_by: string | null;
  created_at: string;
};

function humanizeCaseStatus(value?: string | null) {
  if (!value) return "Não definido";
  const map: Record<string, string> = {
    novo: "Novo",
    em_contato: "Em contato",
    promessa: "Promessa",
    escalado: "Escalado",
    resolvido: "Resolvido",
  };
  return map[value] ?? value;
}

function humanizeEventTitle(eventType: CaseEvent["event_type"]) {
  const map: Record<CaseEvent["event_type"], string> = {
    status_change: "Mudança de status",
    contato: "Contato registrado",
    promessa: "Promessa registrada",
    nota: "Nota operacional",
  };
  return map[eventType] ?? eventType;
}

function humanizeEventBody(ev: CaseEvent) {
  const payload = ev.payload ?? {};
  if (ev.event_type === "status_change") {
    return `Status definido para ${humanizeCaseStatus(payload.status_operacional)}.`;
  }
  if (ev.event_type === "contato") {
    const nota = payload.nota ? ` Observação: ${String(payload.nota)}.` : "";
    return `Contato marcado no caso.${nota}`;
  }
  if (ev.event_type === "promessa") {
    const valor = payload.valor ? ` Valor prometido: ${String(payload.valor)}.` : "";
    const data = payload.data ? ` Data acordada: ${String(payload.data)}.` : "";
    return `Promessa registrada.${valor}${data}`;
  }
  if (ev.event_type === "nota") {
    return payload.nota ? String(payload.nota) : "Nota sem texto.";
  }
  return "Evento operacional registrado.";
}

export default function RadarInadimplenciaActive({
  onSelectionChange,
  disableActions = false,
  schoolId,
}: RadarInadimplenciaActiveProps) {
  const searchParams = useSearchParams();
  const academicYearId = searchParams?.get("ano_letivo_id");
  const [resolvedYear, setResolvedYear] = useState<string | null>(null);
  const [reportAvailable, setReportAvailable] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);

  const { success, error } = useToast();
  const [dados, setDados] = useState<RadarEntry[]>([]);
  const [loading, setLoading] = useState(true);
  // null = não foi possível ler. Nunca confundir com zero.
  const [resumo, setResumo] = useState<{ inadimplencia: number; alunos_inadimplentes: number; alunos_em_dia: number } | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [filtroTexto, setFiltroTexto] = useState("");
  const [rascunhos, setRascunhos] = useState<Array<{ item: RadarEntry; mensagem: string }>>([]);
  const [mostrarRelatorio, setMostrarRelatorio] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [timelineFor, setTimelineFor] = useState<RadarEntry | null>(null);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [timelineEvents, setTimelineEvents] = useState<CaseEvent[]>([]);
  const [filtroStatusOperacional, setFiltroStatusOperacional] = useState<"todos" | RadarEntry["case_status"]>("todos");
  const [filtroRisco, setFiltroRisco] = useState<"todos" | RadarEntry["status"]>("todos");
  const [filtroFaixaValor, setFiltroFaixaValor] = useState<"todos" | "baixo" | "medio" | "alto">("todos");
  const [relatorio, setRelatorio] = useState<Relatorio>({
    totalEnviadas: 0,
    totalRespondidas: 0,
    totalPagos: 0,
    taxaResposta: 0,
    taxaConversao: 0,
    valorRecuperado: 0,
    historico: [],
  });

  // Carregar dados reais da API
  useEffect(() => {
    setRascunhos([]);
    setResolvedYear(null);
    setResumo(null);
    setFalhou(false);
    setReportAvailable(false);
    setSelectedIds(new Set());
    const fetchDados = async () => {
      try {
        setLoading(true);
        const params = new URLSearchParams();
        if (academicYearId) params.set("ano_letivo_id", academicYearId);
        if (schoolId) params.set("escola_id", schoolId);
        const contextQuery = params.size ? `?${params}` : "";
        const [radarRes, dashRes, cobrancasRes] = await Promise.all([
          fetch(`/api/financeiro/radar${contextQuery}`, { cache: "no-store" }),
          fetch(`/api/financeiro/dashboard/resumo${contextQuery}`, { cache: "no-store" }),
          fetch(`/api/financeiro/cobrancas/resumo${contextQuery}`, { cache: "no-store" }),
        ]);

        if (!radarRes.ok) {
          console.error(
            "Erro HTTP ao buscar radar:",
            radarRes.status,
            radarRes.statusText
          );
          setDados([]);
          setFalhou(true);
        } else {
          const json = await radarRes.json();
          setResolvedYear(json?.context?.mode === "CURRENT" ? json.context.anoLetivoId : null);
          const rows: RadarRowFromApi[] = json.items ?? json.data ?? [];
          const mapped: RadarEntry[] = rows.map((row) => ({
            id: row.aluno_id,
            aluno_id: row.aluno_id,
            smsTarget: row.smsTarget,
            mensalidade_id: row.mensalidade_id ?? null,
            nome_aluno: row.nome_aluno,
            numero_matricula: row.numero_matricula ?? null,
            responsavel: row.responsavel ?? "—",
            telefone: row.telefone ?? "",
            turma: row.nome_turma ? formatTurmaDisplayName({ turma_nome: row.nome_turma }) : "—",
            dias_atraso: row.dias_em_atraso ?? 0,
            valor_divida: Number(
              row.valor_em_atraso ?? row.valor_previsto ?? 0
            ),
            status: row.status_risco,
            ultimo_contato: null,
            ultimo_contato_data: undefined,
            mensalidades: row.mensalidades ?? [],
            case_status: row.case_status ?? "novo",
            case_owner_user_id: row.case_owner_user_id ?? null,
            score_prioridade: Number(row.score_prioridade ?? 0),
          }));
          setDados(mapped);
        }

        const dash = dashRes.ok ? await dashRes.json().catch(() => null) : null;
        setResumo(dash?.ok ? dash.data : null);

        if (cobrancasRes?.ok) {
          const cobrancasJson = await cobrancasRes.json();
          if (cobrancasJson?.ok && cobrancasJson?.resumo) {
            setReportAvailable(true);
            setRelatorio({
              totalEnviadas: cobrancasJson.resumo.totalEnviadas ?? 0,
              totalRespondidas: cobrancasJson.resumo.totalRespondidas ?? 0,
              totalPagos: cobrancasJson.resumo.totalPagos ?? 0,
              taxaResposta: cobrancasJson.resumo.taxaResposta ?? 0,
              taxaConversao: cobrancasJson.resumo.taxaConversao ?? 0,
              valorRecuperado: cobrancasJson.resumo.valorRecuperado ?? 0,
              historico: cobrancasJson.historico ?? [],
            });
          }
        }
      } catch (err) {
        console.error("Erro ao buscar Radar:", err);
        setDados([]);
        setFalhou(true);
      } finally {
        setLoading(false);
      }
    };

    fetchDados();
  }, [academicYearId, schoolId, tentativa]);

  useEffect(() => {
    if (!onSelectionChange) return;
    const selectedEntries = dados.filter((d) => selectedIds.has(d.id));
    onSelectionChange(selectedEntries);
  }, [dados, onSelectionChange, selectedIds]);

  // Lógica de Seleção
  const toggleSelect = (id: string) => {
    const newSet = new Set(selectedIds);
    if (newSet.has(id)) newSet.delete(id);
    else newSet.add(id);
    setSelectedIds(newSet);
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === dados.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(dados.map((d) => d.id)));
    }
  };

  const toggleExpanded = (id: string) => {
    const updated = new Set(expandedIds);
    if (updated.has(id)) {
      updated.delete(id);
    } else {
      updated.add(id);
    }
    setExpandedIds(updated);
  };

  // Preparar um rascunho nunca confirma envio nem altera o histórico.
  const prepararRascunhos = (entries: RadarEntry[]) => {
    if (disableActions) return;
    setRascunhos(entries.map((item) => ({
      item,
      mensagem: `Olá ${item.responsavel === "—" ? "encarregado(a) de educação" : item.responsavel}! Consta um saldo em atraso de ${item.valor_divida.toLocaleString("pt-AO")} Kz referente às propinas de ${item.nome_aluno}. Se já efectuou o pagamento, agradecemos que contacte a secretaria para conferência. Podemos ajudar com alguma questão?`,
    })));
  };

  const handleCobrancaMassa = () => prepararRascunhos(dados.filter((d) => selectedIds.has(d.id)));
  const handleCobrancaIndividual = (item: RadarEntry) => prepararRascunhos([item]);

  const dadosFiltrados = dados.filter((d) => {
    const textoOk =
      d.nome_aluno.toLowerCase().includes(filtroTexto.toLowerCase()) ||
      d.responsavel.toLowerCase().includes(filtroTexto.toLowerCase());
    const statusOpOk =
      filtroStatusOperacional === "todos" || d.case_status === filtroStatusOperacional;
    const riscoOk = filtroRisco === "todos" || d.status === filtroRisco;
    const valor = Number(d.valor_divida ?? 0);
    const faixaOk =
      filtroFaixaValor === "todos" ||
      (filtroFaixaValor === "baixo" && valor < 25000) ||
      (filtroFaixaValor === "medio" && valor >= 25000 && valor < 100000) ||
      (filtroFaixaValor === "alto" && valor >= 100000);
    return textoOk && statusOpOk && riscoOk && faixaOk;
  });

  const atualizarCase = async (
    item: RadarEntry,
    action: "set_status" | "registrar_contato",
    status_operacional?: RadarEntry["case_status"]
  ) => {
    if (disableActions) return;
    const res = await fetch("/api/financeiro/radar/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        aluno_id: item.aluno_id,
        escola_id: schoolId,
        ano_letivo_id: academicYearId ?? resolvedYear,
        action,
        status_operacional,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao atualizar caso");

    setDados((prev) =>
      prev.map((d) =>
        d.aluno_id === item.aluno_id
          ? {
              ...d,
              case_status: json?.case?.status_operacional ?? d.case_status,
              ultimo_contato: action === "registrar_contato" ? "Agora" : d.ultimo_contato,
              ultimo_contato_data: action === "registrar_contato" ? new Date() : d.ultimo_contato_data,
            }
          : d
      )
    );
  };

  const abrirTimeline = async (item: RadarEntry) => {
    setTimelineFor(item);
    setTimelineOpen(true);
    setTimelineLoading(true);
    try {
      const query = new URLSearchParams({ aluno_id: item.aluno_id });
      if (schoolId) query.set("escola_id", schoolId);
      const res = await fetch(`/api/financeiro/radar/case-history?${query}`, { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao carregar timeline.");
      setTimelineEvents((json.events ?? []) as CaseEvent[]);
    } catch (err) {
      error("Falha na timeline", err instanceof Error ? err.message : "Erro inesperado.");
      setTimelineEvents([]);
    } finally {
      setTimelineLoading(false);
    }
  };

  const potencialRecuperacao = resumo ? Math.floor(resumo.inadimplencia * 0.7) : null; // 70% estimado

  // Sem `max-w-6xl mx-auto`: este componente vive dentro de uma coluna `lg:col-span-2`
  // da página, e centrar-se a si próprio desalinhava-o da grelha.
  return (
    <div className="w-full space-y-6">
      {/* --- HEADER COM MÉTRICAS --- */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="text-xl font-bold text-slate-900">
            {resumo?.alunos_inadimplentes ?? "—"}
          </div>
          <div className="text-sm text-muted-foreground">Alunos em atraso</div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="text-xl font-bold text-[#7A5200]">
            {mounted && resumo ? `${resumo.inadimplencia.toLocaleString("pt-AO")} Kz` : "—"}
          </div>
          <div className="text-sm text-muted-foreground">Valor em atraso</div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="text-xl font-bold text-[#1F6B3B]">
            {mounted && potencialRecuperacao !== null ? `${potencialRecuperacao.toLocaleString("pt-AO")} Kz` : "—"}
          </div>
          <div className="text-sm text-slate-500">Potencial Recuperação</div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="text-xl font-bold text-slate-900">
            {resumo?.alunos_em_dia ?? "—"}
          </div>
          <div className="text-sm text-muted-foreground">Alunos em dia</div>
        </div>
      </div>

      {/* --- BARRA DE AÇÃO --- */}
      {/* O título saiu daqui: a página já escreve "Radar de Inadimplência" no
          cabeçalho da secção acima, e esta cópia era ainda um `<h1>` — dois
          títulos iguais e dois `<h1>` no mesmo ecrã. */}
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
        <div>
          <p className="text-sm font-semibold text-slate-900">
            {falhou ? "Lista indisponível" : resumo && resumo.alunos_inadimplentes > dados.length ? `As ${dados.length} maiores dívidas de ${resumo.alunos_inadimplentes} alunos` : `${dados.length} alunos em atraso`} • {selectedIds.size} selecionados
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => setMostrarRelatorio(!mostrarRelatorio)}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-200 transition-all"
          >
            <BarChart3 className="h-4 w-4" />
            Relatório
          </button>

          <button
            onClick={handleCobrancaMassa}
            disabled={selectedIds.size === 0 || disableActions}
            className="inline-flex items-center gap-2 rounded-lg bg-[#1F6B3B] px-5 py-3 text-sm font-bold text-white hover:brightness-95 disabled:opacity-50 disabled:cursor-not-allowed shadow-lg shadow-[#1F6B3B]/20 transition-all active:scale-95 transform hover:-translate-y-0.5"
          >
            <MessageCircle className="h-4 w-4" />
            {selectedIds.size === 0
              ? "Selecione para preparar lembretes"
              : `Preparar ${selectedIds.size} lembretes`}
          </button>
        </div>
      </div>

      {rascunhos.length > 0 && !disableActions && (
        <section aria-label="Revisão de lembretes" className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-semibold text-slate-900">Rever lembretes ({rascunhos.length})</h2>
            <button type="button" onClick={() => setRascunhos([])} className="text-sm text-slate-600 underline">Descartar rascunhos</button>
          </div>
          <p className="text-sm text-slate-600">Rascunhos locais, não guardados. Reveja o saldo e o destinatário. Abrir o WhatsApp não confirma o envio; envie apenas depois de conferir a mensagem na aplicação.</p>
          {rascunhos.map(({ item, mensagem }, index) => {
            const digits = item.telefone.replace(/\D/g, "");
            const telefone = digits.length === 9 ? `244${digits}` : digits.startsWith("00") ? digits.slice(2) : digits;
            const telefoneValido = /^[1-9]\d{9,14}$/.test(telefone);
            return (
              <div key={item.id} className="rounded-xl border border-slate-200 p-4 space-y-3">
                <p className="text-sm font-semibold">{item.nome_aluno} · {item.responsavel} · {item.telefone || "Sem telefone"}</p>
                <label className="block text-sm text-slate-700">
                  Mensagem para {item.nome_aluno}
                  <textarea value={mensagem} rows={4} className="mt-2 w-full rounded-xl border border-slate-200 p-3 focus:ring-4 focus:ring-amber/20"
                    onChange={(event) => setRascunhos((prev) => prev.map((draft, i) => i === index ? { ...draft, mensagem: event.target.value } : draft))} />
                </label>
                {!telefoneValido && <p className="text-sm text-red-600">Telefone ausente ou inválido. Corrija o contacto do encarregado antes de abrir o WhatsApp.</p>}
                {telefoneValido && mensagem.trim() && (
                  <a href={`https://wa.me/${telefone}?text=${encodeURIComponent(mensagem)}`} target="_blank" rel="noopener noreferrer" className="inline-flex rounded-xl bg-amber px-4 py-2 text-sm font-semibold text-white">Abrir rascunho no WhatsApp</a>
                )}
              </div>
            );
          })}
        </section>
      )}

      {/* --- RELATÓRIO EXPANDIDO --- */}
      {mostrarRelatorio && !reportAvailable && <p role="status" className="text-sm text-muted-foreground">Relatório indisponível. Actualize a página para tentar novamente.</p>}
      {mostrarRelatorio && reportAvailable && (
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
          <h3 className="text-lg font-bold text-slate-900 mb-4">
            Eficácia das cobranças da escola · últimos 30 dias
          </h3>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
            <div className="text-center p-4 bg-slate-50 rounded-lg">
              <div className="text-xl font-bold text-slate-700">
                {relatorio.totalEnviadas}
              </div>
              <div className="text-sm text-slate-600">Mensagens Enviadas</div>
            </div>
            <div className="text-center p-4 bg-[#1F6B3B]/10 rounded-lg">
              <div className="text-xl font-bold text-[#1F6B3B]">
                {relatorio.taxaResposta}%
              </div>
              <div className="text-sm text-[#1F6B3B]">Taxa de Resposta</div>
            </div>
            <div className="text-center p-4 bg-slate-50 rounded-lg">
              <div className="text-xl font-bold text-slate-700">
                {relatorio.taxaConversao}%
              </div>
              <div className="text-sm text-slate-600">Taxa de Pagamento</div>
            </div>
            <div className="text-center p-4 bg-[#E3B23C]/10 rounded-lg">
              <div className="text-xl font-bold text-[#7A5200]">
                {mounted ? relatorio.valorRecuperado.toLocaleString("pt-AO") : "—"} Kz
              </div>
              <div className="text-sm text-[#7A5200]">Valor Recuperado</div>
            </div>
          </div>

          {relatorio.totalEnviadas > 0 && (
            <div className="text-sm text-slate-600">
              <p>
                <strong>Performance:</strong> {relatorio.taxaResposta.toFixed(1)}% das mensagens recebem resposta e {relatorio.taxaConversao.toFixed(1)}% resultam em pagamento.
              </p>
            </div>
          )}
        </div>
      )}

      {/* --- FILTROS E PESQUISA --- */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="text"
            placeholder="Buscar por aluno ou responsável..."
            className="w-full pl-10 pr-4 py-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#E3B23C]/40"
            value={filtroTexto}
            onChange={(e) => setFiltroTexto(e.target.value)}
          />
        </div>
        <button className="px-4 py-2 bg-white border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50 flex items-center gap-2 text-sm font-medium">
          <Filter className="h-4 w-4" /> Filtros
        </button>
        <select
          className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-700"
          value={filtroStatusOperacional}
          onChange={(e) => setFiltroStatusOperacional(e.target.value as any)}
        >
          <option value="todos">Status operacional</option>
          <option value="novo">Novo</option>
          <option value="em_contato">Em contato</option>
          <option value="promessa">Promessa</option>
          <option value="escalado">Escalado</option>
          <option value="resolvido">Resolvido</option>
        </select>
        <select
          className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-700"
          value={filtroRisco}
          onChange={(e) => setFiltroRisco(e.target.value as any)}
        >
          <option value="todos">Risco</option>
          <option value="critico">Crítico</option>
          <option value="atencao">Atenção</option>
          <option value="recente">Recente</option>
        </select>
        <select
          className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-700"
          value={filtroFaixaValor}
          onChange={(e) => setFiltroFaixaValor(e.target.value as any)}
        >
          <option value="todos">Faixa de valor</option>
          <option value="baixo">Baixo (&lt; 25k)</option>
          <option value="medio">Médio (25k - 100k)</option>
          <option value="alto">Alto (100k+)</option>
        </select>
      </div>

      {/* --- TABELA ATIVA --- */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-4 py-4 text-left w-10">
                  <input
                    type="checkbox"
                    className="rounded border-slate-300 text-[#1F6B3B] focus:ring-[#1F6B3B] h-4 w-4 cursor-pointer"
                    checked={dados.length > 0 && selectedIds.size === dados.length}
                    onChange={toggleSelectAll}
                  />
                </th>
                <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-500">
                  Aluno / Responsável
                </th>
                <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-500">
                  Status
                </th>
                <th className="px-4 py-3 text-right text-xs font-bold uppercase tracking-wide text-slate-500">
                  Dias Atraso
                </th>
                <th className="px-4 py-3 text-right text-xs font-bold uppercase tracking-wide text-slate-500">
                  Valor
                </th>
                <th className="px-4 py-3 text-center text-xs font-bold uppercase tracking-wide text-slate-500">
                  Score
                </th>
                <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-500">
                  Caso
                </th>
                <th className="px-4 py-3 text-center text-xs font-bold uppercase tracking-wide text-slate-500">
                  Ação Rápida
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200">
              {loading ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-slate-500">
                    <Loader2 className="h-6 w-6 animate-spin mx-auto mb-2" />
                    Carregando devedores...
                  </td>
                </tr>
              ) : falhou ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-foreground">
                    <p role="alert">Não foi possível carregar os atrasos.</p>
                    <button type="button" onClick={() => setTentativa((n) => n + 1)} className="mt-3 min-h-11 rounded-xl border border-border px-4 text-sm font-semibold hover:bg-muted">
                      Tentar novamente
                    </button>
                  </td>
                </tr>
              ) : dadosFiltrados.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-slate-500">
                    Nenhum registo encontrado.
                  </td>
                </tr>
              ) : (
                dadosFiltrados.map((item) => (
                  <Fragment key={item.id}>
                    <tr
                      className={`transition-colors ${
                        selectedIds.has(item.id) ? "bg-[#1F6B3B]/5" : "hover:bg-slate-50"
                      }`}
                    >
                    <td className="px-4 py-4">
                      <input
                        type="checkbox"
                        className="rounded border-slate-300 text-[#1F6B3B] focus:ring-[#1F6B3B] h-4 w-4 cursor-pointer"
                        checked={selectedIds.has(item.id)}
                        onChange={() => toggleSelect(item.id)}
                      />
                    </td>
                    <td className="px-4 py-3 text-slate-900">
                      <div className="font-bold text-slate-900">
                        {item.nome_aluno}
                      </div>
                      <div className="text-xs text-slate-500 flex items-center gap-1">
                        {item.responsavel} •{" "}
                        <span className="font-mono">{item.telefone}</span>
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        Mat.: {item.numero_matricula ?? "—"}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {item.status === "critico" && (
                        <span className="inline-flex items-center rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-bold text-rose-700 border border-rose-200">
                          Crítico
                        </span>
                      )}
                      {item.status === "atencao" && (
                        <span className="inline-flex items-center rounded-full bg-[#E3B23C]/15 px-2.5 py-0.5 text-xs font-bold text-[#7A5200] border border-[#E3B23C]/30">
                          Atenção
                        </span>
                      )}
                      {item.status === "recente" && (
                        <span className="inline-flex items-center rounded-full bg-slate-50 px-2.5 py-0.5 text-xs font-bold text-slate-600 border border-slate-200">
                          Recente
                        </span>
                      )}
                      {item.ultimo_contato && (
                        <div className="text-[10px] text-slate-400 mt-1">
                          Último: {item.ultimo_contato}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="font-bold text-slate-700">
                        {item.dias_atraso} dias
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-slate-700">
                      {mounted ? item.valor_divida.toLocaleString("pt-AO", {
                        style: "currency",
                        currency: "AOA",
                        maximumFractionDigits: 0,
                      }) : "—"}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-bold ${
                        item.score_prioridade >= 75 ? "bg-rose-50 text-rose-700 border border-rose-200" :
                        item.score_prioridade >= 45 ? "bg-amber-50 text-amber-700 border border-amber-200" :
                        "bg-slate-50 text-slate-600 border border-slate-200"
                      }`}>
                        {item.score_prioridade}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col gap-2">
                        <select
                          className="rounded-lg border border-slate-200 px-2 py-1 text-xs"
                          value={item.case_status}
                          disabled={disableActions}
                          onChange={async (e) => {
                            try {
                              await atualizarCase(item, "set_status", e.target.value as RadarEntry["case_status"]);
                              success("Status operacional atualizado.");
                            } catch (err) {
                              error(
                                "Falha ao atualizar status",
                                err instanceof Error ? err.message : "Erro inesperado."
                              );
                            }
                          }}
                        >
                          <option value="novo">Novo</option>
                          <option value="em_contato">Em contato</option>
                          <option value="promessa">Promessa</option>
                          <option value="escalado">Escalado</option>
                          <option value="resolvido">Resolvido</option>
                        </select>
                        <button
                          type="button"
                          className="rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold hover:bg-slate-50"
                          disabled={disableActions}
                          onClick={async () => {
                            try {
                              await atualizarCase(item, "registrar_contato");
                              success("Contato registrado.");
                            } catch (err) {
                              error(
                                "Falha ao registrar contato",
                                err instanceof Error ? err.message : "Erro inesperado."
                              );
                            }
                          }}
                        >
                          Registrar contato
                        </button>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <div className="flex justify-center gap-1">
                        {item.smsTarget && item.valor_divida > 0 && <FinanceSmsButton school={item.smsTarget.school} matricula={item.smsTarget.matricula} phone={item.telefone} disabled={disableActions} />}
                        <button
                          onClick={() => handleCobrancaIndividual(item)}
                          disabled={disableActions}
                          className="p-2 rounded-lg text-[#1F6B3B] hover:bg-[#1F6B3B]/10 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                          title="Preparar lembrete" aria-label={`Preparar lembrete para ${item.nome_aluno}`}
                        >
                          <MessageSquare className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() =>
                            window.open(`tel:${item.telefone}`, "_blank")
                          }
                          disabled={disableActions}
                          className="p-2 rounded-lg text-[#1F6B3B] hover:bg-[#1F6B3B]/10 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                          title="Ligar"
                        >
                          <Phone className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => toggleExpanded(item.id)}
                          className="px-2 py-1 text-xs font-semibold rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                        >
                          {expandedIds.has(item.id) ? "Ocultar" : "Detalhes"}
                        </button>
                        <button
                          onClick={() => void abrirTimeline(item)}
                          className="px-2 py-1 text-xs font-semibold rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1"
                        >
                          <Clock3 className="w-3 h-3" />
                          Timeline
                        </button>
                      </div>
                    </td>
                    </tr>
                    {expandedIds.has(item.id) && (
                      <tr className="bg-slate-50/60">
                        <td colSpan={8} className="px-4 py-4">
                          <div className="text-xs font-semibold text-slate-600 mb-2">
                            Mensalidades em atraso
                          </div>
                          <div className="overflow-x-auto">
                            <table className="min-w-full text-xs">
                              <thead>
                                <tr className="text-left text-slate-500">
                                  <th className="py-1">Vencimento</th>
                                  <th className="py-1">Dias atraso</th>
                                  <th className="py-1">Valor previsto</th>
                                  <th className="py-1">Valor em atraso</th>
                                  <th className="py-1">Status</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(item.mensalidades ?? []).map((mensalidade, index) => (
                                  <tr key={mensalidade.mensalidade_id ?? `${item.id}-${index}`}>
                                    <td className="py-1 pr-4">
                                      {mounted && mensalidade.data_vencimento
                                        ? new Date(mensalidade.data_vencimento).toLocaleDateString()
                                        : "—"}
                                    </td>
                                    <td className="py-1 pr-4">
                                      {mensalidade.dias_em_atraso ?? 0}
                                    </td>
                                    <td className="py-1 pr-4">
                                      {mounted ? (mensalidade.valor_previsto ?? 0).toLocaleString("pt-AO", {
                                        style: "currency",
                                        currency: "AOA",
                                        maximumFractionDigits: 0,
                                      }) : "—"}
                                    </td>
                                    <td className="py-1 pr-4">
                                      {mounted ? (mensalidade.valor_em_atraso ?? 0).toLocaleString("pt-AO", {
                                        style: "currency",
                                        currency: "AOA",
                                        maximumFractionDigits: 0,
                                      }) : "—"}
                                    </td>
                                    <td className="py-1">{mensalidade.status_mensalidade}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {timelineOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex justify-end">
          <div className="w-full max-w-md h-full bg-white border-l border-slate-200 shadow-xl p-5 overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">Timeline 360</h3>
                <p className="text-xs text-slate-500">{timelineFor?.nome_aluno ?? "Aluno"}</p>
              </div>
              <button
                onClick={() => setTimelineOpen(false)}
                className="rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Fechar
              </button>
            </div>

            {timelineLoading ? (
              <div className="py-8 text-center text-slate-500">
                <Loader2 className="h-5 w-5 animate-spin mx-auto mb-2" />
                Carregando histórico...
              </div>
            ) : timelineEvents.length === 0 ? (
              <p className="text-sm text-slate-500">Sem eventos operacionais ainda.</p>
            ) : (
              <div className="space-y-3">
                {timelineEvents.map((ev) => (
                  <div key={ev.id} className="rounded-lg border border-slate-200 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                        {humanizeEventTitle(ev.event_type)}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        {new Date(ev.created_at).toLocaleString("pt-PT")}
                      </p>
                    </div>
                    <p className="mt-2 text-[12px] leading-relaxed text-slate-700">
                      {humanizeEventBody(ev)}
                    </p>
                    {ev.payload && Object.keys(ev.payload).length > 0 ? (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-[11px] font-semibold text-slate-500">
                          Ver detalhe técnico
                        </summary>
                        <pre className="mt-2 text-[11px] text-slate-600 whitespace-pre-wrap break-words">
                          {JSON.stringify(ev.payload, null, 2)}
                        </pre>
                      </details>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
