import type { JointRepairChange, JointRepairPlan } from "@/lib/professores/joint-assignment";

const days = ["", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

function describe(row: JointRepairChange) {
  if (row.operacao === "adicionar") return `Adicionar: ${days[row.dia_depois]} ${row.inicio_depois.slice(0,5)}–${row.fim_depois.slice(0,5)}`;
  if (row.operacao === "retirar") return `Retirar do quadro: ${days[row.dia_antes]} ${row.inicio_antes.slice(0,5)}`;
  const before = `${days[row.dia_antes]} ${row.inicio_antes.slice(0,5)}`;
  const after = `${days[row.dia_depois]} ${row.inicio_depois.slice(0,5)}–${row.fim_depois.slice(0,5)}`;
  const prefix = row.operacao === "juntar" ? "Juntar: " : row.operacao === "separar" ? "Separar: " : "";
  return `${prefix}${before} → ${after}`;
}

export function JointRepairChanges({ plan }: { plan: JointRepairPlan }) {
  if (!plan.alteracoes.length) return <p className="text-sm">Só esta disciplina muda no horário publicado. As outras alterações ficam no rascunho.</p>;
  const classes = new Set(plan.alteracoes.map(row => row.turma)).size;
  return <div className="space-y-1 text-sm">
    <p>O KLASSE ajusta estes tempos e mantém as outras alterações no rascunho.</p>
    <details className="rounded-lg border border-border px-2 py-1">
      <summary className="cursor-pointer font-medium">{plan.alteracoes.length} {plan.alteracoes.length === 1 ? "alteração" : "alterações"} em {classes} {classes === 1 ? "turma" : "turmas"}</summary>
      <ul className="max-h-72 space-y-1 overflow-auto py-1 text-muted-foreground">
        {plan.alteracoes.map((row, index) => <li key={index}>
          <span className="font-medium text-foreground">{row.disciplina}</span> · {row.turma}
          <br />{describe(row)}
        </li>)}
      </ul>
    </details>
  </div>;
}
