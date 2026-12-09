"use client";

import NotasReaberturaPanel from "@/components/layout/operacoes/NotasReaberturaPanel";

type ExcecoesPautaPanelProps = { escolaId?: string };

export default function ExcecoesPautaPanel({ escolaId }: ExcecoesPautaPanelProps) {
  if (!escolaId) return <p role="status" className="text-sm text-muted-foreground">A identificar a escola…</p>;
  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-bold text-foreground">Reabertura excecional de pautas</h2>
        <p className="text-sm text-muted-foreground">Aprove, rejeite ou revogue pedidos de reabertura de notas apresentados pelos professores. Cada autorização tem um prazo e uma turma e disciplina definidos.</p>
      </div>
      <NotasReaberturaPanel key={escolaId} escolaId={escolaId} />
    </section>
  );
}
