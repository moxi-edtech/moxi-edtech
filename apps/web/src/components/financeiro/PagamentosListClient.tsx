"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchJsonWithOffline } from "@/lib/offline/fetch";
import { formatKwanza } from "@/lib/formatters";
import { A_ACTUALIZAR } from "@/lib/layout/portal-page";
import { OfflineBanner } from "@/components/system/OfflineBanner";
import { useConfirm, useToast } from "@/components/feedback/FeedbackSystem";
import { CalendarDays, ReceiptText, RotateCcw, UserRound } from "lucide-react";

type Pagamento = {
  id: string;
  aluno_id: string | null;
  aluno_nome: string | null;
  mensalidade_id: string | null;
  mes_referencia: number | null;
  ano_referencia: number | null;
  status: string | null;
  valor_pago: number | null;
  metodo: string | null;
  referencia: string | null;
  created_at: string | null;
};

type TotalMes = { total: number; quantidade: number };
type ApiResponse = { ok: boolean; items: Pagamento[]; mes?: TotalMes; error?: string };

const moneyAOA = new Intl.NumberFormat("pt-AO", {
  style: "currency",
  currency: "AOA",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

const methodLabels: Record<string, string> = {
  cash: "Dinheiro",
  dinheiro: "Dinheiro",
  tpa: "TPA",
  transfer: "Transferência",
  transferencia: "Transferência",
  mcx: "Multicaixa",
  multicaixa: "Multicaixa",
  kwik: "Kwik",
  kiwk: "Kwik",
  legacy: "Importado",
  nao_informado: "Não informado",
};

const statusLabels: Record<string, string> = {
  settled: "Confirmado",
  concluido: "Confirmado",
  pago: "Confirmado",
  pending: "Pendente",
  pendente: "Pendente",
  reversed: "Revertido",
  revertido: "Revertido",
};

function paymentReference(payment: Pagamento) {
  if (payment.mes_referencia && payment.ano_referencia) {
    const month = new Date(2000, payment.mes_referencia - 1, 1).toLocaleDateString("pt-AO", {
      month: "long",
    });
    return `Propina de ${month}/${payment.ano_referencia}`;
  }
  return payment.referencia || "Pagamento avulso";
}

export function PagamentosListClient({ escolaId, q, days, metodo = "", tipo = "" }: { escolaId: string; q: string; days: string; metodo?: string; tipo?: string }) {
  const confirm = useConfirm();
  const { success, error: toastError } = useToast();

  const [items, setItems] = useState<Pagamento[]>([]);
  const [mes, setMes] = useState<TotalMes | null>(null);
  const [loading, setLoading] = useState(true);
  const [carregado, setCarregado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revertingId, setRevertingId] = useState<string | null>(null);
  // A prior tenant/filter request may resolve after a newer one (including offline cache).
  const requestSequence = useRef(0);
  const [offlineMeta, setOfflineMeta] = useState<{ fromCache: boolean; updatedAt: string | null }>({
    fromCache: false,
    updatedAt: null,
  });

  const load = useCallback(async () => {
    const currentRequest = ++requestSequence.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ q, days, escola_id: escolaId });
      if (metodo) params.set("metodo", metodo);
      if (tipo) params.set("tipo", tipo);
      const cacheKey = `financeiro:pagamentos:${params.toString()}`;
      const { data, fromCache, updatedAt } = await fetchJsonWithOffline<ApiResponse>(
        `/api/financeiro/pagamentos?${params.toString()}`,
        undefined,
        cacheKey
      );
      if (!data?.ok) throw new Error(data?.error || "Falha ao carregar pagamentos");
      if (currentRequest !== requestSequence.current) return;
      setItems(Array.isArray(data.items) ? data.items : []);
      setMes(data.mes ?? null);
      setCarregado(true);
      setOfflineMeta({ fromCache, updatedAt });
    } catch (e) {
      if (currentRequest !== requestSequence.current) return;
      setError(e instanceof Error ? e.message : String(e));
      setItems([]);
      setOfflineMeta({ fromCache: false, updatedAt: null });
    } finally {
      if (currentRequest === requestSequence.current) setLoading(false);
    }
  }, [days, escolaId, metodo, q, tipo]);

  useEffect(() => {
    void load();
    return () => { requestSequence.current += 1; };
  }, [load]);

  const handleReverter = async (pagamento: Pagamento) => {
    const motivo = await confirm({
      title: "Reverter pagamento",
      message: "Informe o motivo da reversão. O pagamento será marcado como revertido e a mensalidade será recalculada.",
      confirmLabel: "Reverter",
      variant: "danger",
      inputType: "text",
      placeholder: "Ex: pagamento registado no aluno errado",
    });

    if (motivo === null) return;
    if (motivo.trim().length < 5) {
      toastError("Motivo obrigatório", "Informe um motivo com pelo menos 5 caracteres.");
      return;
    }

    setRevertingId(pagamento.id);
    try {
      const response = await fetch(`/api/financeiro/pagamentos/${pagamento.id}/reverter`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `reverter-pagamento-${pagamento.id}-${crypto.randomUUID()}`,
        },
        body: JSON.stringify({ motivo: motivo.trim() }),
        cache: "no-store",
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json?.ok) {
        throw new Error(json?.error || "Não foi possível reverter o pagamento.");
      }

      success("Pagamento revertido", "A propina voltou a ficar por pagar.");
      await load();
    } catch (e) {
      toastError("Erro", e instanceof Error ? e.message : "Não foi possível reverter o pagamento.");
    } finally {
      setRevertingId(null);
    }
  };

  if (loading && !carregado) {
    return <div role="status" className="p-4 text-sm text-muted-foreground">A carregar…</div>;
  }

  if (error) {
    return (
      <div className="rounded border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
        {error}
      </div>
    );
  }

  return (
    <div aria-busy={loading} className={`space-y-5 ${A_ACTUALIZAR}`}>
      <OfflineBanner fromCache={offlineMeta.fromCache} updatedAt={offlineMeta.updatedAt} />
      {mes && !q && (
        <p className="flex items-baseline gap-3">
          <strong className="text-2xl font-semibold tabular-nums text-foreground">{formatKwanza(mes.total)}</strong>
          <span className="text-sm text-muted-foreground">{mes.quantidade.toLocaleString("pt-AO")} {mes.quantidade === 1 ? "pagamento" : "pagamentos"}</span>
        </p>
      )}

      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-6 py-12 text-center">
          <ReceiptText className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 text-sm font-semibold text-foreground">Nenhum pagamento encontrado</p>
          <p className="mt-1 text-xs text-muted-foreground">Altere os filtros ou limpe a pesquisa.</p>
        </div>
      ) : (
        <div className="divide-y divide-border rounded-xl border border-border bg-card">
          {items.map((payment) => {
            const status = String(payment.status ?? "").toLowerCase();
            const canReverter = ["settled", "concluido", "pago"].includes(status);
            const statusLabel = statusLabels[status] || "Em processamento";
            const method = methodLabels[String(payment.metodo || "").toLowerCase()] || payment.metodo || "Não informado";

            return (
              <article
                key={payment.id}
                className="grid gap-4 p-4 transition-colors hover:bg-muted/70 lg:grid-cols-[minmax(220px,1.4fr)_minmax(180px,1fr)_150px_auto] lg:items-center"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-foreground/80">
                      <UserRound className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {payment.aluno_nome || "Aluno não identificado"}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">{paymentReference(payment)}</p>
                    </div>
                  </div>
                </div>

                <div>
                  <p className="text-lg font-bold text-foreground">
                    {moneyAOA.format(Number(payment.valor_pago || 0))}
                  </p>
                  <p className="text-xs text-muted-foreground">{method}</p>
                </div>

                <div>
                  <span
                    className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${
                      canReverter
                        ? "bg-klasse-green-50 text-klasse-green-700"
                        : status.includes("revert")
                          ? "bg-muted text-foreground/80"
                          : "bg-klasse-gold-50 text-klasse-gold-700 dark:bg-klasse-gold-950/40 dark:text-klasse-gold-300"
                    }`}
                  >
                    {statusLabel}
                  </span>
                  <p className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground">
                    <CalendarDays className="h-3.5 w-3.5" />
                    {payment.created_at
                      ? new Date(payment.created_at).toLocaleString("pt-AO", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })
                      : "Data não informada"}
                  </p>
                  <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                    Ref. {payment.id.slice(0, 8).toUpperCase()}
                  </p>
                </div>

                <div className="lg:text-right">
                  {canReverter ? (
                    <button
                      type="button"
                      onClick={() => handleReverter(payment)}
                      disabled={revertingId === payment.id}
                      className="inline-flex items-center gap-2 rounded-lg border border-destructive/30 bg-card px-3 py-2 text-xs font-semibold text-destructive hover:bg-destructive/5 disabled:opacity-50"
                      title="Reverter este pagamento"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {revertingId === payment.id ? "A reverter…" : "Reverter"}
                    </button>
                  ) : null}
                </div>
              </article>
            );
          })}
          {items.length >= 50 && <p className="px-4 py-3 text-center text-xs text-muted-foreground">Últimos 50 pagamentos. Pesquise para encontrar outros.</p>}
        </div>
      )}
    </div>
  );
}
