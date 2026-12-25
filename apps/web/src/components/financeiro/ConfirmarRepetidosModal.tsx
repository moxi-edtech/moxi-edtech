"use client";

import { useState } from "react";
import { ModalShell } from "@/components/ui/ModalShell";

export type MovimentoEmDuvida = {
  linha: number;
  data: string;
  descricao: string;
  referencia: string;
  valor: number;
  saldo: number | null;
  saldo_igual: boolean;
};

const formatKz = (v: number) => `${v.toLocaleString("pt-AO", { maximumFractionDigits: 2 })} Kz`;

export function ConfirmarRepetidosModal({
  movimentos,
  saving,
  onClose,
  onConfirm,
}: {
  movimentos: MovimentoEmDuvida[];
  saving: boolean;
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
      description="Já importou movimentos iguais a estes. Marque os que são novos. Os outros ficam em «Rever repetidos»."
      onClose={onClose}
      closeDisabled={saving}
      surfaceClassName="sm:max-w-xl"
      footer={
        <div className="flex justify-end">
          <button
            type="button"
            disabled={saving}
            onClick={() => onConfirm([...novos])}
            className="min-h-11 rounded-xl bg-amber px-5 text-sm font-semibold text-amber-950 hover:brightness-95 focus:outline-none focus:ring-4 focus:ring-amber/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? "A importar..." : novos.size === 0 ? "Nenhum é novo" : novos.size === 1 ? "Importar 1 novo" : `Importar ${novos.size} novos`}
          </button>
        </div>
      }
    >
      <fieldset disabled={saving} className="space-y-2">
        {movimentos.length > 1 ? (
          <button
            type="button"
            onClick={() => setNovos(todos ? new Set() : new Set(movimentos.map((m) => m.linha)))}
            className="min-h-11 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-muted"
          >
            {todos ? "Desmarcar todos" : "Marcar todos"}
          </button>
        ) : null}
        {movimentos.map((m) => (
          <label
            key={m.linha}
            className={`flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 ${novos.has(m.linha) ? "border-amber bg-amber/10" : "border-border"}`}
          >
            <input type="checkbox" checked={novos.has(m.linha)} onChange={() => alternar(m.linha)} />
            <span className="min-w-0 flex-1">
              <span className="block break-words text-sm font-medium text-foreground">{m.descricao || "Sem descrição"}</span>
              <span className="block text-xs text-muted-foreground">
                {[m.data.split("-").reverse().join("/"), m.referencia, m.saldo !== null && `Saldo: ${formatKz(m.saldo)}${m.saldo_igual ? "" : " (diferente)"}`].filter(Boolean).join(" · ")}
              </span>
            </span>
            <span className="shrink-0 text-sm font-semibold text-foreground">{formatKz(m.valor)}</span>
          </label>
        ))}
      </fieldset>
    </ModalShell>
  );
}
