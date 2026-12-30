"use client";

import React from "react";
import { FluxoMensalItem } from "./types";
import { kwanza, EducationalEmptyState } from "./utils";

interface TabFluxoProps {
  totalEntradasResultado: number;
  totalSaidasResultado: number;
  saldoFinalResultado: number;
  fluxoMensalFiltrado: FluxoMensalItem[];
  anoLetivoAtivo: number;
  escolaId: string;
}

export function TabFluxo({
  totalEntradasResultado,
  totalSaidasResultado,
  saldoFinalResultado,
  fluxoMensalFiltrado,
  anoLetivoAtivo,
  escolaId,
}: TabFluxoProps) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <h2 className="text-base font-semibold text-foreground">Despesas da escola</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            O KLASSE ainda não regista despesas. Os valores ao lado mostram apenas pagamentos recebidos e estornados.
          </p>
        </div>

        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/30 p-4 shadow-sm">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-emerald-900">Recebimentos do período</h2>
            <p className="text-xs text-emerald-700">Pagamentos recebidos menos estornos.</p>
          </div>
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-emerald-100 pb-2">
              <span className="text-sm text-emerald-800 font-medium">Total Entradas</span>
              <span className="font-bold text-emerald-700">{kwanza.format(totalEntradasResultado)}</span>
            </div>
            <div className="flex items-center justify-between border-b border-emerald-100 pb-2">
              <span className="text-sm text-rose-800 font-medium">Estornos de pagamentos</span>
              <span className="font-bold text-rose-700">-{kwanza.format(totalSaidasResultado)}</span>
            </div>
            <div className="flex items-center justify-between pt-2">
              <span className="text-base font-bold text-foreground">Saldo de recebimentos</span>
              <span className={`text-xl font-black ${saldoFinalResultado >= 0 ? "text-emerald-800" : "text-rose-800"}`}>
                {kwanza.format(saldoFinalResultado)}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
        <div className="mb-4">
          <h2 className="text-base font-semibold text-foreground">Fluxo mensal ({anoLetivoAtivo})</h2>
          <p className="text-xs text-muted-foreground">Recebimentos e estornos de pagamentos. Não inclui despesas da escola.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-[11px] leading-tight">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-muted-foreground">
                <th className="sticky top-0 py-2 px-3 font-bold uppercase tracking-wider">Mês</th>
                <th className="sticky top-0 py-2 px-3 text-right font-bold uppercase tracking-wider">Saldo Ant.</th>
                <th className="sticky top-0 py-2 px-3 text-right font-bold uppercase tracking-wider">Entradas</th>
                <th className="sticky top-0 py-2 px-3 text-right font-bold uppercase tracking-wider">Estornos</th>
                <th className="sticky top-0 py-2 px-3 text-right font-bold uppercase tracking-wider">Dif.</th>
                <th className="sticky top-0 py-2 px-3 text-right font-bold uppercase tracking-wider">Saldo Final</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {fluxoMensalFiltrado.map((item) => (
                <tr key={item.mesRef} className="hover:bg-muted/50">
                  <td className="py-1.5 px-3 font-medium text-foreground">
                    {new Date(`${item.mesRef}T00:00:00`).toLocaleDateString("pt-PT", { month: "2-digit", year: "numeric" })}
                  </td>
                  <td className="py-1.5 px-3 text-right text-muted-foreground">{kwanza.format(item.saldoAnterior)}</td>
                  <td className="py-1.5 px-3 text-right text-emerald-700">{kwanza.format(item.entradasTotal)}</td>
                  <td className="py-1.5 px-3 text-right text-rose-700">{kwanza.format(item.saidasTotal)}</td>
                  <td className={`py-1.5 px-3 text-right font-medium ${item.diferenca >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
                    {kwanza.format(item.diferenca)}
                  </td>
                  <td className={`py-1.5 px-3 text-right font-bold ${item.saldoFinal >= 0 ? "text-foreground" : "text-rose-800"}`}>
                    {kwanza.format(item.saldoFinal)}
                  </td>
                </tr>
              ))}
              {fluxoMensalFiltrado.length === 0 ? (
                <EducationalEmptyState
                  colSpan={6}
                  title="Fluxo mensal indisponível"
                  message="Sem recebimentos neste período."
                  ctaHref={`/escola/${escolaId}/secretaria`}
                  ctaLabel="Atualizar fluxo"
                />
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
