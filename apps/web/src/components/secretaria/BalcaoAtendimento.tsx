"use client";

import React, { useState, useMemo, useCallback, useContext, useEffect, useRef } from "react";
import { useBalcaoDraftForm } from "@/components/secretaria/command-center/BalcaoDraftState";
import {
  ShoppingCart,
  Plus,
  Printer,
  CheckCircle,
  AlertCircle,
  Loader2,
  X,
  CreditCard,
  Banknote,
  QrCode,
  ArrowRightLeft,
  Info,
  User,
  AlertTriangle,
  RefreshCw,
  FileText,
} from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { buildContextualPortalHref, getEscolaParamFromPath } from "@/lib/navigation";
import { useOperationalResolution } from "@/components/escola/settings/OperationalResolutionHost";

import { useToast } from "@/components/feedback/FeedbackSystem";
import { AcquirerSelectionField } from "@/components/fiscal/AcquirerSelectionField";
import type { AcquirerSelection, SavedAcquirer } from "@/lib/fiscal/providers/acquirer-selection";
import { useDebounce } from "@/hooks/useDebounce";
import { createClient } from "@/lib/supabaseClient";
import { useRematriculaBalcao, type RematriculaCardState, type RematriculaPaymentItem } from "@/hooks/useRematriculaBalcao";
import { useRematriculaMensalidadesDestino } from "@/hooks/useRematriculaMensalidadesDestino";
import { RematriculaBalcaoModal } from "@/components/secretaria/RematriculaBalcaoModal";
import { RaaBalcaoResolutionPanel } from "@/components/secretaria/RaaBalcaoResolutionPanel";
import { BalcaoHistoricalAcademicRecovery } from "@/components/secretaria/BalcaoHistoricalAcademicRecovery";
import { BalcaoSituacaoAcademica, useBalcaoSituacaoAcademica } from "@/components/secretaria/BalcaoSituacaoAcademica";
import { raaBalcaoEffectiveStatus, raaBalcaoPlan } from "@/lib/rematricula/raa-balcao-resolution";
import type { RaaBalcaoAcademic } from "@/lib/rematricula/raa-balcao-regime-guidance";
import { EnrollmentPostActionModal } from "@/components/secretaria/EnrollmentPostActionModal";
import type { EnrollmentPostAction } from "@/components/secretaria/EnrollmentPostActions";
import { BalcaoPercursoAcademico } from "@/components/secretaria/BalcaoPercursoAcademico";
import { PagamentoDividaModal } from "@/components/secretaria/PagamentoDividaModal";
import { BalcaoBarraPagamento, COLUNA_PAGAMENTO_FIXA } from "@/components/secretaria/BalcaoBarraPagamento";
import { reconciliarItensComSaldo } from "@/lib/balcao/reconciliar-selecao";
import { getTipoDocumentoFromCodigo } from "@/lib/documentos/identificacao";
import { OmniSearchInput } from "@/components/secretaria/OmniSearchInput";
import { isTipoDocumentoEmitivel } from "@/lib/documentos/printUrl";
import { abrirParaImpressao } from "@/lib/documentos/emissaoClient";
import { kwanza } from "@/lib/formatters";
import { isOverdueRematriculaDebt } from "@/lib/rematricula/debt";
import { trazerParaVista } from "@/components/ui/operacao-no-contexto";
import { BalcaoLeituraContext, guardarPartilhada, lerPartilhada } from "@/components/secretaria/command-center/BalcaoLeituraPartilhada";
import { resolveCheckoutPaymentState } from "@/lib/financeiro/checkout-payment-state";
import { canReleaseRejectedCheckout } from "@/lib/financeiro/checkout-recovery";
import { getBalcaoReceiptPaymentId, resolveBalcaoReceipt, type BalcaoReceiptStatus } from "@/lib/financeiro/balcao-receipt-status";
import { findIssuedOperationalReceiptByPayment } from "@/lib/financeiro/recover-receipt-after-payment";
import type { BalcaoActionId, BalcaoFocusAction } from "@/lib/balcao/action-registry";
import Link from "next/link";

const ACADEMIC_YEAR_PARAM = "ano_letivo_id";

export type BalcaoView = "all" | "overview" | "payment" | "document" | "reenrollment";

export interface BalcaoAtendimentoProps {
  escolaId: string;
  draftScope?: string | null;
  selectedAlunoId?: string | null;
  showSearch?: boolean;
  embedded?: boolean;
  returnTo?: string | null;
  focusAction?: BalcaoFocusAction | null;
  view?: BalcaoView;
  visible?: boolean;
  refreshRevision?: number;
  onNavigateAction?: (actionId: BalcaoActionId) => void;
  onAlunoSelected?: (aluno: AlunoDossier | null) => void;
  /** Chamado após um pagamento concluído com sucesso. A página usa-o para
   *  refrescar o resumo de caixa, que de outra forma ficava parado no valor
   *  carregado na montagem. */
  onPagamentoConcluido?: () => void;
}

export interface AlunoDossier {
  id: string;
  nome: string;
  foto_url?: string | null;
  numero_processo: string;
  turma_codigo?: string | null;
  turma_id?: string | null;
  curso_codigo?: string | null;
  classe?: string | null;
  status_financeiro: "em_dia" | "inadimplente" | "sem_matricula";
  divida_total: number;
  matricula_id?: string | null;
  telefone_responsavel?: string | null;
  // Campos que só existem no resultado da busca (a rota devolve-os; o dossiê
  // usa `turma_codigo` e `divida_total`). Opcionais para que ambos os
  // consumidores partilhem o mesmo tipo.
  bi_numero?: string | null;
  /** Turma tal como a busca a devolve. */
  turma?: string | null;
  /** Dívida pré-calculada (`vw_financeiro_inadimplencia_top`). 0 = sem dívida
   *  conhecida; o dossiê continua a ser o valor autoritativo. */
  total_em_atraso?: number | null;
}

export interface Mensalidade {
  id: string;
  nome: string;
  preco: number;
  atrasada: boolean;
  referencia_mes?: number;
  referencia_ano?: number;
  origem_ano?: string | null;
  origem_matricula_id?: string | null;
  turma_id?: string | null;
  origem_turma?: string | null;
  tipo: "mensalidade";
}

export interface Servico {
  id: string;
  codigo: string;
  nome: string;
  preco: number;
  tipo: "servico";
  descricao?: string | null;
  documento_tipo?: string;
}

export type ItemCarrinho = Mensalidade | Servico;

export type MetodoPagamento = "cash" | "tpa" | "transfer" | "mcx" | "kiwk";

export interface BillingWindowIssue {
  turmaId: string;
  turmaLabel: string;
  anoLetivoId: string;
  anoLetivoLabel: string;
  dataInicio: string;
  dataFim: string;
  competencia: string;
}

const METODOS_UI: { id: MetodoPagamento; icon: React.ElementType; label: string }[] = [
  { id: "cash", icon: Banknote, label: "Numerário" },
  { id: "tpa", icon: CreditCard, label: "TPA" },
  { id: "transfer", icon: ArrowRightLeft, label: "Transfer." },
  { id: "mcx", icon: QrCode, label: "Multicaixa" },
  { id: "kiwk", icon: QrCode, label: "Kwik" },
];

function isDocServico(s: Servico): boolean {
  const text = `${s.codigo} ${s.nome} ${s.descricao ?? ""} ${s.documento_tipo ?? ""}`.toLowerCase();
  return ["doc", "declara", "documento", "certificado", "cartao", "cartão", "ficha"].some((term) => text.includes(term));
}

function isServicoRematricula(s: Servico): boolean {
  return s.codigo.trim().toUpperCase() === "SERV_REMATRICULA";
}

// Tipo que a API de emissão aceita, ou null se o serviço não emitir documento.
// O código do serviço é configurável por escola e não coincide com o enum da
// API (DOC_DECLARACAO_FREQ, DOC_CERTIFICADO_HABILITACOES, DOC_HISTORICO_ESCOLAR
// não são valores válidos) — daí passar pelo mapa canónico em vez de cortar o
// prefixo DOC_.
function getDocTipo(s: Servico): string | null {
  return getTipoDocumentoFromCodigo(s.documento_tipo ?? s.codigo);
}


function hrefEmissaoIndividual(alunoId: string | null, servico: Servico, anoLetivoId: string | null): string | null {
  const tipo = getDocTipo(servico);
  if (!alunoId || !isTipoDocumentoEmitivel(tipo)) return null;
  const params = new URLSearchParams({ alunoId, tipo });
  if (anoLetivoId) params.set("ano_letivo_id", anoLetivoId);
  return `/secretaria/documentos?${params.toString()}`;
}

function getDocumentoResumo(servico: Servico): string {
  if (servico.descricao?.trim()) return servico.descricao.trim();

  switch (getDocTipo(servico)) {
    case "declaracao_frequencia":
      return "Comprova frequência e matrícula ativa do aluno.";
    case "declaracao_notas":
      return "Declaração oficial com notas e aproveitamento escolar.";
    case "boletim_trimestral":
      return "Notas organizadas por trimestre para acompanhamento escolar.";
    case "cartao_estudante":
      return "Identificação estudantil para uso escolar.";
    case "ficha_inscricao":
      return "Ficha com os dados de inscrição do aluno.";
    case "comprovante_matricula":
      return "Comprovativo oficial da matrícula atual.";
    case "historico":
      return "Histórico escolar oficial do percurso académico.";
    case "certificado":
      return "Certificado de habilitações após conclusão elegível.";
    default:
      return "Documento escolar disponível para emissão.";
  }
}

// O mapa tipo-de-documento -> segmento de impressão vivia aqui e voltou a ser
// copiado no hub de documentos. Passou para @/lib/documentos/printUrl, que é
// agora a fonte única para os dois.

function getUnlockedMensalidadeIds(mensalidades: Mensalidade[], selectedIds: string[]): Set<string> {
  const sorted = [...mensalidades].sort((a, b) => {
    const competenciaA = (a.referencia_ano ?? 0) * 100 + (a.referencia_mes ?? 0);
    const competenciaB = (b.referencia_ano ?? 0) * 100 + (b.referencia_mes ?? 0);
    return competenciaA - competenciaB;
  });

  const unlocked = new Set<string>();
  const selectedSet = new Set(selectedIds);

  for (const m of sorted) {
    unlocked.add(m.id);
    if (!selectedSet.has(m.id)) {
      break;
    }
  }

  return unlocked;
}

function useAlunoSearch() {
  const [searchTerm, setSearchTerm] = useState("");
  const [alunosEncontrados, setAlunosEncontrados] = useState<AlunoDossier[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const debouncedTerm = useDebounce(searchTerm, 400);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const query = debouncedTerm.trim();
    if (!query) {
      setAlunosEncontrados([]);
      setIsSearching(false);
      abortRef.current?.abort();
      return;
    }

    setIsSearching(true);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    fetch(`/api/secretaria/balcao/alunos/search?query=${encodeURIComponent(query)}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then((response) => response.json().catch(() => ({})))
      .then((json) => {
        if (!controller.signal.aborted) {
          setAlunosEncontrados(json?.ok && Array.isArray(json.alunos) ? json.alunos : []);
        }
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (!controller.signal.aborted) setAlunosEncontrados([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsSearching(false);
      });

    return () => controller.abort();
  }, [debouncedTerm]);

  const clear = useCallback(() => {
    setSearchTerm("");
    setAlunosEncontrados([]);
  }, []);

  return { searchTerm, setSearchTerm, alunosEncontrados, isSearching, clear };
}

function useAlunoDossier(escolaId: string, academicYearId: string | null) {
  const [aluno, setAluno] = useState<AlunoDossier | null>(null);
  const [mensalidades, setMensalidades] = useState<Mensalidade[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [lastVerifiedAt, setLastVerifiedAt] = useState<Date | null>(null);
  const lastLoadedStudentRef = useRef<string | null>(null);
  // A result from another student or an older revalidation can never win.
  const requestGeneration = useRef(0);
  // O número de um ano lectivo não muda durante o atendimento: evita uma ida
  // extra ao servidor em cada releitura do saldo.
  const anoNumericoRef = useRef<{ id: string; ano: number } | null>(null);
  const partilhada = useContext(BalcaoLeituraContext);
  const partilhadaRef = useRef(partilhada);
  partilhadaRef.current = partilhada;

  const load = useCallback(
    async (alunoId: string, { reutilizar = false } = {}): Promise<boolean> => {
      const generation = ++requestGeneration.current;
      // Só ao abrir um separador. Confirmar um saldo vai sempre ao servidor.
      const leitura = partilhadaRef.current;
      const chave = `dossier:${escolaId}:${alunoId}:${academicYearId ?? "-"}`;
      const recente = reutilizar
        ? lerPartilhada<{ aluno: AlunoDossier; mensalidades: Mensalidade[]; em: Date }>(leitura, chave)
        : null;
      if (recente) {
        setAluno(recente.aluno);
        setMensalidades(recente.mensalidades);
        setLastVerifiedAt(recente.em);
        setLoadError(false);
        setLoading(false);
        lastLoadedStudentRef.current = alunoId;
        return true;
      }
      if (!reutilizar) leitura?.delete(chave);
      if (lastLoadedStudentRef.current !== alunoId) {
        setAluno(null);
        setMensalidades([]);
        setLastVerifiedAt(null);
      }
      setLoading(true);
      setLoadError(false);
      try {
        const supabase = createClient();
        let dossierRpc = "get_aluno_dossier";
        let targetAcademicYear: number | null = null;
        let dossierArgs: Record<string, unknown> = {
          p_escola_id: escolaId,
          p_aluno_id: alunoId,
        };

        // The contextual RPC expects the numeric academic year, while the UI
        // carries the academic-year UUID in `ano_letivo_id`.
        if (academicYearId) {
          let numericYear = anoNumericoRef.current?.id === academicYearId ? anoNumericoRef.current.ano : NaN;
          if (!Number.isInteger(numericYear)) {
            const { data: year } = await supabase
              .from("anos_letivos")
              .select("ano")
              .eq("escola_id", escolaId)
              .eq("id", academicYearId)
              .maybeSingle();
            numericYear = year ? Number(year.ano) : NaN;
          }
          if (Number.isInteger(numericYear)) {
            anoNumericoRef.current = { id: academicYearId, ano: numericYear };
            targetAcademicYear = numericYear;
            dossierRpc = "get_aluno_dossier_contextual";
            dossierArgs = { ...dossierArgs, p_ano_letivo: numericYear };
          }
        }

        const baseDossierArgs = { p_escola_id: escolaId, p_aluno_id: alunoId };
        const [contextResult, financialResult, previousResult] = await Promise.all([
          (supabase as any).rpc(dossierRpc, dossierArgs),
          dossierRpc === "get_aluno_dossier_contextual"
            ? (supabase as any).rpc("get_aluno_dossier", baseDossierArgs)
            : Promise.resolve(null),
          targetAcademicYear !== null
            ? supabase
                .from("matriculas")
                .select("id, ano_letivo, status, turma_id")
                .eq("escola_id", escolaId)
                .eq("aluno_id", alunoId)
                .lt("ano_letivo", targetAcademicYear)
                .in("status", ["ativo", "ativa", "active", "pendente", "aprovado", "aprovada", "transferido", "concluido", "concluida"])
                .order("ano_letivo", { ascending: false })
                .limit(1)
                .maybeSingle()
            : Promise.resolve(null),
        ]);

        if (contextResult.error) throw contextResult.error;
        if (financialResult?.error) throw financialResult.error;

        const raw = (contextResult.data ?? {}) as any;
        const financialRaw = (financialResult?.data ?? raw) as any;
        const perfil = raw.perfil ?? raw.aluno ?? {};
        const financeiro = financialRaw.financeiro ?? raw.financeiro ?? {};
        const historico = Array.isArray(raw.historico) ? raw.historico : [];
        const atual = raw.matricula_ativa ?? historico[0] ?? {};
        const divida = Number(financeiro.total_em_atraso ?? raw.aluno?.divida_total ?? 0);
        let matriculaOrigem = historico
          .filter((item: any) => targetAcademicYear !== null && Number(item.ano_letivo) < targetAcademicYear)
          .sort((a: any, b: any) => Number(b.ano_letivo ?? 0) - Number(a.ano_letivo ?? 0))[0] ?? null;
        matriculaOrigem = previousResult?.data ?? matriculaOrigem;

        // The dossier header must describe the active/current registration.
        // The previous matrícula is kept separately for the rematricula
        // operation; mixing its turma with the current classe produced e.g.
        // “Turma 2ª Classe” alongside “Classe 3ª Classe”.
        const turmaAtualId = atual.turma_id ?? matriculaOrigem?.turma_id ?? null;
        let turmaAtualCodigo = atual.turma_codigo ? String(atual.turma_codigo) : null;
        if (!turmaAtualCodigo && turmaAtualId) {
          const { data: turmaOrigem } = await supabase
            .from("turmas")
            .select("nome, turma_codigo")
            .eq("escola_id", escolaId)
            .eq("id", turmaAtualId)
            .maybeSingle();
          turmaAtualCodigo = turmaOrigem
            ? String(turmaOrigem.turma_codigo ?? turmaOrigem.nome ?? "Turma")
            : null;
        }

        if (generation !== requestGeneration.current) return false;
        const proximoAluno: AlunoDossier = {
          id: String(raw.aluno?.id ?? alunoId),
          nome: String(perfil.nome_completo ?? perfil.nome ?? raw.aluno?.nome ?? "Aluno"),
          foto_url: perfil.foto_url ? String(perfil.foto_url) : null,
          numero_processo: String(perfil.numero_processo ?? raw.aluno?.numero_processo ?? "-"),
          turma_codigo: turmaAtualCodigo,
          turma_id: atual.turma_id ? String(atual.turma_id) : null,
          curso_codigo: atual.curso_codigo ? String(atual.curso_codigo) : null,
          classe: atual.classe ? String(atual.classe) : null,
          status_financeiro: divida > 0 ? "inadimplente" : "em_dia",
          divida_total: divida,
          telefone_responsavel: perfil.telefone_responsavel ?? perfil.responsavel_contato ?? perfil.encarregado_telefone ?? null,
          // The dossier RPC returns the active registration as `{ id }`;
          // older payloads used `{ matricula_id }`. The rematricula status
          // endpoint needs the registration UUID in either case.
          matricula_id: matriculaOrigem?.id
            ? String(matriculaOrigem.id)
            : null,
        };
        setAluno(proximoAluno);

        const rawMensalidades = (financeiro.mensalidades ?? raw.mensalidades ?? []) as Array<Record<string, unknown>>;
        const mensalidadeIds = rawMensalidades
          .map((m) => (m.id ? String(m.id) : ""))
          .filter(Boolean);
        const { data: origins, error: originsError } = mensalidadeIds.length > 0
          ? await supabase
              .from("mensalidades")
              .select("id, matricula_id, turma_id, ano_letivo")
              .eq("escola_id", escolaId)
              .in("id", mensalidadeIds)
          : { data: [], error: null };
        if (originsError) throw originsError;
        const originById = new Map((origins ?? []).map((origin) => [String(origin.id), origin] as const));
        if (mensalidadeIds.some(id => !originById.has(id))) throw new Error("Não foi possível confirmar a origem das mensalidades.");
        const turmaIds = (origins ?? [])
          .map((origin) => origin.turma_id)
          .filter((id): id is string => Boolean(id));
        const { data: originTurmas } = turmaIds.length > 0
          ? await supabase.from("turmas").select("id, nome, turma_codigo").in("id", turmaIds)
          : { data: [] };
        const turmaById = new Map((originTurmas ?? []).map((turma) => [String(turma.id), turma] as const));

        const ms: Mensalidade[] = rawMensalidades
          .filter((m: any) => !m.status || ["pendente", "pago_parcial"].includes(String(m.status)))
          .map((m: any) => {
            const mes = Number(m.mes ?? m.mes_referencia ?? 0);
            const ano = Number(m.ano ?? m.ano_referencia ?? 0);
            const valor = Number(m.valor ?? m.preco ?? 0);
            const pago = Number(m.pago ?? m.valor_pago_total ?? 0);
            const vencimento = m.vencimento ?? m.data_vencimento;
            const origin = originById.get(String(m.id));
            const turma = origin?.turma_id ? turmaById.get(String(origin.turma_id)) : null;
            return {
              id: String(m.id),
              nome: mes && ano ? `Mensalidade ${new Date(0, mes - 1).toLocaleString("pt-PT", { month: "short" })}/${ano}` : String(m.nome ?? "Mensalidade"),
              preco: Math.max(0, valor - pago),
              atrasada: vencimento ? isOverdueRematriculaDebt({ status: m.status, valor, valor_pago_total: pago, data_vencimento: String(vencimento) }) : Boolean(m.atrasada),
              referencia_mes: mes || undefined,
              referencia_ano: ano || undefined,
              origem_ano: origin?.ano_letivo ? String(origin.ano_letivo) : null,
              origem_matricula_id: origin?.matricula_id ? String(origin.matricula_id) : null,
              turma_id: origin?.turma_id ? String(origin.turma_id) : null,
              origem_turma: turma ? String(turma.turma_codigo ?? turma.nome ?? "Turma") : null,
              tipo: "mensalidade" as const,
            };
          })
          .filter((m: Mensalidade) => m.preco > 0)
          .sort((a, b) => {
            const aKey = Number(a.referencia_ano ?? 0) * 100 + Number(a.referencia_mes ?? 0);
            const bKey = Number(b.referencia_ano ?? 0) * 100 + Number(b.referencia_mes ?? 0);
            return aKey - bKey;
          });
        if (generation !== requestGeneration.current) return false;
        setMensalidades(ms);
        lastLoadedStudentRef.current = alunoId;
        const em = new Date();
        setLastVerifiedAt(em);
        setLoadError(false);
        guardarPartilhada(leitura, chave, { aluno: proximoAluno, mensalidades: ms, em });
        return true;
      } catch {
        if (generation === requestGeneration.current) {
          setLoadError(true);
          // Keep the last confirmed snapshot visible (but inert) on refresh
          // failure; never treat stale financial data as an updated saldo.
          if (lastLoadedStudentRef.current !== alunoId) {
            setAluno(null);
            setMensalidades([]);
          }
        }
        return false;
      } finally {
        if (generation === requestGeneration.current) setLoading(false);
      }
    },
    [escolaId, academicYearId]
  );

  const clear = useCallback(() => {
    requestGeneration.current += 1;
    lastLoadedStudentRef.current = null;
    setAluno(null);
    setMensalidades([]);
    setLastVerifiedAt(null);
    setLoadError(false);
    setLoading(false);
  }, []);

  return { aluno, mensalidades, loading, loadError, lastVerifiedAt, load, clear };
}

function useServicos(escolaId: string) {
  const { error } = useToast();
  const partilhada = useContext(BalcaoLeituraContext);
  const [servicos, setServicos] = useState<Servico[]>([]);

  useEffect(() => {
    let alive = true;
    const chave = `servicos:${escolaId}`;
    const recentes = lerPartilhada<Servico[]>(partilhada, chave);
    if (recentes) {
      setServicos(recentes);
      return;
    }

    async function fetchServicos() {
      try {
        const supabase = createClient();
        const { data, error: queryError } = await supabase
          .from("servicos_escola")
          .select("id, codigo, nome, descricao, valor_base")
          .eq("escola_id", escolaId)
          .eq("ativo", true);

        if (!alive) return;
        if (queryError) {
          error("Erro ao carregar serviços.");
          setServicos([]);
          return;
        }

        const proximos = (data ?? []).map((service) => ({
          id: service.id,
          codigo: service.codigo,
          nome: service.nome,
          descricao: service.descricao,
          preco: Number(service.valor_base ?? 0),
          tipo: "servico" as const,
        }));
        setServicos(proximos);
        guardarPartilhada(partilhada, chave, proximos);
      } catch {
        if (alive) {
          setServicos([]);
          error("Erro ao carregar serviços.");
        }
      }
    }
    if (escolaId) void fetchServicos();

    return () => {
      alive = false;
    };
    // `useToast` creates action functions per render; including `error` here
    // would refetch the catalogue after every state update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [escolaId]);

  return servicos;
}

function useCarrinho() {
  const [itens, setItens] = useState<ItemCarrinho[]>([]);
  const [metodo, setMetodoState] = useState<MetodoPagamento>("tpa");
  const [detalhes, setDetalhesState] = useState({ referencia: "", evidencia_url: "", gateway_ref: "" });
  const [valorRecebido, setValorRecebido] = useState("");

  const setDetalhes = useCallback((patch: Partial<typeof detalhes>) => {
    setDetalhesState((prev) => ({ ...prev, ...patch }));
  }, []);

  const adicionar = useCallback((item: ItemCarrinho) => {
    setItens((prev) => {
      if (prev.some((i) => i.id === item.id && i.tipo === item.tipo)) return prev;
      return [...prev, item];
    });
  }, []);

  const remover = useCallback((id: string, tipo: string) => {
    setItens((prev) => prev.filter((i) => !(i.id === id && i.tipo === tipo)));
  }, []);

  /** Mantém a selecção depois de reler o saldo, sem cobrar valores antigos. */
  const reconciliar = useCallback((mensalidades: Mensalidade[]) => {
    setItens((prev) => reconciliarItensComSaldo(prev, mensalidades));
  }, []);

  const limpar = useCallback(() => {
    setItens([]);
    setValorRecebido("");
    setDetalhesState({ referencia: "", evidencia_url: "", gateway_ref: "" });
  }, []);

  const total = useMemo(() => itens.reduce((acc, item) => acc + item.preco, 0), [itens]);
  const setMetodo = useCallback((next: MetodoPagamento) => {
    setMetodoState(next);
    setValorRecebido(next === "cash" && total > 0 ? String(total) : "");
  }, [total]);

  const valorNum = Number(valorRecebido) || 0;
  const troco = Math.max(0, valorNum - total);

  useEffect(() => {
    if (metodo !== "cash" || total <= 0) return;
    setValorRecebido((current) => {
      const currentValue = Number(current) || 0;
      return currentValue < total ? String(total) : current;
    });
  }, [metodo, total]);

  const disabledReason = useMemo(() => {
    if (itens.length === 0) return "Selecione pelo menos uma cobrança.";
    if (metodo === "tpa" && !detalhes.referencia.trim()) return "Informe a referência do TPA.";
    if (metodo === "transfer" && !detalhes.evidencia_url.trim()) return "Adicione o comprovativo da transferência.";
    if (metodo === "cash" && total > 0 && valorNum < total) {
      return `Informe o valor recebido. Faltam ${kwanza.format(total - valorNum)}.`;
    }
    return null;
  }, [itens.length, metodo, detalhes.referencia, detalhes.evidencia_url, total, valorNum]);

  const prontoParaPagar = disabledReason === null;

  return {
    itens,
    total,
    metodo,
    setMetodo,
    detalhes,
    setDetalhes,
    valorRecebido,
    setValorRecebido,
    valorNum,
    troco,
    prontoParaPagar,
    disabledReason,
    adicionar,
    remover,
    reconciliar,
    limpar,
  };
}

function useAuditTrail() {
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<"aluno" | "todos">("aluno");
  const [entries, setEntries] = useState<Array<{ created_at: string; action: string; entity?: string; portal?: string }>>([]);
  const [loading, setLoading] = useState(false);

  // Último alvo pedido. Sem isto, alternar o âmbito não conseguia reler: quem
  // chama teria de repetir os argumentos, e a closure ainda teria o `scope`
  // antigo (o setState é assíncrono).
  const alvoRef = useRef<{ alunoId?: string; matriculaId?: string | null }>({});

  const carregar = useCallback(
    async (alvo: { alunoId?: string; matriculaId?: string | null }, ambito: "aluno" | "todos") => {
      setLoading(true);
      try {
        const supabase = createClient();
        let query = supabase.from("audit_logs").select("created_at, action, entity, portal").order("created_at", { ascending: false }).limit(15);
        if (ambito === "aluno" && alvo.alunoId) {
          query = query.eq("entity_id", alvo.alunoId);
        }
        const { data } = await query;
        setEntries(
          (data ?? []).map((entry) => ({
            created_at: entry.created_at ?? "",
            action: entry.action ?? "",
            ...(entry.entity ? { entity: entry.entity } : {}),
            ...(entry.portal ? { portal: entry.portal } : {}),
          })),
        );
      } catch {
        setEntries([]);
      } finally {
        setLoading(false);
      }
    },
    []
  );

  const fetch = useCallback(async (alunoId?: string, matriculaId?: string | null) => {
    alvoRef.current = { alunoId, matriculaId };
    await carregar({ alunoId, matriculaId }, scope);
  }, [carregar, scope]);

  /** Relê só se o histórico estiver à vista; fechado, é lido quando se abre. */
  const actualizar = useCallback(async (alunoId?: string, matriculaId?: string | null) => {
    if (open) await fetch(alunoId, matriculaId);
  }, [fetch, open]);

  /** Alterna o âmbito E relê. Antes só mudava o rótulo, deixando a lista com os
   *  registos do âmbito anterior. */
  const alternarScope = useCallback(async () => {
    const novo = scope === "aluno" ? "todos" : "aluno";
    setScope(novo);
    await carregar(alvoRef.current, novo);
  }, [carregar, scope]);

  return { open, setOpen, scope, setScope, alternarScope, entries, loading, fetch, actualizar };
}

function useCheckout({
  escolaId,
  aluno,
  carrinho,
  academicYearId,
  onSuccess,
}: {
  escolaId: string;
  aluno: AlunoDossier | null;
  carrinho: ReturnType<typeof useCarrinho>;
  academicYearId: string | null;
  onSuccess: () => Promise<boolean>;
}) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [billingWindowIssue, setBillingWindowIssue] = useState<BillingWindowIssue | null>(null);
  const [printQueue, setPrintQueue] = useState<Array<{ label: string; url: string }>>([]);
  const [receiptNotice, setReceiptNotice] = useState<{ scope: string; receipt: BalcaoReceiptStatus; paymentId: string | null } | null>(null);
  const receiptScope = JSON.stringify([escolaId, aluno?.id, academicYearId]);
  const confirmedReceipt = receiptNotice?.scope === receiptScope ? receiptNotice.receipt : null;
  const receiptRecovery = useRef<AbortController | null>(null);
  const [recoveringReceipt, setRecoveringReceipt] = useState(false);
  useEffect(() => {
    setRecoveringReceipt(false);
    return () => { receiptRecovery.current?.abort(); receiptRecovery.current = null; };
  }, [receiptNotice, receiptScope]);
  const checkoutRequestRef = useRef<{ fingerprint: string; key: string; fiscal: boolean; attempts: number } | null>(null);
  const submittingRef = useRef(false);
  const [fiscalContext, setFiscalContext] = useState<{ scope: string; saved: SavedAcquirer[]; status: "enabled" | "disabled" | "unavailable" } | null>(null);
  const [fiscalSelection, setFiscalSelection] = useState<{ scope: string; selection: AcquirerSelection | null } | null>(null);
  const fiscalOptIn = process.env.NEXT_PUBLIC_FISCAL_ACQUIRER_SANDBOX === "1";
  const fiscalEnabled = fiscalContext?.scope === receiptScope && fiscalContext.status === "enabled";
  const fiscalBlocked = fiscalOptIn && Boolean(aluno?.id) &&
    (fiscalContext?.scope !== receiptScope || fiscalContext.status === "unavailable");
  const acquirer = fiscalSelection?.scope === receiptScope ? fiscalSelection.selection : null;
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_FISCAL_ACQUIRER_SANDBOX !== "1" || !aluno?.id) return;
    let cancelled = false;
    const client = createClient();
    void (async () => {
      const { data, error: fiscalError } = await (client as any).rpc("fiscal_acquirer_read_sandbox", {
        p_escola: escolaId, p_aluno: aluno.id,
      });
      if (!cancelled) {
        const status = !fiscalError && data ? "enabled"
          : fiscalError?.message === "FISCAL_ACQUIRER_SANDBOX_DISABLED" ? "disabled" : "unavailable";
        setFiscalContext({ scope: receiptScope, status, saved: status === "enabled" && data.default ? [data.default] : [] });
      }
    })();
    return () => { cancelled = true; };
  }, [escolaId, aluno?.id, receiptScope]);
  const selectAcquirer = (selection: AcquirerSelection | null) => setFiscalSelection({ scope: receiptScope, selection });
  // Serviços que emitem documento e acabaram de ser pagos. O carrinho é limpo no
  // sucesso, e sem isto o item pago desaparecia do ecrã sem forma de emitir o
  // documento — que é exactamente o que faltava ao pagar uma declaração.
  const [pagos, setPagos] = useState<Servico[]>([]);
  const [pendentes, setPendentes] = useState<Servico[]>([]);
  const { success, error } = useToast();

  const checkout = useCallback(async (): Promise<boolean> => {
    if (!aluno || !carrinho.prontoParaPagar || submittingRef.current) return false;
    if (fiscalBlocked) { error("Não foi possível confirmar o contexto fiscal. Reabra o atendimento."); return false; }
    if (fiscalEnabled && !acquirer) {
      error("Seleccione o adquirente fiscal antes de confirmar.");
      return false;
    }
    // Um rascunho antigo ainda pode conter serviços documentais no carrinho.
    // Não permitir um segundo checkout para o mesmo serviço. O operador
    // remove o item e processa-o na Central, preservando os restantes itens.
    if (carrinho.itens.some((item) =>
      item.tipo === "servico" && isTipoDocumentoEmitivel(getDocTipo(item))
    )) {
      error("Documentos são cobrados e emitidos na Central de Documentos. Remova-os do carrinho para continuar com os demais pagamentos.");
      return false;
    }
    receiptRecovery.current?.abort();
    setReceiptNotice(null);
    submittingRef.current = true;
    setIsSubmitting(true);

    try {
      const checkoutPayload = {
        escola_id: escolaId,
        aluno_id: aluno.id,
        matricula_id: aluno.matricula_id,
        ano_letivo_id: academicYearId,
        metodo_pagamento: carrinho.metodo,
        detalhes: carrinho.detalhes,
        itens: carrinho.itens,
      };
      const fingerprint = JSON.stringify([checkoutPayload, acquirer]);
      if (checkoutRequestRef.current?.fiscal && checkoutRequestRef.current.fingerprint !== fingerprint) {
        error("Existe um checkout fiscal por confirmar. Retome os dados originais antes de iniciar outro pagamento.");
        return false;
      }
      if (!checkoutRequestRef.current || checkoutRequestRef.current.fingerprint !== fingerprint) {
        checkoutRequestRef.current = {
          fingerprint,
          key: crypto.randomUUID(),
          fiscal: Boolean(acquirer),
          attempts: 0,
        };
      }

      const attempt = checkoutRequestRef.current;
      attempt.attempts += 1;
      const response = await fetch("/api/secretaria/pagamentos/processar", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": checkoutRequestRef.current.key,
        },
        body: JSON.stringify({
          ...checkoutPayload,
          ...(acquirer ? { fiscal_checkout: { checkoutKey: checkoutRequestRef.current.key, selection: acquirer } } : {}),
        }),
      });

      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json.ok) {
        if (attempt.fiscal && checkoutRequestRef.current === attempt && canReleaseRejectedCheckout(attempt, response.status, json)) {
          checkoutRequestRef.current = null;
        }
        if (json.code === "MONTH_OUTSIDE_ACADEMIC_YEAR" && json.context?.turma_id) {
          const item = carrinho.itens.find(
            (candidate): candidate is Mensalidade => candidate.tipo === "mensalidade" && candidate.turma_id === json.context.turma_id,
          );
          setBillingWindowIssue({
            turmaId: String(json.context.turma_id),
            turmaLabel: item?.origem_turma || "Turma selecionada",
            anoLetivoId: String(json.context.ano_letivo_id || academicYearId || ""),
            anoLetivoLabel: String(json.context.ano || json.context.ano_letivo_id || academicYearId || "Ano letivo atual"),
            dataInicio: String(json.context.data_inicio_permitida || "").slice(0, 10),
            dataFim: String(json.context.data_fim_permitida || "").slice(0, 10),
            competencia: String(json.context.competencia || ""),
          });
        }
        throw new Error(json.error || "Erro ao processar pagamento");
      }

      const receipt = resolveBalcaoReceipt(json.recibo);
      const documentosDoCheckout = carrinho.itens.filter(
        (item): item is Servico => item.tipo === "servico" && getDocTipo(item) !== null,
      );
      const settlement = resolveCheckoutPaymentState(json);

      // Never expose a settled/approved display until the authoritative
      // payment/saldo has been read back. A failed read is a recoverable
      // outcome, not permission to replay the financial mutation.
      const verified = await onSuccess();
      if (!verified) {
        setPagos([]);
        setPendentes(documentosDoCheckout);
        checkoutRequestRef.current = null;
        carrinho.limpar();
        error("Pagamento registado, mas não foi possível atualizar o saldo. Reabra o atendimento para conferir o estado antes de continuar.");
        return true;
      }
      if (settlement.state === "settled") {
        setReceiptNotice({ scope: receiptScope, receipt, paymentId: getBalcaoReceiptPaymentId(json) });
        if (receipt.state === "available") {
          // Antes isto era um `window.open` sem verificação nenhuma: com popups
          // bloqueados o comprovativo de um pagamento já recebido desaparecia sem
          // qualquer aviso. Agora, se não abrir, fica na fila de impressão.
          const impressao = abrirParaImpressao(receipt.url);
          if (!impressao.ok) {
            setPrintQueue((prev) => [
              { label: `Recibo — ${aluno.nome}`, url: impressao.url },
              ...prev,
            ]);
          }
        }

        setPagos(documentosDoCheckout);
        setPendentes([]);
        success("Pagamento confirmado com sucesso.");
      } else {
        // O backend pode aceitar/registar uma transação que ainda não está
        // liquidada (TPA, transferência, MCX/Kwik). Isso NÃO libera o documento.
        setPagos([]);
        setPendentes(documentosDoCheckout);
        success(
          settlement.state === "pending"
            ? "Pagamento registado. Aguarda validação antes de liberar documentos."
            : "Pagamento registado. Confirme o estado antes de emitir documentos.",
        );
      }
      setBillingWindowIssue(null);
      checkoutRequestRef.current = null;
      carrinho.limpar();
      return true;
    } catch (err) {
      error(err instanceof Error ? err.message : "Nao foi possivel concluir o pagamento.");
      return false;
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }, [aluno, carrinho, escolaId, academicYearId, receiptScope, onSuccess, success, error, fiscalEnabled, fiscalBlocked, acquirer]);

  const recoverReceipt = async () => {
    const notice = receiptNotice;
    if (!notice || notice.scope !== receiptScope || !notice.paymentId ||
        notice.receipt.state !== "unavailable" || receiptRecovery.current) return;
    const controller = new AbortController();
    receiptRecovery.current = controller;
    setRecoveringReceipt(true);
    try {
      const url = await findIssuedOperationalReceiptByPayment(notice.paymentId, {
        escolaId, signal: controller.signal, attempts: 3,
      });
      if (controller.signal.aborted) return;
      const receipt = resolveBalcaoReceipt({ ok: true, print_url: url });
      if (receipt.state === "available") {
        setReceiptNotice(current => current === notice ? { ...current, receipt } : current);
      } else {
        error("O recibo ainda está indisponível. Não repita o pagamento.");
      }
    } catch {
      if (!controller.signal.aborted) error("Não foi possível consultar o recibo. Não repita o pagamento.");
    } finally {
      if (receiptRecovery.current === controller) {
        receiptRecovery.current = null;
        setRecoveringReceipt(false);
      }
    }
  };

  const saveBillingWindow = useCallback(async (dataFim: string) => {
    if (!billingWindowIssue) return false;
    try {
      const response = await fetch(`/api/secretaria/turmas/${billingWindowIssue.turmaId}/janela-cobranca`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data_inicio: billingWindowIssue.dataInicio, data_fim: dataFim }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json.ok) throw new Error(json.error || "Não foi possível guardar a janela.");
      setBillingWindowIssue((current) => current ? { ...current, dataFim } : current);
      success("Janela de cobrança atualizada. Pode tentar o pagamento novamente.");
      return true;
    } catch (err) {
      error(err instanceof Error ? err.message : "Não foi possível guardar a janela.");
      return false;
    }
  }, [billingWindowIssue, error, success]);


  return {
    isSubmitting,
    fiscalEnabled,
    fiscalBlocked,
    fiscalSaved: fiscalContext?.scope === receiptScope ? fiscalContext.saved : [],
    acquirer,
    selectAcquirer,
    fiscalScope: receiptScope,
    printQueue,
    setPrintQueue,
    confirmedReceipt,
    canRecoverReceipt: receiptNotice?.scope === receiptScope && Boolean(receiptNotice.paymentId),
    recoveringReceipt,
    recoverReceipt,
    setReceiptNotice,
    pagos,
    setPagos,
    pendentes,
    setPendentes,
    checkout,
    billingWindowIssue,
    setBillingWindowIssue,
    saveBillingWindow,
  };
}

function Avatar({ url, nome, size = "md" }: { url?: string | null; nome?: string | null; size?: "sm" | "md" | "lg" }) {
  const dim = size === "lg" ? "h-14 w-14" : size === "sm" ? "h-9 w-9" : "h-10 w-10";
  const txt = size === "lg" ? "text-lg" : "text-sm";
  return (
    <div className={`${dim} rounded-2xl bg-emerald/10 border border-emerald/20 flex items-center justify-center overflow-hidden flex-shrink-0`}>
      {url ? (
        <img src={url} alt="" className="h-full w-full object-cover" />
      ) : (
        <span className={`font-black text-emerald ${txt}`}>{(nome ?? "?").charAt(0).toUpperCase()}</span>
      )}
    </div>
  );
}

function StatusPill({ status }: { status: "em_dia" | "inadimplente" | "sem_matricula" }) {
  return status === "inadimplente" ? (
    <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[10px] font-bold text-rose-700 uppercase tracking-wide">
      Inadimplente
    </span>
  ) : status === "sem_matricula" ? (
    <span className="inline-flex items-center rounded-full border border-border bg-muted px-2.5 py-0.5 text-[10px] font-bold text-muted-foreground uppercase tracking-wide">
      Sem matricula
    </span>
  ) : (
    <span className="inline-flex items-center rounded-full border border-emerald/20 bg-emerald/10 px-2.5 py-0.5 text-[10px] font-bold text-emerald uppercase tracking-wide">
      Em dia
    </span>
  );
}

function SecaoLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-2 pl-1 font-mono">
      {children}
    </p>
  );
}

/**
 * Código interno do estado da rematrícula, em monoespaçado e discreto.
 *
 * Existe para que quem está ao balcão possa dizer ao suporte exactamente em que
 * estado o sistema parou, sem que esse jargão ocupe o lugar do título — que
 * passa a ser uma frase em português corrente.
 */
function CodigoEstado({ estado }: { estado: string }) {
  return (
    <details className="mt-2 text-[11px] text-amber-900">
      <summary className="cursor-pointer font-medium">Detalhes para suporte</summary>
      <code className="mt-1 block break-all font-mono text-[10px]">{estado}</code>
    </details>
  );
}

type OperacaoCopy = {
  /** Título em português corrente — o que está a acontecer. */
  titulo: string;
  /** O que o operador deve fazer a seguir. */
  descricao: string;
};

/**
 * Texto de cada estado de rematrícula.
 *
 * Antes vivia numa cadeia de ternários aninhados dentro do JSX, onde o estado
 * interno (`DEBT_BLOCKED`, `SOURCE_RECORD_REQUIRED`, …) aparecia como
 * diagnóstico. Aqui cada estado tem título e instrução próprios, e um `Record`
 * sobre a união garante que acrescentar um estado ao hook sem lhe dar texto
 * não compila.
 */
const ESTADO_OPERACAO: Record<RematriculaCardState | "CHECKING", OperacaoCopy> = {
  READY: {
    titulo: "Rematrícula escolar",
    descricao: "Selecione a turma de destino.",
  },
  ACADEMIC_PENDING: {
    titulo: "Notas por concluir",
    descricao: "Reveja as notas pendentes.",
  },
  ACADEMIC_REVIEW_REQUIRED: {
    titulo: "Recurso por resolver",
    descricao: "Consulte o recurso pendente.",
  },
  ACADEMIC_CONDITIONAL_BLOCKED: {
    titulo: "Inscrição condicional pendente",
    descricao: "Consulte a pendência académica.",
  },
  ACADEMIC_ATTENDANCE_REVIEW_REQUIRED: {
    titulo: "Faltas por rever",
    descricao: "Reveja a frequência do aluno.",
  },
  ACADEMIC_DISCIPLINARY_REVIEW_REQUIRED: {
    titulo: "Decisão disciplinar pendente",
    descricao: "Consulte a decisão da direção.",
  },
  ACADEMIC_NOT_APPROVED: {
    titulo: "Progressão indisponível",
    descricao: "Consulte o resultado académico.",
  },
  ACADEMIC_CYCLE_COMPLETED: {
    titulo: "Ciclo concluído",
    descricao: "Consulte os documentos finais.",
  },
  RECONFIRMATION_REQUIRED: {
    titulo: "Pagar taxa de rematrícula",
    descricao: "Conclua apenas a taxa de rematrícula.",
  },
  DOCUMENT_PENDING: {
    titulo: "Comprovativo por emitir",
    descricao: "Emita o comprovativo.",
  },
  ACADEMIC_HISTORY_PENDING: {
    titulo: "Histórico por concluir",
    descricao: "Conclua o registo académico de origem.",
  },
  FINALIST_PENDING: {
    titulo: "Continuidade por definir",
    descricao: "Confirme o próximo percurso do aluno.",
  },
  CHECKING: {
    titulo: "A verificar rematrícula…",
    descricao: "",
  },
  ALREADY_COMPLETED: {
    titulo: "Rematrícula concluída",
    descricao: "Sem nova cobrança.",
  },
  DEBT_BLOCKED: {
    titulo: "Saldo em atraso",
    descricao: "Regularize o saldo antes de continuar.",
  },
  PRICE_NOT_CONFIGURED: {
    titulo: "Taxa por configurar",
    descricao: "Defina o valor da taxa.",
  },
  DESTINATION_ENROLLED: {
    titulo: "Já matriculado",
    descricao: "Consulte a matrícula de destino.",
  },
  SOURCE_RECORD_REQUIRED: {
    titulo: "Matrícula anterior em falta",
    descricao: "Confirme a matrícula de origem.",
  },
  WINDOW_CLOSED: {
    titulo: "Período encerrado",
    descricao: "Reabertura pela direção.",
  },
  TARGET_YEAR_NOT_CONFIGURED: {
    titulo: "Ano de destino por configurar",
    descricao: "Configure o ano e as turmas.",
  },
  PAYMENT_IN_PROGRESS: {
    titulo: "Pagamento em curso",
    descricao: "Verifique a liquidação. Não cobrar novamente.",
  },
  PENDING_ORDER_REVIEW: {
    titulo: "Pagamento por confirmar",
    descricao: "Verifique o pedido antes de nova cobrança.",
  },
  RECONCILIATION_REQUIRED: {
    titulo: "Pagamento confirmado · matrícula pendente",
    descricao: "Conclua a matrícula sem nova cobrança.",
  },
  LEGACY_REVIEW_REQUIRED: {
    titulo: "Pedido anterior por resolver",
    descricao: "Resolva o pedido anterior.",
  },
  ERROR: {
    titulo: "Situação académica indisponível",
    descricao: "Tente novamente.",
  },
};

function AlunoCard({ aluno, onTrocarAluno }: { aluno: AlunoDossier; onTrocarAluno: () => void }) {
  return (
    <section aria-label="Aluno em atendimento"
      className="xl:col-span-4 h-fit space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-start gap-3">
        <Avatar url={aluno.foto_url} nome={aluno.nome} size="lg" />
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-sm font-semibold text-foreground">{aluno.nome}</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {[
              aluno.numero_processo ? "Proc. " + aluno.numero_processo : null,
              aluno.classe || null,
              aluno.turma_codigo ? "Turma " + aluno.turma_codigo : null,
            ].filter(Boolean).join(" · ")}
          </p>
        </div>
        <button type="button" onClick={onTrocarAluno}
          className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl border border-border px-3 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber">
          <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden="true" /> Trocar
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <StatusPill status={aluno.status_financeiro} />
        {aluno.status_financeiro === "inadimplente" && (
          <strong className="text-sm font-semibold tabular-nums text-rose-700">
            {kwanza.format(aluno.divida_total)}
          </strong>
        )}
      </div>
    </section>
  );
}

function CommandCenterOverview({
  aluno,
  mensalidades,
  servicos,
  rematriculaState,
  onNavigate,
  onTrocarAluno,
}: {
  aluno: AlunoDossier;
  mensalidades: Mensalidade[];
  servicos: Servico[];
  rematriculaState: RematriculaCardState | "CHECKING" | null;
  onNavigate?: (actionId: BalcaoActionId) => void;
  onTrocarAluno: () => void;
}) {
  const overdue = mensalidades.filter((item) => item.atrasada && item.preco > 0);
  const overdueTotal = overdue.reduce((sum, item) => sum + item.preco, 0);
  const documents = servicos.filter(
    (service) => !isServicoRematricula(service) && isDocServico(service),
  );
  const rematriculaCopy = rematriculaState ? ESTADO_OPERACAO[rematriculaState] : null;

  const rematriculaActionable = new Set<RematriculaCardState | "CHECKING">([
    "READY",
    "ACADEMIC_PENDING",
    "ACADEMIC_REVIEW_REQUIRED",
    "ACADEMIC_CONDITIONAL_BLOCKED",
    "ACADEMIC_ATTENDANCE_REVIEW_REQUIRED",
    "ACADEMIC_DISCIPLINARY_REVIEW_REQUIRED",
    "ACADEMIC_NOT_APPROVED",
    "ACADEMIC_CYCLE_COMPLETED",
    "RECONFIRMATION_REQUIRED",
    "DOCUMENT_PENDING",
    "ACADEMIC_HISTORY_PENDING",
    "FINALIST_PENDING",
    "DEBT_BLOCKED",
    "RECONCILIATION_REQUIRED",
    "PENDING_ORDER_REVIEW",
    "LEGACY_REVIEW_REQUIRED",
  ]);

  const priority =
    overdue.length > 0
      ? {
          eyebrow: "Precisa de atenção",
          title: `${overdue.length} mensalidade${overdue.length === 1 ? "" : "s"} em atraso`,
          description: "",
          value: kwanza.format(overdueTotal),
          actionId: "payment" as BalcaoActionId,
          actionLabel: "Ver mensalidades",
          tone: "danger" as const,
        }
      : rematriculaState && rematriculaActionable.has(rematriculaState)
        ? {
            eyebrow: "Próxima ação",
            title: rematriculaCopy?.titulo ?? "Rematrícula",
            description: "",
            value: null,
            actionId: (rematriculaState === "DEBT_BLOCKED" ? "payment" : "reenrollment") as BalcaoActionId,
            actionLabel: rematriculaState === "DEBT_BLOCKED" ? "Ver saldo em atraso"
              : rematriculaState === "READY" ? "Continuar rematrícula"
              : rematriculaState === "RECONFIRMATION_REQUIRED" ? "Ver taxa"
              : rematriculaState === "DOCUMENT_PENDING" ? "Ver comprovativo"
              : "Ver situação académica",
            tone: "attention" as const,
          }
        : {
            eyebrow: "Situação atual",
            title: rematriculaState === "CHECKING" ? "A verificar situação…" :
              rematriculaState === null ? "Situação académica indisponível" :
              "Sem ação prioritária",
            description: "",
            value: null,
            actionId: null,
            actionLabel: null,
            tone: "success" as const,
          };

  const financeValue =
    aluno.status_financeiro === "inadimplente"
      ? (overdue.length > 0 ? "Em atraso" : kwanza.format(aluno.divida_total))
      : aluno.status_financeiro === "sem_matricula"
        ? "Sem matrícula"
        : "Em dia";

  const financeTone =
    aluno.status_financeiro === "inadimplente"
      ? "danger"
      : aluno.status_financeiro === "em_dia"
        ? "success"
        : "neutral";

  const rematriculaValue = rematriculaState
    ? (rematriculaCopy?.titulo ?? rematriculaState)
    : "Indisponível";

  const rematriculaTone =
    rematriculaState === "READY" || rematriculaState === "ALREADY_COMPLETED"
      ? "success"
      : rematriculaState === "DEBT_BLOCKED" ||
          rematriculaState === "ACADEMIC_NOT_APPROVED" ||
          rematriculaState === "ACADEMIC_CONDITIONAL_BLOCKED"
        ? "danger"
        : "neutral";

  const rows: Array<{
    id: BalcaoActionId;
    title: string;
    description: string;
    value: string;
    tone: "danger" | "success" | "neutral";
  }> = [
    {
      id: "payment",
      title: "Financeiro",
      description:
        overdue.length > 0
          ? `${overdue.length} cobrança${overdue.length === 1 ? "" : "s"} vencida${overdue.length === 1 ? "" : "s"}`
          : "",
      value: financeValue,
      tone: financeTone,
    },
    {
      id: "reenrollment",
      title: "Situação académica",
      description: "",
      value: rematriculaValue,
      tone: rematriculaTone,
    },
    {
      id: "document",
      title: "Documentos",
      description: "",
      value: documents.length > 0 ? `${documents.length} ${documents.length === 1 ? "disponível" : "disponíveis"}` : "Nenhum",
      tone: "neutral",
    },
  ];
  const secondaryRows = rows.filter((row) => row.id !== priority.actionId);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-foreground">Resumo</h2>
        <button type="button" onClick={onTrocarAluno}
          className="text-xs font-medium text-muted-foreground hover:text-foreground">
          Trocar aluno
        </button>
      </div>

      {priority.actionId && priority.actionLabel ? (
        <section aria-label="Próxima ação" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground">Próxima ação</p>
            <p className="mt-1 text-sm font-semibold text-foreground">{priority.title}</p>
            {priority.value && <p className="mt-1 text-sm font-medium tabular-nums text-foreground">{priority.value}</p>}
          </div>
          <button type="button" onClick={() => onNavigate?.(priority.actionId!)}
            className="min-h-10 rounded-xl bg-amber px-4 py-2.5 text-xs font-semibold text-white hover:brightness-95">
            {priority.actionLabel}
          </button>
        </section>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">{priority.title}</p>
      )}

      <section aria-label="Áreas do atendimento">
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          {secondaryRows.map((row, index) => (
            <button
              key={row.id}
              type="button"
              onClick={() => onNavigate?.(row.id)}
              className={[
                "flex min-h-12 w-full items-center justify-between gap-4 px-4 py-3 text-left transition hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber sm:px-5",
                index > 0 ? "border-t border-border" : "",
              ].join(" ")}
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{row.title}</p>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <span
                  className={[
                    "text-xs font-bold",
                    row.tone === "danger"
                      ? "text-rose-700"
                      : row.tone === "success"
                        ? "text-emerald"
                        : "text-muted-foreground",
                  ].join(" ")}
                >
                  {row.value}
                </span>
                <span aria-hidden="true" className="text-muted-foreground">›</span>
              </div>
            </button>
          ))}
        </div>
      </section>

      <button type="button" onClick={() => onNavigate?.("profile")}
        className="text-xs font-medium text-emerald hover:underline">
        Abrir ficha do aluno
      </button>
    </div>
  );
}

function Catalogo({
  mensalidades,
  servicos,
  view = "all",
  onAdicionarMensalidade,
  onAdicionarServico,
  onEmitirDocumento,
  emittingDocId,
  unlockedMensalidadeIds,
  selectedItemKeys,
  selectedTotal,
  rematriculaReady,
  rematriculaState,
  rematriculaPrice,
  rematriculaAnoLabel,
  rematriculaContextYear,
  rematriculaAcademic,
  rematriculaOrigemAno,
  rematriculaCanWriteGrades,
  rematriculaReconciliation,
  rematriculaCohort,
  raaMatriculaId,
  raaAlunoId,
  onLancarNota,
  onLancarNotaHistorica,
  onDocumentos,
  raaDocumentsOpen,
  onCloseRaaDocuments,
  reconcilingPedido,
  rematriculaError,
  onResolverPedido,
  onResolverReconciliacao,
  onCancelPendingPedido,
  onRefreshRematricula,
  onStartEnrollment,
  onRematricula,
  onRegularize,
  regularizando = false,
}: {
  mensalidades: Mensalidade[];
  servicos: Servico[];
  view?: "all" | "payment" | "document" | "reenrollment";
  onAdicionarMensalidade: (m: Mensalidade) => void;
  onAdicionarServico: (s: Servico) => Promise<void>;
  onEmitirDocumento: (s: Servico) => Promise<void>;
  emittingDocId: string | null;
  unlockedMensalidadeIds: Set<string>;
  selectedItemKeys: Set<string>;
  selectedTotal: number;
  rematriculaReady: boolean;
  /** `CHECKING` é rótulo sintético do cliente, para o intervalo antes de a
   *  primeira leitura da elegibilidade responder. */
  rematriculaState: RematriculaCardState | "CHECKING" | null;
  rematriculaPrice: number | null;
  rematriculaAnoLabel: string | null;
  rematriculaContextYear: { id: string; ano: number; label: string } | null;
  rematriculaAcademic: RaaBalcaoAcademic | null | undefined;
  rematriculaOrigemAno: number | null;
  rematriculaCanWriteGrades: boolean;
  rematriculaReconciliation?: { can_link_existing_enrollment?: boolean } | null;
  rematriculaCohort: { codigo: string; nome: string; modo: string } | null;
  raaMatriculaId: string | null;
  raaAlunoId: string | null;
  onLancarNota: (trimestre?: 1 | 2 | 3 | null, disciplinaId?: string | null) => void;
  onLancarNotaHistorica: (disciplinaId?: string | null) => void;
  onDocumentos: () => void;
  raaDocumentsOpen: boolean;
  onCloseRaaDocuments: () => void;
  reconcilingPedido: boolean;
  rematriculaError: string | null;
  onResolverPedido: () => Promise<void>;
  onResolverReconciliacao: () => void;
  onCancelPendingPedido: () => Promise<void>;
  onRefreshRematricula: () => Promise<unknown>;
  onStartEnrollment?: () => void;
  onRematricula: () => void;
  onRegularize: () => void;
  /** O painel de pagamento está a regularizar a dívida vencida. */
  regularizando?: boolean;
}) {
  const assistHost=useOperationalResolution();
  const pathname=usePathname();
  const schoolParam=getEscolaParamFromPath(pathname);
  const destinationPricesHref=assistHost?.available&&schoolParam&&rematriculaContextYear?.id?buildContextualPortalHref(schoolParam,"/financeiro/tabelas-mensalidade?"+new URLSearchParams({view:"precos",ano_letivo_id:rematriculaContextYear.id}).toString(),pathname):null;
  const atrasadas = useMemo(
    () => mensalidades
      .filter((m) => m.atrasada)
      .sort((a, b) => ((a.referencia_ano ?? 0) * 100 + (a.referencia_mes ?? 0)) - ((b.referencia_ano ?? 0) * 100 + (b.referencia_mes ?? 0))),
    [mensalidades],
  );
  const dividaHistorica = useMemo(() => ({
    count: atrasadas.length,
    total: atrasadas.reduce((total, mensalidade) => total + mensalidade.preco, 0),
  }), [atrasadas]);
  const correntes = useMemo(
    () => mensalidades
      .filter((m) => !m.atrasada)
      .sort((a, b) => ((a.referencia_ano ?? 0) * 100 + (a.referencia_mes ?? 0)) - ((b.referencia_ano ?? 0) * 100 + (b.referencia_mes ?? 0))),
    [mensalidades],
  );
  const documentos = useMemo(
    () => servicos.filter((s) => !isServicoRematricula(s) && isDocServico(s)),
    [servicos],
  );
  const extras = useMemo(
    () => servicos.filter((s) => !isServicoRematricula(s) && !isDocServico(s)),
    [servicos],
  );

  const servicoBtnCls = (busy: boolean) =>
    `p-3 rounded-xl border border-border/90 bg-muted/70 text-left transition-all hover:bg-card hover:border-amber hover:shadow-xs ${
      busy ? "opacity-50 cursor-not-allowed" : ""
    }`;

  const operacaoCopy = rematriculaState ? ESTADO_OPERACAO[rematriculaState] : null;
  // Settled payment plus an already enrolled destination is a linkage task,
  // not an invitation to choose another turma or force academic grades.
  const paidExistingDestination = view === "reenrollment" &&
    rematriculaState === "RECONCILIATION_REQUIRED" &&
    rematriculaReconciliation?.can_link_existing_enrollment === true;
  // A paid or pre-enrolled destination must never hide a separate origin
  // academic blocker. This changes presentation, not RAA eligibility.
  const academicBlocker = raaBalcaoPlan(
    raaBalcaoEffectiveStatus(rematriculaState, rematriculaAcademic),
  );
  const showAcademicResolution = !paidExistingDestination || Boolean(academicBlocker);
  const historicalRecovery = rematriculaOrigemAno !== null &&
    rematriculaContextYear !== null &&
    rematriculaOrigemAno === rematriculaContextYear.ano - 1 &&
    Boolean(raaMatriculaId);
  const selectedCount = selectedItemKeys.size;

  // The active enrollment wizard owns destination, quote and confirmation.
  // Do not repeat a second non-actionable "Pode continuar" card above it.
  if (view === "reenrollment" && rematriculaState === "READY") return null;

  return (
    <div className={`${view === "all" ? "xl:col-span-8" : "xl:col-span-12"} ${view === "reenrollment" ? "text-foreground" : "rounded-xl border border-border bg-card p-5 sm:p-6"}`}>
      {view === "payment" ? (
        <h2 className="mb-4 text-base font-black text-foreground">O que será pago agora?</h2>
      ) : view === "all" ? (
        <div className="mb-4 flex items-center gap-2">
          <Plus className="h-4 w-4 text-amber" />
          <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground font-mono">Adicionar item</p>
        </div>
      ) : null}

      {/* No painel de pagamentos o próprio Command Center já controla o scroll.
          Nos fluxos legados, preserva-se o limite interno anterior. */}
      <div className={view === "payment" ? "space-y-5" : view === "reenrollment" ? "mt-5 space-y-5" : "space-y-6 xl:max-h-[620px] xl:overflow-y-auto xl:pr-2"}>
        {(view === "all" || view === "payment") && dividaHistorica.total > 0 && (
          <div
            data-balcao-action="payment"
            className="flex flex-col gap-3 rounded-xl border border-rose-200 bg-rose-50/60 p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div>
              <p className="text-sm font-black text-rose-950">Saldo vencido</p>
              <p className="mt-0.5 text-xs text-rose-700">
                {dividaHistorica.count} mensalidade{dividaHistorica.count === 1 ? "" : "s"} em atraso · {kwanza.format(dividaHistorica.total)}
              </p>
              {regularizando ? (
                <p className="mt-1 text-xs text-rose-700">Regularização aberta no painel de pagamento. A sua selecção fica guardada.</p>
              ) : null}
            </div>
            {regularizando ? null : (
              <button
                type="button"
                onClick={onRegularize}
                className="min-h-11 shrink-0 rounded-xl bg-klasse-gold px-4 text-xs font-bold text-klasse-gold-900 transition hover:brightness-95"
              >
                Regularizar dívida
              </button>
            )}
          </div>
        )}
        {(view === "all" || view === "reenrollment") && rematriculaState && (
          <div data-balcao-action="reenrollment">
            <div className={["mb-2 flex items-center gap-3", view === "reenrollment" ? "justify-end" : "justify-between"].join(" ")}>
              {view === "all" ? <SecaoLabel>Operações escolares</SecaoLabel> : null}
              {view !== "reenrollment" && rematriculaAnoLabel && (
                <span className="rounded-full bg-muted px-2 py-1 text-[10px] font-bold text-muted-foreground">
                  Ano: {rematriculaAnoLabel}
                </span>
              )}
            </div>
            {rematriculaState === "DEBT_BLOCKED" ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-black text-rose-950">Mensalidades vencidas</p>
                  </div>
                  <button
                    type="button"
                    onClick={onRegularize}
                    className="shrink-0 rounded-xl bg-klasse-gold px-4 py-2.5 text-xs font-bold text-klasse-gold-900 transition hover:brightness-95"
                  >
                    Regularizar dívida
                  </button>
                </div>
              </div>
            ) : null}

            {rematriculaState === "PRICE_NOT_CONFIGURED" ? (
              <div className="rounded-xl border border-border bg-card p-4">
                <p className="text-sm leading-relaxed text-foreground">Reparei que ainda falta uma taxa de rematrícula válida para esta classe{rematriculaContextYear ? ` no ano ${rematriculaContextYear.label}` : ""}. Isso impede a confirmação da rematrícula.{!destinationPricesHref && " Peça ao responsável financeiro para configurar o valor."}</p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {destinationPricesHref&&<Link href={destinationPricesHref} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-3 py-2 text-xs font-semibold text-klasse-gold-900">Configurar preço (nova aba)</Link>}
                  <button type="button" onClick={()=>void onRefreshRematricula()} className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs font-medium text-foreground"><RefreshCw size={16}/> Verificar preço</button>
                </div>
              </div>
            ) : null}

            {rematriculaState === "ALREADY_COMPLETED" ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
                <p className="text-sm font-bold text-emerald-950">Rematrícula concluída</p>
                <p className="mt-1 text-xs text-emerald-800">
                  {rematriculaAnoLabel ?? "Ano atual"} · Não cobrar novamente.
                </p>
              </div>
            ) : null}

            {rematriculaState === "LEGACY_REVIEW_REQUIRED" ? (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                <strong className="block text-amber-950">Pedido antigo por resolver</strong>
                <p className="mt-1">
                  Pedido anterior sem ano letivo · Associe a{" "}
                  {rematriculaAnoLabel ?? "o ano atual"}, sem cobrar novamente.
                </p>
                <CodigoEstado estado="LEGACY_REVIEW_REQUIRED" />
                <button
                  type="button"
                  onClick={() => void onResolverPedido()}
                  disabled={reconcilingPedido}
                  className="mt-3 inline-flex w-full items-center justify-center rounded-lg bg-amber-600 px-3 py-2 font-bold text-white hover:bg-amber-700 disabled:cursor-wait disabled:opacity-60"
                >
                  {reconcilingPedido ? "A resolver o pedido…" : "Resolver e iniciar a rematrícula"}
                </button>
              </div>
            ) : null}
            {rematriculaState === "RECONCILIATION_REQUIRED" ? (
              <div className="mb-2 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  <div>
                    <strong className="block">{paidExistingDestination
                      ? "Pagamento confirmado · matrícula por concluir"
                      : "Pagamento confirmado · matrícula por concluir"}</strong>
                    <p className="mt-1 text-amber-900/80">{paidExistingDestination
                      ? "Concluir a matrícula existente, sem nova cobrança."
                      : "Resolva as pendências para concluir, sem cobrar novamente."}</p>
                    <CodigoEstado estado="RECONCILIATION_REQUIRED" />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void onResolverReconciliacao()}
                  disabled={reconcilingPedido}
                  className="mt-3 inline-flex w-full items-center justify-center rounded-lg bg-amber-600 px-3 py-2 font-bold text-white hover:bg-amber-700 disabled:cursor-wait disabled:opacity-60"
                >
                  {reconcilingPedido ? "A reconciliar…" :
                    paidExistingDestination ? "Concluir matrícula já paga" : "Resolver pendências e concluir"}
                </button>
              </div>
            ) : null}
            {rematriculaState === "PENDING_ORDER_REVIEW" ? (
              <div className="mb-2 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  <div>
                    <strong className="block">Pagamento iniciado mas não liquidado</strong>
                    <p className="mt-1 text-amber-900/80">
                      Tentativa de pagamento em aberto. Cancele-a antes de iniciar outra cobrança.
                    </p>
                    <CodigoEstado estado="PENDING_ORDER_REVIEW" />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void onCancelPendingPedido()}
                  disabled={reconcilingPedido}
                  className="mt-3 inline-flex w-full items-center justify-center rounded-lg bg-amber-600 px-3 py-2 font-bold text-white hover:bg-amber-700 disabled:cursor-wait disabled:opacity-60"
                >
                  {reconcilingPedido ? "A cancelar a tentativa…" : "Cancelar a tentativa e cobrar agora"}
                </button>
              </div>
            ) : null}
            {rematriculaState === "PAYMENT_IN_PROGRESS" ? (
              <div className="mb-2 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
                <div className="flex items-start gap-2">
                  <Loader2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  <div>
                    <strong className="block">Pagamento em curso</strong>
                    <p className="mt-1 text-amber-900/80">
                      Confirme a liquidação antes de continuar. Não inicie nova cobrança.
                    </p>
                    <CodigoEstado estado="PAYMENT_IN_PROGRESS" />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void onRefreshRematricula()}
                  disabled={reconcilingPedido}
                  className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-amber-600 px-3 py-2 font-bold text-white hover:bg-amber-700 disabled:cursor-wait disabled:opacity-60"
                >
                  <RefreshCw className={`h-4 w-4 ${reconcilingPedido ? "animate-spin" : ""}`} />
                  {reconcilingPedido ? "A confirmar o pagamento…" : "Confirmar pagamento"}
                </button>
              </div>
            ) : null}
            {rematriculaState === "TARGET_YEAR_NOT_CONFIGURED" ? (
              <div className="mb-2 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
                <strong className="block">Ano letivo de destino não configurado</strong>
                <p className="mt-1">
                  Configure {rematriculaAnoLabel ?? "o ano seguinte"} e as turmas na Administração.
                  Nenhuma cobrança foi criada.
                </p>
                <CodigoEstado estado="TARGET_YEAR_NOT_CONFIGURED" />
              </div>
            ) : null}
            {view === "reenrollment" && rematriculaState === "SOURCE_RECORD_REQUIRED" && (
              <div role="status" className="mb-3 rounded-xl border border-border bg-muted/20 p-4">
                <p className="text-sm font-semibold text-foreground">Matrícula de origem por confirmar</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Confirme a matrícula de origem antes de lançar notas ou continuar.
                </p>
                {onStartEnrollment ? (
                  <button type="button" onClick={onStartEnrollment}
                    className="mt-3 inline-flex min-h-10 items-center rounded-xl bg-amber px-4 py-2 text-xs font-semibold text-white hover:brightness-95">
                    Abrir matrícula no Balcão
                  </button>
                ) : rematriculaAcademic?.source?.matricula_id ? (
                  <button type="button" onClick={() => void onRefreshRematricula()}
                    className="mt-3 inline-flex min-h-10 items-center rounded-xl border border-border bg-background px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted">
                    Verificar matrícula novamente
                  </button>
                ) : null}
              </div>
            )}
            {view === "reenrollment" && showAcademicResolution && rematriculaCanWriteGrades &&
              rematriculaAcademic?.source?.turma_id &&
              rematriculaAcademic?.source?.ano_letivo_id &&
              ["ativo", "ativa", "active", "pendente"].includes((rematriculaAcademic.source.status ?? "").toLowerCase()) &&
              rematriculaAcademic?.regime?.escala !== "qualitativa" && (
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
                  <div>
                    <p className="text-sm font-semibold text-foreground">Notas individuais</p>
                  </div>
                  <button type="button" onClick={() => onLancarNota(null, rematriculaAcademic?.disciplina_ids_pendentes?.[0] ?? null)}
                    className="inline-flex min-h-10 items-center rounded-xl border border-border bg-background px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted">
                    {rematriculaAcademic?.disciplina_ids_pendentes?.length ? "Rever notas pendentes" : "Lançar nota"}
                  </button>
                </div>
              )}
            {historicalRecovery && raaMatriculaId && view !== "reenrollment" && (
              <div id="balcao-historical-recovery-existing">
              <BalcaoHistoricalAcademicRecovery
                key={raaMatriculaId}
                matriculaId={raaMatriculaId}
                turmaId={rematriculaAcademic?.source?.turma_id ?? null}
                disciplinasPendentes={rematriculaAcademic?.disciplina_ids_pendentes ?? []}
                onRecheck={onRefreshRematricula}
                onLancarNotaHistorica={onLancarNotaHistorica}
              />
              </div>
            )}
            {/* Ordinary RAA actions never reopen a legally closed source year. */}
            {showAcademicResolution && raaMatriculaId && raaAlunoId && !historicalRecovery ? (
              <RaaBalcaoResolutionPanel
                key={raaMatriculaId}
                status={rematriculaState}
                matriculaId={raaMatriculaId}
                alunoId={raaAlunoId}
                academic={rematriculaAcademic ?? null}
                onLancarNota={onLancarNota}
                canLancarNota={rematriculaCanWriteGrades}
                onDocumentos={onDocumentos}
                onRecheck={onRefreshRematricula}
              />
            ) : null}
            {rematriculaError ? (
              <p role="alert" className="mb-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-800">
                {rematriculaError}
              </p>
            ) : null}
            {view !== "reenrollment" && rematriculaState && operacaoCopy && rematriculaReady ? (
              <button
                type="button"
                onClick={onRematricula}
                className="flex w-full items-center justify-between gap-4 rounded-xl border border-emerald/25 bg-emerald/5 p-4 text-left transition hover:bg-emerald/10"
              >
                <div className="min-w-0">
                  <p className="text-sm font-black text-foreground">{operacaoCopy.titulo}</p>
                  <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{operacaoCopy.descricao}</p>
                </div>
                <div className="shrink-0 text-right">
                  <span className="block text-sm font-black text-foreground font-sora">
                    {rematriculaPrice != null && rematriculaPrice > 0
                      ? kwanza.format(rematriculaPrice)
                      : "Sem taxa"}
                  </span>
                  <span className="mt-1 block text-[10px] font-bold text-emerald">Continuar →</span>
                </div>
              </button>
            ) : null}

          </div>
        )}

        {(view === "all" || view === "payment") && atrasadas.length > 0 && (
          <div data-balcao-action="payment">
            <div className="mb-2 flex items-center justify-between gap-3">
              <SecaoLabel>Em atraso ({atrasadas.length})</SecaoLabel>
              {view === "payment" ? (
                <button
                  type="button"
                  onClick={() => atrasadas.forEach((mensalidade) => onAdicionarMensalidade(mensalidade))}
                  disabled={atrasadas.every((mensalidade) => selectedItemKeys.has(`mensalidade:${mensalidade.id}`))}
                  className="text-[11px] font-bold text-emerald transition hover:underline disabled:cursor-default disabled:text-muted-foreground disabled:no-underline"
                >
                  {atrasadas.every((mensalidade) => selectedItemKeys.has(`mensalidade:${mensalidade.id}`))
                    ? "Todas selecionadas"
                    : "Selecionar todas"}
                </button>
              ) : null}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {atrasadas.map((m) => {
                const selected = selectedItemKeys.has(`mensalidade:${m.id}`);
                const unlocked = unlockedMensalidadeIds.has(m.id);
                return (
                  <button
                    key={m.id}
                    onClick={() => onAdicionarMensalidade(m)}
                    disabled={!unlocked}
                    title={!unlocked ? "Regularize primeiro as mensalidades mais antigas." : selected ? "Já incluída no pagamento." : undefined}
                    className={[
                      "flex items-center justify-between rounded-xl border p-3.5 text-left transition disabled:cursor-not-allowed disabled:opacity-50",
                      selected
                        ? "border-emerald/30 bg-emerald/5"
                        : "border-rose-200 bg-rose-50/60 hover:border-rose-300 hover:bg-rose-50",
                    ].join(" ")}
                  >
                    <div className="min-w-0 pr-3">
                      <div className="flex items-center gap-2">
                        <p className={`truncate text-xs font-bold ${selected ? "text-foreground" : "text-rose-900"}`}>{m.nome}</p>
                        {selected ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald">
                            <CheckCircle className="h-3 w-3" /> Selecionada
                          </span>
                        ) : null}
                      </div>
                      <p className={`mt-0.5 truncate text-[10px] font-medium ${selected ? "text-muted-foreground" : "text-rose-500"}`}>
                        {[m.origem_ano && `Ano ${m.origem_ano}`, m.origem_turma].filter(Boolean).join(" · ") ||
                          (!unlocked ? "Bloqueada até regularizar a anterior" : "Vencida")}
                      </p>
                    </div>
                    <span className="shrink-0 text-xs font-black text-foreground font-sora">{kwanza.format(m.preco)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {(view === "all" || view === "payment") && correntes.length > 0 && (
          <div data-balcao-action="payment">
            <SecaoLabel>{view === "payment" ? "Mensalidades disponíveis" : `Mensalidades (${correntes.length})`}</SecaoLabel>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {correntes.map((m) => {
                const selected = selectedItemKeys.has(`mensalidade:${m.id}`);
                const unlocked = unlockedMensalidadeIds.has(m.id);
                return (
                  <button
                    key={m.id}
                    onClick={() => onAdicionarMensalidade(m)}
                    disabled={!unlocked}
                    title={!unlocked ? "Regularize primeiro as mensalidades mais antigas." : selected ? "Já incluída no pagamento." : undefined}
                    className={[
                      "flex items-center justify-between rounded-xl border p-3.5 text-left transition disabled:cursor-not-allowed disabled:opacity-50",
                      selected
                        ? "border-emerald/30 bg-emerald/5"
                        : "border-border bg-card hover:border-border hover:bg-muted",
                    ].join(" ")}
                  >
                    <div className="min-w-0 pr-3">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-xs font-bold text-foreground">{m.nome}</p>
                        {selected ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald">
                            <CheckCircle className="h-3 w-3" /> Selecionada
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
                        {[m.origem_ano && `Ano ${m.origem_ano}`, m.origem_turma].filter(Boolean).join(" · ") ||
                          (!unlocked ? "Bloqueada até regularizar a anterior" : "Disponível")}
                      </p>
                    </div>
                    <span className="shrink-0 text-xs font-bold text-foreground font-sora">{kwanza.format(m.preco)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {view === "reenrollment" && raaDocumentsOpen && (
          <section data-balcao-raa-documents className="mt-5 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4"
            aria-label="Documentos do aluno na rematrícula">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-foreground">Documentos do aluno</h3>
                <p className="mt-1 text-xs text-muted-foreground">Emita aqui ou adicione à cobrança.</p>
              </div>
              <button type="button" onClick={onCloseRaaDocuments}
                className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground">
                Fechar
              </button>
            </div>
            {documentos.length === 0 ? (
              <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">Nenhum documento disponível para esta escola.</p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {documentos.map((servico) => {
                  const busy = emittingDocId === servico.id;
                  const selected = selectedItemKeys.has("servico:" + servico.id);
                  const paid = servico.preco > 0;
                  return (
                    <div key={servico.id} className="flex min-w-0 flex-col justify-between gap-3 rounded-xl border border-border bg-background p-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground" title={servico.nome}>{servico.nome}</p>
                        <p className="mt-1 text-xs text-muted-foreground">{paid ? kwanza.format(servico.preco) : "Gratuito"}</p>
                      </div>
                      <button type="button" disabled={busy || (paid && selected)}
                        onClick={() => { if (paid) void onAdicionarServico(servico); else void onEmitirDocumento(servico); }}
                        className="inline-flex items-center justify-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground disabled:opacity-60">
                        {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> A abrir...</> :
                          <><FileText className="h-4 w-4" /> Abrir emissão</>}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {(view === "all" || view === "document") && documentos.length > 0 && (
          <div data-balcao-action="document">
            {view === "document" ? (
              <div className="mb-5 border-b border-border pb-4">
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">Documentos</p>
                <h2 className="mt-1 text-base font-black text-foreground">O que precisa emitir?</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Selecione o documento para abrir o fluxo individual. O KLASSE valida o pagamento e permite reimpressão sem nova cobrança.
                </p>
                {selectedCount > 0 ? (
                  <a
                    href="#document-checkout"
                    className="mt-3 inline-flex items-center gap-2 text-xs font-bold text-emerald lg:hidden"
                  >
                    Rever cobrança · {kwanza.format(selectedTotal)} →
                  </a>
                ) : null}
              </div>
            ) : (
              <SecaoLabel>Documentos ({documentos.length})</SecaoLabel>
            )}

            <div className={view === "document" ? "space-y-2.5" : "grid grid-cols-2 sm:grid-cols-3 gap-2.5"}>
              {documentos.map((servico) => {
                const busy = emittingDocId === servico.id;
                const paid = servico.preco > 0;
                const selected = selectedItemKeys.has(`servico:${servico.id}`);

                if (view !== "document") {
                  return (
                    <button
                      key={servico.id}
                      disabled={busy}
                      onClick={() => void onAdicionarServico(servico)}
                      className={servicoBtnCls(busy)}
                    >
                      <p className="truncate text-xs font-bold text-foreground" title={servico.nome}>{servico.nome}</p>
                      <div className="mt-2 flex items-center justify-between gap-1">
                        <span className="text-[11px] font-semibold text-muted-foreground font-sora">{kwanza.format(servico.preco)}</span>
                        <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${paid ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald"}`}>
                          {busy ? "..." : "Abrir emissão"}
                        </span>
                      </div>
                    </button>
                  );
                }

                return (
                  <div
                    key={servico.id}
                    className={[
                      "flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between",
                      selected ? "border-emerald/30 bg-emerald/5" : "border-border bg-card",
                    ].join(" ")}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-black text-foreground">{servico.nome}</p>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${paid ? "bg-muted text-muted-foreground" : "bg-emerald-50 text-emerald"}`}>
                          {paid ? kwanza.format(servico.preco) : "Gratuito"}
                        </span>
                        {selected ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald">
                            <CheckCircle className="h-3 w-3" /> Para cobrar
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">
                        {getDocumentoResumo(servico)}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={busy || (paid && selected)}
                      onClick={() => {
                        if (paid) void onAdicionarServico(servico);
                        else void onEmitirDocumento(servico);
                      }}
                      className={[
                        "inline-flex shrink-0 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition disabled:cursor-not-allowed",
                        paid
                          ? selected
                            ? "bg-muted text-muted-foreground"
                            : "bg-klasse-gold text-klasse-gold-900 hover:brightness-95"
                          : "border border-border bg-card text-foreground hover:bg-muted",
                      ].join(" ")}
                    >
                      {busy ? (
                        <><Loader2 className="h-3.5 w-3.5 animate-spin" /> A abrir...</>
                      ) : (
                        <><FileText className="h-3.5 w-3.5" /> Abrir emissão</>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {(view === "all" || view === "payment") && extras.length > 0 && (
          <div>
            <SecaoLabel>Emolumentos e serviços ({extras.length})</SecaoLabel>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {extras.map((s) => {
                const selected = selectedItemKeys.has(`servico:${s.id}`);
                return (
                  <button
                    key={s.id}
                    onClick={() => void onAdicionarServico(s)}
                    className={[
                      "rounded-xl border p-3 text-left transition",
                      selected
                        ? "border-emerald/30 bg-emerald/5"
                        : "border-border bg-card hover:border-border hover:bg-muted",
                    ].join(" ")}
                    title={selected ? "Já incluído no pagamento." : s.nome}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="truncate text-xs font-bold text-foreground">{s.nome}</p>
                      {selected ? <CheckCircle className="h-3.5 w-3.5 shrink-0 text-emerald" /> : null}
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-1">
                      <span className="text-[11px] font-semibold text-muted-foreground font-sora">{kwanza.format(s.preco)}</span>
                      <span className={`text-[10px] font-bold ${selected ? "text-emerald" : "text-muted-foreground"}`}>
                        {selected ? "Selecionado" : "Adicionar"}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {view === "payment" && mensalidades.length === 0 && extras.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Nenhuma cobrança disponível para este aluno.</p>
        ) : null}
        {view === "document" && documentos.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Nenhum documento configurado para este aluno.</p>
        ) : null}
        {view === "reenrollment" && !rematriculaState ? (
          <p className="py-8 text-center text-sm text-muted-foreground">A rematrícula não está disponível neste contexto.</p>
        ) : null}
        {view === "all" && mensalidades.length === 0 && servicos.length === 0 && (
          <p className="text-sm text-muted-foreground text-center py-8">Nenhum item disponivel para este aluno.</p>
        )}
      </div>
    </div>
  );
}

function AuditTrail({ audit, aluno, onRefresh }: { audit: ReturnType<typeof useAuditTrail>; aluno: AlunoDossier | null; onRefresh: () => void }) {
  if (!audit.open) return null;
  return (
    <div className="border-b border-border">
      <div className="flex items-center justify-between px-6 py-3">
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground font-mono">
          {audit.scope === "aluno" ? "So este aluno" : "Todos"}
        </p>
        <div className="flex items-center gap-3">
          <button
            onClick={() => void audit.alternarScope()}
            className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground hover:text-foreground"
          >
            {audit.scope === "aluno" ? "Ver todos" : "Ver aluno"}
          </button>
          <button onClick={onRefresh} className="text-[10px] font-bold uppercase tracking-widest text-amber hover:underline">
            Actualizar
          </button>
        </div>
      </div>
      <div className="max-h-52 overflow-y-auto px-6 pb-4 space-y-2">
        {!aluno ? (
          <p className="text-xs text-muted-foreground">Seleccione um aluno para ver o historico.</p>
        ) : audit.loading ? (
          <div className="space-y-2 py-2">
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground mx-auto" />
          </div>
        ) : audit.entries.length === 0 ? (
          <p className="text-xs text-muted-foreground">Sem registos recentes.</p>
        ) : (
          audit.entries.map((e, i) => (
            <div key={`${e.created_at}-${i}`} className="rounded-lg border border-border bg-muted p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-foreground">{e.action || "Evento"}</p>
                <p className="text-[10px] text-muted-foreground flex-shrink-0 font-mono">
                  {e.created_at
                    ? new Date(e.created_at).toLocaleString("pt-PT", {
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                        timeZone: "Africa/Luanda",
                      })
                    : "-"}
                </p>
              </div>
              {(e.entity || e.portal) && <p className="text-[10px] text-muted-foreground mt-0.5">{[e.entity, e.portal].filter(Boolean).join(" · ")}</p>}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function CarrinhoPanel({
  carrinho,
  checkout,
  audit,
  aluno,
  academicYearId,
  embedded = false,
  mode = "all",
  atalhoActivo = true,
  bloqueado = false,
}: {
  carrinho: ReturnType<typeof useCarrinho>;
  checkout: ReturnType<typeof useCheckout>;
  audit: ReturnType<typeof useAuditTrail>;
  aluno: AlunoDossier | null;
  academicYearId: string | null;
  embedded?: boolean;
  mode?: "all" | "payment" | "document";
  /** Desligado enquanto há um modal aberto — ver o efeito abaixo. */
  atalhoActivo?: boolean;
  /** Saldo a ser relido ou não confirmado: suspende a cobrança, não o recibo. */
  bloqueado?: boolean;
}) {
  const {
    itens,
    total,
    metodo,
    setMetodo,
    detalhes,
    setDetalhes,
    valorRecebido,
    setValorRecebido,
    valorNum,
    troco,
    prontoParaPagar,
    disabledReason,
    remover,
    limpar,
  } = carrinho;

  const inputCls = `w-full bg-card border border-border rounded-xl py-2.5 px-3 text-sm font-semibold text-foreground outline-none transition-all focus:border-amber focus:ring-2 focus:ring-amber/20`;

  /**
   * Cmd/Ctrl+Enter finaliza o pagamento — o operador tem as duas mãos no teclado
   * e não devia ter de ir ao rato entre o aluno e o botão.
   *
   * Fica desligado enquanto há um modal aberto: o Enter pertence ao diálogo, e
   * disparar um checkout por trás dele cobraria o aluno enquanto o operador
   * decide outra coisa. O ouvinte está em `window` porque o foco tanto pode
   * estar no valor recebido como no campo de detalhes.
   */
  useEffect(() => {
    if (!atalhoActivo) return;

    const aoTeclar = (evento: KeyboardEvent) => {
      if (evento.key !== "Enter" || !(evento.metaKey || evento.ctrlKey)) return;
      if (!prontoParaPagar || checkout.isSubmitting) return;
      // A busca de alunos também é um campo de texto, e aí o Cmd/Ctrl+Enter lê-se
      // como "procurar". Como isto cobra dinheiro, qualquer região onde o atalho
      // signifique outra coisa marca-se com `data-atalho-pagamento="off"` e fica
      // de fora.
      const alvo = evento.target;
      if (alvo instanceof Element && alvo.closest('[data-atalho-pagamento="off"]')) return;
      evento.preventDefault();
      void checkout.checkout();
    };

    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, [atalhoActivo, prontoParaPagar, checkout.isSubmitting, checkout.checkout]);

  return (
    <div
      id={mode === "payment" ? "payment-checkout" : mode === "document" ? "document-checkout" : undefined}
      className={`scroll-mt-24 rounded-xl border border-border bg-card overflow-hidden flex flex-col ${
        mode === "payment" || mode === "document" ? "shadow-sm" : "shadow-lg"
      } ${mode === "payment" ? COLUNA_PAGAMENTO_FIXA : `sticky top-6 ${embedded ? "h-full min-h-[580px]" : "h-[calc(100vh-140px)]"}`}`}
    >
      {mode === "payment" || mode === "document" ? (
        <div className="flex flex-shrink-0 items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
              {mode === "payment" ? "Pagamento" : "Emissão"}
            </p>
            <div className="mt-1 flex items-center gap-2">
              <h3 className="text-base font-black text-foreground">
                {mode === "payment"
                  ? "Rever e confirmar"
                  : itens.length > 1
                    ? "Documentos selecionados"
                    : "Documento selecionado"}
              </h3>
              {itens.length > 0 ? (
                <span className="shrink-0 whitespace-nowrap rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
                  {itens.length} {itens.length === 1 ? "item" : "itens"}
                </span>
              ) : null}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                audit.setOpen((open) => !open);
                if (!audit.open) void audit.fetch(aluno?.id, aluno?.matricula_id);
              }}
              className="text-xs font-bold text-muted-foreground transition hover:text-foreground"
            >
              {audit.open ? "Fechar histórico" : "Histórico"}
            </button>
            {itens.length > 0 ? (
              <button
                type="button"
                onClick={limpar}
                className="text-xs font-bold text-muted-foreground transition hover:text-rose-600"
              >
                Limpar
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="bg-klasse-dark px-6 py-4 flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-2">
            <ShoppingCart className="h-5 w-5 text-amber" />
            <span className="text-sm font-bold text-white font-sora">Resumo da venda</span>
            {itens.length > 0 && (
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber text-[10px] font-black text-foreground font-mono">
                {itens.length}
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                audit.setOpen((o) => !o);
                if (!audit.open) void audit.fetch(aluno?.id, aluno?.matricula_id);
              }}
              className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground hover:text-white transition-colors font-mono"
            >
              {audit.open ? "Fechar histórico" : "Histórico"}
            </button>
            {itens.length > 0 && (
              <button onClick={limpar} className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground hover:text-white transition-colors font-mono">
                Limpar
              </button>
            )}
          </div>
        </div>
      )}

      <AuditTrail audit={audit} aluno={aluno} onRefresh={() => void audit.fetch(aluno?.id, aluno?.matricula_id)} />

      <div className={`flex-1 overflow-y-auto p-4 space-y-2 ${mode === "payment" || mode === "document" ? "bg-card" : "bg-muted/50"}`}>
        {itens.length === 0 && checkout.pagos.length === 0 && !checkout.confirmedReceipt ? (
          <div className="h-full flex flex-col items-center justify-center gap-3 px-6 text-center text-muted-foreground">
            {mode === "payment" ? (
              <CreditCard className="h-9 w-9 opacity-30" />
            ) : mode === "document" ? (
              <FileText className="h-9 w-9 opacity-30" />
            ) : (
              <ShoppingCart className="h-10 w-10 opacity-30" />
            )}
            <div>
              <p className="text-sm font-bold text-muted-foreground">
                {mode === "payment"
                  ? "Nenhuma cobrança selecionada"
                  : mode === "document"
                    ? "Nenhum documento pago selecionado"
                    : "Carrinho vazio"}
              </p>
              {mode === "payment" ? (
                <p className="mt-1 text-xs text-muted-foreground">Escolha mensalidades ou emolumentos na lista.</p>
              ) : mode === "document" ? (
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  Documentos gratuitos são emitidos diretamente. Se escolher um documento pago, a cobrança aparece aqui.
                </p>
              ) : null}
            </div>
          </div>
        ) : (
          itens.map((item) => {
            const hrefDocumento = item.tipo === "servico"
              ? hrefEmissaoIndividual(aluno?.id ?? null, item, academicYearId)
              : null;
            const podeImprimir = Boolean(hrefDocumento) && item.tipo === "servico" && Number(item.preco ?? 0) <= 0;

            return (
              <div
                key={`${item.id}-${item.tipo}`}
                className={`flex items-start justify-between gap-3 rounded-xl border border-border bg-card p-4 ${mode === "payment" ? "" : "shadow-xs"}`}
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-foreground leading-tight">{item.nome}</p>
                  <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                    {mode === "payment"
                      ? (item.tipo === "mensalidade" ? "Mensalidade" : "Serviço")
                      : mode === "document" && item.tipo === "servico"
                        ? "Documento"
                        : item.tipo}
                  </p>
                  {podeImprimir && hrefDocumento && (
                    <Link href={hrefDocumento}
                      className="mt-1.5 inline-block text-[10px] font-semibold text-emerald hover:underline">
                      Abrir na Central de Documentos
                    </Link>
                  )}
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <p className="text-sm font-black text-foreground font-sora">{kwanza.format(item.preco)}</p>
                  <button
                    type="button"
                    onClick={() => remover(item.id, item.tipo)}
                    className="rounded-lg p-1.5 text-muted-foreground transition hover:bg-rose-50 hover:text-rose-500"
                    aria-label={`Remover ${item.nome}`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}

        {checkout.confirmedReceipt && (
          <div className="space-y-2 rounded-xl border border-border bg-card p-4">
            <div role="status">
              <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <CheckCircle className="h-4 w-4 text-emerald" aria-hidden="true" />
                Pagamento confirmado
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {checkout.confirmedReceipt.state === "available"
                  ? "Recibo disponível."
                  : "Recibo indisponível. Consulte o histórico financeiro sem voltar a cobrar."}
              </p>
              {aluno ? (
                <p className="mt-1 text-sm text-foreground">
                  {aluno.divida_total > 0 ? `Continuam ${kwanza.format(aluno.divida_total)} em atraso.` : "Sem mensalidades em atraso."}
                </p>
              ) : null}
            </div>
            {checkout.confirmedReceipt.state === "unavailable" && checkout.canRecoverReceipt && (
              <button type="button" disabled={checkout.recoveringReceipt || checkout.isSubmitting}
                onClick={() => void checkout.recoverReceipt()}
                className="inline-flex min-h-10 items-center rounded-xl border border-border px-3 text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-50">
                {checkout.recoveringReceipt ? "A consultar recibo…" : "Consultar recibo"}
              </button>
            )}
            {checkout.confirmedReceipt.state === "available" &&
              !checkout.printQueue.some((item) => item.url === checkout.confirmedReceipt?.url) && (
              <a
                href={checkout.confirmedReceipt.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-10 items-center rounded-lg border border-border px-3 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Abrir recibo
              </a>
            )}
          </div>
        )}

        {checkout.pendentes.length > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-amber-800 font-mono">
                <AlertCircle className="h-3.5 w-3.5" />
                Pagamento registado — aguarda validação
              </p>
              <button
                type="button"
                onClick={() => checkout.setPendentes([])}
                className="text-amber-700/70 hover:text-amber-900 transition-colors"
                aria-label="Fechar aviso de pagamento pendente"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="text-[11px] text-amber-900/80">
              O pagamento ainda não está confirmado. O documento só será liberado depois da liquidação.
            </p>
            {checkout.pendentes.map((servico) => (
              <div key={servico.id} className="flex items-center justify-between gap-3">
                <p className="min-w-0 truncate text-xs font-semibold text-foreground">{servico.nome}</p>
                <span className="flex-shrink-0 rounded-full border border-amber-200 bg-card px-2 py-0.5 text-[10px] font-bold text-amber-800">
                  Aguardando
                </span>
              </div>
            ))}
          </div>
        )}

        {checkout.pagos.length > 0 && (
          <div className="bg-emerald/5 border border-emerald/25 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-bold uppercase tracking-widest text-emerald font-mono flex items-center gap-1.5">
                <CheckCircle className="h-3.5 w-3.5" />
                {mode === "document" ? "Pagamento confirmado — emitir" : "Pago — emitir documento"}
              </p>
              <button
                type="button"
                onClick={() => checkout.setPagos([])}
                className="text-muted-foreground hover:text-muted-foreground transition-colors"
                aria-label="Fechar"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {checkout.pagos.map((servico) => (
              <div key={servico.id} className="flex items-center justify-between gap-3">
                <p className="text-xs font-semibold text-foreground min-w-0 truncate">{servico.nome}</p>
                <Link
                  href={hrefEmissaoIndividual(aluno?.id ?? null, servico, academicYearId) ?? "/secretaria/documentos"}
                  className="flex-shrink-0 text-[10px] font-bold uppercase tracking-wider text-emerald hover:underline"
                >
                  Abrir na Central
                </Link>
              </div>
            ))}
          </div>
        )}

        {/* Fila de impressão: o caminho de recuperação quando o browser bloqueia
            a abertura automática. Até aqui era escrita e nunca renderizada, por
            isso um documento emitido (e por vezes já pago) ficava inalcançável.
            São links normais, e não window.open, precisamente porque um clique
            do utilizador não é bloqueado. */}
        {checkout.printQueue.length > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-bold uppercase tracking-widest text-amber-700 font-mono flex items-center gap-1.5">
                <Printer className="h-3.5 w-3.5" />
                {checkout.printQueue.length === 1
                  ? "1 documento por imprimir"
                  : `${checkout.printQueue.length} documentos por imprimir`}
              </p>
              <button
                type="button"
                onClick={() => checkout.setPrintQueue([])}
                className="text-amber-600/70 hover:text-amber-800 transition-colors"
                aria-label="Limpar fila de impressão"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="text-[11px] text-amber-800/80">
              O browser bloqueou a abertura automática. Abra cada documento a partir daqui.
            </p>
            {checkout.printQueue.map((entrada, indice) => (
              <div key={`${entrada.url}-${indice}`} className="flex items-center justify-between gap-3">
                <p className="text-xs font-semibold text-foreground min-w-0 truncate">{entrada.label}</p>
                <a
                  href={entrada.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => checkout.setPrintQueue((prev) => prev.filter((_, i) => i !== indice))}
                  className="flex-shrink-0 text-[10px] font-bold uppercase tracking-wider text-amber-700 hover:underline"
                >
                  Abrir
                </a>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Depois de pagar, sem nova selecção, o painel fica para o recibo. */}
      {(mode === "all" || itens.length > 0 || (mode === "payment" && !checkout.confirmedReceipt)) ? (
      <div inert={bloqueado} aria-disabled={bloqueado} className="border-t border-border bg-card p-5 space-y-4 flex-shrink-0">
        <div className="flex items-end justify-between">
          <div>
            {mode === "payment" ? (
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">Total selecionado</p>
            ) : mode === "document" ? (
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">Total a cobrar</p>
            ) : (
              <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground font-mono">Total a pagar</p>
            )}
            {(mode === "payment" || mode === "document") && itens.length > 0 ? (
              <p className="mt-1 text-xs text-muted-foreground">
                {mode === "document"
                  ? "O documento será liberado depois da confirmação do pagamento."
                  : "Escolha a forma de pagamento abaixo."}
              </p>
            ) : null}
          </div>
          <p className={`${mode === "payment" || mode === "document" ? "text-2xl" : "text-3xl"} font-black text-foreground font-sora`}>{kwanza.format(total)}</p>
        </div>

        <div className="grid grid-cols-5 gap-1.5">
          {METODOS_UI.map(({ id, icon: Icon, label }) => {
            const active = metodo === id;
            return (
              <button
                key={id}
                onClick={() => setMetodo(id)}
                className={`flex flex-col items-center justify-center gap-1 rounded-xl border py-2.5 transition-all ${
                  (mode === "payment" || mode === "document")
                    ? active
                      ? "border-amber bg-amber/10 font-bold text-foreground"
                      : "border-border bg-card text-muted-foreground hover:border-amber/40 hover:bg-amber/5"
                    : active
                      ? "border-amber bg-amber/10 text-foreground font-bold"
                      : "border-border text-muted-foreground hover:border-border"
                }`}
              >
                <Icon className={`h-4 w-4 ${mode === "payment" || mode === "document" ? "text-current" : active ? "text-amber" : "text-current"}`} />
                <span className={`${mode === "payment" || mode === "document" ? "text-[10px]" : "text-[9px] uppercase font-mono"} font-bold`}>{label}</span>
              </button>
            );
          })}
        </div>

        {(metodo === "tpa" || metodo === "mcx" || metodo === "kiwk") && (
          <div className="space-y-2">
            <label className="block text-[10px] font-bold uppercase tracking-widest text-muted-foreground font-mono">
              Referência {metodo === "tpa" && <span className="text-rose-500">*</span>}
            </label>
            <input
              value={detalhes.referencia}
              onChange={(e) => setDetalhes({ referencia: e.target.value })}
              placeholder={metodo === "tpa" ? "TPA-2026-000882" : "Opcional"}
              className={inputCls}
            />
            {(metodo === "mcx" || metodo === "kiwk") && (
              <input
                value={detalhes.gateway_ref}
                onChange={(e) => setDetalhes({ gateway_ref: e.target.value })}
                placeholder="Gateway ref (opcional)"
                className={inputCls}
              />
            )}
          </div>
        )}

        {metodo === "transfer" && (
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1.5 font-mono">
              Comprovativo (URL) <span className="text-rose-500">*</span>
            </label>
            <input value={detalhes.evidencia_url} onChange={(e) => setDetalhes({ evidencia_url: e.target.value })} placeholder="https://..." className={inputCls} />
          </div>
        )}

        {metodo === "cash" && (
          <div className="bg-muted rounded-xl border border-border p-4">
            <div className="flex items-center justify-between mb-2">
              <label className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground font-mono">Recebido</label>
              {valorNum > total && <span className="text-xs font-bold text-emerald">Troco: {kwanza.format(troco)}</span>}
            </div>
            <div className="relative">
              <input
                type="number"
                value={valorRecebido}
                onChange={(e) => setValorRecebido(e.target.value)}
                placeholder="0"
                className={`${inputCls} pr-12 text-lg font-black font-sora`}
              />
              <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-muted-foreground font-mono">KZ</span>
            </div>
          </div>
        )}

        {checkout.fiscalBlocked && <p className="text-sm text-muted-foreground">Contexto fiscal a verificar ou indisponível. Reabra o atendimento se persistir.</p>}
        {checkout.fiscalEnabled && mode !== "document" && (
          <AcquirerSelectionField key={checkout.fiscalScope} saved={checkout.fiscalSaved}
            disabled={checkout.isSubmitting} onChange={checkout.selectAcquirer} />
        )}
        <button
          disabled={!prontoParaPagar || checkout.isSubmitting || checkout.fiscalBlocked || (checkout.fiscalEnabled && !checkout.acquirer)}
          onClick={() => void checkout.checkout()}
          title={prontoParaPagar ? "Finalizar (Ctrl/Cmd + Enter)" : undefined}
          className={`${mode === "payment" ? "hidden lg:flex" : "flex"} w-full items-center justify-center gap-2 rounded-xl py-3.5 text-sm font-bold transition-all ${
            prontoParaPagar && !checkout.isSubmitting
              ? "bg-amber text-white shadow-sm hover:brightness-95"
              : "cursor-not-allowed bg-muted text-muted-foreground"
          }`}
        >
          {checkout.isSubmitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" /> A processar...
            </>
          ) : mode === "payment" ? (
            <>
              <CheckCircle className="h-4 w-4" /> Confirmar pagamento · {kwanza.format(total)}
            </>
          ) : mode === "document" ? (
            <>
              <CheckCircle className="h-4 w-4" /> Confirmar cobrança · {kwanza.format(total)}
            </>
          ) : total === 0 ? (
            <>
              <Printer className="h-4 w-4" /> Emitir documentos
            </>
          ) : (
            <>
              <Printer className="h-4 w-4" /> Finalizar · {kwanza.format(total)}
            </>
          )}
        </button>

        {!prontoParaPagar && !checkout.isSubmitting && disabledReason ? (
          <p className={`${mode === "payment" ? "hidden lg:block" : ""} text-center text-xs font-medium text-muted-foreground`}>{disabledReason}</p>
        ) : null}

        {prontoParaPagar && !checkout.isSubmitting && (
          <span className="sr-only">Atalho: Ctrl + Enter para confirmar.</span>
        )}
      </div>
      ) : null}
    </div>
  );
}

/** Total e confirmação sempre à mão no telemóvel; usa o checkout do painel. */
function BarraPagamentoSeleccao({ carrinho, checkout, bloqueado, onRever }: {
  carrinho: ReturnType<typeof useCarrinho>;
  checkout: ReturnType<typeof useCheckout>;
  bloqueado: boolean;
  onRever: () => void;
}) {
  const { itens, total, metodo, prontoParaPagar, disabledReason } = carrinho;
  const recibo = checkout.confirmedReceipt;
  if (itens.length === 0 && recibo) {
    return (
      <BalcaoBarraPagamento rotulo="Pagamento confirmado" valor={recibo.state === "available" ? "Recibo pronto" : "Sem recibo"}>
        {recibo.state === "available" ? (
          <a href={recibo.url} target="_blank" rel="noopener noreferrer"
            className="inline-flex min-h-12 shrink-0 items-center gap-2 rounded-xl border border-border px-4 text-sm font-bold text-foreground">
            <Printer className="h-4 w-4" aria-hidden="true" /> Abrir recibo
          </a>
        ) : (
          <button type="button" onClick={onRever}
            className="inline-flex min-h-12 shrink-0 items-center rounded-xl border border-border px-4 text-sm font-bold text-foreground">
            Ver detalhe
          </button>
        )}
      </BalcaoBarraPagamento>
    );
  }
  const quantidade = `${itens.length} ${itens.length === 1 ? "item" : "itens"}`;
  return (
    <BalcaoBarraPagamento
      rotulo={itens.length > 0 ? `Total · ${quantidade}` : "Total"}
      valor={kwanza.format(total)}
      detalhe={bloqueado ? "A aguardar a confirmação do saldo." : disabledReason ?? METODOS_UI.find((item) => item.id === metodo)?.label}
      acao={prontoParaPagar || itens.length === 0 ? "Confirmar" : "Completar"}
      onAcao={() => { if (prontoParaPagar) void checkout.checkout(); else onRever(); }}
      disabled={bloqueado || itens.length === 0}
      aProcessar={checkout.isSubmitting}
    />
  );
}

function BillingWindowRepairPanel({
  issue,
  onClose,
  onSave,
  onRetry,
}: {
  issue: BillingWindowIssue | null;
  onClose: () => void;
  onSave: (dataFim: string) => Promise<boolean>;
  onRetry: () => Promise<boolean>;
}) {
  const [dataFim, setDataFim] = useState(issue?.dataFim ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDataFim(issue?.dataFim ?? "");
  }, [issue]);

  if (!issue) return null;

  const start = issue.dataInicio ? new Date(`${issue.dataInicio}T00:00:00Z`) : null;
  const end = dataFim ? new Date(`${dataFim}T00:00:00Z`) : null;
  const months: string[] = [];
  if (start && end && !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
    const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
    const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
    while (cursor <= last && months.length < 24) {
      months.push(new Intl.DateTimeFormat("pt-AO", { month: "short", year: "numeric", timeZone: "UTC" }).format(cursor));
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
  }

  const handleSaveAndRetry = async () => {
    if (!dataFim || dataFim < issue.dataFim) return;
    setSaving(true);
    try {
      if (await onSave(dataFim)) {
        const retried = await onRetry();
        if (retried) onClose();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <section ref={trazerParaVista} className="mt-4 scroll-mt-4" aria-labelledby="billing-window-title">
      <div className="w-full rounded-xl border border-border bg-card p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald">Ação de recuperação</p>
            <h2 id="billing-window-title" className="mt-1 text-xl font-black text-foreground">Configurar janela da turma</h2>
            <p className="mt-1 text-sm text-muted-foreground">A mensalidade {issue.competencia || "selecionada"} está fora do período permitido.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="rounded-xl p-2 text-muted-foreground hover:bg-muted hover:text-foreground">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-border bg-muted p-3">
            <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Turma</p>
            <p className="mt-1 font-bold text-foreground">{issue.turmaLabel}</p>
          </div>
          <div className="rounded-2xl border border-border bg-muted p-3">
            <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Ano letivo</p>
            <p className="mt-1 font-bold text-foreground">{issue.anoLetivoLabel}</p>
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-xs font-bold uppercase tracking-wide text-amber-700">Período atual</p>
          <p className="mt-1 text-sm font-semibold text-amber-950">{issue.dataInicio || "—"} até {issue.dataFim || "—"}</p>
        </div>

        <label className="mt-5 block text-sm font-bold text-foreground" htmlFor="billing-window-end">Data final permitida</label>
        <input
          id="billing-window-end"
          type="date"
          min={issue.dataFim}
          value={dataFim}
          onChange={(event) => setDataFim(event.target.value)}
          className="mt-2 h-11 w-full rounded-xl border border-border bg-card px-3 text-sm font-semibold text-foreground outline-none ring-emerald focus:ring-2"
        />

        <div className="mt-5 rounded-2xl border border-border p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-bold text-foreground">Prévia das mensalidades</p>
              <p className="text-xs text-muted-foreground">Competências abrangidas pela janela</p>
            </div>
            <span className="rounded-full bg-emerald/10 px-2.5 py-1 text-xs font-bold text-emerald">{months.length} meses</span>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {months.length > 0 ? months.map((month) => (
              <span key={month} className="rounded-lg bg-muted px-2.5 py-1.5 text-xs font-semibold capitalize text-foreground">{month}</span>
            )) : <span className="text-xs text-muted-foreground">Escolha uma data final válida para ver a prévia.</span>}
          </div>
        </div>

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} disabled={saving} className="rounded-xl border border-border px-4 py-3 text-sm font-bold text-muted-foreground hover:bg-muted disabled:opacity-50">Cancelar</button>
          <button type="button" onClick={() => void handleSaveAndRetry()} disabled={saving || !dataFim || dataFim < issue.dataFim} className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald px-4 py-3 text-sm font-bold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
            Guardar e tentar novamente
          </button>
        </div>
      </div>
    </section>
  );
}

export default function BalcaoAtendimento({
  escolaId,
  draftScope = null,
  selectedAlunoId = null,
  showSearch = true,
  embedded = false,
  returnTo = null,
  focusAction = null,
  view = "all",
  visible = true,
  refreshRevision = 0,
  onNavigateAction,
  onAlunoSelected,
  onPagamentoConcluido,
}: BalcaoAtendimentoProps) {
  const [showReturnPrompt, setShowReturnPrompt] = useState(false);
  const { error } = useToast();
  const searchParams = useSearchParams();
  const academicYearId = searchParams?.get(ACADEMIC_YEAR_PARAM);
  const [contextAcademicYearId, setContextAcademicYearId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(showSearch);
  const [searchListOpen, setSearchListOpen] = useState(false);
  const [searchActiveIndex, setSearchActiveIndex] = useState(-1);
  const workspaceRootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (academicYearId) return;

    fetch("/api/academic-context", { cache: "no-store" })
      .then((response) => response.json())
      .then((payload) => setContextAcademicYearId(payload?.context?.anoLetivoId ?? null))
      .catch(() => setContextAcademicYearId(null));
  }, [academicYearId]);

  const effectiveAcademicYearId = academicYearId ?? contextAcademicYearId;

  const search = useAlunoSearch();
  const dossier = useAlunoDossier(escolaId, effectiveAcademicYearId);
  const lastRevisionRef = useRef(refreshRevision);
  const [refreshingRevision, setRefreshingRevision] = useState(false);
  const servicos = useServicos(escolaId);
  const carrinho = useCarrinho();
  // Itens escolhidos dentro da rematrícula pertencem ao pagamento dessa
  // operação, não ao carrinho genérico do balcão.
  const [itensRematricula, setItensRematricula] = useState<RematriculaPaymentItem[]>([]);


  const rematricula = useRematriculaBalcao({
    escolaId,
    draftScope,
    alunoId: dossier.aluno?.id ?? null,
    matriculaId: dossier.aluno?.matricula_id ?? null,
    academicYearId: effectiveAcademicYearId,
    includeAcademicTimeline: view === "reenrollment",
    responsavelContato: dossier.aluno?.telefone_responsavel ?? null,
    itensPagamento: itensRematricula,
  });
  const situacaoAcademica = useBalcaoSituacaoAcademica(
    escolaId, dossier.aluno?.id ?? null, effectiveAcademicYearId, view === "reenrollment",
  );
  const audit = useAuditTrail();

  const [postAction, setPostAction] = useState<{ action: EnrollmentPostAction; turmaId?: string | null; originAnoLetivoId?: string | null; historicalMatriculaId?: string | null; initialTrimestre?: 1 | 2 | 3 | null; initialDisciplinaId?: string | null } | null>(null);
  const [raaDocumentsOpen, setRaaDocumentsOpen] = useState(false);
  const [debtModalOpen, setDebtModalOpen] = useState(false);
  const [debtSourceId, setDebtSourceId] = useState<string | null>(null);
  const [percursoBusy, setPercursoBusy] = useState(false);
  const hasOverdueDebt = useMemo(
    () => dossier.mensalidades.some((item) => item.preco > 0 && item.atrasada),
    [dossier.mensalidades]
  );

  // Zona fixa no telemóvel; o painel de regularização apresenta aqui a sua acção.
  const [barraMovel, setBarraMovel] = useState<HTMLElement | null>(null);

  // Este painel já releu o saldo antes de avisar o workspace. A revisão que daí
  // resulta actualiza os restantes painéis, sem repetir aqui a mesma leitura.
  const ownRevisionRef = useRef(false);
  const avisarPagamentoConfirmado = useCallback(() => {
    ownRevisionRef.current = true;
    onPagamentoConcluido?.();
  }, [onPagamentoConcluido]);

  const onCheckoutSuccess = useCallback(async (): Promise<boolean> => {
    if (!dossier.aluno?.id) return false;
    const verified = await dossier.load(dossier.aluno.id);
    if (!verified) return false;
    void audit.actualizar(dossier.aluno.id, dossier.aluno.matricula_id);
    avisarPagamentoConfirmado();
    return true;
  }, [dossier, audit, avisarPagamentoConfirmado]);

  const checkout = useCheckout({
    escolaId,
    aluno: dossier.aluno,
    carrinho,
    academicYearId: effectiveAcademicYearId,
    onSuccess: onCheckoutSuccess,
  });

  // The actual React checkout state is the draft, not clicks or button labels.
  // This also covers programmatic cart updates and attachment URL changes.
  useBalcaoDraftForm("checkout", {
    itens: carrinho.itens, metodo: carrinho.itens.length ? carrinho.metodo : "tpa",
    detalhes: carrinho.itens.length ? carrinho.detalhes : { referencia: "", evidencia_url: "", gateway_ref: "" },
    valorRecebido: carrinho.itens.length ? carrinho.valorRecebido : "",
  }, {
    itens: [], metodo: "tpa", detalhes: { referencia: "", evidencia_url: "", gateway_ref: "" }, valorRecebido: "",
  }, { submitting: checkout.isSubmitting, enabled: view === "payment" || view === "document" || view === "all" });

  // Cada ação do Command Center tem um contexto transitório próprio. Sem este
  // reset, um item deixado em "Pagar" podia reaparecer no checkout de
  // "Documento" (ou vice-versa) quando apenas a prop `view` mudava.
  const previousWorkspaceViewRef = useRef<BalcaoView>(view);
  useEffect(() => {
    const previousView = previousWorkspaceViewRef.current;
    previousWorkspaceViewRef.current = view;
    if (!embedded || previousView === view) return;

    carrinho.limpar();
    checkout.setPagos([]);
    checkout.setPendentes([]);
    checkout.setPrintQueue([]);
    checkout.setReceiptNotice(null);
    setItensRematricula([]);
    setDebtModalOpen(false);
    setDebtSourceId(null);
    setPercursoBusy(false);
    setPostAction(null);
    // Intencionalmente depende só da fronteira da ação. Os setters e callbacks
    // acima são estáveis; adicionar o objeto `carrinho` recriado por render
    // faria o reset disparar durante a própria seleção de itens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [embedded, view]);

  // Cada leitura confirmada pelo servidor actualiza a selecção: sai o que já foi
  // pago (por exemplo, na regularização) e os saldos parciais ficam certos.
  const reconciliarCarrinho = carrinho.reconciliar;
  useEffect(() => {
    if (dossier.lastVerifiedAt) reconciliarCarrinho(dossier.mensalidades);
  }, [dossier.lastVerifiedAt, dossier.mensalidades, reconciliarCarrinho]);

  const selectedMensalidadeIds = useMemo(
    () => [...carrinho.itens, ...itensRematricula]
      .filter((item): item is Mensalidade => item.tipo === "mensalidade")
      .map((item) => item.id),
    [carrinho.itens, itensRematricula]
  );

  const selectedItemKeys = useMemo(
    () => new Set(carrinho.itens.map((item) => `${item.tipo}:${item.id}`)),
    [carrinho.itens],
  );

  const unlockedMensalidadeIds = useMemo(
    () => getUnlockedMensalidadeIds(dossier.mensalidades, selectedMensalidadeIds),
    [dossier.mensalidades, selectedMensalidadeIds]
  );

  const mensalidadesDestino = useRematriculaMensalidadesDestino({
    escolaId, alunoId: dossier.aluno?.id ?? null,
    anoLetivoId: rematricula.anoLetivo?.id ?? effectiveAcademicYearId,
    turmaId: rematricula.selectedTurmaId, setSelectedItems: setItensRematricula,
  });

  const itensDisponiveisNaRematricula = useMemo<RematriculaPaymentItem[]>(() => [
    ...mensalidadesDestino.items,
    ...servicos.filter((servico) => ["DOC_CARTAO_ESTUDANTE", "SERV_UNIFORME"].includes(servico.codigo.trim().toUpperCase())),
  ], [mensalidadesDestino.items, servicos]);

  useEffect(() => {
    if (!visible || refreshRevision <= lastRevisionRef.current) return;
    lastRevisionRef.current = refreshRevision;
    const own = ownRevisionRef.current;
    ownRevisionRef.current = false;
    if (own || !selectedAlunoId) return;
    setRefreshingRevision(true);
    void dossier.load(selectedAlunoId).finally(() => setRefreshingRevision(false));
  }, [refreshRevision, visible, selectedAlunoId, dossier.load]);

  useEffect(() => {
    setItensRematricula([]);
    if (!selectedAlunoId) {
      dossier.clear();
      return;
    }
    search.clear();
    void dossier.load(selectedAlunoId, { reutilizar: true });
  }, [selectedAlunoId, effectiveAcademicYearId]);

  // Abre a cobrança na área visível. O botão de Situação académica não deve
  // apenas deslizar até um aviso de calendário, nem deixar o wizard fora do ecrã.
  useEffect(() => {
    if (view !== "reenrollment" || !rematricula.modalOpen ||
        !rematricula.anoLetivo || !rematricula.service) return;
    const frame = window.requestAnimationFrame(() => {
      const target = workspaceRootRef.current?.querySelector<HTMLElement>("#balcao-rematricula-wizard");
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
      target?.querySelector<HTMLInputElement>("input:not([disabled])")?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [view, rematricula.modalOpen, rematricula.anoLetivo?.id, rematricula.service?.id]);

  // The document sub-flow remains inside Rematrícula. Switching students
  // closes it without clearing the shared checkout or rematrícula draft.
  useEffect(() => { setRaaDocumentsOpen(false); }, [selectedAlunoId]);
  useEffect(() => {
    if (view !== "reenrollment" || !raaDocumentsOpen) return;
    const frame = window.requestAnimationFrame(() =>
      workspaceRootRef.current?.querySelector<HTMLElement>('[data-balcao-raa-documents]')?.scrollIntoView({
        behavior: "smooth", block: "nearest",
      })
    );
    return () => window.cancelAnimationFrame(frame);
  }, [raaDocumentsOpen, view]);

  useEffect(() => {
    if (dossier.aluno?.id) void audit.actualizar(dossier.aluno.id, dossier.aluno.matricula_id);
    else audit.setOpen(false);
  }, [dossier.aluno?.id]);

  useEffect(() => {
    onAlunoSelected?.(dossier.aluno ?? null);
  }, [dossier.aluno, onAlunoSelected]);

  const handleSelectAluno = (alunoId: string) => {
    if (dossier.aluno?.id && dossier.aluno.id !== alunoId) {
      carrinho.limpar();
      checkout.setPagos([]);
      checkout.setPendentes([]);
      checkout.setPrintQueue([]);
      checkout.setReceiptNotice(null);
    }
    setItensRematricula([]);
    void dossier.load(alunoId);
    setSearchOpen(false);
  };

  const handleTrocarAluno = () => {
    carrinho.limpar();
    checkout.setPagos([]);
    checkout.setPendentes([]);
    checkout.setPrintQueue([]);
    checkout.setReceiptNotice(null);
    setItensRematricula([]);
    dossier.clear();
    search.clear();
    setSearchListOpen(false);
    setSearchActiveIndex(-1);
    setSearchOpen(true);
  };

  // A busca devolve `turma`/`bi_numero`/`total_em_atraso`; o dossiê usa outros
  // nomes. O adaptador concentra essa diferença aqui em vez de a espalhar pelo
  // componente partilhado.
  const resultadosBusca = useMemo(
    () =>
      search.alunosEncontrados.map((a) => ({
        id: a.id,
        nome: a.nome,
        numero_processo: a.numero_processo,
        bi_numero: a.bi_numero ?? null,
        turma_atual: a.turma ?? a.turma_codigo ?? null,
        total_em_atraso: a.total_em_atraso ?? null,
        foto_url: a.foto_url ?? null,
      })),
    [search.alunosEncontrados]
  );

  const handleAdicionarMensalidade = useCallback(
    (m: Mensalidade) => {
      carrinho.adicionar(m);
    },
    [carrinho]
  );

  const abrirEmissaoIndividual = useCallback(
    (servico: Servico) => {
      if (!dossier.aluno?.id) {
        error("Selecione um aluno primeiro.");
        return false;
      }
      const href = hrefEmissaoIndividual(dossier.aluno.id, servico, effectiveAcademicYearId);
      if (!href) return false;
      window.location.assign(href);
      return true;
    },
    [dossier.aluno?.id, effectiveAcademicYearId, error],
  );

  const handleAdicionarServico = useCallback(
    async (s: Servico) => {
      if (!dossier.aluno?.id) {
        error("Selecione um aluno primeiro.");
        return;
      }
      if (abrirEmissaoIndividual(s)) return;
      carrinho.adicionar(s);
    },
    [dossier.aluno?.id, abrirEmissaoIndividual, carrinho, error],
  );

  const handleEmitirDocumento = useCallback(
    async (servico: Servico) => {
      if (abrirEmissaoIndividual(servico)) return;
      error("Este serviço é emitido pelo fluxo de pagamento, não pela emissão documental.");
    },
    [abrirEmissaoIndividual, error],
  );

  // Uma vez por acção e aluno: pagar altera a lista, e voltar a deslizar nesse
  // momento tirava da vista o resultado e o recibo.
  const focoAplicadoRef = useRef<string | null>(null);
  useEffect(() => {
    if (!focusAction || !dossier.aluno?.id) {
      focoAplicadoRef.current = null;
      return;
    }
    const foco = `${focusAction}:${dossier.aluno.id}`;
    if (focoAplicadoRef.current === foco) return;

    const timer = window.setTimeout(() => {
      focoAplicadoRef.current = foco;
      const target = workspaceRootRef.current?.querySelector<HTMLElement>(
        `[data-balcao-action="${focusAction}"]`,
      );
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 160);

    return () => window.clearTimeout(timer);
  }, [
    focusAction,
    dossier.aluno?.id,
    dossier.mensalidades.length,
    servicos.length,
    rematricula.cardState,
  ]);

  useEffect(() => {
    setSearchListOpen(false);
    setSearchActiveIndex(-1);
  }, [view]);

  useEffect(() => {
    if (view !== "reenrollment" || !rematricula.modalOpen) return;
    // The existing wizard remains in this workspace. Scroll to the next step
    // rather than replacing the selected pupil's evidence or losing context.
    const handle = window.setTimeout(() => {
      document.getElementById("balcao-rematricula-wizard")?.scrollIntoView({
        behavior: "smooth", block: "start",
      });
    }, 80);
    return () => window.clearTimeout(handle);
  }, [view, rematricula.modalOpen]);

  const saldoPorConfirmar = dossier.loading || dossier.loadError || refreshingRevision;
  const regularizando = view === "payment" && debtModalOpen;

  const painelDivida = dossier.aluno ? (
    <PagamentoDividaModal
      open={debtModalOpen}
      embedded={view === "payment" || view === "reenrollment"}
      onOpenChange={(open) => {
        setDebtModalOpen(open);
        if (!open) setDebtSourceId(null);
      }}
      mensalidades={dossier.mensalidades.filter((item) => item.preco > 0 && item.atrasada && (!debtSourceId || item.origem_matricula_id === debtSourceId))}
      alunoId={dossier.aluno.id}
      anoLetivoId={effectiveAcademicYearId}
      bloqueado={saldoPorConfirmar}
      semDivida={!saldoPorConfirmar && !hasOverdueDebt}
      itensGuardados={view === "payment" ? carrinho.itens.length : 0}
      barraMovel={barraMovel}
      onSuccess={async () => {
        const alunoId = dossier.aluno!.id;
        const matriculaId = dossier.aluno!.matricula_id;
        const verified = await dossier.load(alunoId);
        if (verified) avisarPagamentoConfirmado();
        void rematricula.refresh();
        void situacaoAcademica.refresh();
        void audit.actualizar(alunoId, matriculaId);
        return verified;
      }}
      onFullyPaid={() => setShowReturnPrompt(true)}
    />
  ) : null;

  return (
    <>
      <div ref={workspaceRootRef} className="w-full">
      {(searchOpen || view === "reenrollment") && (
        <>
          <div
            data-atalho-pagamento="off"
            className={view === "reenrollment" ? "mb-4 rounded-2xl border border-border bg-card p-3 sm:p-4" : "mb-6 rounded-2xl border border-border bg-card p-4 shadow-xs"}
          >
            <OmniSearchInput
              query={search.searchTerm}
              setQuery={search.setSearchTerm}
              results={resultadosBusca}
              loading={search.isSearching}
              onSelect={(aluno) => {
                handleSelectAluno(aluno.id);
                search.clear();
                setSearchListOpen(false);
                setSearchActiveIndex(-1);
              }}
              open={searchListOpen}
              setOpen={setSearchListOpen}
              activeIndex={searchActiveIndex}
              setActiveIndex={setSearchActiveIndex}
              placeholder="Buscar aluno por nome, processo ou BI..."
              size="md"
              autoFocus
            />
          </div>
          {searchListOpen && searchOpen && view !== "reenrollment" && (
            <div className="fixed inset-0 z-30" onClick={() => setSearchListOpen(false)} />
          )}
        </>
      )}

      {dossier.aluno && (view === "payment" || view === "document" || view === "overview" || view === "all") ? (
        <div role={dossier.loadError ? "alert" : "status"} aria-live="polite"
          className="mb-3 flex min-h-9 flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
          {dossier.loadError ? "Falha ao confirmar dados atuais. Operações financeiras indisponíveis." : dossier.loading || refreshingRevision
            ? "A atualizar os dados…" : "Dados financeiros atualizados"}
          {dossier.lastVerifiedAt ? <time dateTime={dossier.lastVerifiedAt.toISOString()}>
            Última atualização: {dossier.lastVerifiedAt.toLocaleTimeString("pt-PT", {hour:"2-digit",minute:"2-digit",second:"2-digit"})}
          </time> : null}
          {dossier.loadError && selectedAlunoId ? (
            <button type="button" onClick={() => void dossier.load(selectedAlunoId)} className="rounded border px-2 py-1 font-semibold">Tentar novamente</button>
          ) : null}
        </div>
      ) : null}
      {view === "reenrollment" && dossier.aluno && (
        <section aria-label="Aluno selecionado para situação académica"
          className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-3 sm:p-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-bold text-foreground" aria-hidden="true">
            {dossier.aluno.nome.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold text-foreground">{dossier.aluno.nome}</h2>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {[dossier.aluno.turma_codigo, dossier.aluno.numero_processo && "Processo " + dossier.aluno.numero_processo].filter(Boolean).join(" · ") || "Ficha do aluno"}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">Situação do ano selecionado e histórico escolar verificado.</p>
          </div>
          <button type="button" onClick={handleTrocarAluno}
            className="rounded-xl border border-border px-3 py-2 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-amber/20">
            Trocar aluno
          </button>
        </section>
      )}
      {view === "reenrollment" && dossier.aluno && (
        <BalcaoSituacaoAcademica
          snapshot={situacaoAcademica.data}
          loading={situacaoAcademica.loading}
          error={situacaoAcademica.error}
          refresh={situacaoAcademica.refresh}
          onNavigate={onNavigateAction}
          onCurrentGrade={(row, disciplinaId) => {
            if (!situacaoAcademica.data?.can_write_current_grades ||
                !row.turma_id || !row.ano_letivo_id ||
                row.ano_letivo_id !== effectiveAcademicYearId) return;
            setPostAction({ action: "notas", turmaId: row.turma_id,
              originAnoLetivoId: row.ano_letivo_id, initialDisciplinaId: disciplinaId ?? null });
          }}
          onHistoricalGrade={(row, disciplinaId) => {
            const currentSnapshot = situacaoAcademica.data;
            // UI uses exactly the server-authorized historical enrollment.
            // Do not open a stale modal after switching school, student or year.
            if (!row.matricula_id || !row.turma_id || !row.ano_letivo_id ||
                !dossier.aluno || row.aluno_id !== dossier.aluno.id ||
                row.escola_id !== escolaId ||
                currentSnapshot?.aluno_id !== dossier.aluno.id ||
                currentSnapshot.editable_historical_matricula_id !== row.matricula_id) {
              error("Não é possível abrir a pauta deste ano. Atualize a situação do aluno.");
              return;
            }
            setPostAction({ action: "notas", turmaId: row.turma_id,
              originAnoLetivoId: row.ano_letivo_id,
              historicalMatriculaId: row.matricula_id,
              initialDisciplinaId: disciplinaId ?? null });
          }}
          onRegularizeDebt={() => { setDebtSourceId(null); setDebtModalOpen(true); }}
          percursoBusy={percursoBusy}
          percurso={situacaoAcademica.data?.records?.length ? <BalcaoPercursoAcademico
            key={[escolaId, dossier.aluno.id, effectiveAcademicYearId].join(":")}
            snapshot={situacaoAcademica.data} mensalidades={dossier.mensalidades}
            financialVerified={!dossier.loading && !dossier.loadError}
            onBusyChange={setPercursoBusy}
            onPay={(id) => { setDebtSourceId(id); setDebtModalOpen(true); }}
            onUpdated={async () => { rematricula.invalidateTurmas(); await Promise.all([situacaoAcademica.refresh(), rematricula.refreshStatus()]); }}
          /> : undefined}
          hasFinancialPending={hasOverdueDebt}
          pendingSourceMatriculaId={rematricula.academic?.source?.matricula_id ?? null}
          pendingDisciplines={(rematricula.academic?.disciplina_ids_pendentes ?? []).map((id) => ({
            id,
            nome: rematricula.academic?.disciplina_names?.[id] ?? "",
            status: rematricula.academic?.disciplina_statuses?.[id] ?? null,
          }))}
          onAcademicUpdated={async () => {
            rematricula.invalidateTurmas();
            await rematricula.refreshStatus();
          }}
          onClassCorrected={async () => {
            // A changed class may change every pending monthly price. The selected
            // checkout items are snapshots, so never allow a stale 8th-grade
            // amount to survive a correction to 9th grade.
            carrinho.limpar();
            setItensRematricula([]);
            const alunoId = dossier.aluno?.id;
            if (!alunoId) return;
            const verified = await dossier.load(alunoId);
            if (!verified) {
              error("Classe corrigida, mas não foi possível atualizar as propinas. Reabra o aluno antes de cobrar.");
            }
          }}
          canContinueEnrollment={
            rematricula.cardState === "READY" &&
            rematricula.anoLetivo?.id === effectiveAcademicYearId &&
            rematricula.academic?.source?.matricula_id === situacaoAcademica.data?.previous?.matricula_id &&
            situacaoAcademica.data?.aluno_id === dossier.aluno.id
          }
          onContinueEnrollment={rematricula.openModal}
          onResumePreparedReenrollment={
            rematricula.cardState === "RECONFIRMATION_REQUIRED" &&
            !rematricula.loading &&
            rematricula.service !== null &&
            rematricula.anoLetivo?.id === effectiveAcademicYearId &&
            rematricula.destinoMatriculaId === situacaoAcademica.data?.current?.matricula_id &&
            rematricula.destinoTurmaId === situacaoAcademica.data?.current?.turma_id &&
            rematricula.academic?.source?.matricula_id === situacaoAcademica.data?.previous?.matricula_id &&
            situacaoAcademica.data?.aluno_id === dossier.aluno.id
              ? rematricula.openModal
              : undefined
          }
        />
      )}
      {(dossier.loading || (visible && (refreshingRevision || refreshRevision > lastRevisionRef.current))) && !dossier.aluno ? (
        <div className="rounded-xl border border-border bg-card p-12 flex flex-col items-center justify-center gap-3 min-h-[300px]">
          <Loader2 className="h-8 w-8 animate-spin text-amber" />
          <p className="text-xs font-bold text-muted-foreground font-mono">A carregar ficha do aluno...</p>
        </div>
      ) : dossier.aluno ? (
        view === "overview" ? (
          <div inert={dossier.loading || dossier.loadError || refreshingRevision} aria-disabled={dossier.loading || dossier.loadError || refreshingRevision}>
          <CommandCenterOverview
            aluno={dossier.aluno}
            mensalidades={dossier.mensalidades}
            servicos={servicos}
            rematriculaState={
              servicos.some(isServicoRematricula)
                ? rematricula.cardState ?? (rematricula.apiError ? "ERROR" : "CHECKING")
                : null
            }
            onNavigate={onNavigateAction}
            onTrocarAluno={handleTrocarAluno}
          />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* A lista fica visível, mas suspensa, enquanto o saldo não está
                confirmado ou a dívida está a ser regularizada ao lado. */}
            <div
              inert={saldoPorConfirmar || regularizando}
              aria-disabled={saldoPorConfirmar || regularizando}
              className={
                view === "payment"
                  ? "lg:col-span-7"
                  : view === "document" || view === "all" || (view === "reenrollment" && raaDocumentsOpen && selectedItemKeys.size > 0)
                    ? "lg:col-span-8"
                    : "lg:col-span-12"
              }
            >
              <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
                {view === "all" ? <AlunoCard aluno={dossier.aluno} onTrocarAluno={handleTrocarAluno} /> : null}
                <Catalogo
                  view={view === "all" ? "all" : view}
                  mensalidades={dossier.mensalidades}
                  servicos={servicos}
                  onAdicionarMensalidade={handleAdicionarMensalidade}
                  onAdicionarServico={handleAdicionarServico}
                  onEmitirDocumento={handleEmitirDocumento}
                  emittingDocId={null}
                  unlockedMensalidadeIds={unlockedMensalidadeIds}
                  selectedItemKeys={selectedItemKeys}
                  selectedTotal={carrinho.total}
                  rematriculaReady={
                    rematricula.cardState === "READY" ||
                    rematricula.cardState === "RECONFIRMATION_REQUIRED" ||
                    rematricula.cardState === "DOCUMENT_PENDING" ||
                    rematricula.cardState === "ACADEMIC_HISTORY_PENDING" ||
                    rematricula.cardState === "FINALIST_PENDING"
                  }
                  rematriculaState={
                    view === "reenrollment" || servicos.some(isServicoRematricula)
                      ? dossier.aluno.matricula_id
                        ? rematricula.cardState ?? (rematricula.apiError ? "ERROR" : "CHECKING")
                        : view === "reenrollment"
                          ? null // No prior enrollment is not an error in the selected year's real enrollment.
                          : rematricula.cardState
                      : null
                  }
                  rematriculaPrice={rematricula.service?.valor_base ?? null}
                  rematriculaAnoLabel={rematricula.targetYearLabel ?? rematricula.anoLetivo?.label ?? null}
                  rematriculaContextYear={rematricula.anoLetivo}
                  rematriculaAcademic={rematricula.academic}
                  rematriculaOrigemAno={rematricula.academic?.source?.ano_letivo_ano ?? null}
                  rematriculaCanWriteGrades={rematricula.canWriteGrades}
                  rematriculaReconciliation={rematricula.reconciliation}
                  rematriculaCohort={rematricula.cohort ?? null}
                  raaMatriculaId={rematricula.academic?.source?.matricula_id ?? null}
                  raaAlunoId={dossier.aluno.id}
                  onLancarNotaHistorica={(disciplinaId) => {
                    const source = rematricula.academic?.source;
                    if (!source?.matricula_id || !source.turma_id || !source.ano_letivo_id) {
                      error("Não foi possível identificar a matrícula histórica.");
                      return;
                    }
                    setPostAction({
                      action: "notas",
                      turmaId: source.turma_id,
                      originAnoLetivoId: source.ano_letivo_id,
                      historicalMatriculaId: source.matricula_id,
                      initialDisciplinaId: disciplinaId ?? null,
                    });
                  }}
                  onLancarNota={(trimestre, disciplinaId) => {
                    if (!rematricula.canWriteGrades) return;
                    const source = rematricula.academic?.source;
                    if (source && !["ativo", "ativa", "active", "pendente"].includes(source.status.toLowerCase())) {
                      error("A matrícula de origem está encerrada academicamente. Solicite revisão à direção.");
                      return;
                    }
                    if (rematricula.academic?.regime?.escala === "qualitativa") {
                      error("Esta turma usa classificações qualitativas; consulte a pauta.");
                      return;
                    }
                    if (!source?.turma_id || !source.ano_letivo_id) {
                      error("Não foi possível identificar a turma e o ano de origem.");
                      return;
                    }
                    setPostAction({
                      action: "notas",
                      turmaId: source.turma_id,
                      originAnoLetivoId: source.ano_letivo_id,
                      initialTrimestre: trimestre ?? null,
                      initialDisciplinaId: disciplinaId ?? null,
                    });
                  }}
                  onDocumentos={() => {
                    if (view === "reenrollment") setRaaDocumentsOpen(true);
                    else workspaceRootRef.current?.querySelector<HTMLElement>('[data-balcao-action="document"]')?.scrollIntoView({
                      behavior: "smooth", block: "center",
                    });
                  }}
                  raaDocumentsOpen={raaDocumentsOpen}
                  onCloseRaaDocuments={() => setRaaDocumentsOpen(false)}
                  reconcilingPedido={rematricula.reconciling}
                  rematriculaError={rematricula.apiError}
                  onResolverPedido={rematricula.resolveLegacyPedido}
                  onResolverReconciliacao={rematricula.reconciliation?.can_link_existing_enrollment
                    ? rematricula.resolveReconciliation
                    : rematricula.openReconciliationModal}
                  onCancelPendingPedido={rematricula.cancelPendingPedido}
                  onRefreshRematricula={rematricula.refreshStatus}
                  onStartEnrollment={onNavigateAction &&
                    (view !== "reenrollment"
                      ? !dossier.aluno.matricula_id
                      : Boolean(situacaoAcademica.data && !situacaoAcademica.data.current &&
                        !situacaoAcademica.data.previous))
                    ? () => onNavigateAction("enrollment") : undefined}
                  onRematricula={rematricula.openModal}
                  onRegularize={() => setDebtModalOpen(true)}
                  regularizando={regularizando}
                />
              </div>
            </div>

            {(view === "payment" || view === "document" || view === "all" || (view === "reenrollment" && raaDocumentsOpen && selectedItemKeys.size > 0)) && (
              <div className={view === "payment" ? "min-w-0 lg:col-span-5" : "lg:col-span-4"}>
                {view === "payment" ? painelDivida : null}
                {/* Fica montado: regularizar e voltar não o reconstrói. */}
                <div className={regularizando ? "hidden" : "contents"}><CarrinhoPanel
                  carrinho={carrinho}
                  checkout={checkout}
                  audit={audit}
                  aluno={dossier.aluno}
                  academicYearId={effectiveAcademicYearId}
                  embedded={embedded}
                  mode={view === "payment" ? "payment" : view === "document" || view === "reenrollment" ? "document" : "all"}
                  bloqueado={saldoPorConfirmar}
                  atalhoActivo={
                    // Um painel retido noutro separador nunca cobra por atalho.
                    visible &&
                    !saldoPorConfirmar &&
                    !rematricula.modalOpen &&
                    !debtModalOpen &&
                    !postAction &&
                    !checkout.billingWindowIssue
                  }
                /></div>
              </div>
            )}
          </div>
        )
      ) : (
        <div className="rounded-xl border border-dashed border-border bg-muted/50 p-12 text-center space-y-2">
          <User className="h-10 w-10 text-muted-foreground mx-auto" />
          <p className="text-sm font-bold text-foreground font-sora">Nenhum aluno seleccionado</p>
          <p className="text-xs text-muted-foreground">Utilize a barra de pesquisa acima para abrir a ficha de atendimento do aluno.</p>
        </div>
      )}
      {view === "reenrollment" && debtModalOpen ? <div className="mt-4">{painelDivida}</div> : null}
      {dossier.aluno && (view === "payment" || (view === "reenrollment" && debtModalOpen)) ? (
        <div ref={setBarraMovel} className="sticky bottom-0 z-20 mt-4 lg:hidden">
          {view === "payment" && !debtModalOpen ? (
            <BarraPagamentoSeleccao
              carrinho={carrinho}
              checkout={checkout}
              bloqueado={saldoPorConfirmar}
              onRever={() => {
                const painel = workspaceRootRef.current?.querySelector<HTMLElement>("#payment-checkout");
                painel?.scrollIntoView({ behavior: "smooth", block: "end" });
                painel?.querySelector<HTMLInputElement>("input:not([disabled])")?.focus({ preventScroll: true });
              }}
            />
          ) : null}
        </div>
      ) : null}
      </div>

      {rematricula.modalOpen && rematricula.anoLetivo && rematricula.service && dossier.aluno && (
        <div id={view === "reenrollment" ? "balcao-rematricula-wizard" : undefined} className={view === "reenrollment" ? "mt-4 scroll-mt-24" : undefined}>
        <RematriculaBalcaoModal
          open={rematricula.modalOpen}
          embedded={view === "reenrollment"}
          onClose={() => {
            rematricula.closeModal();
            setItensRematricula([]);
            if (rematricula.result?.ok) {
              void situacaoAcademica.refresh();
              // The canonical rematrícula writer has already committed. Signal
              // cross-panel invalidation immediately; no cached financial view
              // may be presented as current while the latest balance loads.
              onPagamentoConcluido?.();
              void dossier.load(dossier.aluno!.id).then((verified) => {
                if (!verified) error("Rematrícula registada. Não foi possível confirmar o saldo atualizado.");
              });
            }
          }}
          alunoNome={dossier.aluno.nome}
          alunoProcesso={dossier.aluno.numero_processo}
          turmaAtual={dossier.aluno.turma_codigo ?? null}
          matriculaId={dossier.aluno.matricula_id ?? ""}
          responsavelContato={rematricula.responsavelContato}
          setResponsavelContato={rematricula.setResponsavelContato}
          anoLetivo={rematricula.anoLetivo}
          cicloVida={rematricula.cicloVida}
          service={rematricula.service}
          itensPagamento={itensRematricula}
          itensDisponiveis={itensDisponiveisNaRematricula}
          mensalidadesLoading={mensalidadesDestino.loading}
          mensalidadesError={mensalidadesDestino.error}
          onRetryMensalidades={mensalidadesDestino.retry}
          paymentAlreadyValidated={rematricula.cardState === "DOCUMENT_PENDING" || rematricula.cardState === "ACADEMIC_HISTORY_PENDING"}
          onAdicionarItem={(item) => setItensRematricula((previous) => (
            previous.some((selected) => selected.id === item.id && selected.tipo === item.tipo)
              ? previous
              : [...previous, item]
          ))}
          onRemoverItem={(id, tipo) => setItensRematricula((previous) => (
            previous.filter((item) => !(item.id === id && item.tipo === tipo))
          ))}
          debt={rematricula.debt}
          cohort={rematricula.cohort}
          reconciliationOnly={rematricula.reconciliationMode}
          onRegularizeDebt={() => setDebtModalOpen(true)}
          skipTurmaSelection={
            rematricula.cardState === "RECONFIRMATION_REQUIRED" ||
            rematricula.cardState === "DOCUMENT_PENDING" ||
            rematricula.cardState === "ACADEMIC_HISTORY_PENDING"
          }
          turmas={rematricula.turmas}
          turmasLoading={rematricula.turmasLoading}
          turmasError={rematricula.turmasError}
          onRetryTurmas={rematricula.retryTurmas}
          progressao={rematricula.progressao}
          decisaoResultado={rematricula.decisaoResultado}
          setDecisaoResultado={rematricula.setDecisaoResultado}
          decisaoFonte={rematricula.decisaoFonte}
          setDecisaoFonte={rematricula.setDecisaoFonte}
          decisaoMotivo={rematricula.decisaoMotivo}
          setDecisaoMotivo={rematricula.setDecisaoMotivo}
          decisaoObservacao={rematricula.decisaoObservacao}
          setDecisaoObservacao={rematricula.setDecisaoObservacao}
          step={rematricula.step}
          setStep={rematricula.setStep}
          selectedTurmaId={rematricula.selectedTurmaId}
          setSelectedTurmaId={rematricula.setSelectedTurmaId}
          destinoTurma={rematricula.destinoTurma}
          metodo={rematricula.metodo}
          setMetodo={rematricula.setMetodo}
          detalhes={rematricula.detalhes}
          setDetalhes={rematricula.setDetalhes}
          submitting={rematricula.submitting}
          result={rematricula.result}
          apiError={rematricula.apiError}
          submit={rematricula.submit}
          onPostAction={(action, turmaId) => setPostAction({ action, turmaId })}
        />
        </div>
      )}

      {dossier.aluno && (
        <EnrollmentPostActionModal
          open={Boolean(postAction)}
          onOpenChange={(open) => { if (!open) setPostAction(null); }}
          action={postAction?.action ?? null}
          escolaId={escolaId}
          alunoId={dossier.aluno.id}
          alunoNome={dossier.aluno.nome}
          turmaId={postAction?.turmaId ?? null}
          originAnoLetivoId={postAction?.originAnoLetivoId ?? null}
          historicalMatriculaId={postAction?.historicalMatriculaId ?? null}
          initialTrimestre={postAction?.initialTrimestre ?? null}
          initialDisciplinaId={postAction?.initialDisciplinaId ?? null}
          onAcademicSaved={() => {
            rematricula.invalidateTurmas();
            if (postAction?.historicalMatriculaId) {
              window.dispatchEvent(new CustomEvent("klasse:historic-grade-saved", {
                detail: { matriculaId: postAction.historicalMatriculaId },
              }));
            }
            void rematricula.refreshStatus();
            void situacaoAcademica.refresh();
          }}
          onPayment={() => {
            setPostAction(null);
            const next = dossier.mensalidades[0];
            if (next) carrinho.adicionar(next);
          }}
        />
      )}

      {/* Fora do Command Center (ficha completa), mantém-se o diálogo legado. */}
      {view === "all" ? painelDivida : null}
      <BillingWindowRepairPanel
        issue={checkout.billingWindowIssue}
        onClose={() => checkout.setBillingWindowIssue(null)}
        onSave={checkout.saveBillingWindow}
        onRetry={checkout.checkout}
      />
      {showReturnPrompt && returnTo && (
        <div className="fixed bottom-5 right-5 z-50 flex max-w-sm items-center gap-3 rounded-2xl border border-emerald-200 bg-card p-4 shadow-2xl">
          <div className="min-w-0">
            <p className="text-sm font-bold text-emerald-800">Dívida regularizada</p>
            <p className="text-xs text-muted-foreground">Pode continuar a rematrícula sem perder o contexto.</p>
          </div>
          <Link href={returnTo} className="shrink-0 rounded-xl bg-klasse-green px-3 py-2 text-xs font-bold text-white hover:brightness-110">
            Continuar
          </Link>
        </div>
      )}
    </>
  );
}
