"use client";

import type { AcademicStep2ConfigProps } from "./academicSetupTypes";

export default function AcademicStep2Config({
  frequenciaModelo,
  onFrequenciaModeloChange,
  frequenciaMinPercent,
  onFrequenciaMinPercentChange,
  modeloAvaliacao,
  onModeloAvaliacaoChange,
  modelosAvaliacao = [],
  avaliacaoConfig,
  recommendedModeloId,
  isLoadingModelos = false,
}: AcademicStep2ConfigProps) {
  const componentes = avaliacaoConfig?.componentes ?? [];
  const recommendedModel = modelosAvaliacao.find((item) => item.id === recommendedModeloId);

  return (
    <div className="space-y-6">
      <div className="bg-card border border-border rounded-2xl p-6 shadow-sm space-y-4">
        <div>
          <h3 className="text-sm font-bold text-foreground">Frequência (SSOT)</h3>
          <p className="text-xs text-muted-foreground">Fonte única: tabela `frequencias`.</p>
        </div>
        <div className="flex gap-2">
          {(["POR_AULA", "POR_PERIODO"] as const).map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => onFrequenciaModeloChange(opt)}
              className={`flex-1 py-2 text-xs font-bold rounded-lg border transition-all ${
                frequenciaModelo === opt
                  ? "bg-klasse-gold text-klasse-gold-900 border-klasse-gold"
                  : "bg-card text-muted-foreground border-border hover:border-border"
              }`}
            >
              {opt === "POR_AULA" ? "Por aula" : "Por período"}
            </button>
          ))}
        </div>
        <div className="grid gap-2">
          <label className="text-xs font-semibold text-foreground" htmlFor="frequencia-min-percent">
            % mínimo de presença
          </label>
          <input
            id="frequencia-min-percent"
            type="number"
            min={0}
            max={100}
            value={frequenciaMinPercent}
            onChange={(event) => onFrequenciaMinPercentChange(Number(event.target.value))}
            className="w-32 rounded-lg border border-border px-3 py-2 text-sm text-foreground"
          />
        </div>
      </div>

      <div className="bg-card border border-border rounded-2xl p-6 shadow-sm space-y-4">
        <div>
          <h3 className="text-sm font-bold text-foreground">Modelo de avaliação</h3>
          <p className="text-xs text-muted-foreground">Define o formato de notas trimestrais.</p>
        </div>
        {recommendedModel ? (
          <div className="rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
            <span className="font-semibold">Modelo recomendado:</span> {recommendedModel.nome}.
            Use este padrão para começar rápido e ajuste depois se a escola tiver uma política própria.
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {isLoadingModelos ? (
            <p className="text-xs text-muted-foreground">A carregar modelos de avaliação...</p>
          ) : modelosAvaliacao.length === 0 ? (
            <p className="text-xs text-muted-foreground">Nenhum modelo de avaliação disponível. Configure um modelo da escola antes de publicar as turmas.</p>
          ) : (
            modelosAvaliacao.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onModeloAvaliacaoChange(opt.id)}
                className={`flex-1 py-2 text-xs font-bold rounded-lg border transition-all ${
                  modeloAvaliacao === opt.id
                    ? "bg-teal-600 text-white border-teal-600"
                    : "bg-card text-muted-foreground border-border hover:border-border"
                }`}
              >
                <span>{opt.nome}</span>
                {opt.id === recommendedModeloId || opt.isDefault ? (
                  <span className={`ml-1 rounded px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide ${
                    modeloAvaliacao === opt.id ? "bg-klasse-gold/15 text-klasse-gold-900 dark:text-klasse-gold-300" : "bg-emerald-50 text-emerald-700"
                  }`}>
                    Recomendado
                  </span>
                ) : null}
              </button>
            ))
          )}
        </div>
        <div className="rounded-xl border border-dashed border-border p-4 text-sm text-foreground">
          <p className="text-xs font-semibold text-muted-foreground mb-2">Preview de componentes</p>
          {componentes.length === 0 ? (
            <p className="text-xs text-muted-foreground">Sem componentes configurados.</p>
          ) : (
            <ul className="space-y-1">
              {componentes.map((item) => (
                <li key={item.code} className="flex items-center justify-between">
                  <span className="font-semibold">{item.code}</span>
                  <span className="text-xs text-muted-foreground">
                    {item.peso}% {item.ativo ? "ativo" : "inativo"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
