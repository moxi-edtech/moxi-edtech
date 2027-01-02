'use client';

import { Suspense, useEffect, useMemo, useState, useRef } from "react";
import { readStudentImportFile } from "@/lib/migracao/student-import-table";
import { useSearchParams } from 'next/navigation';
import { createClient } from "@/lib/supabaseClient";
import {
  Loader2, Upload, Map, Eye, CheckCircle, AlertTriangle,
  ArrowLeft, Users, Download, RefreshCw, Info, Settings,
  FileSpreadsheet, ChevronRight, School
} from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import Link from "next/link";
import { buildPortalHref } from "@/lib/navigation";
import { useEscolaId } from "@/hooks/useEscolaId";
import { lerDecisaoDaEscola, POR_COMECAR } from "@/lib/financeiro/inicio-cobranca";
import { nomeDoMes } from "@/lib/financeiro/propinas-mes";

// Componentes internos (Importe os seus originais aqui se necessário)
import BackfillStep from "@/components/escola/importacao/wizard/steps/BackfillStep";
import ConfigurationStep from "@/components/escola/importacao/wizard/steps/ConfigurationStep";
import { ColumnMapper, suggestStudentMigrationMapping } from "~/components/migracao/ColumnMapper";
import { ErrorList } from "~/components/migracao/ErrorList";
import { PreviewTable } from "~/components/migracao/PreviewTable";
import { UploadField } from "~/components/migracao/UploadField";
import type { AlunoStagingRecord, ErroImportacao, ImportResult, MappedColumns } from "~types/migracao";

// --- UI COMPONENTS (KLASSE DESIGN SYSTEM) ---

const KlasseColors = {
  primary: "bg-emerald-900",
  primaryHover: "hover:bg-emerald-950",
  accent: "text-amber-500",
  accentBg: "bg-amber-500",
  surface: "bg-white",
  background: "bg-slate-50",
};

type ImportFinancePendencia = {
  codigo?: "turma_nao_encontrada" | "turma_inativa" | "matricula_pendente" | "pricing_ausente";
  motivo: string;
  mensagem: string;
  aluno_id: string | null;
  aluno_nome: string | null;
  matricula_id: string | null;
  turma_id: string | null;
  turma_codigo: string | null;
};

type ImportBlockingItem = {
  id: string;
  row_number?: number | null;
  column_name?: string | null;
  mensagem: string;
  raw_value: string | null;
};

type ImportBlockingSummary = {
  total?: number;
  itens?: ImportBlockingItem[];
  relatorio_url?: string;
};

type ImportFinanceSummary = {
  ok_financeiro?: boolean;
  mensagem_resumo?: string;
  alertas?: string[];
  resumo?: {
    financeiro_ativo?: number;
    pendencias_financeiras?: number;
  };
  pendencias_financeiras?: {
    total?: number;
    por_motivo?: Record<string, number>;
    itens?: ImportFinancePendencia[];
  };
};

const StatCard = ({ label, value, icon: Icon, colorClass, bgClass }: any) => (
  <div className={`flex flex-col items-center justify-center p-4 rounded-xl border ${bgClass} ${colorClass} transition-all hover:shadow-md`}>
    <div className="mb-2 opacity-80"><Icon className="w-5 h-5" /></div>
    <span className="text-2xl font-bold tracking-tight">{value}</span>
    <span className="text-xs font-medium uppercase tracking-wide opacity-70">{label}</span>
  </div>
);

const StepIndicator = ({ steps, currentStep }: { steps: any[], currentStep: number }) => {
  return (
    <div className="w-full bg-white border-b border-slate-200 px-6 py-4 sticky top-0 z-10 shadow-sm">
      <div className="max-w-5xl mx-auto">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-bold uppercase text-emerald-900 tracking-wider">Progresso da Migração</span>
          <span className="text-xs font-medium text-slate-500">Passo {currentStep} de {steps.length}</span>
        </div>
        <div className="relative h-2 bg-slate-100 rounded-full overflow-hidden">
          <div 
            className={`absolute top-0 left-0 h-full ${KlasseColors.accentBg} transition-all duration-500 ease-out`}
            style={{ width: `${(currentStep / steps.length) * 100}%` }}
          />
        </div>
        <div className="flex justify-between mt-3">
          {steps.map((step) => {
            const isActive = step.id === currentStep;
            const isCompleted = step.id < currentStep;
            return (
              <div key={step.id} className={`flex flex-col items-center ${isActive || isCompleted ? 'opacity-100' : 'opacity-30 hidden sm:flex'}`}>
                <div className={`flex items-center gap-2 text-xs font-medium ${isActive ? 'text-emerald-900' : 'text-slate-500'}`}>
                  {isCompleted ? <CheckCircle className="w-3 h-3 text-emerald-600" /> : <step.icon className="w-3 h-3" />}
                  <span className={isActive ? "font-bold" : ""}>{step.title}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

const WizardShell = ({ children, title, subtitle, icon: Icon, backAction }: any) => (
  <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-500">
    <div className="bg-slate-50/50 px-6 py-5 border-b border-slate-100 flex justify-between items-start">
      <div className="flex gap-4">
        <div className={`w-12 h-12 rounded-xl ${KlasseColors.primary} flex items-center justify-center text-white shadow-lg shadow-emerald-900/10`}>
          <Icon className="w-6 h-6" />
        </div>
        <div>
          <h2 className="text-xl font-bold text-slate-900">{title}</h2>
          <p className="text-sm text-slate-500">{subtitle}</p>
        </div>
      </div>
    </div>
    <div className="p-6 sm:p-8">
      {children}
    </div>
  </div>
);

// --- MAIN LOGIC ---

const STEPS = [
  { id: 1, title: "Upload", icon: Upload },
  { id: 2, title: "Mapeamento", icon: Map },
  { id: 3, title: "Revisão", icon: Eye },
  { id: 4, title: "Estrutura", icon: School },
  { id: 5, title: "Importar", icon: Download },
  { id: 6, title: "Ajustes", icon: Settings },
  { id: 7, title: "Conclusão", icon: CheckCircle },
];

function AlunoMigrationWizardContent() {
  const STORAGE_KEY = 'klasse:wizard:importacao:alunos'; // Rebranding key
  
  // State
  const [step, setStep] = useState(1);
  const [file, setFile] = useState<File | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [stagingRevision, setStagingRevision] = useState<string | null>(null);
  const [mapping, setMapping] = useState<MappedColumns>({});
  const [preview, setPreview] = useState<AlunoStagingRecord[]>([]);
  const [apiErrors, setApiErrors] = useState<string[]>([]);
  const [importId, setImportId] = useState<string | null>(null);
  const [escolaId, setEscolaId] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [importErrors, setImportErrors] = useState<ErroImportacao[]>([]);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [importFinanceSummary, setImportFinanceSummary] = useState<ImportFinanceSummary | null>(null);
  const [importBlockingSummary, setImportBlockingSummary] = useState<ImportBlockingSummary | null>(null);
  const [planLimitError, setPlanLimitError] = useState<null | {
    error: string;
    upgrade_url?: string;
    contact?: string;
    details?: { current: number; max: number | null };
  }>(null);
  const [skipMatricula, setSkipMatricula] = useState(false);
  const [modo, setModo] = useState<'migracao' | 'onboarding'>('migracao');
  // Vazio = os alunos seguem o início das cobranças da escola.
  const [dataInicioFinanceiro, setDataInicioFinanceiro] = useState<string | null>(null);
  const [cobranca, setCobranca] = useState<{ inicio: string | null; meses: string[] } | null>(null);
  
  // Config Step State
  const [configSummary, setConfigSummary] = useState<any | null>(null);

  // Final Step State
  const [matriculaBatches, setMatriculaBatches] = useState<any[]>([]);
  const [selectedBatches, setSelectedBatches] = useState<Record<number, boolean>>({});
  const [matriculando, setMatriculando] = useState(false);
  const [progressTotal, setProgressTotal] = useState(0);
  const [progressDone, setProgressDone] = useState(0);
  const [matriculaSummary, setMatriculaSummary] = useState<Array<{ turma_nome: string; turma_id: string | null; success: number; errors: number }>>([]);
  const [loading, setLoading] = useState(false);
  const [anoLetivo, setAnoLetivo] = useState<number>(new Date().getFullYear());
  
  const summaryScrollRef = useRef<HTMLDivElement | null>(null);
  const { escolaSlug } = useEscolaId();
  const supabase = useMemo(() => createClient(), []);
  const searchParams = useSearchParams();
  const deepApplied = useRef(false);

  // Virtualizer para performance na lista final
  const summaryVirtualizer = useVirtualizer({
    count: matriculaSummary.length,
    getScrollElement: () => summaryScrollRef.current,
    estimateSize: () => 40,
    overscan: 6,
  });

  const batchKey = (b: any) => [b?.ano_letivo ?? '', String(b?.turma_codigo || '').toUpperCase(), b?.turma_id ?? ''].join('|');

  const pendenciasResumoTexto = useMemo(() => {
    const porMotivo = importFinanceSummary?.pendencias_financeiras?.por_motivo;
    if (!porMotivo) return null;
    const entries = Object.entries(porMotivo).filter(([, count]) => Number(count) > 0);
    if (!entries.length) return null;
    return entries
      .map(([motivo, count]) => `${count} ${motivo.toLowerCase()}`)
      .join(", ");
  }, [importFinanceSummary]);

  // --- EFEITOS (Sessão, Persistência, Deep Link) ---
  
  // 1. Carregar Sessão
  useEffect(() => {
    const loadSession = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      setUserId(session?.user?.id ?? null);
      // Lógica de fallback para escola_id simplificada para o exemplo
      const appMeta = session?.user?.app_metadata as any;
      setEscolaId(appMeta?.escola_id ?? null);
      // (Adicione aqui sua lógica de fallback robusta original se necessário)
    };
    loadSession();
  }, [supabase]);

  // 2. Deep Linking
  useEffect(() => {
    if (deepApplied.current || !escolaId) return;
    const qImportId = searchParams?.get('importId');
    if (qImportId) {
      deepApplied.current = true;
      setImportId(qImportId);
      const qStep = searchParams?.get('step');
      if (qStep === 'review') setStep(6);
      else if (qStep) setStep(Number(qStep));
      else setStep(6);
    }
  }, [searchParams, escolaId]);

  // 3. O que a escola já decidiu sobre as cobranças
  useEffect(() => {
    if (step !== 5 || !escolaId) return;
    let vivo = true;
    setCobranca(null);
    lerDecisaoDaEscola(supabase, escolaId, anoLetivo)
      .then((decisao) => { if (vivo) setCobranca(decisao); })
      .catch(() => undefined);
    return () => { vivo = false; };
  }, [anoLetivo, escolaId, step, supabase]);

  // --- HANDLERS (Upload, Validate, Import) ---
  // (Mantive a lógica original, focando na refatoração visual)

  const resetWizard = () => {
    setStep(1);
    setFile(null);
    setHeaders([]);
    setStagingRevision(null);
    setMapping({});
    setPreview([]);
    setApiErrors([]);
    setImportErrors([]);
    setImportResult(null);
    setImportFinanceSummary(null);
    setImportBlockingSummary(null);
    setImportId(null);
    setConfigSummary(null);
    setMatriculaBatches([]);
    setSelectedBatches({});
    setMatriculaSummary([]);
    setMatriculando(false);
    setProgressTotal(0);
    setProgressDone(0);
    setLoading(false);
    setSkipMatricula(false);
    setDataInicioFinanceiro(null);
    setAnoLetivo(new Date().getFullYear());
    deepApplied.current = false;
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // ignore
    }
  };

  const handleUpload = async () => {
    if (!file || !escolaId) return setApiErrors(["Selecione um arquivo e verifique sua conexão."]);
    setLoading(true); setApiErrors([]);
    try {
      const table = await readStudentImportFile(file, file.name);
      if (!table.headers.length || !table.rows.length) throw new Error("Nenhuma linha encontrada no ficheiro.");
      const formData = new FormData();
      formData.append("file", file);
      formData.append("escolaId", escolaId);
      if (userId) formData.append("userId", userId);
      
      const res = await fetch("/api/migracao/upload", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      
      setImportId(data.importId);
      setHeaders(table.headers);
      setMapping(suggestStudentMigrationMapping(table.headers));
      setStep(2);
    } catch (e: any) { setApiErrors([e.message]); } finally { setLoading(false); }
  };

  const handleValidate = async () => {
    if (!mapping.nome || !mapping.data_nascimento) return setApiErrors(["Mapeie pelo menos Nome e Data de Nascimento."]);
    setLoading(true); setApiErrors([]);
    try {
      const res = await fetch("/api/migracao/alunos/validar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ importId, escolaId, columnMap: mapping, anoLetivo }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setPreview(data.preview);
      setStagingRevision(data.stagingRevision ?? null);
      setStep(3);
    } catch (e: any) { setApiErrors([e.message]); } finally { setLoading(false); }
  };

  const handleImport = async () => {
    let importou = false;
    setLoading(true); setApiErrors([]);
    setPlanLimitError(null);
    try {
      const res = await fetch("/api/migracao/alunos/importar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ importId, escolaId, skipMatricula, modo, dataInicioFinanceiro: skipMatricula || modo !== 'migracao' ? null : dataInicioFinanceiro, stagingRevision }),
      });
      const data = await res.json();
      const result = data.result || data;
      if (!res.ok) {
        if (data?.code === "PLAN_LIMIT") {
          setPlanLimitError({
            error: data?.error || "Limite do plano atingido.",
            upgrade_url: data?.upgrade_url,
            contact: data?.contact,
            details: data?.details,
          });
          return;
        }
        throw new Error(data.error || result.error);
      }
      
      importou = true;
      setImportResult(result);
      const hasFinanceSummary = data?.pendencias_financeiras || data?.ok_financeiro !== undefined || data?.mensagem_resumo;
      setImportFinanceSummary(
        hasFinanceSummary
          ? {
              ok_financeiro: Boolean(data?.ok_financeiro),
              mensagem_resumo: data?.mensagem_resumo,
              alertas: Array.isArray(data?.alertas) ? data.alertas.filter(Boolean) : [],
              resumo: data?.resumo ?? undefined,
              pendencias_financeiras: data?.pendencias_financeiras ?? undefined,
            }
          : null
      );
      setImportBlockingSummary(
        data?.bloqueios_importacao
          ? {
              total: data.bloqueios_importacao.total ?? 0,
              relatorio_url: data.bloqueios_importacao.relatorio_url,
              itens: Array.isArray(data.bloqueios_importacao.itens)
                ? data.bloqueios_importacao.itens
                : [],
            }
          : null
      );
      if ((result.turmas_created || 0) > 0 || (result.cursos_created || 0) > 0) {
        const summaryRes = await fetch(`/api/migracao/${importId}/summary`);
        setConfigSummary(await summaryRes.json());
        setStep(6);
      } else {
        setStep(7);
      }
      
      // Fetch errors
      fetch(`/api/migracao/${importId}/erros`).then(r => r.json()).then(d => setImportErrors(d.errors || []));

    } catch (e: any) { 
      setApiErrors([e.message]); 
      // Só há conclusão depois de importar; se a importação falhou, fica aqui para tentar de novo.
      if (importou) setStep(7);
    } finally { setLoading(false); }
  };

  const fetchMatriculaPreview = async () => {
    if (!importId || !escolaId) return;
    try {
      const res = await fetch(`/api/migracao/${importId}/matricula/preview?escola_id=${escolaId}`);
      const json = await res.json();
      if (json?.ok) {
        setMatriculaBatches(json.batches || []);
        // Auto-select all
        const sel: any = {};
        json.batches.forEach((_: any, i: number) => sel[i] = true);
        setSelectedBatches(sel);
      }
    } catch {}
  };

  useEffect(() => {
    if (step === 7) fetchMatriculaPreview();
  }, [step]);


  // --- RENDERIZADORES DE ETAPAS ---

  const renderContent = () => {
    switch(step) {
      case 1: // Upload
        return (
          <WizardShell 
            title="Upload do Arquivo" 
            subtitle="Comece enviando a planilha com os dados dos alunos." 
            icon={Upload}
          >
            <div className="space-y-6 max-w-2xl mx-auto">
              <UploadField onFileSelected={setFile} />
              
              <div className="bg-amber-50 border border-amber-100 rounded-lg p-4 text-sm text-amber-900">
                <div className="flex items-center gap-2 font-bold mb-2">
                  <Info className="w-4 h-4" /> Requisitos Importantes
                </div>
                <ul className="list-disc pl-5 space-y-1 text-amber-800/80">
                  <li>Formato <strong>.CSV</strong> ou <strong>.XLSX</strong></li>
                  <li>Colunas obrigatórias: <strong>Nome</strong>, <strong>Data de Nascimento</strong>.</li>
                  <li>Para alocação automática: <strong>Código da Turma</strong>.</li>
                </ul>
              </div>

              <div className="flex justify-end pt-4">
                <button
                  onClick={handleUpload}
                  disabled={!file || loading}
                  className={`flex items-center gap-2 px-6 py-3 rounded-lg font-medium text-white transition-all shadow-md ${!file ? 'bg-slate-300 cursor-not-allowed' : `${KlasseColors.primary} ${KlasseColors.primaryHover}`}`}
                >
                  {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <ChevronRight className="w-5 h-5" />}
                  Continuar para Mapeamento
                </button>
              </div>
            </div>
          </WizardShell>
        );

      case 2: // Mapeamento
        return (
          <WizardShell 
            title="Mapeamento de Dados" 
            subtitle="Conecte as colunas do seu arquivo aos campos do sistema KLASSE." 
            icon={Map}
          >
            <div className="space-y-6">
              <div className="flex items-center justify-between bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Ano Letivo de Destino</label>
                  <select
                    value={anoLetivo}
                    onChange={(e) => setAnoLetivo(Number(e.target.value))}
                    className="bg-white border border-slate-300 text-slate-900 text-sm rounded-lg focus:ring-emerald-500 focus:border-emerald-500 block w-48 p-2.5"
                  >
                    {[2023, 2024, 2025, 2026].map(y => <option key={y} value={y}>{y}</option>)}
                  </select>
                </div>
                <div className="text-right">
                   <p className="text-sm font-medium text-emerald-800">Campos mapeados</p>
                   <p className="text-2xl font-bold text-emerald-900">{Object.keys(mapping).filter(k => mapping[k as keyof MappedColumns]).length} <span className="text-sm font-normal text-slate-400">/ {headers.length}</span></p>
                </div>
              </div>

              <ColumnMapper headers={headers} mapping={mapping} onChange={setMapping} />

              <div className="flex justify-between items-center pt-6 border-t border-slate-100">
                <button onClick={() => setStep(1)} className="text-slate-500 hover:text-slate-800 font-medium text-sm">Voltar</button>
                <button
                  onClick={handleValidate}
                  disabled={loading}
                  className={`flex items-center gap-2 px-6 py-3 rounded-lg font-medium text-white transition-all shadow-md ${KlasseColors.primary} ${KlasseColors.primaryHover}`}
                >
                  {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Eye className="w-5 h-5" />}
                  Validar Dados
                </button>
              </div>
            </div>
          </WizardShell>
        );

      case 3: // Preview
        return (
          <WizardShell title="Revisão dos Dados" subtitle="Verifique se os dados foram interpretados corretamente." icon={Eye}>
             <div className="space-y-6">
                <div className="bg-slate-50 rounded-xl border border-slate-200 overflow-hidden">
                   <PreviewTable records={preview} />
                </div>
                <div className="flex justify-between items-center pt-6">
                   <button onClick={() => setStep(2)} className="text-slate-500 hover:text-slate-800 font-medium text-sm">Voltar e Corrigir</button>
                   <button onClick={() => setStep(4)} className={`flex items-center gap-2 px-6 py-3 rounded-lg font-medium text-white transition-all shadow-md ${KlasseColors.primary} ${KlasseColors.primaryHover}`}>
                      <School className="w-5 h-5" /> Analisar Estrutura Acadêmica
                   </button>
                </div>
             </div>
          </WizardShell>
        );
      
      case 4: // Estrutura (Backfill)
         return (
            <WizardShell title="Estrutura Acadêmica" subtitle="Confirme a estrutura académica antes das matrículas." icon={School}>
               <BackfillStep importId={importId!} escolaId={escolaId!} stagingRevision={stagingRevision} onBack={() => setStep(3)} onNext={(registrationOnly) => { if (registrationOnly) setSkipMatricula(true); setStep(5); }} />
            </WizardShell>
         );

      case 5: // Importação (Config final)
         return (
            <WizardShell title="Configuração Final" subtitle="Confirme o cadastro e a matrícula. Pagamentos e bolsas são tratados separadamente." icon={Settings}>
               <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-4xl mx-auto">
                  <div className="col-span-1 md:col-span-2 bg-emerald-50 border border-emerald-100 rounded-xl p-5 flex items-start gap-4">
                     <CheckCircle className="w-6 h-6 text-emerald-600 mt-1" />
                     <div>
                        <h4 className="font-bold text-emerald-900">Tudo pronto para importar</h4>
                        <p className="text-sm text-emerald-800/80 mt-1">Os dados foram validados. Seleccione se deseja cadastrar ou também matricular os alunos.</p>
                     </div>
                  </div>

                  <div className="space-y-4">
                     <label className="block p-4 border border-slate-200 rounded-xl hover:border-emerald-500 cursor-pointer transition-all">
                        <span className="block text-sm font-bold text-slate-900 mb-1">Modo de Operação</span>
                        <select 
                           value={modo} 
                           onChange={(e) => setModo(e.target.value as any)}
                           className="w-full mt-2 border-slate-300 rounded-lg text-sm"
                        >
                           <option value="migracao">Migração de Legado (Mantém IDs)</option>
                           <option value="onboarding">Novo Onboarding (Gera novos dados)</option>
                        </select>
                     </label>
                     
                     <label className="block p-4 border border-slate-200 rounded-xl hover:border-emerald-500 cursor-pointer transition-all">
                        <div className="flex items-center gap-3">
                           <input type="checkbox" checked={skipMatricula} onChange={(e) => setSkipMatricula(e.target.checked)} className="rounded text-emerald-600 focus:ring-emerald-500 w-5 h-5" />
                           <div>
                              <span className="block text-sm font-bold text-slate-900">Apenas Cadastro</span>
                              <span className="text-xs text-slate-500">Não matricular alunos nas turmas agora</span>
                           </div>
                        </div>
                     </label>
                  </div>

                  <div className="space-y-4">
                     {!skipMatricula && modo === 'migracao' && (
                     <label className="block p-4 border border-border rounded-xl">
                        <span className="block text-sm font-bold text-foreground">Propinas destes alunos</span>
                        <select value={dataInicioFinanceiro ?? ''} onChange={(e) => setDataInicioFinanceiro(e.target.value || null)} className="w-full mt-2 border-border bg-background text-foreground rounded-xl text-sm">
                           <option value="">{!cobranca ? 'Como a escola' : !cobranca.inicio ? 'Desde o início do ano lectivo' : cobranca.inicio === POR_COMECAR ? 'Quando a escola começar a cobrar' : `Com a escola, a partir de ${nomeDoMes(cobranca.inicio)}`}</option>
                           {(cobranca?.meses ?? []).slice(1).filter((mes) => !cobranca?.inicio || cobranca.inicio === POR_COMECAR || mes > cobranca.inicio).map((mes) => <option key={mes} value={`${mes}-01`}>Só a partir de {nomeDoMes(mes)}</option>)}
                        </select>
                     </label>
                     )}
                  </div>
               </div>

               <div className="flex justify-end pt-8 mt-6 border-t border-slate-100">
                  <button
                     onClick={handleImport}
                     disabled={loading}
                     className={`w-full sm:w-auto flex items-center justify-center gap-2 px-8 py-4 rounded-xl font-bold text-white transition-all shadow-lg hover:scale-[1.02] ${KlasseColors.primary} ${KlasseColors.primaryHover}`}
                  >
                     {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Download className="w-5 h-5" />}
                     Processar Importação
                  </button>
               </div>
            </WizardShell>
         );
      
      case 6: // Configuração Pós-Import
         return (
            <WizardShell title="Ajuste de Cursos" subtitle="Detectamos novos cursos/turmas. Por favor, configure-os." icon={Settings}>
               <ConfigurationStep escolaId={escolaId!} importId={importId!} initialSummaryData={configSummary} onComplete={() => setStep(7)} onBack={() => setStep(5)} />
            </WizardShell>
         );

      case 7: // Final
         return (
            <WizardShell title="Importação Concluída" subtitle="Resumo da operação e matrículas." icon={CheckCircle}>
                  <div className="space-y-8">
                  {importBlockingSummary && (importBlockingSummary.total ?? 0) > 0 && (
                     <div className="border rounded-2xl p-5 bg-red-50 border-red-100">
                        <div className="flex gap-3">
                           <div className="mt-0.5">
                              <AlertTriangle className="w-5 h-5 text-red-600" />
                           </div>
                           <div className="space-y-1">
                              <p className="text-sm font-bold text-slate-900">Bloqueios de importação</p>
                              <p className="text-sm text-slate-700">
                                 Há {importBlockingSummary.total} linha(s) por corrigir. Os registos elegíveis foram processados.
                              </p>
                              {importBlockingSummary.itens && importBlockingSummary.itens.length > 0 && (
                                 <ul className="text-xs text-slate-600 list-disc pl-4">
                                    {importBlockingSummary.itens.slice(0, 8).map((item, index) => (
                                       <li key={`${item.id}-${index}`}>
                                          {item.row_number ? `Linha ${item.row_number}: ` : ''}{item.column_name ? `${item.column_name} — ` : ''}{item.mensagem}
                                       </li>
                                    ))}
                                 </ul>
                              )}
                              {importBlockingSummary.relatorio_url && (
                                  <a href={importBlockingSummary.relatorio_url} className="inline-flex items-center gap-2 text-sm font-medium text-klasse-green underline underline-offset-4">
                                     <Download className="w-4 h-4" /> Exportar linhas rejeitadas
                                  </a>
                               )}
                               {importBlockingSummary.itens && importBlockingSummary.itens.length > 8 && (
                                 <p className="text-xs text-slate-500">
                                    + {Math.max(0, (importBlockingSummary.total ?? 0) - 8)} bloqueios no relatório completo.
                                 </p>
                              )}
                           </div>
                        </div>
                     </div>
                  )}
                  {importFinanceSummary && (
                     <div
                        className={`border rounded-2xl p-5 ${importFinanceSummary.ok_financeiro ? 'bg-emerald-50 border-emerald-100' : 'bg-amber-50 border-amber-100'}`}
                     >
                        <div className="flex gap-3">
                           <div className="mt-0.5">
                              {importFinanceSummary.ok_financeiro ? (
                                 <CheckCircle className="w-5 h-5 text-emerald-600" />
                              ) : (
                                 <AlertTriangle className="w-5 h-5 text-amber-600" />
                              )}
                           </div>
                           <div className="space-y-1">
                              <p className="text-sm font-bold text-slate-900">Resumo Financeiro</p>
                              <p className="text-sm text-slate-700">
                                 {importFinanceSummary.mensagem_resumo ||
                                    (importFinanceSummary.ok_financeiro
                                       ? "Financeiro aplicado sem pendências."
                                       : "Existem pendências financeiras para revisar.")}
                              </p>
                              {pendenciasResumoTexto && (
                                 <p className="text-xs text-slate-600">Pendências: {pendenciasResumoTexto}.</p>
                              )}
                              {importFinanceSummary.alertas && importFinanceSummary.alertas.length > 0 && (
                                 <ul className="text-xs text-slate-600 list-disc pl-4">
                                    {importFinanceSummary.alertas.map((alerta, index) => (
                                       <li key={`${alerta}-${index}`}>{alerta}</li>
                                    ))}
                                 </ul>
                              )}
                           </div>
                        </div>
                     </div>
                  )}

                  {importFinanceSummary?.pendencias_financeiras?.itens && importFinanceSummary.pendencias_financeiras.itens.length > 0 && (
                     <div className="bg-white border border-slate-200 rounded-2xl p-5">
                        <div className="flex items-center justify-between mb-3">
                           <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                              <AlertTriangle className="w-4 h-4 text-amber-500" /> Pendências Financeiras
                           </h4>
                           <span className="text-xs font-medium text-slate-500">
                              {importFinanceSummary.pendencias_financeiras.itens.length} pendências
                           </span>
                        </div>
                        <p className="text-xs text-slate-600 mb-4">
                           Resultado no momento da importação. Confirme cada caso na turma, matrícula ou regra financeira correspondente; não repita a importação para corrigir estes registos.
                        </p>
                        <div className="divide-y divide-slate-100">
                           {importFinanceSummary.pendencias_financeiras.itens.slice(0, 10).map((item, index) => (
                              <div key={`${item.aluno_id ?? index}-${item.turma_codigo ?? ''}`} className="py-3">
                                 <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                                    <span>{item.aluno_nome || "Aluno sem nome"}</span>
                                    {item.turma_codigo && (
                                       <span className="text-xs text-slate-600 bg-slate-100 px-2 py-1 rounded-full">
                                          {item.turma_codigo}
                                       </span>
                                    )}
                                 </div>
                                 <p className="text-xs text-slate-600">{item.motivo}. {item.mensagem}</p>
                                 <p className="mt-1 text-xs text-muted-foreground">{item.codigo==="pricing_ausente"?"Financeiro · confirmar o preço efectivo da oferta":item.codigo==="turma_nao_encontrada"||item.codigo==="turma_inativa"?"Gestão de turmas · confirmar estrutura e validação":item.codigo==="matricula_pendente"?"Secretaria · verificar matrícula existente":"Confirme o estado actual no módulo responsável."}</p>
                              </div>
                           ))}
                        </div>
                        {importFinanceSummary.pendencias_financeiras.itens.length > 10 && (
                           <p className="text-xs text-slate-500 mt-3">
                              + {importFinanceSummary.pendencias_financeiras.itens.length - 10} pendências no relatório completo.
                           </p>
                        )}
                     </div>
                  )}

                  {/* Stats Grid */}
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                     <StatCard label="Importados" value={importResult?.imported || 0} icon={CheckCircle} colorClass="text-emerald-700" bgClass="bg-emerald-50 border-emerald-100" />
                     <StatCard label="Criados" value={importResult?.turmas_created || 0} icon={School} colorClass="text-slate-700" bgClass="bg-slate-50 border-slate-100" />
                     <StatCard label="Ignorados" value={importResult?.skipped || 0} icon={AlertTriangle} colorClass="text-amber-700" bgClass="bg-amber-50 border-amber-100" />
                     <StatCard label="Erros" value={importResult?.errors || 0} icon={AlertTriangle} colorClass="text-rose-700" bgClass="bg-rose-50 border-rose-100" />
                     <div className="col-span-2 md:col-span-1 flex items-center justify-center p-4">
                        <button onClick={resetWizard} className="text-sm font-medium text-slate-500 hover:text-emerald-800 flex items-center gap-2 transition-colors">
                           <RefreshCw className="w-4 h-4" /> Nova Importação
                        </button>
                     </div>
                  </div>

                  {/* Matricula em Massa Section */}
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6">
                     <div className="flex justify-between items-center mb-4">
                        <h3 className="font-bold text-slate-900 flex items-center gap-2">
                           <Users className="w-5 h-5 text-slate-400" /> Matrícula Automática
                        </h3>
                        {matriculando && <span className="text-xs font-bold text-emerald-600 animate-pulse">PROCESSANDO...</span>}
                     </div>

                     {/* Progress Bar */}
                     {matriculando && (
                        <div className="mb-4">
                           <div className="flex justify-between text-xs text-slate-500 mb-1">
                              <span>Progresso</span>
                              <span>{Math.round((progressDone / progressTotal) * 100)}%</span>
                           </div>
                           <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
                              <div className="bg-emerald-600 h-2 transition-all duration-300" style={{ width: `${(progressDone / progressTotal) * 100}%` }} />
                           </div>
                        </div>
                     )}

                     {/* Batch List */}
                     <div className="bg-white border border-slate-200 rounded-xl overflow-hidden max-h-80 relative">
                        {matriculaBatches.length === 0 ? (
                           <div className="p-8 text-center text-slate-500">Nenhuma turma identificada para matrícula.</div>
                        ) : (
                           <div ref={summaryScrollRef} className="h-64 overflow-auto">
                              <div className="relative w-full" style={{ height: summaryVirtualizer.getTotalSize() }}>
                                 {summaryVirtualizer.getVirtualItems().map((virtualRow) => {
                                    const b = matriculaBatches[virtualRow.index];
                                    const result = matriculaSummary.find(s => s.turma_id === b.turma_id);
                                    return (
                                       <div 
                                          key={virtualRow.key} 
                                          className="absolute top-0 left-0 w-full flex items-center justify-between p-3 border-b border-slate-50 hover:bg-slate-50 transition-colors"
                                          style={{ transform: `translateY(${virtualRow.start}px)` }}
                                       >
                                          <div className="flex items-center gap-3">
                                             <input 
                                                type="checkbox" 
                                                checked={!!selectedBatches[virtualRow.index]} 
                                                onChange={(e) => setSelectedBatches({...selectedBatches, [virtualRow.index]: e.target.checked})}
                                                disabled={matriculando}
                                                className="rounded text-emerald-600 focus:ring-emerald-500 border-slate-300"
                                             />
                                             <div>
                                                <div className="text-sm font-semibold text-slate-900">{b.turma_nome}</div>
                                                <div className="text-xs text-slate-500">{b.total_alunos} alunos • Código: {b.turma_codigo}</div>
                                             </div>
                                          </div>
                                          <div className="text-right">
                                             {result ? (
                                                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold border border-emerald-100">
                                                   <CheckCircle className="w-3 h-3" /> {result.success} OK
                                                </span>
                                             ) : (
                                                <span className={`text-xs font-medium px-2 py-1 rounded ${b.status === 'ready' ? 'bg-slate-100 text-slate-600' : 'bg-red-50 text-red-600'}`}>
                                                   {b.status === 'ready' ? 'Aguardando' : 'Erro Estrutura'}
                                                </span>
                                             )}
                                          </div>
                                       </div>
                                    );
                                 })}
                              </div>
                           </div>
                        )}
                     </div>
                     
                     <div className="mt-4 flex justify-end gap-3">
                        <button 
                           onClick={fetchMatriculaPreview}
                           className="px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
                        >
                           Atualizar Lista
                        </button>
                        <button
                           onClick={async () => {
                              if (!importId || !escolaId) return;
                              setMatriculando(true);
                              setProgressDone(0);
                              setMatriculaSummary([]);
                              
                              const batchesToRun = matriculaBatches
                                 .map((b, idx) => ({ b, idx }))
                                 .filter(({ idx }) => selectedBatches[idx] && matriculaBatches[idx].status === 'ready');
                              
                              setProgressTotal(batchesToRun.length);
                              
                              let done = 0;
                              for (const { b } of batchesToRun) {
                                 const payload = { import_id: importId, escola_id: escolaId, turma_id: b.turma_id, ano_letivo: b.ano_letivo ?? anoLetivo };
                                 const res = await fetch('/api/matriculas/massa/por-turma', { method: 'POST', body: JSON.stringify(payload) });
                                 const json = await res.json();
                                 setMatriculaSummary(prev => [...prev, { 
                                    turma_nome: b.turma_nome, 
                                    turma_id: b.turma_id, 
                                    success: Number(json.success_count || 0), 
                                    errors: Number(json.error_count || 0) 
                                 }]);
                                 done++;
                                 setProgressDone(done);
                              }
                              setMatriculando(false);
                           }}
                           disabled={matriculando || matriculaBatches.length === 0}
                           className={`px-6 py-2 rounded-lg font-bold text-white text-sm shadow-md transition-all ${matriculando ? 'bg-slate-400 cursor-wait' : `${KlasseColors.primary} ${KlasseColors.primaryHover}`}`}
                        >
                           {matriculando ? 'Processando...' : 'Confirmar Matrículas'}
                        </button>
                     </div>
                  </div>

                  {/* Errors List */}
                  {importErrors.length > 0 && (
                     <div className="bg-rose-50 border border-rose-100 rounded-2xl p-6">
                        <h3 className="text-rose-900 font-bold mb-4 flex items-center gap-2">
                           <AlertTriangle className="w-5 h-5" /> Erros de Importação
                        </h3>
                        <ErrorList errors={importErrors} />
                     </div>
                  )}

                  <div className="flex gap-4 pt-4 justify-center">
                      <Link href={buildPortalHref(escolaSlug, "/secretaria/alunos")} className="text-slate-500 hover:text-emerald-900 text-sm font-medium underline underline-offset-4">Ir para lista de alunos</Link>
                  </div>
               </div>
            </WizardShell>
         );

      default: return null;
    }
  };

  // --- MAIN RENDER ---

  return (
    <div className="min-h-screen bg-slate-50 pb-20">
      <StepIndicator steps={STEPS} currentStep={step} />
      
      <main className="max-w-5xl mx-auto px-4 sm:px-6 pt-8">
        {/* Back Button */}
        {step > 1 && (
           <button onClick={() => setStep(s => s - 1)} className="mb-4 flex items-center gap-2 text-sm text-slate-400 hover:text-emerald-800 transition-colors">
              <ArrowLeft className="w-4 h-4" /> Voltar ao passo anterior
           </button>
        )}

        {/* Global Errors */}
        {apiErrors.length > 0 && (
          <div className="bg-rose-50 border-l-4 border-rose-500 p-4 mb-6 rounded-r shadow-sm animate-pulse">
            <div className="flex">
              <div className="ml-3">
                <p className="text-sm text-rose-700 font-bold">Atenção Necessária</p>
                <ul className="mt-1 text-sm text-rose-600 list-disc pl-4">
                   {apiErrors.map((e, i) => <li key={i}>{e}</li>)}
                </ul>
              </div>
            </div>
          </div>
        )}

        {planLimitError && (
          <div className="mb-6 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 shadow-sm">
            <div className="font-semibold">{planLimitError.error}</div>
            {planLimitError.details?.max && (
              <div className="text-xs text-rose-600 mt-1">
                Limite actual: {planLimitError.details.current}/{planLimitError.details.max} alunos.
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-3">
              {planLimitError.upgrade_url && (
                <a
                  href={planLimitError.upgrade_url}
                  className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold uppercase tracking-wide text-white"
                >
                  Fazer upgrade
                </a>
              )}
              {planLimitError.contact && (
                <span className="text-xs text-rose-600">Contacto: {planLimitError.contact}</span>
              )}
            </div>
          </div>
        )}

        {/* Render Step Content */}
        {renderContent()}

      </main>
    </div>
  );
}

export default function AlunoMigrationWizard() {
  return (
    <Suspense fallback={
       <div className="min-h-screen flex items-center justify-center bg-slate-50">
          <div className="flex flex-col items-center gap-4">
             <div className="w-12 h-12 border-4 border-emerald-900 border-t-transparent rounded-full animate-spin" />
             <p className="text-emerald-900 font-medium animate-pulse">Carregando Módulo de Migração...</p>
          </div>
       </div>
    }>
      <AlunoMigrationWizardContent />
    </Suspense>
  );
}
