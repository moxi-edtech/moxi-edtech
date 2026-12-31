"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { ModalShell } from "@/components/ui/ModalShell";
import { formatarValor } from "@/lib/financeiro/movimentos-extracto";
import { formatDate } from "@/lib/formatters";

export type MovimentoEmDuvida = {
  linha: number;
  data: string;
  descricao: string;
  referencia: string;
  valor: number;
  saldo: number | null;
  saldo_igual: boolean;
};

/** Montar com `key={estado}`: a resposta só vale para os movimentos mostrados. */
export function ConfirmarRepetidosModal({ movimentos, aGuardar, erro, onClose, onConfirm }: {
  movimentos: MovimentoEmDuvida[];
  aGuardar: boolean;
  erro: string | null;
  onClose: () => void;
  onConfirm: (novos: number[]) => void;
}) {
  const [novos, setNovos] = useState<ReadonlySet<number>>(new Set());
  const todos = novos.size === movimentos.length;

  const alternar = (linha: number) =>
    setNovos((prev) => {
      const next = new Set(prev);
      if (!next.delete(linha)) next.add(linha);
      return next;
    });

  return (
    <ModalShell
      open
      title="Movimentos parecidos"
      description="Já importou movimentos iguais a estes. Marque os que são novos."
      onClose={onClose}
      closeDisabled={aGuardar}
      surfaceClassName="sm:max-w-xl"
      footer={
        <div className="flex justify-end">
          <Button type="button" disabled={aGuardar} onClick={() => onConfirm([...novos])}>
            {aGuardar ? "A importar…" : novos.size === 0 ? "Nenhum é novo" : novos.size === 1 ? "Importar 1 novo" : `Importar ${novos.size} novos`}
          </Button>
        </div>
      }
    >
      <fieldset disabled={aGuardar} className="space-y-2">
        <legend className="sr-only">Movimentos novos</legend>
        {movimentos.length > 1 ? (
          <Button type="button" variant="outline" onClick={() => setNovos(todos ? new Set() : new Set(movimentos.map((m) => m.linha)))}>
            {todos ? "Desmarcar todos" : "Marcar todos"}
          </Button>
        ) : null}
        {movimentos.map((m) => (
          <label key={m.linha} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 ${novos.has(m.linha) ? "border-klasse-gold bg-klasse-gold/10" : "border-border"}`}>
            <input type="checkbox" checked={novos.has(m.linha)} onChange={() => alternar(m.linha)} />
            <span className="min-w-0 flex-1">
              <span className="block break-words text-sm font-medium text-foreground">{m.descricao || "Sem descrição"}</span>
              <span className="block text-xs text-muted-foreground">
                {[formatDate(m.data), m.referencia, m.saldo !== null && `Saldo ${formatarValor(m.saldo)}${m.saldo_igual ? "" : " (diferente)"}`].filter(Boolean).join(" · ")}
              </span>
            </span>
            <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{formatarValor(m.valor)}</span>
          </label>
        ))}
        {erro ? <p role="alert" className="text-sm text-destructive">{erro}</p> : null}
      </fieldset>
    </ModalShell>
  );
}
