"use client";
import { A_ACTUALIZAR, PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import Link from 'next/link';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Search, Eye, AlertCircle, 
  CheckCircle, Clock, ChevronDown, ChevronUp,
  Download, Ban, UsersRound
} from 'lucide-react';
import ModalExtratoAluno from './modal-extrato-aluno';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { buildFinancialWorkspaceHref } from '@/lib/navigation';
import { formatTurmaDisplayName } from '@/utils/formatters';
import { Button } from "@/components/ui/Button";
import { useFinanceiroModais } from "@/components/financeiro/FinanceiroModais";
import { OperationalMetricCard } from "@/components/shared/OperationalMetricCard";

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
  status: 'pendente' | 'paga' | 'atrasada' | 'cancelada' | 'isenta';
  diasAtraso?: number;
}

// --- Helper Components ---

const StatusBadge = ({ status, diasAtraso }: { status: string, diasAtraso?: number }) => {
  // Enterprise Palette
  const config = {
    paga: { bg: 'bg-klasse-green/10', text: 'text-klasse-green dark:text-klasse-green-300', border: 'border-klasse-green/20', icon: CheckCircle, label: 'Em dia' },
    pendente: { bg: 'bg-muted', text: 'text-foreground/80', border: 'border-border', icon: Clock, label: 'Por pagar' },
    atrasada: { bg: 'bg-red-50', text: 'text-red-700', border: 'border-red-200', icon: AlertCircle, label: `${diasAtraso || 0}d de atraso` },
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
  const router = useRouter();
  const modais = useFinanceiroModais();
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
      <div className="hidden print:block border-b-2 border-border pb-4 mb-6">
        <h1 className="text-2xl font-bold text-foreground ">Propinas por turma</h1>
        <p className="text-muted-foreground text-xs mt-1">{new Date().toLocaleDateString('pt-PT')}</p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 print:hidden">
        <h1 className="text-xl font-semibold tracking-tight text-foreground lg:text-2xl">Turmas e alunos</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="lg" onClick={() => window.print()}><Download /> Imprimir</Button>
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
      <div className="bg-card rounded-xl p-2 shadow-sm border border-border flex flex-col md:flex-row gap-4 items-center justify-between">
        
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
                      <span className="text-xs text-muted-foreground">
                        {turma.cursoNome}
                      </span>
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
                  <div className="flex items-center gap-6 border-l border-border pl-6">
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
                {isExpanded && (
                  <div className="overflow-x-auto border-t border-border bg-muted/50">
                    <table className="min-w-[640px] w-full text-left text-sm">
                      <thead className="bg-muted text-muted-foreground text-xs font-bold uppercase tracking-wider border-b border-border">
                        <tr>
                          <th className="px-6 py-3 pl-8">Aluno</th>
                          <th className="px-6 py-3 text-center">Situação</th>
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
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); void openExtrato(aluno); }}
                                    title="Ver extrato financeiro"
                                    className="inline-flex items-center gap-1 rounded-lg bg-muted px-2 py-1.5 text-xs font-bold text-foreground/80 hover:bg-border hover:text-foreground transition-colors"
                                  >
                                    <Eye className="w-4 h-4" />
                                    <span className="hidden lg:inline">Extracto</span>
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
    </div>
  );
};

export default TurmasAlunosFinanceiro;
