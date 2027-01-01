"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useFinanceiroModais } from "@/components/financeiro/FinanceiroModais";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  MessageCircle,
  Search,
  UsersRound,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { A_ACTUALIZAR } from "@/lib/layout/portal-page";
import { buildFinancialWorkspaceHref } from "@/lib/navigation";
import { FinanceSmsButton } from "@/components/klasse-connect/FinanceSmsButton";
import { AcompanhamentoCobranca } from "@/components/financeiro/AcompanhamentoCobranca";
import { AvisarVariosModal, type Destinatario } from "@/components/financeiro/AvisarVariosModal";
import { SITUACOES_COBRANCA, nomeSituacaoCobranca, type SituacaoCobranca } from "@/lib/financeiro/situacoes-cobranca";
import { useCobrancaAluno } from "@/components/financeiro/useCobrancaAluno";

type FinancialStatus = "sem_lancamentos" | "regular" | "pendente" | "atrasado";
type RiskStatus = "sem_risco" | "recente" | "atencao" | "critico";

type PortfolioItem = {
  escola_id: string;
  matricula_id: string;
  aluno_id: string;
  numero_matricula: string | null;
  nome_aluno: string;
  responsavel: string | null;
  telefone: string | null;
  turma_id: string | null;
  nome_turma: string | null;
  classe_id: string | null;
  nome_classe: string | null;
  curso_id: string | null;
  nome_curso: string | null;
  ano_letivo: number | null;
  qtd_mensalidades: number;
  qtd_mensalidades_pagas: number;
  qtd_mensalidades_pendentes: number;
  qtd_mensalidades_atrasadas: number;
  valor_previsto_total: number;
  valor_pago_total: number;
  valor_em_aberto: number;
  valor_em_atraso: number;
  proximo_vencimento: string | null;
  vencimento_mais_antigo: string | null;
  dias_maximo_atraso: number;
  status_financeiro: FinancialStatus;
  status_risco: RiskStatus;
  situacao: SituacaoCobranca | null;
};

/** O envio aceita até 50 alunos de cada vez. */
const MAX_SELECCAO = 50;

const destinatario = (item: PortfolioItem): Destinatario => ({ alunoId: item.aluno_id, matriculaId: item.matricula_id, escolaId: item.escola_id, telefone: item.telefone });

type PortfolioResponse = {
  ok: boolean;
  items?: PortfolioItem[];
  smsEnabled?: boolean;
  anoLetivoId?: string;
  podeEscrever?: boolean;
  error?: string;
  pagination?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
};

type TurmaOption = { id: string; nome: string };

const currency = new Intl.NumberFormat("pt-AO", {
  style: "currency",
  currency: "AOA",
  maximumFractionDigits: 0,
});

const financialStatusLabel: Record<FinancialStatus, string> = {
  sem_lancamentos: "Sem propinas",
  regular: "Em dia",
  pendente: "Por pagar",
  atrasado: "Em atraso",
};

const statusClass: Record<FinancialStatus, string> = {
  sem_lancamentos: "bg-muted text-muted-foreground",
  regular: "bg-klasse-green-50 text-klasse-green-700 dark:bg-klasse-green-950/40 dark:text-klasse-green-300",
  pendente: "bg-klasse-gold-50 text-klasse-gold-700 dark:bg-klasse-gold-950/40 dark:text-klasse-gold-300",
  atrasado: "bg-destructive/5 text-destructive",
};

export default function CarteiraCobrancasClient({ readOnly = false, schoolId, turmaInicial }: { readOnly?: boolean; schoolId?: string; turmaInicial?: string | null } = {}) {
  const params = useParams<{ id: string }>();
  const escolaId = params?.id;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const anoLetivoId = searchParams?.get("ano_letivo_id") ?? "";
  const modais = useFinanceiroModais();
  const verPorTurma = () => {
    if (modais) { modais.abrir("turmas-alunos"); return; }
    if (!escolaId) return;
    router.push(buildFinancialWorkspaceHref(escolaId, "turmas-alunos", pathname, anoLetivoId));
  };

  const [smsEnabled,setSmsEnabled]=useState(false);
  const [items, setItems] = useState<PortfolioItem[]>([]);
  const [turmas, setTurmas] = useState<TurmaOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [carregado, setCarregado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"todos" | FinancialStatus>("atrasado");
  const [situacao, setSituacao] = useState<"todas" | SituacaoCobranca>("todas");
  const [anoActual, setAnoActual] = useState<{ id: string | null; podeEscrever: boolean }>({ id: null, podeEscrever: false });
  const [seleccao, setSeleccao] = useState<Map<string, Destinatario>>(new Map());
  const [aAvisarVarios, setAAvisarVarios] = useState(false);
  // Avisos e situação são do ano actual; receber continua possível nos anos anteriores.
  const semAvisos = readOnly || !anoActual.podeEscrever;
  const [risk, setRisk] = useState<"todos" | RiskStatus>("todos");
  const turmaACobrar = turmaInicial ?? searchParams?.get("turma_id") ?? null;
  const [turmaId, setTurmaId] = useState(turmaACobrar ?? "todos");
  // Quem vem de uma turma vem cobrar: os alunos em atraso já chegam escolhidos.
  const porSeleccionar = useRef(turmaACobrar !== null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [expandedAlunoId, setExpandedAlunoId] = useState<string | null>(null);

  useEffect(() => {
    const procura = searchInput.trim();
    // Sem pesquisa nova não se volta à primeira página.
    if (procura === query) return;
    const timer = window.setTimeout(() => {
      setQuery(procura);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput, query]);

  useEffect(() => setSeleccao(new Map()), [anoLetivoId, schoolId, escolaId]);

  useEffect(() => {
    const controller = new AbortController();

    const loadTurmas = async () => {
      try {
        const scope = new URLSearchParams();
        if (anoLetivoId) scope.set("ano_letivo_id", anoLetivoId);
        if (schoolId ?? escolaId) scope.set("escola_id", String(schoolId ?? escolaId));
        const query = scope.size ? `?${scope}` : "";
        const response = await fetch(`/api/financeiro/turmas${query}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) return;
        const payload = (await response.json()) as Array<{ id?: string; nome?: string }>;
        setTurmas(
          payload
            .filter((turma): turma is { id: string; nome: string } =>
              Boolean(turma.id && turma.nome)
            )
            .map((turma) => ({ id: turma.id, nome: turma.nome }))
        );
      } catch (loadError) {
        if ((loadError as Error).name !== "AbortError") {
          console.error("Erro ao carregar turmas da carteira:", loadError);
        }
      }
    };

    void loadTurmas();
    return () => controller.abort();
  }, [anoLetivoId, schoolId, escolaId]);

  const loadPortfolio = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);

    const params = new URLSearchParams({ page: String(page), limit: turmaId === "todos" ? "25" : String(MAX_SELECCAO) });
    if (schoolId) params.set("escola_id", schoolId);
    else if (escolaId) params.set("escola_id", escolaId);
    if (anoLetivoId) params.set("ano_letivo_id", anoLetivoId);
    if (query) params.set("q", query);
    if (status !== "todos") params.set("status", status);
    if (risk !== "todos") params.set("risco", risk);
    if (turmaId !== "todos") params.set("turma_id", turmaId);
    if (situacao !== "todas") params.set("situacao", situacao);

    try {
      const response = await fetch(`/api/financeiro/carteira?${params.toString()}`, {
        cache: "no-store",
        signal,
      });
      const payload = (await response.json()) as PortfolioResponse;
      if (!response.ok || !payload.ok) {
        throw new Error(payload.error || "Não foi possível carregar a carteira");
      }

      setItems(payload.items ?? []);
      setCarregado(true);
      setSmsEnabled(payload.smsEnabled === true);
      setAnoActual({ id: payload.anoLetivoId ?? null, podeEscrever: payload.podeEscrever === true });
      setTotal(payload.pagination?.total ?? 0);
      setTotalPages(payload.pagination?.totalPages ?? 1);
    } catch (loadError) {
      if ((loadError as Error).name === "AbortError") return;
      setItems([]);
      setError((loadError as Error).message);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [page, query, risk, situacao, status, turmaId, anoLetivoId, schoolId, escolaId]);

  useEffect(() => {
    const controller = new AbortController();
    void loadPortfolio(controller.signal);
    return () => controller.abort();
  }, [loadPortfolio]);

  useEffect(() => {
    if (!porSeleccionar.current || !carregado || loading) return;
    porSeleccionar.current = false;
    if (semAvisos) return;
    setSeleccao(new Map(items.filter((item) => Number(item.valor_em_atraso) > 0).slice(0, MAX_SELECCAO).map((item) => [item.aluno_id, destinatario(item)])));
  }, [carregado, items, loading, semAvisos]);

  const cobranca = useCobrancaAluno({ escolaId: schoolId ?? escolaId, anoLetivoId, onRecebido: () => void loadPortfolio() });
  const executar = (accao: "avisar" | "receber", item: PortfolioItem) => {
    if (readOnly) return;
    void cobranca[accao]({ id: item.aluno_id, nome: item.nome_aluno, turma: item.nome_turma, valorEmAtraso: Number(item.valor_em_atraso) });
  };

  const aCobrar = items.filter((item) => Number(item.valor_em_atraso) > 0);
  const todosSeleccionados = aCobrar.length > 0 && aCobrar.every((item) => seleccao.has(item.aluno_id));
  const seleccionar = (alvo: PortfolioItem[], marcar: boolean) => setSeleccao((antes) => {
    const depois = new Map(antes);
    for (const item of alvo) {
      if (!marcar) depois.delete(item.aluno_id);
      else if (depois.size < MAX_SELECCAO) depois.set(item.aluno_id, destinatario(item));
    }
    return depois;
  });
  const escolherAcompanhamento = (alunoId: string, nova: SituacaoCobranca) =>
    setItems((antes) => antes.map((item) => item.aluno_id === alunoId ? { ...item, situacao: nova } : item));

  const updateStatus = (nextStatus: "todos" | FinancialStatus) => {
    setStatus(nextStatus);
    setPage(1);
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-xl font-semibold tracking-tight text-foreground lg:text-2xl">Cobranças</h1>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="lg" onClick={verPorTurma}>
            <UsersRound /> Ver por turma
          </Button>
          {!semAvisos && (
            <Button type="button" tone="gold" size="lg" disabled={seleccao.size === 0} title={seleccao.size === 0 ? "Seleccione os alunos a avisar" : undefined} onClick={() => setAAvisarVarios(true)}>
              <MessageCircle /> {seleccao.size > 0 ? `Avisar ${seleccao.size} ${seleccao.size === 1 ? "aluno" : "alunos"}` : "Avisar vários"}
            </Button>
          )}
        </div>
      </header>

      <section aria-label="Filtros" className="space-y-3">
        <div className="flex w-fit max-w-full flex-wrap gap-1 rounded-xl border border-border bg-card p-1" aria-label="Propinas">
          {(
            [
              ["todos", "Todos"],
              ["atrasado", "Em atraso"],
              ["pendente", "Por pagar"],
              ["regular", "Em dia"],
              ["sem_lancamentos", "Sem propinas"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={status === value}
              onClick={() => updateStatus(value)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium ${status === value ? "bg-klasse-green/10 text-klasse-green dark:text-klasse-green-300" : "text-muted-foreground hover:text-foreground"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-[minmax(220px,1fr)_200px_180px_190px]">
          <label className="relative block">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <span className="sr-only">Pesquisar aluno ou encarregado</span>
            <input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Pesquisar aluno ou encarregado"
              className="h-10 w-full rounded-xl border border-border bg-card pl-9 pr-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring"
            />
          </label>
          <select
            aria-label="Turma"
            value={turmaId}
            onChange={(event) => { setTurmaId(event.target.value); setPage(1); }}
            className="h-10 w-full rounded-xl border border-border bg-card px-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring"
          >
            <option value="todos">Todas as turmas</option>
            {turmas.map((turma) => (
              <option key={turma.id} value={turma.id}>{turma.nome}</option>
            ))}
          </select>
          <select
            aria-label="Atraso"
            value={risk}
            onChange={(event) => { setRisk(event.target.value as "todos" | RiskStatus); setPage(1); }}
            className="h-10 w-full rounded-xl border border-border bg-card px-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring"
          >
            <option value="todos">Qualquer atraso</option>
            <option value="critico">Atraso grave</option>
            <option value="atencao">Atraso médio</option>
            <option value="recente">Atraso recente</option>
            <option value="sem_risco">Sem atraso</option>
          </select>
          <select
            aria-label="Situação"
            value={situacao}
            onChange={(event) => { setSituacao(event.target.value as typeof situacao); setPage(1); }}
            className="h-10 w-full rounded-xl border border-border bg-card px-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring"
          >
            <option value="todas">Todas as situações</option>
            {SITUACOES_COBRANCA.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
      </section>

      <section aria-busy={loading} className={`overflow-hidden rounded-xl border border-border bg-card shadow-sm ${A_ACTUALIZAR}`}>
        {loading && !carregado ? (
          <div role="status" className="p-8 text-center text-sm text-muted-foreground">A carregar…</div>
        ) : error ? (
          <div className="p-8 text-center">
            <p className="text-sm text-destructive">{error}</p>
            <button
              type="button"
              onClick={() => void loadPortfolio()}
              className="mt-3 rounded-lg border border-border px-3 py-2 text-sm font-semibold"
            >
              Tentar novamente
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            Nenhum aluno encontrado.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {!semAvisos && aCobrar.length > 0 && (
              <div className="flex min-h-12 items-center justify-between gap-4 px-4 py-2 text-sm">
                <label className="inline-flex items-center gap-3 text-muted-foreground">
                  <input type="checkbox" className="h-4 w-4 cursor-pointer rounded border-border" checked={todosSeleccionados} onChange={() => seleccionar(aCobrar, !todosSeleccionados)} />
                  Seleccionar todos em atraso desta página
                </label>
                {seleccao.size > 0 && (
                  <span className="text-muted-foreground">
                    {seleccao.size >= MAX_SELECCAO ? `Máximo de ${MAX_SELECCAO} por envio · ` : ""}
                    <button type="button" onClick={() => setSeleccao(new Map())} className="font-medium text-foreground underline underline-offset-4">Limpar selecção</button>
                  </span>
                )}
              </div>
            )}
            {items.map((item) => {
              const expanded = expandedAlunoId === item.aluno_id;
              return (
                <article key={item.aluno_id} className="px-4 py-4">
                  <div className="grid gap-3 lg:grid-cols-[minmax(240px,1.4fr)_minmax(140px,1fr)_140px_150px_230px] lg:items-center">
                    <div className="flex items-start gap-3">
                      {!semAvisos && (
                        <input
                          type="checkbox"
                          aria-label={`Seleccionar ${item.nome_aluno}`}
                          className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-border disabled:cursor-not-allowed disabled:opacity-30"
                          disabled={Number(item.valor_em_atraso) <= 0 || (!seleccao.has(item.aluno_id) && seleccao.size >= MAX_SELECCAO)}
                          checked={seleccao.has(item.aluno_id)}
                          onChange={(event) => seleccionar([item], event.target.checked)}
                        />
                      )}
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => setExpandedAlunoId(expanded ? null : item.aluno_id)}
                        className="flex min-w-0 items-start gap-2 text-left"
                      >
                        <ChevronDown aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform ${expanded ? "rotate-180" : ""}`} />
                        <span className="min-w-0">
                        <span className="block text-sm font-semibold text-foreground hover:underline">
                          {item.nome_aluno}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {item.numero_matricula || "Sem número"} · {item.responsavel || "Sem encarregado"}
                        </span>
                        </span>
                      </button>
                    </div>
                    <div>
                      <p className="text-sm font-medium text-foreground">{item.nome_turma || "Sem turma"}</p>
                      <p className="text-xs text-muted-foreground">{item.nome_classe || item.nome_curso || ""}</p>
                    </div>
                    <div>
                      <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${statusClass[item.status_financeiro]}`}>
                        {financialStatusLabel[item.status_financeiro]}
                      </span>
                      {item.situacao && item.situacao !== "novo" && <p className="mt-1 text-xs text-muted-foreground">{nomeSituacaoCobranca(item.situacao)}</p>}
                    </div>
                    <div>
                      <p className="text-sm font-bold text-foreground">{currency.format(item.valor_em_atraso)}</p>
                      <p className="text-xs text-muted-foreground">
                        {item.dias_maximo_atraso > 0 ? `${item.dias_maximo_atraso} ${item.dias_maximo_atraso === 1 ? "dia" : "dias"} de atraso` : "Sem atraso"}
                      </p>
                    </div>
                    {!readOnly && <div className="flex flex-wrap justify-start gap-2 lg:justify-end">
                      {!semAvisos && Number(item.valor_em_atraso) > 0 ? (
                        <button
                          type="button"
                          disabled={cobranca.aAvisar === item.aluno_id}
                          onClick={() => executar("avisar", item)}
                          className="inline-flex items-center justify-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted disabled:cursor-wait disabled:opacity-60"
                        >
                          <MessageCircle className="h-4 w-4" />
                          {cobranca.aAvisar === item.aluno_id ? "A enviar…" : "Avisar"}
                        </button>
                      ) : null}
                      {!semAvisos && smsEnabled && escolaId && Number(item.valor_em_atraso) > 0 && <FinanceSmsButton school={item.escola_id} matricula={item.matricula_id} phone={item.telefone} />}
                      {Number(item.valor_em_aberto) > 0 && <button
                        type="button"
                        disabled={cobranca.aReceber === item.aluno_id}
                        onClick={() => executar("receber", item)}
                        className="inline-flex items-center justify-center gap-2 rounded-lg bg-klasse-gold px-3 py-2 text-xs font-semibold text-klasse-gold-900 hover:brightness-95"
                      >
                        <CircleDollarSign className="h-4 w-4" />
                        {cobranca.aReceber === item.aluno_id ? "A abrir…" : "Receber"}
                      </button>}
                    </div>}
                  </div>

                  {expanded ? (
                    <div className="mt-4 space-y-4 rounded-lg bg-muted p-4">
                    <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                      <div><span className="block text-xs text-muted-foreground">Previsto</span><strong>{currency.format(item.valor_previsto_total)}</strong></div>
                      <div><span className="block text-xs text-muted-foreground">Pago</span><strong>{currency.format(item.valor_pago_total)}</strong></div>
                      <div><span className="block text-xs text-muted-foreground">Em aberto</span><strong>{currency.format(item.valor_em_aberto)}</strong></div>
                      <div><span className="block text-xs text-muted-foreground">Telefone</span><strong>{item.telefone || "Não informado"}</strong></div>
                    </div>
                    {Number(item.valor_em_atraso) > 0 && (schoolId ?? escolaId) && (
                      <AcompanhamentoCobranca
                        escolaId={String(schoolId ?? escolaId)}
                        anoLetivoId={anoActual.id}
                        aluno={{ id: item.aluno_id, nome: item.nome_aluno, responsavel: item.responsavel, telefone: item.telefone, valorEmAtraso: Number(item.valor_em_atraso) }}
                        situacao={item.situacao}
                        soConsulta={semAvisos}
                        onSituacao={(nova) => escolherAcompanhamento(item.aluno_id, nova)}
                      />
                    )}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}

        <div className="flex items-center justify-between border-t border-border px-4 py-3">
          <button
            type="button"
            disabled={page <= 1 || loading}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
            className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" /> Anterior
          </button>
          <span className="text-xs text-muted-foreground">{total.toLocaleString("pt-AO")} {total === 1 ? "aluno" : "alunos"} · página {page} de {totalPages}</span>
          <button
            type="button"
            disabled={page >= totalPages || loading}
            onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40"
          >
            Seguinte <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </section>

      {!readOnly && cobranca.modalPagamento}
      {!semAvisos && aAvisarVarios && (schoolId ?? escolaId) && (
        <AvisarVariosModal
          escolaId={String(schoolId ?? escolaId)}
          anoLetivoId={anoActual.id}
          destinatarios={[...seleccao.values()]}
          smsDisponivel={smsEnabled}
          onClose={() => setAAvisarVarios(false)}
          onEnviado={() => { setAAvisarVarios(false); setSeleccao(new Map()); }}
        />
      )}
    </div>
  );
}
