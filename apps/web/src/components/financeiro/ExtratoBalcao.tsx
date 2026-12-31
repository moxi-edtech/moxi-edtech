"use client";

import { useEffect, useState } from "react";
import { StudentReceiptHistory } from "@/components/aluno/StudentReceiptHistory";
import { ExtratoPropinasTabela } from "@/components/financeiro/ExtratoPropinasTabela";
import { Button } from "@/components/ui/Button";
import type { ExtratoPropinas } from "@/lib/financeiro/extrato-propinas";

/** Separador "Extracto" do balcão do Financeiro: propinas e recibos, sem dados académicos. */
export function ExtratoBalcao({ escolaId, alunoId, refreshRevision = 0, onReceber, onAlterado }: {
  escolaId: string;
  alunoId: string;
  refreshRevision?: number;
  onReceber: () => void;
  onAlterado?: () => void;
}) {
  const [extrato, setExtrato] = useState<ExtratoPropinas | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [recibosAbertos, setRecibosAbertos] = useState(false);
  const reler = () => setTentativa((n) => n + 1);

  useEffect(() => {
    const controller = new AbortController();
    setFalhou(false);
    void fetch(`/api/financeiro/alunos/${encodeURIComponent(alunoId)}/extrato?${new URLSearchParams({ escola_id: escolaId })}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload?.ok) throw new Error("extrato");
        if (!controller.signal.aborted) setExtrato(payload.extrato as ExtratoPropinas);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        // Um extracto antigo não serve para decidir uma reversão.
        setExtrato(null);
        setFalhou(true);
      });
    return () => controller.abort();
  }, [alunoId, escolaId, refreshRevision, tentativa]);

  if (falhou) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-center gap-3 rounded-xl border border-border bg-card px-5 py-10 text-sm text-muted-foreground">
        Não foi possível carregar o extracto.
        <Button type="button" variant="outline" size="sm" onClick={reler}>Tentar novamente</Button>
      </div>
    );
  }
  if (!extrato) return <p role="status" className="rounded-xl border border-border bg-card px-5 py-10 text-center text-sm text-muted-foreground">A carregar o extracto…</p>;

  return (
    <div className="space-y-4">
      <ExtratoPropinasTabela escolaId={escolaId} alunoId={alunoId} extrato={extrato} onReceber={onReceber} onRevertido={onAlterado ?? reler} />
      <details className="rounded-xl border border-border bg-card" onToggle={(event) => setRecibosAbertos(event.currentTarget.open)}>
        <summary className="cursor-pointer px-5 py-3 text-sm font-semibold text-foreground">Todos os recibos</summary>
        {recibosAbertos && <div className="border-t border-border p-3"><StudentReceiptHistory key={refreshRevision} alunoId={alunoId} escolaId={escolaId} /></div>}
      </details>
    </div>
  );
}
