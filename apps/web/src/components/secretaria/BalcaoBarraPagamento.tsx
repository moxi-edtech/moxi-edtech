"use client";

import type { ReactNode } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";

/**
 * Coluna de pagamento sempre visível no desktop enquanto a lista desliza. Na
 * página há uma barra superior fixa; no workspace em modal não há.
 */
export const COLUNA_PAGAMENTO_FIXA =
  "lg:sticky lg:top-20 lg:max-h-[max(34rem,calc(100dvh-13rem))] [[data-balcao-workspace-modal]_&]:lg:top-4";

/**
 * Barra de acção do pagamento no telemóvel. É só apresentação: quem a usa é
 * dono da validação e do envio, para nunca haver dois checkouts concorrentes.
 */
export function BalcaoBarraPagamento({
  rotulo,
  valor,
  detalhe,
  acao,
  onAcao,
  disabled = false,
  aProcessar = false,
  children,
}: {
  rotulo: string;
  valor: string;
  detalhe?: string | null;
  acao?: string;
  onAcao?: () => void;
  disabled?: boolean;
  aProcessar?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      data-balcao-barra-pagamento
      className="flex items-center gap-3 rounded-t-xl border border-border bg-card px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-lg"
    >
      <div className="min-w-0 flex-1" aria-live="polite">
        <p className="text-xs text-muted-foreground">{rotulo}</p>
        <p className="truncate text-lg font-black leading-tight text-foreground">{valor}</p>
        {detalhe ? <p className="text-xs leading-4 text-muted-foreground">{detalhe}</p> : null}
      </div>
      {children ?? (
        <button
          type="button"
          onClick={onAcao}
          disabled={disabled || aProcessar}
          className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 text-sm font-bold text-klasse-gold-900 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {aProcessar
            ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
          {aProcessar ? "A processar…" : acao}
        </button>
      )}
    </div>
  );
}
