"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { BarChart3, Check, ChevronDown, Clock3, Loader2, MessageSquare, Phone, Search } from "lucide-react";
import { ModalShell } from "@/components/ui/ModalShell";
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

const SITUACOES = [
  ["novo", "Por contactar"], ["em_contato", "Contactado"], ["promessa", "Prometeu pagar"], ["escalado", "Com a Direcção"], ["resolvido", "Resolvido"],
] as const;
const accaoDetalhe = "inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3 font-medium text-foreground hover:bg-muted disabled:opacity-50";

function humanizeCaseStatus(value?: string | null) {
  return SITUACOES.find(([key]) => key === value)?.[1] ?? "Por contactar";
}

function humanizeEventTitle(eventType: CaseEvent["event_type"]) {
  const map: Record<CaseEvent["event_type"], string> = {
    status_change: "Situação alterada",
    contato: "Contacto registado",
    promessa: "Promessa de pagamento",
    nota: "Nota",
  };
  return map[eventType] ?? eventType;
}

function humanizeEventBody(ev: CaseEvent) {
  const payload = ev.payload ?? {};
  if (ev.event_type === "status_change") {
    return `Situação: ${humanizeCaseStatus(payload.status_operacional)}.`;
  }
  if (ev.event_type === "contato") {
    const nota = payload.nota ? ` Observação: ${String(payload.nota)}.` : "";
    return `Encarregado contactado.${nota}`;
  }
  if (ev.event_type === "promessa") {
    const valor = payload.valor ? ` Valor prometido: ${String(payload.valor)}.` : "";
    const data = payload.data ? ` Data acordada: ${String(payload.data)}.` : "";
    return `Prometeu pagar.${valor}${data}`;
  }
  if (ev.event_type === "nota") {
    return payload.nota ? String(payload.nota) : "Nota sem texto.";
  }
  return "Registo guardado.";
}

const paraEntrada = (row: RadarRowFromApi): RadarEntry => ({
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
});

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
  const [falhou, setFalhou] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [total, setTotal] = useState<number | null>(null);
  const [proximo, setProximo] = useState<number | null>(null);
  const [aBuscar, setABuscar] = useState(false);
  const [pesquisaFalhou, setPesquisaFalhou] = useState(false);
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
    setFalhou(false);
    setTotal(null);
    setProximo(null);
    setReportAvailable(false);
    setSelectedIds(new Set());
    const fetchDados = async () => {
      try {
        setLoading(true);
        const params = new URLSearchParams();
        if (academicYearId) params.set("ano_letivo_id", academicYearId);
        if (schoolId) params.set("escola_id", schoolId);
        const contextQuery = params.size ? `?${params}` : "";
        const [radarRes, cobrancasRes] = await Promise.all([
          fetch(`/api/financeiro/radar${contextQuery}`, { cache: "no-store" }),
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
          setDados(rows.map(paraEntrada));
          setTotal(json.total_alunos ?? null);
          setProximo(json.proximo ?? null);
        }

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

  // Mais alunos juntam-se aos que já estão à vista: a selecção e o que foi alterado mantêm-se.
  const ambito = `${schoolId}:${academicYearId}:${tentativa}`;
  const ambitoActual = useRef(ambito);
  ambitoActual.current = ambito;
  const buscarMais = async (extra: Record<string, string>, signal?: AbortSignal) => {
    const params = new URLSearchParams(extra);
    if (academicYearId) params.set("ano_letivo_id", academicYearId);
    if (schoolId) params.set("escola_id", schoolId);
    const res = await fetch(`/api/financeiro/radar?${params}`, { cache: "no-store", signal });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) throw new Error("Não foi possível carregar mais alunos.");
    signal?.throwIfAborted();
    if (ambitoActual.current !== ambito) return null;
    const novos = (json.items as RadarRowFromApi[]).map(paraEntrada);
    setDados((prev) => [...prev, ...novos.filter((novo) => !prev.some((d) => d.id === novo.id))]);
    return json.proximo as number | null;
  };

  const verMais = async () => {
    if (proximo === null) return;
    setABuscar(true);
    try {
      const seguinte = await buscarMais({ inicio: String(proximo) });
      if (ambitoActual.current === ambito) setProximo(seguinte);
    } catch {
      error("Não foi possível carregar mais alunos", "Tente novamente.");
    } finally {
      setABuscar(false);
    }
  };

  const termo = filtroTexto.trim();
  const pesquisaEmTodos = proximo !== null && termo.length >= 2;
  useEffect(() => {
    setPesquisaFalhou(false);
    if (!pesquisaEmTodos) return;
    const controller = new AbortController();
    setABuscar(true);
    const espera = setTimeout(() => {
      buscarMais({ q: termo }, controller.signal)
        .catch(() => { if (!controller.signal.aborted) setPesquisaFalhou(true); })
        .finally(() => { if (!controller.signal.aborted) setABuscar(false); });
    }, 300);
    return () => { controller.abort(); clearTimeout(espera); setABuscar(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só o texto e o âmbito repetem a pesquisa
  }, [termo, pesquisaEmTodos, academicYearId, schoolId, tentativa]);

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
      d.nome_aluno.toLowerCase().includes(termo.toLowerCase()) ||
      d.responsavel.toLowerCase().includes(termo.toLowerCase());
    const statusOpOk =
      filtroStatusOperacional === "todos" || d.case_status === filtroStatusOperacional;
    const riscoOk = filtroRisco === "todos" || d.status === filtroRisco;
    return textoOk && statusOpOk && riscoOk;
  });

  // Só o que está à vista: um filtro nunca pode seleccionar alunos escondidos.
  const todosSeleccionados = dadosFiltrados.length > 0 && dadosFiltrados.every((d) => selectedIds.has(d.id));
  const toggleSelectAll = () => setSelectedIds((current) => {
    const next = new Set(current);
    dadosFiltrados.forEach((d) => todosSeleccionados ? next.delete(d.id) : next.add(d.id));
    return next;
  });

  const guardarCaso = async (...args: Parameters<typeof atualizarCase>) => {
    try {
      await atualizarCase(...args);
      success(args[1] === "registrar_contato" ? "Contacto registado." : "Situação actualizada.");
    } catch (err) {
      error("Não foi possível guardar", err instanceof Error ? err.message : "Tente novamente.");
    }
  };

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
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Não foi possível carregar o histórico.");
      setTimelineEvents((json.events ?? []) as CaseEvent[]);
    } catch (err) {
      error("Histórico indisponível", err instanceof Error ? err.message : "Erro inesperado.");
      setTimelineEvents([]);
    } finally {
      setTimelineLoading(false);
    }
  };

  const campo = "h-10 rounded-xl border border-border bg-card px-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring";
  const kz = (valor: number | null) => mounted ? `${Number(valor ?? 0).toLocaleString("pt-AO")} Kz` : "—";

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative min-w-64 flex-1">
          <span className="sr-only">Pesquisar aluno ou encarregado</span>
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" placeholder="Pesquisar aluno ou encarregado" className={`${campo} w-full pl-9`} value={filtroTexto} onChange={(e) => setFiltroTexto(e.target.value)} />
        </label>
        <select aria-label="Atraso" className={campo} value={filtroRisco} onChange={(e) => setFiltroRisco(e.target.value as typeof filtroRisco)}>
          <option value="todos">Qualquer atraso</option>
          <option value="critico">Atraso grave</option>
          <option value="atencao">Atraso médio</option>
          <option value="recente">Atraso recente</option>
        </select>
        <select aria-label="Situação" className={campo} value={filtroStatusOperacional} onChange={(e) => setFiltroStatusOperacional(e.target.value as typeof filtroStatusOperacional)}>
          <option value="todos">Todas as situações</option>
          {SITUACOES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <button type="button" aria-expanded={mostrarRelatorio} onClick={() => setMostrarRelatorio(!mostrarRelatorio)} className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-medium text-foreground hover:bg-muted">
          <BarChart3 aria-hidden="true" className="h-4 w-4" /> Resultados
        </button>
      </div>

      {selectedIds.size > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-muted px-4 py-2 text-sm">
          <span className="font-medium text-foreground">{selectedIds.size} {selectedIds.size === 1 ? "aluno seleccionado" : "alunos seleccionados"}</span>
          <button type="button" onClick={handleCobrancaMassa} disabled={disableActions} className="font-medium text-foreground underline underline-offset-4 disabled:opacity-50">Escrever mensagens uma a uma</button>
        </div>
      )}

      {rascunhos.length > 0 && !disableActions && (
        <section aria-label="Mensagens" className="rounded-xl border border-border bg-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-semibold text-foreground">Mensagens ({rascunhos.length})</h2>
            <button type="button" onClick={() => setRascunhos([])} className="text-sm text-muted-foreground underline">Fechar</button>
          </div>
          {rascunhos.map(({ item, mensagem }, index) => {
            const digits = item.telefone.replace(/\D/g, "");
            const telefone = digits.length === 9 ? `244${digits}` : digits.startsWith("00") ? digits.slice(2) : digits;
            const telefoneValido = /^[1-9]\d{9,14}$/.test(telefone);
            return (
              <div key={item.id} className="rounded-xl border border-border p-4 space-y-3">
                <p className="text-sm font-semibold">{item.nome_aluno} · {item.responsavel} · {item.telefone || "Sem telefone"}</p>
                <label className="block text-sm text-foreground">
                  Mensagem para {item.nome_aluno}
                  <textarea value={mensagem} rows={4} className="mt-2 w-full rounded-xl border border-border p-3 focus:ring-4 focus:ring-amber/20"
                    onChange={(event) => setRascunhos((prev) => prev.map((draft, i) => i === index ? { ...draft, mensagem: event.target.value } : draft))} />
                </label>
                {!telefoneValido && <p className="text-sm text-red-600">Falta um telefone válido do encarregado.</p>}
                {telefoneValido && mensagem.trim() && (
                  <a href={`https://wa.me/${telefone}?text=${encodeURIComponent(mensagem)}`} target="_blank" rel="noopener noreferrer" className="inline-flex rounded-xl bg-amber px-4 py-2 text-sm font-semibold text-white">Abrir no WhatsApp</a>
                )}
              </div>
            );
          })}
        </section>
      )}

      {/* --- RELATÓRIO EXPANDIDO --- */}
      {mostrarRelatorio && !reportAvailable && <p role="status" className="text-sm text-muted-foreground">Resultados indisponíveis. Actualize a página.</p>}
      {mostrarRelatorio && reportAvailable && (
        <dl aria-label="Resultados dos últimos 30 dias" className="grid grid-cols-2 gap-4 rounded-xl border border-border p-4 md:grid-cols-4">
          {([
            ["Mensagens em 30 dias", relatorio.totalEnviadas],
            ["Responderam", `${relatorio.taxaResposta}%`],
            ["Pagaram", `${relatorio.taxaConversao}%`],
            ["Recuperado", kz(relatorio.valorRecuperado)],
          ] as const).map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-border text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="w-10 px-4 py-3">
                  <input type="checkbox" aria-label="Seleccionar todos" className="h-4 w-4 cursor-pointer rounded border-border" checked={todosSeleccionados} onChange={toggleSelectAll} />
                </th>
                <th scope="col" className="px-4 py-3 font-medium">Aluno</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Em atraso</th>
                <th scope="col" className="px-4 py-3 font-medium">Situação</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Acção</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr><td colSpan={5} className="p-8 text-center text-muted-foreground"><Loader2 aria-hidden="true" className="mx-auto mb-2 h-5 w-5 animate-spin" />A carregar…</td></tr>
              ) : falhou ? (
                <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">
                  <p role="alert">Não foi possível carregar os alunos em atraso.</p>
                  <button type="button" onClick={() => setTentativa((n) => n + 1)} className="mt-3 h-10 rounded-xl border border-border px-4 font-medium text-foreground hover:bg-muted">Tentar novamente</button>
                </td></tr>
              ) : dadosFiltrados.length === 0 ? (
                <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">{dados.length === 0 ? "Sem alunos em atraso." : pesquisaFalhou ? "Não foi possível pesquisar. Tente novamente." : aBuscar ? "A procurar…" : "Nenhum aluno encontrado."}</td></tr>
              ) : (
                dadosFiltrados.map((item) => (
                  <Fragment key={item.id}>
                    <tr className={selectedIds.has(item.id) ? "bg-muted" : "hover:bg-muted/50"}>
                      <td className="px-4 py-3">
                        <input type="checkbox" aria-label={`Seleccionar ${item.nome_aluno}`} className="h-4 w-4 cursor-pointer rounded border-border" checked={selectedIds.has(item.id)} onChange={() => toggleSelect(item.id)} />
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-foreground">{item.nome_aluno}</p>
                        <p className="text-xs text-muted-foreground">{[item.turma, item.responsavel, item.telefone].filter((v) => v && v !== "—").join(" · ")}</p>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <p className="font-semibold tabular-nums text-foreground">{kz(item.valor_divida)}</p>
                        <p className={`text-xs ${item.status === "critico" ? "text-destructive" : "text-muted-foreground"}`}>{item.dias_atraso} {item.dias_atraso === 1 ? "dia" : "dias"}</p>
                      </td>
                      <td className="px-4 py-3">
                        <select aria-label={`Situação de ${item.nome_aluno}`} className="h-9 rounded-lg border border-border bg-card px-2 text-sm text-foreground" value={item.case_status} disabled={disableActions}
                          onChange={(e) => void guardarCaso(item, "set_status", e.target.value as RadarEntry["case_status"])}>
                          {SITUACOES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          {item.smsTarget && item.valor_divida > 0 && <FinanceSmsButton school={item.smsTarget.school} matricula={item.smsTarget.matricula} phone={item.telefone} disabled={disableActions} />}
                          <button type="button" onClick={() => handleCobrancaIndividual(item)} disabled={disableActions} aria-label={`Escrever mensagem para ${item.nome_aluno}`} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border px-3 font-medium text-foreground hover:bg-muted disabled:opacity-50">
                            <MessageSquare aria-hidden="true" className="h-4 w-4" /> Mensagem
                          </button>
                          <button type="button" aria-expanded={expandedIds.has(item.id)} aria-label={`Detalhes de ${item.nome_aluno}`} onClick={() => toggleExpanded(item.id)} className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground">
                            <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform ${expandedIds.has(item.id) ? "rotate-180" : ""}`} />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {expandedIds.has(item.id) && (
                      <tr className="bg-muted/50">
                        <td />
                        <td colSpan={4} className="space-y-4 px-4 py-4">
                          {item.mensalidades.length > 0 && <ul className="max-w-xl divide-y divide-border">
                            {item.mensalidades.map((mensalidade, index) => (
                              <li key={mensalidade.mensalidade_id ?? `${item.id}-${index}`} className="flex justify-between gap-4 py-2">
                                <span className="text-muted-foreground">Venceu em {mounted && mensalidade.data_vencimento ? new Date(mensalidade.data_vencimento).toLocaleDateString("pt-AO", { timeZone: "UTC" }) : "—"}</span>
                                <span className="font-medium tabular-nums text-foreground">{kz(mensalidade.valor_em_atraso)}</span>
                              </li>
                            ))}
                          </ul>}
                          <div className="flex flex-wrap gap-2">
                            {item.telefone && <a href={`tel:${item.telefone}`} className={accaoDetalhe}><Phone aria-hidden="true" className="h-4 w-4" /> Ligar</a>}
                            <button type="button" disabled={disableActions} onClick={() => void guardarCaso(item, "registrar_contato")} className={accaoDetalhe}><Check aria-hidden="true" className="h-4 w-4" /> Já contactei</button>
                            <button type="button" onClick={() => void abrirTimeline(item)} className={accaoDetalhe}><Clock3 aria-hidden="true" className="h-4 w-4" /> Histórico</button>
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
        {!loading && !falhou && total !== null && total > 0 && (
          <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm text-muted-foreground">
            <span>{proximo === null ? total : `${proximo} de ${total}`} {total === 1 ? "aluno em atraso" : "alunos em atraso"}</span>
            {proximo !== null && <button type="button" disabled={aBuscar} onClick={() => void verMais()} className="h-10 rounded-xl border border-border px-4 font-medium text-foreground hover:bg-muted disabled:opacity-50">{aBuscar ? "A carregar…" : "Ver mais"}</button>}
          </div>
        )}
      </section>

      <ModalShell open={timelineOpen} presentation="drawer" title="Histórico de contactos" description={timelineFor?.nome_aluno} onClose={() => setTimelineOpen(false)}>
        {timelineLoading ? (
          <p role="status" className="py-8 text-center text-sm text-muted-foreground">A carregar…</p>
        ) : timelineEvents.length === 0 ? (
          <p className="text-sm text-muted-foreground">Ainda sem contactos.</p>
        ) : (
          <ul className="divide-y divide-border">
            {timelineEvents.map((ev) => (
              <li key={ev.id} className="py-3 text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-medium text-foreground">{humanizeEventTitle(ev.event_type)}</span>
                  <time className="shrink-0 text-xs text-muted-foreground">{new Date(ev.created_at).toLocaleString("pt-AO", { dateStyle: "short", timeStyle: "short" })}</time>
                </div>
                <p className="mt-1 text-muted-foreground">{humanizeEventBody(ev)}</p>
              </li>
            ))}
          </ul>
        )}
      </ModalShell>
    </div>
  );
}
