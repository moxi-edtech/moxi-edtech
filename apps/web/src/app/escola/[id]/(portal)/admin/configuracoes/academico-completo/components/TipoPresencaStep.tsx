"use client";

import { use, useEffect, useState, useMemo } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { 
  Calculator, 
  Variable, 
  Pencil, 
  Save, 
  X, 
  Loader2, 
  AlertCircle, 
  ArrowLeft,
  GraduationCap,
  CalendarClock
} from "lucide-react";
import ConfigSystemShell from "@/components/escola/settings/ConfigSystemShell";
import AcademicStep2Config from "@/components/escola/onboarding/AcademicStep2Config";
import { buildConfigMenuItems } from "../../_shared/menuItems";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildContextualPortalHref } from "@/lib/navigation";

// --- TIPAGENS ---
type Componente = { code: string; peso: number; ativo: boolean };
type AvaliacaoConfigData = { componentes: Componente[] };

type ConfigData = {
  frequencia_modelo: 'POR_AULA' | 'POR_PERIODO';
  frequencia_min_percent: number;
  modelo_avaliacao: string;
  avaliacao_config: AvaliacaoConfigData;
};

type ModeloAvaliacao = {
  id: string;
  nome: string;
  componentes: Componente[] | { componentes?: Componente[] } | null;
  is_default?: boolean;
};

const extractComponentes = (config?: { componentes?: ReadonlyArray<Componente> } | Componente[] | null) => {
  if (!config) return [];
  if (Array.isArray(config)) return config;
  return config.componentes ?? [];
};

const cloneConfig = (config?: { componentes?: ReadonlyArray<Componente> } | Componente[] | null): AvaliacaoConfigData => ({
  componentes: extractComponentes(config).map((item) => ({ ...item })),
});

type Props = {
  params: Promise<{ id: string }>;
};

export default function AvaliacaoUnificadaPage({ params }: Props) {
  const { id: escolaId } = use(params);
  const { escolaSlug } = useEscolaId();
  const escolaParam = escolaSlug || escolaId;
  const pathname = usePathname();
  const base = buildContextualPortalHref(escolaParam, "/admin/configuracoes", pathname);
  const { toast, dismiss, success, error } = useToast();

  // --- ESTADOS ---
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);

  // Dados do formulário
  const [frequenciaModelo, setFrequenciaModelo] = useState<'POR_AULA' | 'POR_PERIODO'>('POR_AULA');
  const [frequenciaMinPercent, setFrequenciaMinPercent] = useState(75);
  const [modelos, setModelos] = useState<ModeloAvaliacao[]>([]);
  const [modeloAvaliacao, setModeloAvaliacao] = useState<string>('');
  const [avaliacaoConfig, setAvaliacaoConfig] = useState<AvaliacaoConfigData>(cloneConfig());

  // --- FETCHING ---
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [configRes, modelosRes] = await Promise.all([
          fetch(`/api/escola/${escolaParam}/admin/configuracoes/avaliacao-frequencia`, { cache: "no-store" }),
          fetch(`/api/escolas/${escolaId}/modelos-avaliacao?tipo=trimestral&limit=50`, { cache: "no-store" }),
        ]);
        const json = await configRes.json().catch(() => null);
        const modelosJson = await modelosRes.json().catch(() => null);
        
        if (cancelled) return;
        
        const listaModelos = Array.isArray(modelosJson?.data) ? modelosJson.data : [];
        if (!cancelled) setModelos(listaModelos);
        const defaultModelo = listaModelos.find((m: ModeloAvaliacao) => m.is_default) ?? listaModelos[0];

        if (configRes.ok && json?.data) {
          const data = json.data;
          setFrequenciaModelo(data.frequencia_modelo ?? 'POR_AULA');
          setFrequenciaMinPercent(data.frequencia_min_percent ?? 75);
          const modelId = listaModelos.find((m: ModeloAvaliacao) => m.id === data.modelo_avaliacao)?.id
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
        console.error(error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [escolaId, escolaParam]);

  // --- HANDLERS ---
  const handleModeloChange = (novoModelo: string) => {
    setModeloAvaliacao(novoModelo);
    const selected = modelos.find((modelo) => modelo.id === novoModelo);
    if (selected) {
      setAvaliacaoConfig(cloneConfig(selected.componentes));
    }
  };

  const handleSave = async () => {
    setSaving(true);
    const promise = fetch(`/api/escola/${escolaParam}/admin/configuracoes/avaliacao-frequencia`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        frequencia_modelo: frequenciaModelo,
        frequencia_min_percent: frequenciaMinPercent,
        modelo_avaliacao: modeloAvaliacao,
        avaliacao_config: avaliacaoConfig,
      }),
    }).then(async (res) => {
      if (!res.ok) throw new Error("Falha ao salvar");
      return res.json();
    });

    try {
      const tid = toast({ variant: "syncing", title: "Aplicando novas regras...", duration: 0 });
      await promise;
      dismiss(tid);
      success("Regras atualizadas com sucesso.");
      setIsEditing(false); // Volta para modo visualização após sucesso
    } catch (e) {
      error("Erro ao salvar configurações.");
      console.error(e);
    } finally {
      setSaving(false);
    }
  };

  // Helper para renderizar a fórmula visualmente
  const FormulaVisual = () => (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted p-4 font-mono text-sm text-foreground">
      {avaliacaoConfig.componentes.map((c, idx) => (
        <div key={c.code} className="flex items-center gap-2">
          <span className="flex items-center gap-1 rounded bg-card px-2 py-1 shadow-sm ring-1 ring-ring">
            <Variable className="h-3 w-3 text-muted-foreground" />
            <span className="font-bold text-foreground">{c.code}</span>
          </span>
          <span className="text-muted-foreground">×</span>
          <span className="font-bold text-amber">{c.peso / 100}</span>
          {idx < avaliacaoConfig.componentes.length - 1 && (
            <span className="font-bold text-muted-foreground">+</span>
          )}
        </div>
      ))}
      {avaliacaoConfig.componentes.length === 0 && (
        <span className="text-muted-foreground italic">Nenhuma fórmula definida.</span>
      )}
    </div>
  );

  const selectedModelo = useMemo(
    () => modelos.find((modelo) => modelo.id === modeloAvaliacao),
    [modelos, modeloAvaliacao]
  );

  return (
    <ConfigSystemShell
      escolaId={escolaId}
      title="Avaliação & Frequência"
      subtitle="Defina as regras do jogo: como os alunos são aprovados."
      menuItems={buildConfigMenuItems(base)}
      showInternalMenu={false}
      prevHref={`${base}/calendario`}
      nextHref={`${base}/turmas`}
      // Escondemos o botão de save global do Shell para controlar localmente
      saveDisabled={true}
    >
      <div className="flex justify-end mb-4">
        {!isEditing ? (
          <button
            onClick={() => setIsEditing(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 shadow-sm hover:brightness-95"
          >
            <Pencil className="h-4 w-4" /> Editar Regras
          </button>
        ) : (
          <div className="flex gap-2">
            <button
              onClick={() => setIsEditing(false)}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 shadow-sm hover:brightness-95 disabled:opacity-70"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Salvar
            </button>
          </div>
        )}
      </div>
      {loading ? (
        <div className="py-20 flex justify-center"><Loader2 className="animate-spin text-muted-foreground" /></div>
      ) : (
        <div className="space-y-6">
          
          {/* --- MODO VISUALIZAÇÃO (DASHBOARD) --- */}
          {!isEditing && (
            <div className="animate-in fade-in duration-300 space-y-6">
              
              {/* Card Fórmula Ativa */}
              <div className="group rounded-xl border border-border bg-card p-6 shadow-sm transition-all hover:border-amber/50">
                <div className="mb-4 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="rounded-lg bg-emerald-100 p-2 text-emerald-700">
                      <Calculator className="h-5 w-5" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-foreground">Modelo de Avaliação</p>
                      <p className="text-xs text-muted-foreground">{selectedModelo?.nome ?? (modeloAvaliacao || 'Sem modelo')}</p>
                    </div>
                  </div>
                  <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
                    Ativo
                  </span>
                </div>
                <FormulaVisual />
              </div>

              {/* Card Regras de Frequência */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
                  <div className="flex items-center gap-3">
                    <div className="rounded-lg bg-muted p-2 text-foreground">
                      <GraduationCap className="h-5 w-5" />
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider">Mínimo para Aprovação</p>
                      <p className="text-xl font-bold text-foreground">{frequenciaMinPercent}% de Presença</p>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
                  <div className="flex items-center gap-3">
                    <div className="rounded-lg bg-muted p-2 text-foreground">
                      <CalendarClock className="h-5 w-5" />
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider">Modelo de Chamada</p>
                      <p className="text-xl font-bold text-foreground">
                        {frequenciaModelo === 'POR_AULA' ? 'Por Tempo de Aula' : 'Dia Letivo Único'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* --- MODO EDIÇÃO (FORMULÁRIO) --- */}
          {isEditing && (
            <div className="animate-in slide-in-from-bottom-4 duration-300 rounded-xl border border-amber/30 bg-muted/50 p-6 ring-1 ring-amber/10">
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
              
              <div className="mt-6 flex items-start gap-3 rounded-lg bg-amber-50 p-4 text-amber-800">
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                <div className="text-xs">
                  <p className="font-semibold">Cuidado ao alterar regras</p>
                  <p className="mt-1 opacity-90">
                    Mudar a fórmula ou pesos recalcula automaticamente as médias de todos os alunos. 
                    Certifique-se de que os professores estão cientes.
                  </p>
                </div>
              </div>
            </div>
          )}

        </div>
      )}
    </ConfigSystemShell>
  );
}
