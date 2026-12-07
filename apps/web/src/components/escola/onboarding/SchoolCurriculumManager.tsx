"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Save,
  RotateCcw,
} from "lucide-react";
import { useConfirm } from "@/components/feedback/FeedbackSystem";

import type { DisciplineComponent } from "@/lib/academico/curriculum-presets";

export type BaseCurriculumSubject = {
  id: string;
  name: string;
  baseHours: number;
  component: DisciplineComponent;
};

type Props = {
  courseName: string;
  gradeLevel: string;
  baseCurriculum: BaseCurriculumSubject[];
  initialOverrides?: Record<string, number>;
  onSave: (overrides: Record<string, number>) => Promise<void>;
  onCancel: () => void;
  className?: string;
};

export function SchoolCurriculumManager({
  courseName,
  gradeLevel,
  baseCurriculum,
  initialOverrides = {},
  onSave,
  onCancel,
  className,
}: Props) {
  const confirm = useConfirm();
  const [saving, setSaving] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, number>>(initialOverrides);

  useEffect(() => {
    setOverrides(initialOverrides);
  }, [initialOverrides]);

  const handleHourChange = (id: string, value: string) => {
    const numValue = parseInt(value, 10);
    if (Number.isNaN(numValue) || numValue < 0 || numValue > 20) return;

    setOverrides((prev) => ({
      ...prev,
      [id]: numValue,
    }));
  };

  const handleRestoreDefaults = async () => {
    const ok = await confirm({
      title: "Repor carga horária do modelo",
      message: "Repor as aulas por semana desta classe?",
      confirmLabel: "Restaurar padrão",
      variant: "danger",
    });

    if (ok) {
      setOverrides({});
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const payloadToSave: Record<string, number> = {};
      baseCurriculum.forEach((subject) => {
        const customValue = overrides[subject.id];
        if (customValue !== undefined && customValue !== subject.baseHours) {
          payloadToSave[subject.id] = customValue;
        }
      });

      await onSave(payloadToSave);
    } catch (error) {
      console.error("Erro ao salvar configuração", error);
    } finally {
      setSaving(false);
    }
  };

  const groupedCurriculum = useMemo(() => {
    return baseCurriculum.reduce((acc, subject) => {
      if (!acc[subject.component]) acc[subject.component] = [];
      acc[subject.component].push(subject);
      return acc;
    }, {} as Record<string, BaseCurriculumSubject[]>);
  }, [baseCurriculum]);

  const totalBaseHours = baseCurriculum.reduce((sum, s) => sum + s.baseHours, 0);
  const totalCustomHours = baseCurriculum.reduce(
    (sum, s) => sum + (overrides[s.id] ?? s.baseHours),
    0
  );

  if (baseCurriculum.length === 0) {
    return (
      <div className={`rounded-xl border border-border bg-card p-3 sm:p-6 shadow-sm ${className ?? ""}`}>
        <h2 className="text-lg font-bold text-foreground">Sem disciplinas para esta classe.</h2>
      </div>
    );
  }

  return (
    <div className={`rounded-xl border border-border bg-card p-6 shadow-sm ${className ?? ""}`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-klasse-green dark:text-klasse-green-300">Disciplinas do modelo</h2>
          <p className="text-sm text-muted-foreground">{courseName} · {gradeLevel}</p>
        </div>
        <div className="text-sm text-muted-foreground">Modelo: {totalBaseHours} aulas · Escola: {totalCustomHours} aulas</div>
      </div>
      <div className="space-y-3">
        {Object.entries(groupedCurriculum).map(([componentName, subjects]) => (
          <section key={componentName} className="space-y-2">
            <h3 className="text-xs font-semibold text-muted-foreground">{componentName.replace(/_/g, " ")}</h3>
            {subjects.map(disc=>{
              const hours=overrides[disc.id]??disc.baseHours;
              return <div key={disc.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
                <div className="min-w-0 flex-1"><p className="font-medium text-sm">{disc.name}</p><p className="text-xs text-muted-foreground">Modelo: {disc.baseHours} aulas por semana</p></div>
                <label className="flex items-center gap-2 text-xs text-muted-foreground">Aulas/semana
                  <input aria-label={`Aulas por semana de ${disc.name}`} type="number" min={0} max={20} value={hours} onChange={e=>handleHourChange(disc.id,e.target.value)} className="w-16 rounded-xl border border-border bg-card p-2 text-center text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/>
                </label>
              </div>;
            })}
          </section>
        ))}
      </div>
      <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6">
        <button
          onClick={handleRestoreDefaults}
          className="flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <RotateCcw className="h-4 w-4" />
          Repor carga do modelo
        </button>

        <div className="flex gap-3">
          <button
            onClick={onCancel}
            className="rounded-xl border border-border bg-card px-6 py-2.5 text-sm font-bold text-muted-foreground transition-colors hover:bg-muted"
          >
            Cancelar
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="flex items-center gap-2 rounded-xl bg-klasse-gold px-6 py-2.5 text-sm font-bold text-klasse-gold-900 shadow-sm transition-all hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-70"
          >
            <Save className="h-4 w-4" />
            {saving ? "Salvando..." : "Guardar disciplinas"}
          </button>
        </div>
      </div>
    </div>
  );
}
