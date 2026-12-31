"use client";

import { useState } from "react";
import { Printer } from "lucide-react";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { Button } from "@/components/ui/Button";
import { usePlanFeature } from "@/hooks/usePlanFeature";

/** Abre o recibo da propina já paga. Não regista outro pagamento. */
export function AbrirReciboButton({ mensalidadeId, alunoNome }: { mensalidadeId: string; alunoNome: string }) {
  const { error } = useToast();
  const { isEnabled } = usePlanFeature("fin_recibo_pdf");
  const [aAbrir, setAAbrir] = useState(false);
  if (!isEnabled) return null;

  const abrir = async () => {
    // A janela abre no clique para o navegador não a bloquear.
    const janela = window.open("about:blank", "_blank");
    if (janela) janela.opener = null;
    setAAbrir(true);
    try {
      const response = await fetch("/api/secretaria/recibos/recuperar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ mensalidade_id: mensalidadeId }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok || typeof result.print_url !== "string") throw new Error(result?.error || "Recibo indisponível.");
      if (janela) janela.location.replace(result.print_url);
      else window.open(result.print_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      janela?.close();
      error("Recibo", err instanceof Error ? err.message : "Não foi possível abrir o recibo.");
    } finally {
      setAAbrir(false);
    }
  };

  return (
    <Button type="button" variant="outline" size="sm" disabled={aAbrir} onClick={() => void abrir()} aria-label={`Recibo de ${alunoNome}`}>
      <Printer /> {aAbrir ? "A abrir…" : "Recibo"}
    </Button>
  );
}
