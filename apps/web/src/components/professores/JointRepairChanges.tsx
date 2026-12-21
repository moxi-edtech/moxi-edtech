import type { JointRepairPlan } from "@/lib/professores/joint-assignment";

const days = ["", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

export function JointRepairChanges({ plan }: { plan: JointRepairPlan }) {
  if (!plan.alteracoes.length) return <p className="text-sm">Só esta disciplina muda no horário publicado. As outras alterações ficam no rascunho.</p>;
  return <div className="space-y-1 text-sm">
    <p>O KLASSE ajusta estes tempos e mantém as outras alterações no rascunho.</p>
    <details className="rounded-lg border border-border px-2 py-1">
      <summary className="cursor-pointer font-medium">{plan.alteracoes.length} tempos a ajustar</summary>
      <ul className="space-y-1 py-1 text-muted-foreground">
        {plan.alteracoes.map((row, index) => <li key={index}>
          <span className="font-medium text-foreground">{row.disciplina}</span> · {row.turma}
          <br />{days[row.dia_antes]} {row.inicio_antes.slice(0,5)} → {days[row.dia_depois]} {row.inicio_depois.slice(0,5)}
        </li>)}
      </ul>
    </details>
  </div>;
}
