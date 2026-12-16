"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import Link from 'next/link';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Search, Eye, AlertCircle, 
  CheckCircle, Clock, ChevronDown, ChevronUp, Mail, 
  Download, Ban, Wallet, MessageCircle, X, Loader2
} from 'lucide-react';
import ModalExtratoAluno from './modal-extrato-aluno';
import { useParams, usePathname, useSearchParams } from 'next/navigation';
import { buildFinancialWorkspaceHref } from '@/lib/navigation';
import { formatTurmaDisplayName } from '@/utils/formatters';
import { useToast, useConfirm } from "@/components/feedback/FeedbackSystem";

// --- Types & Interfaces ---
interface Aluno {
  id: string;
  nome: string;
  numeroEstudante?: string;
  bi: string;
  telefone: string;
  turmaId: string;
  turmaNome: string;
  avatarUrl?: string;
  statusFinanceiro: 'pendente' | 'paga' | 'atrasada' | 'cancelada';
  possuiMensalidades: boolean;
  valorEmDivida: number;
  diasAtraso?: number;
  qtdMensalidadesAtrasadas: number;
}

interface Turma {
  id: string;
  nome: string;
  turno: 'M' | 'T' | 'N';
  anoLetivo: number;
  cursoNome: string;
  capacidadeMaxima: number;
  alunosInscritos: number;
  statusValidacao: string;
}

interface MensalidadeAluno {
  id: string;
  alunoId: string;
  alunoNome: string;
  turma: string;
  mesReferencia: number;
  anoReferencia: number;
  valor: number;
  dataVencimento: Date | string | null;
  status: 'pendente' | 'paga' | 'atrasada' | 'cancelada';
  diasAtraso?: number;
}

// --- Helper Components ---

const StatusBadge = ({ status, diasAtraso }: { status: string, diasAtraso?: number }) => {
  // Enterprise Palette
  const config = {
    paga: { bg: 'bg-klasse-green/10', text: 'text-klasse-green dark:text-klasse-green-300', border: 'border-klasse-green/20', icon: CheckCircle, label: 'Regular' },
    pendente: { bg: 'bg-muted', text: 'text-foreground/80', border: 'border-border', icon: Clock, label: 'A vencer' },
    atrasada: { bg: 'bg-red-50', text: 'text-red-700', border: 'border-red-200', icon: AlertCircle, label: `${diasAtraso || 0}d Atraso` },
    cancelada: { bg: 'bg-muted', text: 'text-muted-foreground', border: 'border-border', icon: Ban, label: 'Inativo' },
  };

  const current = config[status as keyof typeof config] || config.cancelada;
  const Icon = current.icon;

  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wide border ${current.bg} ${current.text} ${current.border}`}>
      <Icon className="w-3 h-3" />
      {current.label}
    </span>
  );
};

const TurmaSkeleton = () => (
  <div className="bg-card border border-border rounded-xl p-6 mb-4 animate-pulse flex justify-between items-center shadow-sm">
    <div className="space-y-3 w-1/2">
      <div className="h-5 bg-muted rounded w-1/3"></div>
      <div className="h-3 bg-muted rounded w-2/3"></div>
    </div>
    <div className="h-8 w-8 bg-muted rounded-full"></div>
  </div>
);

// --- Main Page ---

const TurmasAlunosFinanceiro: React.FC = () => {
  const params = useParams();
  const escolaParam = params?.id as string;
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const anoLetivoId = searchParams?.get('ano_letivo_id') ?? '';
  const [canWrite, setCanWrite] = useState(false);
  useEffect(() => {
    setCanWrite(false);
    const controller = new AbortController();
    const q = new URLSearchParams({ escola_id: escolaParam, ano_letivo_id: anoLetivoId });
    fetch(`/api/academic-context?${q}`, { cache: "no-store", signal: controller.signal })
      .then(r => r.json()).then(j => { if (!controller.signal.aborted) setCanWrite(j?.ok && j.context?.mode === "CURRENT"); })
      .catch(() => { if (!controller.signal.aborted) setCanWrite(false); });
    return () => controller.abort();
  }, [escolaParam, anoLetivoId]);
  
  // --- States ---
  const [data, setData] = useState<{ turmas: Turma[], alunos: Aluno[] }>({ turmas: [], alunos: [] });
  const [loading, setLoading] = useState(true);
  const [paymentRevision, setPaymentRevision] = useState(0);
  const [extrato, setExtrato] = useState<{ key: string; mensalidades: MensalidadeAluno[]; legados: string[]; anoId: string; activo: boolean; loading: boolean; error?: string }>({ key: '', mensalidades: [], legados: [], anoId: '', activo: false, loading: false });
  const extractRequest = useRef(0);
  const scopeKey = (alunoId: string) => `${escolaParam}:${anoLetivoId}:${alunoId}`;
  
  // UX States
  const [expandedTurmas, setExpandedTurmas] = useState<string[]>([]);
  const [busca, setBusca] = useState('');
  const [filtroStatus, setFiltroStatus] = useState<'todos' | 'inadimplentes'>('todos');
  
  // Modal States
  const [modalExtrato, setModalExtrato] = useState<{ show: boolean, aluno: Aluno | null }>({ show: false, aluno: null });
  const [modalCobranca, setModalCobranca] = useState(false);
  const [whatsappStatus, setWhatsappStatus] = useState<'connected' | 'disconnected' | 'checking' | 'disabled'>('checking');

  // Hooks
  const { success, error, warning } = useToast();
  const confirm = useConfirm();
  // --- Data Fetching ---
  useEffect(() => {
    if (!escolaParam) return;
    const fetchData = async () => {
      setLoading(true);
      try {
        const escolaQuery = `escola_id=${encodeURIComponent(escolaParam)}&ano_letivo_id=${encodeURIComponent(anoLetivoId)}`;
        const [turmasRes, alunosRes] = await Promise.all([
          fetch(`/api/financeiro/turmas?${escolaQuery}`, { cache: 'no-store' }),
          fetch(`/api/financeiro/alunos?${escolaQuery}`, { cache: 'no-store' })
        ]);
        
        const [turmas, alunos] = await Promise.all([
          turmasRes.json(),
          alunosRes.json()
        ]);

        setData({ 
          turmas: Array.isArray(turmas) ? turmas : [], 
          alunos: Array.isArray(alunos) ? alunos : [],
        });
      } catch (error) {
        console.error("Erro ao carregar dados", error);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [escolaParam, anoLetivoId, paymentRevision]);

  useEffect(() => {
    if (!escolaParam) return;
    const fetchWhatsappStatus = async () => {
      try {
        const response = await fetch(`/api/escola/${escolaParam}/admin/comunicacao/whatsapp`, { cache: 'no-store' });
        const res = await response.json();
        if (res.ok && res.data) {
          if (res.data.experimentalEnabled === false) {
            setWhatsappStatus('disabled');
          } else if (res.data.provider?.status === 'connected') {
            setWhatsappStatus('connected');
          } else {
            setWhatsappStatus('disconnected');
          }
        } else {
          setWhatsappStatus('disconnected');
        }
      } catch (err) {
        console.error(err);
        setWhatsappStatus('disconnected');
      }
    };
    fetchWhatsappStatus();
  }, [escolaParam]);

  // --- Logic Helpers ---
  const toggleTurma = (turmaId: string) => {
    setExpandedTurmas(prev => 
      prev.includes(turmaId) ? prev.filter(id => id !== turmaId) : [...prev, turmaId]
    );
  };

  useEffect(() => {
    extractRequest.current++;
    setModalExtrato({ show: false, aluno: null });
  }, [escolaParam, anoLetivoId]);

  const loadExtrato = async (aluno: Aluno) => {
    const key = scopeKey(aluno.id);
    const requestId = ++extractRequest.current;
    setExtrato({ key, mensalidades: [], legados: [], anoId: '', activo: false, loading: true });
    try {
      const response = await fetch(
        `/api/financeiro/mensalidades?alunoId=${encodeURIComponent(aluno.id)}&escola_id=${encodeURIComponent(escolaParam)}&ano_letivo_id=${encodeURIComponent(anoLetivoId)}&include_legacy=1`,
        { cache: 'no-store' }
      );
      const payload = await response.json();
      if (!response.ok || !Array.isArray(payload.mensalidades)) throw new Error('Não foi possível consultar o extrato.');
      if (requestId !== extractRequest.current) return;
      setExtrato({ key, mensalidades: payload.mensalidades, legados: Array.isArray(payload.competencias_legadas) ? payload.competencias_legadas : [], anoId: payload.ano_letivo_id ?? '', activo: payload.ano_activo === true, loading: false });
    } catch {
      if (requestId !== extractRequest.current) return;
      setExtrato({ key, mensalidades: [], legados: [], anoId: '', activo: false, loading: false, error: 'Não foi possível consultar o extrato.' });
    }
  };
  const openExtrato = async (aluno: Aluno) => {
    setModalExtrato({ show: true, aluno });
    await loadExtrato(aluno);
  };

  const getResumoFinanceiro = (turmaId: string) => {
    const alunosDaTurma = data.alunos.filter(a => a.turmaId === turmaId);
    const pagas = alunosDaTurma.filter(aluno => aluno.statusFinanceiro === 'paga').length;
    const pendentes = alunosDaTurma.filter(aluno => aluno.statusFinanceiro === 'pendente').length;
    const atrasadas = alunosDaTurma.filter(aluno => aluno.statusFinanceiro === 'atrasada').length;
    const arrecadacao = (pagas / (alunosDaTurma.length || 1)) * 100;
    const totalEmDivida = alunosDaTurma.reduce((acc, aluno) => acc + Number(aluno.valorEmDivida ?? 0), 0);

    return { pagas, pendentes, atrasadas, arrecadacao, qtdAlunos: alunosDaTurma.length, totalEmDivida };
  };

  const formatCurrency = (val: number) => new Intl.NumberFormat('pt-AO', { style: 'currency', currency: 'AOA', maximumFractionDigits: 0 }).format(val);

  const resumoGeral = useMemo(() => {
    const totalAlunos = data.alunos.length;
    const totalAtrasadas = data.alunos.filter(a => a.statusFinanceiro === 'atrasada').length;
    const totalPendentes = data.alunos.filter(a => a.statusFinanceiro === 'pendente').length;
    const totalPagas = data.alunos.filter(a => a.statusFinanceiro === 'paga').length;
    const totalDivida = data.alunos.reduce((acc, a) => acc + Number(a.valorEmDivida ?? 0), 0);
    const taxaArrecadacao = totalAlunos > 0 ? (totalPagas / totalAlunos) * 100 : 0;

    return { totalAlunos, totalAtrasadas, totalPendentes, totalPagas, totalDivida, taxaArrecadacao };
  }, [data.alunos]);

  const handleCobrarWhatsApp = async (aluno: Aluno) => {
    if (!canWrite) return;
    if (aluno.valorEmDivida <= 0) {
      warning("Aviso", "Este aluno não possui dívidas pendentes.");
      return;
    }

    const ok = await confirm({
      title: "Cobrança via WhatsApp",
      message: `Deseja enviar um aviso de cobrança via WhatsApp (WAHA) para o responsável de ${aluno.nome}?`,
      confirmLabel: "Sim, Enviar",
    });

    if (!ok) return;

    try {
      const response = await fetch(`/api/escola/${escolaParam}/admin/comunicacao/whatsapp/bulk`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageType: 'finance_charge',
          ano_letivo_id: anoLetivoId || undefined,
          title: 'Aviso de Mensalidade',
          body: `Prezado responsável, gostaríamos de lembrar sobre a mensalidade pendente de ${aluno.nome} no valor de ${formatCurrency(aluno.valorEmDivida)}. Agradecemos a regularização.`,
          filters: {
            alunoIds: [aluno.id],
          },
          expectedCount: 1
        })
      });

      const res = await response.json();
      if (response.ok && res.ok !== false) {
        success("Cobrança registada", res.data?.requiresApproval ? "Aguarda aprovação." : "Na fila de envio.");
      } else {
        error("Erro", res.error || "Não foi possível enviar a cobrança.");
      }
    } catch (err) {
      console.error(err);
      error("Erro", "Ocorreu uma falha no envio.");
    }
  };

  // --- Filtering ---
  const turmasProcessadas = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    if (!termo) return data.turmas;

    return data.turmas.filter(t => {
      const matchTurma = t.nome.toLowerCase().includes(termo);
      const matchAluno = data.alunos.some(a =>
        a.turmaId === t.id && [a.nome, a.numeroEstudante, a.bi]
          .filter(Boolean)
          .some(value => String(value).toLowerCase().includes(termo))
      );
      return matchTurma || matchAluno;
    });
  }, [data.turmas, data.alunos, busca]);

  // Goteira própria `px-6 py-8` sobre a do AppShell e `max-w-6xl` — é exactamente a
  // casca do `AlunosListClient`, a página com que esta tem de parecer irmã.
  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-5 print:space-y-6 print:p-0`}>
      
      <style dangerouslySetInnerHTML={{ __html: `
        @media print {
          /* Ocultar elementos não executivos e navegações */
          aside, nav, header, button, form, .print\\:hidden, select, input, .flex-row-btn {
            display: none !important;
          }
          /* Resetar margens e fundos para papel */
          body, main, div, table {
            background: white !important;
            color: black !important;
            box-shadow: none !important;
          }
          .rounded-xl, .rounded-xl {
            border-radius: 0 !important;
            border: none !important;
          }
          /* Evitar quebras de página desajustadas */
          .print\\:break-avoid {
            break-inside: avoid !important;
          }
          /* Forçar cores de fundo na impressão */
          * {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
        }
      `}} />

      {/* CABEÇALHO PARA IMPRESSÃO */}
      <div className="hidden print:block border-b-2 border-slate-900 pb-4 mb-6">
        <h1 className="text-2xl font-bold text-foreground uppercase">Relatório Executivo de Mensalidades</h1>
        <p className="text-muted-foreground text-xs mt-1">Escola: {escolaParam} | Data de Emissão: {new Date().toLocaleDateString('pt-PT')}</p>
      </div>

      {/* HEADER PROFISSIONAL */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 border-b border-border pb-6 print:hidden">
        <div>
          <div className="flex items-center gap-2 text-muted-foreground text-xs font-bold uppercase tracking-wider mb-1">
            <Wallet className="w-4 h-4" />
            Gestão Financeira
          </div>
          <h1 className="text-2xl font-black text-foreground tracking-tight">Turmas & Mensalidades</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">Acompanhamento de inadimplência e arrecadação por turma.</p>
        </div>
        <div className="flex items-center gap-3">
          <button 
            onClick={() => window.print()}
            className="flex items-center gap-2 px-4 py-2.5 bg-card border border-border rounded-xl text-foreground hover:bg-muted hover:border-border transition-all text-sm font-semibold shadow-sm"
          >
            <Download className="w-4 h-4" /> Relatório
          </button>
          {whatsappStatus === 'connected' && (
            <span className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 text-xs font-bold border border-emerald-100/50 shadow-sm print:hidden">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> WAHA Online
            </span>
          )}
          {whatsappStatus === 'disconnected' && (
            <span className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 text-xs font-bold border border-rose-100/50 shadow-sm print:hidden" title="O serviço de WhatsApp está desconectado.">
              <span className="h-1.5 w-1.5 rounded-full bg-rose-500" /> WAHA Offline
            </span>
          )}
          {whatsappStatus === 'checking' && (
            <span className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-muted text-muted-foreground text-xs font-bold border border-border shadow-sm print:hidden">
              <span className="h-1.5 w-1.5 rounded-full bg-muted" /> WAHA status...
            </span>
          )}

          <button 
            disabled={!canWrite}
            onClick={() => setModalCobranca(true)}
            className="flex items-center gap-2 px-4 py-2.5 bg-klasse-gold text-klasse-gold-900 rounded-xl hover:brightness-95 transition-all text-sm font-bold shadow-sm print:hidden"
          >
            <Mail className="w-4 h-4" /> Disparar Cobranças
          </button>
        </div>
      </div>

      <nav
        aria-label="Vistas de cobranças"
        className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2 shadow-sm print:hidden"
      >
        <button
          type="button"
          onClick={() => setFiltroStatus('todos')}
          className="rounded-lg px-3 py-2 text-sm font-semibold text-foreground/80 transition-colors hover:bg-muted hover:text-foreground"
        >
          Alunos e turmas
        </button>
        <Link
          href={buildFinancialWorkspaceHref(escolaParam, 'radar', pathname, anoLetivoId)}
          className="rounded-lg px-3 py-2 text-sm font-semibold text-foreground/80 transition-colors hover:bg-muted hover:text-foreground"
        >
          Inadimplência
        </Link>
      </nav>

      {/* RESUMO GERAL EXECUTIVO (KPIs Globais) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 print:break-avoid">
        {/* KPI 1: Arrecadação Global */}
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm print:border-slate-300">
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Taxa de Arrecadação</span>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-xl font-black text-klasse-green dark:text-klasse-green-300">{resumoGeral.taxaArrecadacao.toFixed(1)}%</span>
            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 print:hidden">Meta: 90%</span>
          </div>
        </div>

        {/* KPI 2: Total em Dívida */}
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm print:border-slate-300">
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Carteira em Atraso</span>
          <div className="mt-3">
            <span className="text-xl font-black text-rose-600">{formatCurrency(resumoGeral.totalDivida)}</span>
          </div>
        </div>

        {/* KPI 3: Alunos Regulares */}
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm print:border-slate-300">
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Alunos Regulares</span>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-xl font-black text-foreground">{resumoGeral.totalPagas}</span>
            <span className="text-xs text-muted-foreground">de {resumoGeral.totalAlunos} ativos</span>
          </div>
        </div>

        {/* KPI 4: Atrasos Pendentes */}
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm print:border-slate-300">
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Casos em Aberto</span>
          {/* Mesma anatomia do KPI 3 (`valor` + `de N …`), em vez de dois números
              grandes empilhados que quebravam o ritmo da linha. */}
          <div className="mt-3">
            <span className="text-xl font-black text-rose-600">{resumoGeral.totalAtrasadas}</span>
            <span className="text-xs text-muted-foreground"> e {resumoGeral.totalPendentes} a vencer</span>
          </div>
        </div>
      </div>

      {/* TOOLBAR & FILTROS */}
      <div className="bg-card rounded-xl p-2 shadow-sm border border-border flex flex-col md:flex-row gap-4 items-center justify-between">
        
        {/* Search Input */}
        <div className="relative w-full md:max-w-md group px-2">
          <Search className="absolute left-5 top-1/2 -translate-y-1/2 text-muted-foreground w-4 h-4 group-focus-within:text-amber transition-colors" />
          <input 
            type="text" 
            placeholder="Buscar aluno, ID ou turma..." 
            className="w-full pl-10 pr-4 py-2.5 bg-transparent border-none text-sm font-medium text-foreground placeholder:text-muted-foreground focus:ring-0 outline-none transition-all"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
        </div>

        {/* Filtros */}
        <div className="flex items-center gap-2 w-full md:w-auto p-1 bg-muted rounded-xl">
          <button 
            onClick={() => setFiltroStatus('todos')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${filtroStatus === 'todos' ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
          >
            Todas as Turmas
          </button>
          <button 
            onClick={() => setFiltroStatus('inadimplentes')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${filtroStatus === 'inadimplentes' ? 'bg-card text-rose-700 shadow-sm' : 'text-muted-foreground hover:text-rose-700'}`}
          >
            Apenas Inadimplentes
          </button>
        </div>
      </div>

      {/* CONTEÚDO PRINCIPAL (LISTA DE TURMAS) */}
      <div className="space-y-4">
        {loading ? (
          <>
            <TurmaSkeleton />
            <TurmaSkeleton />
          </>
        ) : turmasProcessadas.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 bg-card rounded-xl border border-dashed border-border">
            <div className="p-4 bg-muted rounded-full mb-4">
              <Search className="w-8 h-8 text-muted-foreground" />
            </div>
            <h3 className="text-lg font-bold text-foreground">Nenhum resultado</h3>
            <p className="text-muted-foreground text-sm">Tente ajustar os filtros ou termo de busca.</p>
          </div>
        ) : (
          turmasProcessadas.map(turma => {
            const stats = getResumoFinanceiro(turma.id);
            const isExpanded = expandedTurmas.includes(turma.id) || busca.length > 0;
            const termo = busca.trim().toLowerCase();
            const matchTurma = termo.length > 0 && turma.nome.toLowerCase().includes(termo);
            const alunosFiltrados = data.alunos.filter(a => {
              if (a.turmaId !== turma.id) return false;
              if (!termo || matchTurma) return true;
              return [a.nome, a.numeroEstudante, a.bi]
                .filter(Boolean)
                .some(value => String(value).toLowerCase().includes(termo));
            });

            // Se filtro ativo, esconde turmas "limpas"
            if (filtroStatus === 'inadimplentes' && stats.atrasadas === 0) return null;

            return (
              <div key={turma.id} className="bg-card border border-border rounded-xl overflow-hidden shadow-sm transition-all hover:border-border hover:shadow-sm">
                
                {/* Header da Turma (Resumo) */}
                <div 
                  onClick={() => toggleTurma(turma.id)}
                  className="p-4 cursor-pointer flex flex-col md:flex-row items-center justify-between gap-6 group"
                >
                  {/* Info Básica */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-3 mb-2">
                      <h3 className="text-base font-semibold text-foreground group-hover:text-amber transition-colors truncate">
                        {formatTurmaDisplayName(turma)}
                      </h3>
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide border bg-muted text-muted-foreground border-border">
                        {turma.cursoNome}
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide border bg-muted text-muted-foreground border-border">
                        {turma.turno === 'M' ? 'Manhã' : 'Tarde'}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide border ${
                          stats.atrasadas > 0
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : stats.pendentes > 0
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        }`}
                      >
                        {stats.atrasadas > 0 ? 'Em atraso' : stats.pendentes > 0 ? 'Pendente' : 'Regular'}
                      </span>
                    </div>
                    
                    {/* Barra de Progresso Financeiro */}
                    <div className="w-full max-w-sm">
                      <div className="flex justify-between text-[10px] font-bold uppercase tracking-wider mb-1.5">
                        <span className="text-muted-foreground">Arrecadação</span>
                        <span className={stats.arrecadacao < 80 ? 'text-amber-600' : 'text-klasse-green dark:text-klasse-green-300'}>
                          {stats.arrecadacao.toFixed(0)}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden">
                        <div 
                          className={`h-full transition-all duration-1000 ease-out ${stats.arrecadacao < 50 ? 'bg-rose-500' : stats.arrecadacao < 80 ? 'bg-amber-400' : 'bg-klasse-green'}`}
                          style={{ width: `${stats.arrecadacao}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* KPIs Rápidos */}
                  {/* Os números da linha da turma descem um degrau para não competirem
                      com os KPIs do topo (24px). Eram 20px, quase iguais. */}
                  <div className="flex items-center gap-6 border-l border-border pl-6">
                    <div className="text-center">
                      <div className="text-base font-bold text-foreground">{stats.qtdAlunos}</div>
                      <div className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider">Alunos</div>
                    </div>
                    <div className="text-center">
                      <div className={`text-base font-bold ${stats.atrasadas > 0 ? 'text-rose-600' : 'text-muted-foreground'}`}>{stats.atrasadas}</div>
                      <div className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider">Atrasos</div>
                    </div>
                    <div className="text-center">
                      <div className={`text-base font-bold ${stats.pendentes > 0 ? 'text-amber-600' : 'text-muted-foreground'}`}>{stats.pendentes}</div>
                      <div className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider">Pendentes</div>
                    </div>
                    <div className="text-center border-l border-border pl-4 min-w-[90px]">
                      <div className={`text-sm font-black ${stats.totalEmDivida > 0 ? 'text-rose-600' : 'text-muted-foreground'}`}>
                        {stats.totalEmDivida > 0 ? formatCurrency(stats.totalEmDivida) : '—'}
                      </div>
                      <div className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider mt-1">Dívida</div>
                    </div>
                    <div className={`p-2 rounded-full transition-colors ${isExpanded ? 'bg-muted text-foreground/80' : 'text-muted-foreground group-hover:text-muted-foreground'}`}>
                        {isExpanded ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                    </div>
                  </div>
                </div>

                {/* Tabela Expandida (Detalhes) */}
                {isExpanded && (
                  <div className="overflow-x-auto border-t border-border bg-muted/50">
                    <table className="min-w-[640px] w-full text-left text-sm">
                      <thead className="bg-muted text-muted-foreground text-xs font-bold uppercase tracking-wider border-b border-border">
                        <tr>
                          <th className="px-6 py-3 pl-8">Aluno</th>
                          <th className="px-6 py-3 text-center">Status</th>
                          <th className="px-6 py-3 text-right">Em dívida</th>
                          <th className="px-6 py-3 text-right pr-8">Ações</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border bg-card">
                        {alunosFiltrados.map(aluno => {
                          // Filtro Interno
                          if (filtroStatus === 'inadimplentes' && aluno.statusFinanceiro !== 'atrasada') return null;

                          return (
                            <tr key={aluno.id} className="group hover:bg-muted transition-colors">
                              <td className="px-6 py-4 pl-8">
                                <div className="flex items-center gap-3">
                                  <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center text-muted-foreground font-bold border border-border text-xs">
                                    {aluno.nome.charAt(0)}
                                  </div>
                                  <div>
                                    <button
                                      type="button"
                                      onClick={(e) => { e.stopPropagation(); void openExtrato(aluno); }}
                                      className="text-left font-bold text-foreground hover:text-primary hover:underline"
                                      aria-label={`Ver extrato financeiro de ${aluno.nome}`}
                                    >
                                      {aluno.nome}
                                    </button>
                                    <div className="text-[10px] text-muted-foreground font-mono">
                                      ID: {aluno.numeroEstudante || 'N/A'}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="px-6 py-4 text-center">
                                {aluno.possuiMensalidades ? (
                                  <StatusBadge status={aluno.statusFinanceiro} diasAtraso={aluno.diasAtraso} />
                                ) : (
                                  <span className="text-muted-foreground text-xs italic">Sem registro</span>
                                )}
                              </td>
                              <td className="px-6 py-4 text-right font-medium text-foreground tabular-nums">
                                {aluno.valorEmDivida > 0 ? formatCurrency(aluno.valorEmDivida) : '-'}
                              </td>
                              <td className="px-6 py-4 pr-8 text-right">
                                <div className="flex items-center justify-end gap-2 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                                  {/* Botão Cobrar WhatsApp: Verde (Sucesso) */}
                                  <button 
                                    title="Cobrar por WhatsApp"
                                    disabled={!canWrite}
                                    onClick={(e) => { e.stopPropagation(); void handleCobrarWhatsApp(aluno); }}
                                    className="p-1.5 text-emerald-600 bg-emerald-50 hover:bg-emerald-600 hover:text-white rounded-lg transition-colors"
                                  >
                                    <MessageCircle className="w-4 h-4" />
                                  </button>
                                  {/* Botão Cobrar: Slate (Neutro) */}
                                  <button 
                                    title="Email de cobrança indisponível"
                                    disabled
                                    className="p-1.5 text-muted-foreground bg-muted hover:bg-border rounded-lg transition-colors"
                                  >
                                    <Mail className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); void openExtrato(aluno); }}
                                    title="Ver extrato financeiro"
                                    className="inline-flex items-center gap-1 rounded-lg bg-muted px-2 py-1.5 text-xs font-bold text-foreground/80 hover:bg-border hover:text-foreground transition-colors"
                                  >
                                    <Eye className="w-4 h-4" />
                                    <span className="hidden lg:inline">Extrato</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        {alunosFiltrados.length === 0 && (
                          <tr>
                            <td colSpan={4} className="px-6 py-8 text-center text-muted-foreground italic text-sm">
                              Nenhum aluno encontrado nesta turma com os filtros atuais.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Modal de Extrato */}
      {modalExtrato.show && modalExtrato.aluno && (
        <ModalExtratoAluno 
          aluno={{ 
            id: modalExtrato.aluno.id, 
            nome: modalExtrato.aluno.nome, 
            turma: modalExtrato.aluno.turmaNome 
          }}
          key={scopeKey(modalExtrato.aluno.id)}
          mensalidades={extrato.key === scopeKey(modalExtrato.aluno.id) ? extrato.mensalidades : []}
          competenciasLegadas={extrato.key === scopeKey(modalExtrato.aluno.id) ? extrato.legados : []}
          anoLetivoId={extrato.key === scopeKey(modalExtrato.aluno.id) && extrato.activo ? extrato.anoId : ''}
          loading={extrato.key !== scopeKey(modalExtrato.aluno.id) || extrato.loading}
          loadError={extrato.key === scopeKey(modalExtrato.aluno.id) ? extrato.error : undefined}
          onLegacyConfirmed={() => {
            void loadExtrato(modalExtrato.aluno!);
            setPaymentRevision(value => value + 1);
          }}
          onPaymentConfirmed={() => {
            void loadExtrato(modalExtrato.aluno!);
            setPaymentRevision(value => value + 1);
          }}
          onClose={() => { extractRequest.current++; setModalExtrato({ show: false, aluno: null }); }}
        />
      )}
      {/* Modal de Cobrança em Massa */}
      {modalCobranca && canWrite && (
        <ModalBulkCobranca
          escolaParam={escolaParam}
          anoLetivoId={anoLetivoId}
          turmas={data.turmas}
          alunos={data.alunos}
          onClose={() => setModalCobranca(false)}
        />
      )}
    </div>
  );
};

interface ModalBulkCobrancaProps {
  escolaParam: string;
  anoLetivoId: string;
  turmas: Turma[];
  alunos: Aluno[];
  onClose: () => void;
}

const ModalBulkCobranca: React.FC<ModalBulkCobrancaProps> = ({ escolaParam, anoLetivoId, turmas, alunos, onClose }) => {
  const [canal, setCanal] = useState<'whatsapp' | 'email'>('whatsapp');
  const [turmaId, setTurmaId] = useState<string>('todas');
  const [grupo, setGrupo] = useState<'inadimplentes' | 'todos'>('inadimplentes');
  const [mensagem, setMensagem] = useState(
    "Prezado encarregado, lembramos que existem mensalidades em aberto referentes ao ano letivo em curso. Solicitamos a regularização das propinas na secretaria ou o envio do comprovativo via portal. Obrigado."
  );
  const [sending, setSending] = useState(false);
  const { success, error, warning } = useToast();

  // Calculate target recipients count
  const targetAlunos = useMemo(() => {
    return alunos.filter(a => {
      // Filter by class
      if (turmaId !== 'todas' && a.turmaId !== turmaId) return false;
      // Filter by finance status
      if (grupo === 'inadimplentes') return a.statusFinanceiro === 'atrasada';
      return a.statusFinanceiro === 'atrasada' || a.statusFinanceiro === 'pendente';
    });
  }, [alunos, turmaId, grupo]);

  const handleSend = async () => {
    if (targetAlunos.length === 0) {
      warning("Aviso", "Nenhum destinatário elegível encontrado para os filtros selecionados.");
      return;
    }

    if (targetAlunos.length > 50) { warning("Limite por lote", "Seleccione até 50 destinatários por envio."); return; }
    setSending(true);

    try {
      if (canal === 'whatsapp') {
        const response = await fetch(`/api/escola/${escolaParam}/admin/comunicacao/whatsapp/bulk`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messageType: 'finance_charge',
          ano_letivo_id: anoLetivoId || undefined,
            title: 'Lembrete de Propinas',
            body: mensagem,
            filters: {
              alunoIds: targetAlunos.map(a => a.id),
            },
            expectedCount: targetAlunos.length
          })
        });

        const res = await response.json();
        if (response.ok && res.ok !== false) {
          success("Cobranças registadas", `${res.data?.created ?? 0} avisos ${res.data?.requiresApproval ? "aguardam aprovação" : "na fila de envio"}.`);
          onClose();
        } else {
          error("Erro", res.error || "Não foi possível disparar as mensagens via WhatsApp.");
        }
      } else {
        error("Email indisponível", "Use WhatsApp ou SMS no Radar.");
      }
    } catch (err) {
      console.error(err);
      error("Erro", "Ocorreu uma falha na rede ou servidor.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-klasse-dark/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-xl border border-border bg-card text-card-foreground shadow-2xl flex flex-col">
        <div className="p-6 border-b border-border flex justify-between items-center bg-muted">
          <div>
            <h3 className="text-lg font-black text-foreground">Disparar Cobranças</h3>
            <p className="text-muted-foreground text-xs mt-0.5">Envio de lembretes e avisos financeiros.</p>
          </div>
          <button onClick={onClose} className="p-1 rounded-full text-muted-foreground hover:bg-muted hover:text-foreground/80 transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto max-h-[70vh]">
          {/* Canal */}
          <div>
            <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest block mb-2">Canal de Comunicação</label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setCanal('whatsapp')}
                className={`py-2 px-3 rounded-lg border text-xs font-bold flex items-center justify-center gap-2 transition ${
                  canal === 'whatsapp' ? 'border-emerald-600 bg-emerald-50 text-emerald-700' : 'border-border text-foreground/80 hover:border-border'
                }`}
              >
                <MessageCircle className="w-4 h-4" /> WhatsApp (WAHA)
              </button>
              <button
                type="button"
                disabled
                title="Email indisponível"
                onClick={() => setCanal('email')}
                className={`py-2 px-3 rounded-lg border text-xs font-bold flex items-center justify-center gap-2 transition ${
                  canal === 'email' ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-border text-foreground/80 hover:border-border'
                }`}
              >
                <Mail className="w-4 h-4" /> E-mail
              </button>
            </div>
          </div>

          {/* Turmas */}
          <div>
            <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest block mb-1.5">Turma Alvo</label>
            <select
              value={turmaId}
              onChange={(e) => setTurmaId(e.target.value)}
              className="w-full rounded-lg border border-border px-3 py-2 text-xs font-medium text-foreground focus:ring-0 outline-none"
            >
              <option value="todas">Todas as turmas</option>
              {turmas.map(t => (
                <option key={t.id} value={t.id}>{formatTurmaDisplayName(t)}</option>
              ))}
            </select>
          </div>

          {/* Grupo Financeiro */}
          <div>
            <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest block mb-2">Grupo Financeiro</label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setGrupo('inadimplentes')}
                className={`py-2 px-3 rounded-lg border text-xs font-bold transition ${
                  grupo === 'inadimplentes' ? 'border-rose-300 bg-rose-50/50 text-rose-700' : 'border-border text-foreground/80 hover:border-border'
                }`}
              >
                Apenas Inadimplentes
              </button>
              <button
                type="button"
                onClick={() => setGrupo('todos')}
                className={`py-2 px-3 rounded-lg border text-xs font-bold transition ${
                  grupo === 'todos' ? 'border-amber-300 bg-amber-50/50 text-amber-700' : 'border-border text-foreground/80 hover:border-border'
                }`}
              >
                Todos os Pendentes
              </button>
            </div>
          </div>

          {/* Preview Count */}
          <div className="p-3.5 bg-muted border border-border rounded-xl flex items-center justify-between">
            <span className="text-xs text-muted-foreground font-medium">Destinatários Estimados</span>
            <span className="px-2 py-0.5 bg-border text-foreground rounded text-xs font-black">
              {targetAlunos.length} Encarregados
            </span>
          </div>

          {/* Mensagem */}
          <div>
            <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest block mb-1.5">Corpo da Mensagem</label>
            <textarea
              value={mensagem}
              onChange={(e) => setMensagem(e.target.value)}
              rows={4}
              maxLength={1000}
              placeholder="Escreva a mensagem de cobrança..."
              className="w-full rounded-lg border border-border px-3 py-2 text-xs font-medium text-foreground focus:ring-0 outline-none resize-none"
            />
          </div>
        </div>

        <div className="p-6 border-t border-border flex justify-end gap-3 bg-muted">
          <button
            type="button"
            disabled={sending}
            onClick={onClose}
            className="px-4 py-2 border border-border rounded-xl text-foreground/80 hover:bg-muted text-xs font-bold transition"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={sending || targetAlunos.length === 0}
            onClick={handleSend}
            className="px-4 py-2 bg-klasse-gold text-klasse-gold-900 rounded-xl hover:brightness-95 text-xs font-bold flex items-center gap-2 transition disabled:opacity-50"
          >
            {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
            Enviar Lote
          </button>
        </div>
      </div>
    </div>
  );
};

export default TurmasAlunosFinanceiro;
