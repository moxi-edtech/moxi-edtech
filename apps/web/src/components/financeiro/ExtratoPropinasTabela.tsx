"use client";

import dynamic from "next/dynamic";
import { AbrirReciboButton } from "@/components/financeiro/AbrirReciboButton";
import { ReverterPagamentoButton } from "@/components/financeiro/ReverterPagamentoButton";
import { Button } from "@/components/ui/Button";
import type { ExtratoPropinas, PropinaExtrato } from "@/lib/financeiro/extrato-propinas";
import { formatKwanza } from "@/lib/formatters";

// No balcão recebe-se em Pagar: este formulário só é carregado fora dele.
const RegistrarPagamentoButton = dynamic(() => import("@/components/financeiro/RegistrarPagamentoButton").then((m) => m.RegistrarPagamentoButton));

const ESTADO: Record<PropinaExtrato["estado"], string> = { pago: "Pago", isento: "Isento", cancelado: "Cancelado", atraso: "Em atraso", aberto: "Por pagar" };
const dataCurta = (value: string | null) => value ? value.slice(0, 10).split("-").reverse().join("/") : "—";
const nomeMes = (mes: number | null, month: "long" | "short") => new Date(2000, (mes || 1) - 1, 1).toLocaleDateString("pt-PT", { month });

export function ExtratoPropinasTabela({ escolaId, alunoId, extrato, onReceber, onRevertido }: {
  escolaId: string;
  alunoId: string;
  extrato: ExtratoPropinas;
  /** No balcão, receber faz-se em Pagar em vez de abrir outra janela. */
  onReceber?: () => void;
  onRevertido?: () => void;
}) {
  const { alunoNome, propinas } = extrato;
  if (propinas.length === 0) {
    return <p role="status" className="rounded-xl border border-border bg-card px-5 py-10 text-center text-sm text-muted-foreground">Este aluno ainda não tem propinas.</p>;
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead className="border-b border-border text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-5 py-3 font-medium">Propina</th>
            <th scope="col" className="px-5 py-3 font-medium">Vencimento</th>
            <th scope="col" className="px-5 py-3 font-medium">Estado</th>
            <th scope="col" className="px-5 py-3 text-right font-medium">Valor</th>
            <th scope="col" className="px-5 py-3 text-right font-medium">Acção</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {propinas.map((item) => {
            const porPagar = item.estado === "atraso" || item.estado === "aberto";
            return (
              <tr key={item.id} className="hover:bg-muted">
                <td className="px-5 py-3 font-medium capitalize text-foreground">{nomeMes(item.mes, "long")} {item.ano}</td>
                <td className="px-5 py-3 tabular-nums text-muted-foreground">{dataCurta(item.vencimento)}</td>
                <td className={`px-5 py-3 ${item.estado === "atraso" ? "font-medium text-destructive" : "text-muted-foreground"}`}>
                  {ESTADO[item.estado]}
                  {porPagar && item.saldo < item.valor && <span className="block text-xs font-normal text-muted-foreground">Falta {formatKwanza(item.saldo)}</span>}
                </td>
                <td className="px-5 py-3 text-right font-semibold tabular-nums text-foreground">{formatKwanza(item.valor)}</td>
                <td className="px-5 py-3">
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {item.pagamentoId && (
                      <>
                        <AbrirReciboButton mensalidadeId={item.id} alunoNome={alunoNome} />
                        <ReverterPagamentoButton pagamentoId={item.pagamentoId} label="Reverter" onRevertido={onRevertido} />
                      </>
                    )}
                    {porPagar && (onReceber
                      ? <Button type="button" tone="gold" size="sm" onClick={onReceber}>Receber</Button>
                      : <RegistrarPagamentoButton escolaId={escolaId} alunoId={alunoId} alunoNome={alunoNome} mensalidadeId={item.id} valor={item.saldo}
                          descricao={`Propina ${nomeMes(item.mes, "short")}/${item.ano}`} />)}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
