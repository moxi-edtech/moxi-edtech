"use client";

import { useState } from "react";
import { useConfirm, useToast } from "@/components/feedback/FeedbackSystem";
import { ModalPagamentoRapido } from "@/components/secretaria/ModalPagamentoRapido";
import { formatKwanza } from "@/lib/formatters";

export type AlunoCobranca = { id: string; nome: string; turma?: string | null; valorEmAtraso: number };

type PropinaPorPagar = {
  id: string;
  mesReferencia: number | null;
  anoReferencia: number | null;
  valor: number;
  dataVencimento: string | null;
  status: string;
};

/** Receber e avisar um aluno: o mesmo caminho no painel e em Cobranças. */
export function useCobrancaAluno({ escolaId, anoLetivoId, onRecebido }: { escolaId?: string | null; anoLetivoId?: string | null; onRecebido: () => void }) {
  const confirm = useConfirm();
  const { error: showError, success, warning } = useToast();
  const [aReceber, setAReceber] = useState<string | null>(null);
  const [aAvisar, setAAvisar] = useState<string | null>(null);
  const [pagamento, setPagamento] = useState<{ aluno: AlunoCobranca; propinas: PropinaPorPagar[] } | null>(null);

  const receber = async (aluno: AlunoCobranca) => {
    if (!escolaId) { showError("Erro", "Não foi possível identificar a escola."); return; }
    setAReceber(aluno.id);
    try {
      const query = new URLSearchParams({ alunoId: aluno.id, escola_id: escolaId });
      if (anoLetivoId) query.set("ano_letivo_id", anoLetivoId);
      const response = await fetch(`/api/financeiro/mensalidades?${query}`, { cache: "no-store" });
      const payload = (await response.json()) as PropinaPorPagar[] | { error?: string };
      if (!response.ok || !Array.isArray(payload)) {
        throw new Error((!Array.isArray(payload) && payload.error) || "Não foi possível carregar as propinas.");
      }
      const propinas = payload.filter((item) => item.status === "pendente" || item.status === "atrasada");
      if (propinas.length === 0) { success("Sem propinas por pagar", `${aluno.nome} já não tem nada por pagar.`); onRecebido(); return; }
      setPagamento({ aluno, propinas });
    } catch (error) {
      showError("Erro ao preparar pagamento", (error as Error).message);
    } finally {
      setAReceber(null);
    }
  };

  const avisar = async (aluno: AlunoCobranca) => {
    if (!escolaId) { showError("Erro", "Não foi possível identificar a escola."); return; }
    if (aluno.valorEmAtraso <= 0) { warning("Sem valor em atraso", "Este aluno não possui propinas em atraso."); return; }
    const accepted = await confirm({
      title: "Cobrança via WhatsApp",
      message: `Enviar um aviso de cobrança ao encarregado de ${aluno.nome}?`,
      confirmLabel: "Enviar cobrança",
    });
    if (!accepted) return;

    setAAvisar(aluno.id);
    try {
      const response = await fetch(`/api/escola/${encodeURIComponent(escolaId)}/admin/comunicacao/whatsapp/bulk`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          messageType: "finance_charge",
          ano_letivo_id: anoLetivoId || undefined,
          title: "Aviso de propina",
          body: `Prezado(a) encarregado(a), lembramos que existe uma propina em atraso de ${aluno.nome}, no valor de ${formatKwanza(aluno.valorEmAtraso)}. Agradecemos a regularização.`,
          filters: { alunoIds: [aluno.id] },
          expectedCount: 1,
        }),
      });
      const payload = (await response.json()) as { ok?: boolean; error?: string; data?: { created?: number; requiresApproval?: boolean } };
      if (!response.ok || !payload.ok || !payload.data?.created) throw new Error(payload.error || "Não foi possível enviar a cobrança.");
      success("Cobrança registada", payload.data.requiresApproval ? "O aviso aguarda aprovação." : "O aviso está na fila de envio.");
    } catch (error) {
      showError("Falha no envio", (error as Error).message);
    } finally {
      setAAvisar(null);
    }
  };

  const modalPagamento = pagamento && escolaId ? (
    <ModalPagamentoRapido
      key={`${pagamento.aluno.id}-${pagamento.propinas.map((item) => item.id).join("-")}`}
      open
      onClose={() => setPagamento(null)}
      escolaId={escolaId}
      anoLetivoId={anoLetivoId}
      aluno={{ id: pagamento.aluno.id, nome: pagamento.aluno.nome, turma: pagamento.aluno.turma || undefined }}
      mensalidade={null}
      mensalidades={pagamento.propinas.map((item) => ({
        id: item.id,
        mes: Number(item.mesReferencia || 0),
        ano: Number(item.anoReferencia || 0),
        valor: Number(item.valor || 0),
        vencimento: item.dataVencimento || undefined,
        status: item.status,
      }))}
      onSuccess={onRecebido}
    />
  ) : null;

  return { receber, avisar, aReceber, aAvisar, modalPagamento };
}
