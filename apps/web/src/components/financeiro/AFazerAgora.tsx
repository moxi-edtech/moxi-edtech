import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { AFazerAgora as Dados, TarefaFinanceira } from "@/lib/financeiro/a-fazer-agora";

/** Uma tarefa por linha, um botão por tarefa. Só a primeira é dourada: é por aí que se começa. */
export function AFazerAgora({ dados, onAbrir }: { dados: Dados; onAbrir: (tarefa: TarefaFinanceira) => void }) {
  const { tarefas, completo } = dados;
  return (
    <section aria-labelledby="financeiro-a-fazer" className="min-w-0 rounded-xl border border-border bg-card shadow-sm">
      <h2 id="financeiro-a-fazer" className="border-b border-border px-5 py-4 text-base font-semibold text-foreground">A fazer agora</h2>
      {tarefas.length > 0 && (
        <ol className="divide-y divide-border">
          {tarefas.map((tarefa, indice) => (
            <li key={tarefa.chave + (tarefa.foco ?? "")} className="flex items-center justify-between gap-4 px-5 py-3">
              <p className={`min-w-0 text-sm text-foreground ${indice === 0 ? "font-semibold" : "font-medium"}`}>{tarefa.titulo}</p>
              <Button type="button" size="sm" {...(indice === 0 ? { tone: "gold" as const } : { variant: "outline" as const })} aria-haspopup="dialog" aria-label={`${tarefa.accao}: ${tarefa.titulo}`} onClick={() => onAbrir(tarefa)} className="min-w-24 shrink-0">
                {tarefa.accao}
              </Button>
            </li>
          ))}
        </ol>
      )}
      {!completo
        ? <p role="status" className="border-t border-border px-5 py-3 text-sm text-muted-foreground">Não foi possível verificar tudo. Actualize a página.</p>
        : tarefas.length === 0 && (
          <p className="flex items-center gap-2 px-5 py-4 text-sm text-foreground">
            <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0 text-klasse-green-700 dark:text-klasse-green-300" /> Nada pendente no caixa nem nas cobranças.
          </p>
        )}
    </section>
  );
}
