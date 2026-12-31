"use client";

import { useCallback, useEffect } from "react";
import { useConfirmarNoLugar } from "@/components/ui/ConfirmarNoLugar";

/**
 * Pergunta única do balcão antes de deixar trabalho por guardar. Aparece no
 * topo do atendimento, sem janela, e o que está escrito continua no lugar.
 */
export function usePerguntaDeSaida(aGravar = false) {
  const { pedir, cancelar, painel, aPedir } = useConfirmarNoLugar();
  useEffect(() => cancelar, [cancelar]);
  // Gravar responde à pergunta: já não há nada para perder.
  useEffect(() => { if (aGravar) cancelar(); }, [aGravar, cancelar]);

  const podeSair = useCallback(async (confirmar = "Sair sem guardar") => (
    await pedir({
      titulo: "Há alterações por guardar.",
      mensagem: "Se sair agora, perde o que escreveu.",
      confirmar,
      manter: "Continuar aqui",
      perigo: true,
    }) !== null
  ), [pedir]);

  const pergunta = aPedir()
    ? <div className="rounded-xl border border-amber/40 bg-amber/10 p-3" data-balcao-saida="">{painel()}</div>
    : null;

  return { podeSair, pergunta };
}
