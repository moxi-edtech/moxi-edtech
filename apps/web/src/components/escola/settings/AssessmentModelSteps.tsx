"use client";

import { ASSESSMENT_MODEL_MOMENTS } from "@/lib/academico/assessment-model-reapply";

/**
 * The four moments of the assessment model, kept distinct so saving school
 * preferences is never read as publishing a model or reapplying it to
 * existing classes. Publication and reapplication stay honestly unavailable
 * until the Academic Core contract (real impact preview + confirmation +
 * revalidation) exists; no impact is simulated here.
 */
export default function AssessmentModelSteps() {
  return (
    <section aria-label="Momentos do modelo de avaliação" className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div>
        <h2 className="text-base font-semibold text-foreground">Modelo de avaliação: quatro momentos distintos</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Configurar, seleccionar, publicar e reaplicar são actos diferentes. Guardar as preferências acima
          cobre apenas os dois primeiros.
        </p>
      </div>
      <ol className="space-y-3">
        {ASSESSMENT_MODEL_MOMENTS.map((momento) => (
          <li key={momento.id} className="rounded-xl border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-foreground">{momento.titulo}</h3>
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                {momento.estado === "disponivel" ? "Disponível neste ecrã" : "Indisponível"}
              </span>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{momento.descricao}</p>
            <p className="mt-1 text-sm text-muted-foreground">{momento.nota}</p>
            {momento.id === "reaplicar" && (
              <button
                type="button"
                disabled
                aria-describedby="reaplicar-indisponivel"
                className="mt-2 inline-flex min-h-11 items-center justify-center rounded-xl border border-border px-4 text-sm font-medium text-muted-foreground opacity-60"
              >
                Reaplicar às turmas existentes
              </button>
            )}
            {momento.id === "reaplicar" && (
              <p id="reaplicar-indisponivel" className="mt-1 text-xs text-muted-foreground">
                O botão fica activo apenas quando for possível mostrar o impacto real e confirmar antes de alterar qualquer turma.
              </p>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
