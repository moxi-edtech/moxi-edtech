"use client";
import { A_ACTUALIZAR, PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import Link from 'next/link';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Search, AlertCircle, 
  CheckCircle, Clock, ChevronDown, ChevronUp,
  Download, Printer, UsersRound
} from 'lucide-react';
import ModalExtratoAluno from './modal-extrato-aluno';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { buildFinancialWorkspaceHref } from '@/lib/navigation';
import { formatTurmaDisplayName } from '@/utils/formatters';
import { Button } from "@/components/ui/Button";
import { useFinanceiroModais } from "@/components/financeiro/FinanceiroModais";
import { OperationalMetricCard } from "@/components/shared/OperationalMetricCard";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { LegendaMeses, MesPropinaCelula } from "@/components/financeiro/MesPropinaCelula";
import { folhaDaTurma, mesCurto, mesesDe, nomeDaFolha, type MesPropina } from "@/lib/financeiro/propinas-aluno-mes";
import { todayInLuanda } from "@/lib/financeiro/mensalidade-vencida";
import { nomeDoMes } from "@/lib/financeiro/propinas-mes";

// --- Types & Interfaces ---
interface Aluno {
  id: string;
  nome: string;
  numeroEstudante?: string | null;
  bi: string;
  telefone: string;
  turmaId: string;
  turmaNome: string;
  avatarUrl?: string;
  statusFinanceiro: 'pendente' | 'paga' | 'atrasada' | 'cancelada';
  valorEmDivida: number;
  meses: MesPropina[];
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
  status: 'pendente' | 'paga' | 'atrasada' | 'cancelada' | 'isenta';
  diasAtraso?: number;
}

// --- Helper Components ---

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
  const router = useRouter();
  const modais = useFinanceiroModais();
  const { error: avisarErro } = useToast();
  const cobrarTurma = (turmaId: string) => {
    if (modais) { modais.abrir("cobrancas", turmaId); return; }
    const destino = buildFinancialWorkspaceHref(escolaParam, 'cobrancas', pathname, anoLetivoId);
    router.push(`${destino}${destino.includes("?") ? "&" : "?"}turma_id=${encodeURIComponent(turmaId)}`);
  };

  // --- States ---
  const [data, setData] = useState<{ turmas: Turma[], alunos: Aluno[] }>({ turmas: [], alunos: [] });
  const [loading, setLoading] = useState(true);
  const [carregado, setCarregado] = useState(false);
  const [loadError, setLoadError] = useState(false);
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

  // --- Data Fetching ---
  useEffect(() => {
    if (!escolaParam) return;
    const fetchData = async () => {
      setLoading(true);
      setLoadError(false);
      try {
        const escolaQuery = `escola_id=${encodeURIComponent(escolaParam)}&ano_letivo_id=${encodeURIComponent(anoLetivoId)}`;
        const [turmasRes, alunosRes] = await Promise.all([
          fetch(`/api/financeiro/turmas?${escolaQuery}`, { cache: 'no-store' }),
          fetch(`/api/financeiro/alunos?${escolaQuery}`, { cache: 'no-store' })
        ]);
        
        if (!turmasRes.ok || !alunosRes.ok) throw new Error("Leitura indisponível");
        const [turmas, alunos] = await Promise.all([
          turmasRes.json(),
          alunosRes.json()
        ]);

        setData({ 
          turmas: Array.isArray(turmas) ? turmas : [], 
          alunos: Array.isArray(alunos) ? alunos : [],
        });
        setCarregado(true);
      } catch (error) {
        console.error("Erro ao carregar dados", error);
        setLoadError(true);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [escolaParam, anoLetivoId, paymentRevision]);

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

  /** Os alunos da turma com a pesquisa e o filtro do momento: os mesmos no ecrã e no Excel. */
  const alunosVistos = (turma: Turma) => {
    const termo = busca.trim().toLowerCase();
    const turmaInteira = !termo || turma.nome.toLowerCase().includes(termo);
    return data.alunos.filter(a => a.turmaId === turma.id
      && (filtroStatus !== 'inadimplentes' || a.statusFinanceiro === 'atrasada')
      && (turmaInteira || [a.nome, a.numeroEstudante, a.bi].some(value => String(value ?? '').toLowerCase().includes(termo))));
  };
  const cursoNoNome = (turma: Turma) => !turma.cursoNome || formatTurmaDisplayName(turma).toLowerCase().includes(turma.cursoNome.toLowerCase());
  const tituloDaTurma = (turma: Turma) => cursoNoNome(turma) ? formatTurmaDisplayName(turma) : `${formatTurmaDisplayName(turma)} · ${turma.cursoNome}`;
  const turmasComAlunos = turmasProcessadas.filter(turma => alunosVistos(turma).length > 0);

  const exportar = async () => {
    try {
      const { utils, writeFile } = await import('xlsx');
      const livro = utils.book_new();
      const usados = new Set<string>();
      for (const turma of turmasComAlunos) {
        const alunos = alunosVistos(turma);
        const folha = utils.aoa_to_sheet(folhaDaTurma(tituloDaTurma(turma), alunos));
        folha['!cols'] = [{ wch: 5 }, { wch: 40 }, { wch: 15 }, ...mesesDe(alunos).map(() => ({ wch: 11 })), { wch: 13 }];
        utils.book_append_sheet(livro, folha, nomeDaFolha(turma.nome, usados));
      }
      writeFile(livro, `propinas-por-turma-${todayInLuanda()}.xlsx`);
    } catch { avisarErro('Não foi possível criar o Excel.'); }
  };

  // Goteira própria `px-6 py-8` sobre a do AppShell e `max-w-6xl` — é exactamente a
  // casca do `AlunosListClient`, a página com que esta tem de parecer irmã.
  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-5 print:space-y-6 print:p-0`}>
      
      <style dangerouslySetInnerHTML={{ __html: `
        @page { size: A4 landscape; margin: 10mm; }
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
      <div className="hidden print:block border-b-2 border-border pb-4 mb-6">
        <h1 className="text-2xl font-bold text-foreground ">Propinas por turma</h1>
        <p className="text-muted-foreground text-xs mt-1">{new Date().toLocaleDateString('pt-PT')}</p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 print:hidden">
        <h1 className="text-xl font-semibold tracking-tight text-foreground lg:text-2xl">Turmas e alunos</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="lg" onClick={() => window.print()}><Printer /> Imprimir</Button>
          <Button type="button" variant="outline" size="lg" disabled={loading || loadError || turmasComAlunos.length === 0} onClick={() => void exportar()}><Download /> Excel</Button>
          <Button asChild variant="outline" size="lg">
            <Link href={buildFinancialWorkspaceHref(escolaParam, 'cobrancas', pathname, anoLetivoId)}>Cobranças</Link>
          </Button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 print:break-avoid">
        <OperationalMetricCard label="Em atraso" value={loadError || !carregado ? null : formatCurrency(resumoGeral.totalDivida)} icon={AlertCircle} critical={resumoGeral.totalDivida > 0} />
        <OperationalMetricCard label="Alunos em atraso" value={loadError || !carregado ? null : resumoGeral.totalAtrasadas} icon={UsersRound} critical={resumoGeral.totalAtrasadas > 0} />
        <OperationalMetricCard label="Por pagar" value={loadError || !carregado ? null : resumoGeral.totalPendentes} icon={Clock} />
        <OperationalMetricCard label="Em dia" value={loadError || !carregado ? null : resumoGeral.totalPagas} icon={CheckCircle} />
      </div>

      {/* TOOLBAR & FILTROS */}
      <div className="bg-card rounded-xl p-2 shadow-sm border border-border flex flex-col md:flex-row gap-4 items-center justify-between print:hidden">
        
        {/* Search Input */}
        <div className="relative w-full md:max-w-md group px-2">
          <Search className="absolute left-5 top-1/2 -translate-y-1/2 text-muted-foreground w-4 h-4 group-focus-within:text-amber transition-colors" />
          <input 
            type="text" 
            placeholder="Pesquisar aluno ou turma" 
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
            Todas
          </button>
          <button 
            onClick={() => setFiltroStatus('inadimplentes')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${filtroStatus === 'inadimplentes' ? 'bg-card text-rose-700 shadow-sm' : 'text-muted-foreground hover:text-rose-700'}`}
          >
            Em atraso
          </button>
        </div>
      </div>

      {/* CONTEÚDO PRINCIPAL (LISTA DE TURMAS) */}
      <div aria-busy={loading} className={`space-y-4 ${A_ACTUALIZAR}`}>
        {loading && !carregado ? (
          <>
            <TurmaSkeleton />
            <TurmaSkeleton />
          </>
        ) : loadError ? (
          <div role="alert" className="rounded-xl border border-border bg-card px-5 py-10 text-center text-sm text-muted-foreground">
            <p>Não foi possível carregar as turmas.</p>
            <Button type="button" variant="outline" className="mt-3" onClick={() => setPaymentRevision(value => value + 1)}>Tentar novamente</Button>
          </div>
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
            const alunosFiltrados = alunosVistos(turma);
            const meses = mesesDe(alunosFiltrados);

            // Se filtro ativo, esconde turmas "limpas"
            if (filtroStatus === 'inadimplentes' && stats.atrasadas === 0) return null;

            return (
              <div key={turma.id} className="bg-card border border-border rounded-xl overflow-hidden shadow-sm transition-all hover:border-border hover:shadow-sm">
                
                {/* Header da Turma (Resumo) */}
                <div 
                  onClick={() => toggleTurma(turma.id)}
                  className="group flex cursor-pointer flex-col items-stretch justify-between gap-4 p-4 md:flex-row md:items-center md:gap-6"
                >
                  {/* Info Básica */}
                  <div className="flex-1 min-w-0">
                    <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
                      <h3 className="text-base font-semibold text-foreground transition-colors group-hover:text-amber">
                        {formatTurmaDisplayName(turma)}
                      </h3>
                      {!cursoNoNome(turma) && <span className="text-xs text-muted-foreground">{turma.cursoNome}</span>}
                    </div>
                    
                    {/* Barra de Progresso Financeiro */}
                    <div className="w-full max-w-sm">
                      <div className="flex justify-between text-[10px] font-bold uppercase tracking-wider mb-1.5">
                        <span className="text-muted-foreground">Alunos em dia</span>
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
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-3 md:gap-6 md:border-l md:border-border md:pl-6">
                    <div className="text-center">
                      <div className="text-base font-bold text-foreground">{stats.qtdAlunos}</div>
                      <div className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider">Alunos</div>
                    </div>
                    <div className="text-center">
                      <div className={`text-base font-bold ${stats.atrasadas > 0 ? 'text-rose-600' : 'text-muted-foreground'}`}>{stats.atrasadas}</div>
                      <div className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider">Em atraso</div>
                    </div>
                    <div className="text-center">
                      <div className={`text-base font-bold ${stats.pendentes > 0 ? 'text-amber-600' : 'text-muted-foreground'}`}>{stats.pendentes}</div>
                      <div className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider">Por pagar</div>
                    </div>
                    <div className="text-center border-l border-border pl-4 min-w-[90px]">
                      <div className={`text-sm font-black ${stats.totalEmDivida > 0 ? 'text-rose-600' : 'text-muted-foreground'}`}>
                        {stats.totalEmDivida > 0 ? formatCurrency(stats.totalEmDivida) : '—'}
                      </div>
                      <div className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider mt-1">Dívida</div>
                    </div>
                    {stats.atrasadas > 0 && (
                      <Button type="button" tone="gold" size="sm" className="print:hidden" aria-label={`Cobrar ${formatTurmaDisplayName(turma)}`} onClick={(event) => { event.stopPropagation(); cobrarTurma(turma.id); }}>
                        Cobrar
                      </Button>
                    )}
                    <div className={`p-2 rounded-full transition-colors ${isExpanded ? 'bg-muted text-foreground/80' : 'text-muted-foreground group-hover:text-muted-foreground'}`}>
                        {isExpanded ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                    </div>
                  </div>
                </div>

                {/* Tabela Expandida (Detalhes) */}
                {isExpanded && alunosFiltrados.length === 0 && (
                  <p className="border-t border-border px-6 py-8 text-center text-sm text-muted-foreground">Nenhum aluno encontrado nesta turma.</p>
                )}
                {isExpanded && alunosFiltrados.length > 0 && (
                  <div className="border-t border-border">
                    <div className="relative overflow-x-auto print:overflow-visible">
                    <table className="w-full min-w-[640px] text-left text-sm">
                      <caption className="sr-only">Propinas de {formatTurmaDisplayName(turma)}, por aluno e mês</caption>
                      <thead className="border-b border-border text-xs text-muted-foreground">
                        <tr>
                          <th scope="col" className="sticky left-0 z-10 min-w-36 md:min-w-44 print:static bg-card px-6 py-3 font-medium">Aluno</th>
                          {meses.map(mes => <th key={mes} scope="col" className="w-11 min-w-10 px-1 py-3 text-center font-medium"><abbr title={nomeDoMes(mes)} className="no-underline">{mesCurto(mes)}</abbr></th>)}
                          <th scope="col" className="px-6 py-3 text-right font-medium">Em dívida</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {alunosFiltrados.map(aluno => (
                          <tr key={aluno.id} className="group">
                            <th scope="row" className="sticky left-0 z-10 max-w-64 print:static bg-card px-6 py-3 font-normal group-hover:bg-muted">
                              <button
                                type="button"
                                onClick={() => void openExtrato(aluno)}
                                className="text-left font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-klasse-gold print:!block"
                                aria-label={`Ver extracto de ${aluno.nome}`}
                              >
                                {aluno.nome}
                              </button>
                              {aluno.numeroEstudante && <span className="block text-xs text-muted-foreground">Nº {aluno.numeroEstudante}</span>}
                            </th>
                            {aluno.meses.length === 0 && meses.length > 0
                              ? <td colSpan={meses.length} className="px-1 py-3 text-center text-xs text-muted-foreground group-hover:bg-muted">Sem propinas</td>
                              : meses.map(mes => <MesPropinaCelula key={mes} mes={mes} propina={aluno.meses.find(item => item.mes === mes)} />)}
                            <td className={`whitespace-nowrap px-6 py-3 text-right tabular-nums ${aluno.valorEmDivida > 0 ? 'font-semibold text-destructive' : 'text-muted-foreground'}`}>
                              {aluno.valorEmDivida > 0 ? formatCurrency(aluno.valorEmDivida) : '–'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                    {meses.length > 0
                      ? <LegendaMeses parcial={alunosFiltrados.some(a => a.meses.some(m => m.pago > 0 && m.falta > 0))} isento={alunosFiltrados.some(a => a.meses.some(m => m.estado === 'isento'))} />
                      : <p className="px-6 py-3 text-xs text-muted-foreground">Esta turma ainda não tem propinas a cobrar.</p>}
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
    </div>
  );
};

export default TurmasAlunosFinanceiro;
