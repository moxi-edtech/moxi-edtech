"use client";

import { useMemo, useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import {
  Calculator,
  Variable,
  Pencil,
  Save,
  RefreshCw,
  AlertCircle,
  GraduationCap,
  CalendarClock,
  Check
} from "lucide-react";
import ConfigSystemShell from "@/components/escola/settings/ConfigSystemShell";
import { buildConfigMenuItems } from "../_shared/menuItems";
import AcademicStep2Config from "@/components/escola/onboarding/AcademicStep2Config";
import { Skeleton, useToast } from "@/components/feedback/FeedbackSystem";
import { EvaluationSettingsSkeleton } from "@/components/escola/settings/SettingsLoadingSkeletons";
import { buildContextualPortalHref } from "@/lib/navigation";

type Componente = { code: string; peso: number; ativo: boolean };
type AvaliacaoConfigData = { componentes: Componente[] };

type ModeloAvaliacao = {
  id: string;
  nome: string;
  componentes: Componente[] | { componentes?: Componente[] } | null;
  is_default?: boolean;
  curso_id?: string | null;
};

const extractComponentes = (config?: { componentes?: ReadonlyArray<Componente> } | Componente[] | null) => {
  if (!config) return [];
  if (Array.isArray(config)) return config;
  return config.componentes ?? [];
};

const cloneConfig = (config?: { componentes?: ReadonlyArray<Componente> } | Componente[] | null): AvaliacaoConfigData => ({
  componentes: extractComponentes(config).map((item) => ({ ...item })),
});

export default function AvaliacaoUnificadaClient({ escolaId, escolaParam = escolaId, contextual = false, startEditing = contextual, onSaved }: { escolaId: string; escolaParam?: string; contextual?: boolean; startEditing?: boolean; onSaved?: () => void }) {
  const pathname = usePathname();
  const base = buildContextualPortalHref(escolaParam, "/admin/configuracoes", pathname);
  const { toast, dismiss, success, error } = useToast();

  // --- ESTADOS ---
  const [loading, setLoading] = useState(true);
  const [loadFailure, setLoadFailure] = useState("");
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(startEditing);

  // Dados do formulário
  const [frequenciaModelo, setFrequenciaModelo] = useState<'POR_AULA' | 'POR_PERIODO'>('POR_AULA');
  const [frequenciaMinPercent, setFrequenciaMinPercent] = useState(75);
  const [modelos, setModelos] = useState<ModeloAvaliacao[]>([]);
  const [modeloAvaliacao, setModeloAvaliacao] = useState<string>('');
  const [avaliacaoConfig, setAvaliacaoConfig] = useState<AvaliacaoConfigData>(cloneConfig());
  const [permitirInscricaoCondicional, setPermitirInscricaoCondicional] = useState(false);
  const [permitirProgressaoComRecurso, setPermitirProgressaoComRecurso] = useState(true);
  const [policyConfigured, setPolicyConfigured] = useState(false);

  // --- FETCHING ---
  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!escolaParam) return;
      setLoading(true); setLoadFailure("");
      try {
        const [configRes, modelosRes] = await Promise.all([
          fetch(`/api/escola/${escolaParam}/admin/configuracoes/avaliacao-frequencia`, { cache: "no-store" }),
          fetch(`/api/escolas/${escolaId}/modelos-avaliacao?tipo=trimestral&limit=50`, { cache: "no-store" }),
        ]);
        const json = await configRes.json().catch(() => null);
        const modelosJson = await modelosRes.json().catch(() => null);

        if (cancelled) return;
        if (!configRes.ok || !modelosRes.ok || !json?.data || !Array.isArray(modelosJson?.data)) throw new Error("Não foi possível carregar as regras de avaliação.");

        const listaModelos = Array.isArray(modelosJson?.data) ? modelosJson.data.filter((m: ModeloAvaliacao) => !m.curso_id) : [];
        if (!cancelled) setModelos(listaModelos);
        const defaultModelo = listaModelos.find((m: ModeloAvaliacao) => m.is_default);

        if (configRes.ok && json?.data) {
          const data = json.data;
          setFrequenciaModelo(data.frequencia_modelo ?? 'POR_AULA');
          setFrequenciaMinPercent(data.frequencia_min_percent ?? 75);
          setPermitirInscricaoCondicional(data.permitir_inscricao_condicional === true);
          setPermitirProgressaoComRecurso(data.permitir_progressao_com_recurso !== false);
          setPolicyConfigured(data.policy_configured === true);
          const modelId = listaModelos.find((m: ModeloAvaliacao) => m.id === data.modelo_avaliacao_id)?.id
            ?? listaModelos.find((m: ModeloAvaliacao) => m.id === data.modelo_avaliacao)?.id
            ?? listaModelos.find((m: ModeloAvaliacao) => m.nome === data.modelo_avaliacao)?.id
            ?? defaultModelo?.id
            ?? '';
          setModeloAvaliacao(modelId);

          if (data.avaliacao_config?.componentes?.length) {
            setAvaliacaoConfig(data.avaliacao_config);
          } else if (defaultModelo) {
            setAvaliacaoConfig(cloneConfig(defaultModelo.componentes));
          }
        } else if (defaultModelo) {
          setModeloAvaliacao(defaultModelo.id);
          setAvaliacaoConfig(cloneConfig(defaultModelo.componentes));
        }
      } catch (error) {
        if (!cancelled) setLoadFailure("Não foi possível carregar as regras de avaliação.");
        console.error(error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [escolaId, escolaParam, retry]);

  // --- HANDLERS ---
  const handleModeloChange = (novoModelo: string) => {
    setModeloAvaliacao(novoModelo);
    const selected = modelos.find((m) => m.id === novoModelo);
    if (selected) {
      setAvaliacaoConfig(cloneConfig(selected.componentes));
    }
  };

  const handleSave = async () => {
    if (loading || loadFailure || saving) return;
    if (!escolaParam) {
      error("Escola não identificada.");
      return;
    }
    setSaving(true);
    const tid = toast({ variant: "syncing", title: "Aplicando regras...", duration: 0 });
    const promise = fetch(`/api/escola/${escolaParam}/admin/configuracoes/avaliacao-frequencia`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        frequencia_modelo: frequenciaModelo,
        frequencia_min_percent: frequenciaMinPercent,
        modelo_avaliacao: modeloAvaliacao,
        avaliacao_config: avaliacaoConfig,
        permitir_inscricao_condicional: permitirInscricaoCondicional,
        permitir_progressao_com_recurso: permitirProgressaoComRecurso,
      }),
    }).then(async (res) => {
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.ok !== true || json?.data?.ok !== true) {
        const issues = Array.isArray(json?.issues)
          ? json.issues.map((issue: any) => issue.message).join(", ")
          : null;
        const detail = issues || json?.error || "Falha ao salvar";
        throw new Error(detail);
      }
      return json;
    });

    try {
      await promise;
      dismiss(tid);
      success("Preferências guardadas.");
      setRetry(n => n + 1);
      setPolicyConfigured(true);
      setIsEditing(false);
      onSaved?.();
    } catch (e) {
      dismiss(tid);
      error("Erro ao salvar.");
      console.error(e);
    } finally {
      setSaving(false);
    }
  };

  // Helper Visual KLASSE
  const FormulaVisual = () => (
    <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted p-5 font-mono text-sm text-muted-foreground border border-border">
      {avaliacaoConfig.componentes.map((c, idx) => (
        <div key={c.code} className="flex items-center gap-2">
          <span className="flex items-center gap-1.5 rounded-lg bg-card px-2.5 py-1.5 shadow-sm ring-1 ring-ring">
            <Variable className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="font-bold text-foreground">{c.code}</span>
          </span>
          <span className="text-muted-foreground font-medium">×</span>
          {/* TOKEN: Gold apenas para destaque de valor */}
          <span className="font-bold text-klasse-gold-700 dark:text-klasse-gold-300">{c.peso / 100}</span>
          {idx < avaliacaoConfig.componentes.length - 1 && (
            <span className="font-bold text-muted-foreground ml-1">+</span>
          )}
        </div>
      ))}
      {avaliacaoConfig.componentes.length === 0 && (
        <span className="text-muted-foreground italic text-xs">Nenhuma fórmula definida.</span>
      )}
    </div>
  );

  const PreviewPauta = () => (
    <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
      <div className="flex items-center justify-between">
        <div>
          <h4 className="text-sm font-semibold text-foreground">Preview de pauta</h4>
          <p className="text-xs text-muted-foreground">Exemplo com notas fictícias; não representa uma pauta publicada.</p>
        </div>
        <span className="text-[10px] font-bold text-muted-foreground uppercase">Exemplo</span>
      </div>

      {previewComponentes.length === 0 ? (
        <div className="mt-4 text-xs text-muted-foreground">Nenhum componente ativo para simular.</div>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-2 pr-3">Aluno</th>
                {previewComponentes.map((comp) => (
                  <th key={comp.code} className="py-2 pr-3">
                    {comp.code} ({comp.peso}%)
                  </th>
                ))}
                <th className="py-2">Média</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {previewRows.map((row) => (
                <tr key={row.id} className="text-foreground">
                  <td className="py-2 pr-3 font-medium">{row.nome}</td>
                  {row.notas.map((nota, index) => (
                    <td key={`${row.id}-${index}`} className="py-2 pr-3">
                      {nota}
                    </td>
                  ))}
                  <td className="py-2 font-semibold text-foreground">{row.media}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  const previewComponentes = useMemo(
    () => avaliacaoConfig.componentes.filter((c) => c.ativo),
    [avaliacaoConfig.componentes]
  );

  const selectedModelo = useMemo(
    () => modelos.find((modelo) => modelo.id === modeloAvaliacao),
    [modelos, modeloAvaliacao]
  );

  const previewRows = useMemo(() => {
    if (previewComponentes.length === 0) return [];
    const alunos = [
      { id: "A01", nome: "Ana Paulo" },
      { id: "A02", nome: "Bruno Silva" },
      { id: "A03", nome: "Carla Nzinga" },
    ];
    return alunos.map((aluno, idx) => {
      const notas = previewComponentes.map((comp, compIndex) => {
        const base = 10 + idx * 2 + compIndex;
        return Math.min(20, Math.max(8, base));
      });
      const media = Math.round(
        notas.reduce((acc, nota, index) => acc + nota * (previewComponentes[index].peso / 100), 0) * 10
      ) / 10;
      return { ...aluno, notas, media };
    });
  }, [previewComponentes]);

  return (
    <ConfigSystemShell
      escolaId={escolaId}
      title="Avaliação e frequência"
      subtitle=""
      menuItems={buildConfigMenuItems(base)}
      showInternalMenu={false} compact
      embedded
      backHref={base}
      prevHref={contextual ? undefined : `${base}/calendario`}
      nextHref={contextual ? undefined : `${base}/turmas`}
      saveDisabled={true} // Controle local
    >
      {/* custom action moved inside because ConfigSystemShell doesn't accept customAction prop */}
      <div className="flex justify-end">
        {loadFailure ? null : !isEditing ? (
          <button
            type="button"
            onClick={() => setIsEditing(true)}
            disabled={loading}
            aria-busy={loading}
            // TOKEN: Botão Secundário (Bg-white) ou Primário dependendo da ênfase.
            // Ação administrativa usa a cor semântica de CTA do KLASSE.
            className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-5 py-2.5 text-sm font-bold text-klasse-gold-900 shadow-sm hover:brightness-95 transition-all"
          >
            <Pencil className="h-4 w-4" /> Editar Regras
          </button>
        ) : (
          <div className="flex gap-3">
            <button
              onClick={() => setIsEditing(false)}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-5 py-2.5 text-sm font-semibold text-foreground hover:bg-muted transition-all disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              onClick={handleSave}
              disabled={saving || loading || !!loadFailure}
              // TOKEN: klasse-gold para Ação de Salvar (CTA)
              className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-6 py-2.5 text-sm font-bold text-klasse-gold-900 shadow-sm hover:brightness-95 transition-all disabled:opacity-70 disabled:grayscale"
            >
              {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Salvar Alterações
            </button>
          </div>
        )}
      </div>
      {loading ? (
        <EvaluationSettingsSkeleton />
      ) : loadFailure ? (<div role="alert" className="space-y-3"><p>{loadFailure}</p><button type="button" onClick={()=>setRetry(n=>n+1)} className="rounded-xl border border-border px-3 py-2 text-sm">Tentar novamente</button></div>) : (
        <div className="space-y-6">

          {/* --- DASHBOARD (VIEW MODE) --- */}
          {!isEditing && (
            <div className="animate-in fade-in duration-500 space-y-6">

              {/* Card Principal: Fórmula */}
              <div className="group rounded-xl border border-border bg-card p-6 shadow-sm transition-all hover:border-klasse-gold/50">
                <div className="mb-6 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    {/* TOKEN: Icon Brand klasse-green */}
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-klasse-green/10 text-klasse-green dark:text-klasse-green-300">
                      <Calculator className="h-5 w-5" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-foreground">Modelo de Avaliação</p>
                      <p className="text-xs text-muted-foreground font-medium">
                        {selectedModelo?.nome ?? (modeloAvaliacao || 'Sem modelo')}
                      </p>
                    </div>
                  </div>
                  {/* TOKEN: Badge Status */}
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-klasse-green px-3 py-1 text-[10px] font-bold text-white uppercase tracking-wide shadow-sm">
                    <Check className="h-3 w-3" strokeWidth={3} /> Ativo
                  </span>
                </div>
                <FormulaVisual />
              </div>

              <PreviewPauta />

              {/* Grid Secundário */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {/* Card Frequência */}
                <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
                  <div className="flex items-center gap-4">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                      <GraduationCap className="h-5 w-5" />
                    </div>
                    <div>
                      <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Aprovação por Frequência</p>
                      <div className="mt-0.5 flex items-baseline gap-1">
                        <span className="text-2xl font-bold text-foreground">{frequenciaMinPercent}%</span>
                        <span className="text-xs text-muted-foreground">mínimo exigido</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Card Escopo */}
                <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
                  <div className="flex items-center gap-4">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                      <Calculator className="h-5 w-5" />
                    </div>
                    <div>
                      <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Escopo da Regra</p>
                      <p className="mt-0.5 text-sm font-bold text-foreground">Padrão da escola</p>
                      <p className="text-xs text-muted-foreground">
                        Aplica-se a todos os cursos/níveis. Exceções são definidas em Disciplinas.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Card Modelo Chamada */}
                <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
                  <div className="flex items-center gap-4">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                      <CalendarClock className="h-5 w-5" />
                    </div>
                    <div>
                      <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Registro de Presença</p>
                      <p className="mt-0.5 text-lg font-bold text-foreground">
                        {frequenciaModelo === 'POR_AULA' ? 'Por Tempo de Aula' : 'Dia Letivo Único'}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Card Progressão */}
                <div className="rounded-xl border border-border bg-card p-6 shadow-sm md:col-span-3">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-4">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-klasse-gold/15 text-klasse-gold-900 dark:text-klasse-gold-300">
                        <GraduationCap className="h-5 w-5" />
                      </div>
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Progressão RAA</p>
                        <p className="mt-1 text-sm font-bold text-foreground">
                          {policyConfigured ? "Política configurada" : "Configuração pendente"}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {permitirInscricaoCondicional ? "Permite inscrição condicional quando há recurso." : "Inscrição condicional bloqueada até decisão explícita."}
                        </p>
                      </div>
                    </div>
                    <span className={`rounded-full px-3 py-1 text-[10px] font-bold uppercase ${policyConfigured ? "bg-klasse-green text-white" : "bg-amber-100 text-amber-800"}`}>
                      {policyConfigured ? "Ativo" : "Pendente"}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* --- EDIT MODE --- */}
          {isEditing && (
            <div className="animate-in slide-in-from-bottom-2 duration-300">
              {/* TOKEN: Edição Ativa ganha Ring Gold Suave */}
              <div className="rounded-xl border border-klasse-gold/30 bg-muted/50 p-6 ring-4 ring-klasse-gold/5">
                <AcademicStep2Config
                  frequenciaModelo={frequenciaModelo}
                  onFrequenciaModeloChange={setFrequenciaModelo}
                  frequenciaMinPercent={frequenciaMinPercent}
                  onFrequenciaMinPercentChange={(val) => setFrequenciaMinPercent(Math.max(0, Math.min(100, Number(val))))}
                  modeloAvaliacao={modeloAvaliacao}
                  onModeloAvaliacaoChange={handleModeloChange}
                  modelosAvaliacao={modelos.map((modelo) => ({ id: modelo.id, nome: modelo.nome }))}
                  avaliacaoConfig={avaliacaoConfig}
                />

                <div className="mt-4 text-xs text-muted-foreground">
                  Regra aplicada por padrão a todos os cursos/níveis. Para exceções, configure o modo de avaliação em Disciplinas.
                </div>

                <div className="mt-8 rounded-xl border border-border bg-card p-5">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h3 className="text-sm font-bold text-foreground">Progressão e inscrição condicional</h3>
                      <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">
                        Estas regras alimentam a decisão global da RAA e a virada de ano. O sistema nunca promove um aluno sem dados completos ou sem política configurada.
                      </p>
                    </div>
                    <span className={`rounded-full px-3 py-1 text-[10px] font-bold uppercase ${policyConfigured ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
                      {policyConfigured ? "Configurada" : "Será criada ao salvar"}
                    </span>
                  </div>
                  <div className="mt-5 grid gap-3 md:grid-cols-2">
                    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-4 hover:bg-muted">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 accent-klasse-green"
                        checked={permitirProgressaoComRecurso}
                        onChange={(event) => setPermitirProgressaoComRecurso(event.target.checked)}
                      />
                      <span>
                        <span className="block text-sm font-semibold text-foreground">Permitir progressão com recurso</span>
                        <span className="mt-1 block text-xs text-muted-foreground">Mantém o aluno elegível para a etapa seguinte enquanto aguarda o recurso.</span>
                      </span>
                    </label>
                    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-4 hover:bg-muted">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 accent-klasse-green"
                        checked={permitirInscricaoCondicional}
                        onChange={(event) => setPermitirInscricaoCondicional(event.target.checked)}
                      />
                      <span>
                        <span className="block text-sm font-semibold text-foreground">Permitir inscrição condicional</span>
                        <span className="mt-1 block text-xs text-muted-foreground">Regista a matrícula na etapa seguinte e mantém as disciplinas pendentes visíveis.</span>
                      </span>
                    </label>
                  </div>
                  <div className="mt-4 flex items-start gap-2 rounded-lg bg-muted p-3 text-xs text-muted-foreground">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                    <p>A alteração só entra em vigor depois de clicar em <strong>Salvar Alterações</strong>. O sistema preserva o estado anterior se o salvamento falhar.</p>
                  </div>
                </div>

                <div className="mt-6">
                  <PreviewPauta />
                </div>

                <div className="mt-8 flex items-start gap-3 rounded-xl bg-amber-50 p-4 border border-amber-100 text-amber-800">
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                  <div className="text-xs leading-relaxed">
                    <p className="font-bold text-amber-900">Impacto da Alteração</p>
                    <p className="mt-1 opacity-90">
                      Guardar altera as preferências da escola. As regras já fixadas nas turmas não são substituídas. Ofertas antigas sem regras fixadas podem ser afectadas; não é uma reaplicação geral das médias.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

        </div>
      )}
    </ConfigSystemShell>
  );
}
