"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Banknote, CheckCircle2, CreditCard, Loader2, Printer, QrCode, ArrowRightLeft, RefreshCw } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Mensalidade } from "./BalcaoAtendimento";
import { BalcaoBarraPagamento, COLUNA_PAGAMENTO_FIXA } from "./BalcaoBarraPagamento";
import { useBalcaoDraftForm } from "@/components/secretaria/command-center/BalcaoDraftState";
import { resolveBalcaoReceipt } from "@/lib/financeiro/balcao-receipt-status";
import { resolveCheckoutPaymentState, type CheckoutPaymentState } from "@/lib/financeiro/checkout-payment-state";
import { allocateDebtPayment, toDebtReceiptItems } from "@/lib/financeiro/debtBatch";

type Metodo = "cash" | "tpa" | "transfer" | "mcx" | "kiwk";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  embedded?: boolean;
  mensalidades: Mensalidade[];
  alunoId: string;
  anoLetivoId: string | null;
  /** Relê o saldo no servidor. `false` = pagamento registado, saldo por confirmar. */
  onSuccess: () => Promise<boolean>;
  onFullyPaid?: () => void;
  /** Saldo a ser relido ou não confirmado: não cobrar sobre valores antigos. */
  bloqueado?: boolean;
  /** O servidor confirmou que já não existe dívida vencida. */
  semDivida?: boolean;
  /** Cobranças que continuam seleccionadas no checkout normal. */
  itensGuardados?: number;
  /** Zona fixa do balcão onde o total e a confirmação ficam no telemóvel. */
  barraMovel?: HTMLElement | null;
};

type Resultado = {
  estado: CheckoutPaymentState;
  valor: number;
  metodo: string;
  saldo: "a_confirmar" | "confirmado" | "por_confirmar";
};

const methods: Array<{ id: Metodo; label: string; icon: typeof Banknote }> = [
  { id: "cash", label: "Numerário", icon: Banknote },
  { id: "tpa", label: "TPA", icon: CreditCard },
  { id: "transfer", label: "Transfer.", icon: ArrowRightLeft },
  { id: "mcx", label: "Multicaixa", icon: QrCode },
  { id: "kiwk", label: "Kwik", icon: QrCode },
];

const money = new Intl.NumberFormat("pt-AO", { style: "currency", currency: "AOA", maximumFractionDigits: 0 });

export function PagamentoDividaModal({
  open, onOpenChange, embedded = false, mensalidades, alunoId, anoLetivoId, onSuccess, onFullyPaid,
  bloqueado = false, semDivida = false, itensGuardados = 0, barraMovel = null,
}: Props) {
  const ordered = useMemo(() => [...mensalidades].filter((item) => item.preco > 0).sort((a, b) => {
    const left = (a.referencia_ano ?? 0) * 100 + (a.referencia_mes ?? 0);
    const right = (b.referencia_ano ?? 0) * 100 + (b.referencia_mes ?? 0);
    return left - right;
  }), [mensalidades]);
  const total = ordered.reduce((sum, item) => sum + item.preco, 0);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<Metodo>("cash");
  const [reference, setReference] = useState("");
  const [evidenceUrl, setEvidenceUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [recibos, setRecibos] = useState<Array<{ label: string; url: string }>>([]);
  const [recoverableMensalidadeId, setRecoverableMensalidadeId] = useState<string | null>(null);
  const pendingCheckoutKey = useRef<string | null>(null);
  const submittingRef = useRef(false);
  const [resultado, setResultado] = useState<Resultado | null>(null);

  const numericAmount = Number(amount);
  const disabledReason = useMemo(() => {
    if (ordered.length === 0) return "Não há mensalidades em aberto.";
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) return "Informe o valor que será pago agora.";
    if (numericAmount > total) return `O valor não pode ultrapassar ${money.format(total)}.`;
    if (method === "tpa" && !reference.trim()) return "Informe a referência do TPA.";
    if (method === "transfer" && !evidenceUrl.trim()) return "Adicione o comprovativo da transferência.";
    return null;
  }, [ordered.length, numericAmount, total, method, reference, evidenceUrl]);

  const canSubmit = disabledReason === null && !submitting && !bloqueado && resultado === null;

  const limparResultado = useCallback(() => {
    setReference("");
    setEvidenceUrl("");
    setMessage(null);
    setRecibos([]);
    setRecoverableMensalidadeId(null);
    setResultado(null);
    pendingCheckoutKey.current = null;
  }, []);

  // O painel é reutilizado entre atendimentos; não deve transportar o estado
  // (em especial comprovativos) de um aluno para outro.
  useEffect(() => { limparResultado(); }, [alunoId, limparResultado]);

  // Voltar à selecção não perde o que foi preenchido nem a chave de uma
  // tentativa sem resposta. Só um pagamento já registado começa do zero.
  const concluido = resultado !== null;
  useEffect(() => {
    if (!open && concluido) limparResultado();
  }, [open, concluido, limparResultado]);

  useEffect(() => {
    setAmount(total > 0 ? String(total) : "");
  }, [alunoId, total]);

  // Dívida saldada noutro local: não deixar um painel vazio aberto. Depois de
  // pagar aqui, o resultado e o recibo ficam até o operador os dispensar.
  useEffect(() => {
    if (open && semDivida && !concluido && !submitting) onOpenChange(false);
  }, [open, semDivida, concluido, submitting, onOpenChange]);

  // Ao abrir e ao concluir, trazer o painel para a vista só se estiver fora dela.
  const painelRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const painel = open && embedded ? painelRef.current : null;
    if (!painel) return;
    const { top } = painel.getBoundingClientRect();
    if (top < 0 || top > window.innerHeight * 0.5) painel.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [open, embedded, concluido]);

  useBalcaoDraftForm("divida", {
    reference, evidenceUrl, amount: amount === String(total) ? "" : amount,
  }, { reference: "", evidenceUrl: "", amount: "" }, { submitting, enabled: !concluido });

  const confirmarSaldo = async (): Promise<boolean> => {
    setResultado((current) => current ? { ...current, saldo: "a_confirmar" } : current);
    const verified = await onSuccess().catch(() => false);
    setResultado((current) => current ? { ...current, saldo: verified ? "confirmado" : "por_confirmar" } : current);
    return verified;
  };

  const pay = async () => {
    const value = Number(amount);
    if (submittingRef.current || bloqueado || resultado) return;
    if (disabledReason) {
      setMessage({ type: "error", text: disabledReason });
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setMessage(null);
    setRecoverableMensalidadeId(null);
    // A mesma tentativa mantém a chave após perda de resposta da rede.
    // Não criar uma segunda cobrança ao clicar novamente.
    const checkoutKey = pendingCheckoutKey.current ?? crypto.randomUUID();
    pendingCheckoutKey.current = checkoutKey;
    const receiptWindow = window.open("about:blank", "_blank");
    if (receiptWindow) {
      receiptWindow.opener = null;
      receiptWindow.document.title = "A preparar recibo…";
      receiptWindow.document.body.textContent = "Pagamento em processamento. O recibo será apresentado aqui.";
    }
    try {
      const fullyPaid = value >= total;
      const allocations = allocateDebtPayment(ordered, value);

      // Registar o conjunto numa única operação atómica evita liquidar parte
      // das mensalidades caso outra falhe. O backend cria um único recibo
      // consolidado, referenciando todas as competências no snapshot.
      const response = await fetch("/api/secretaria/pagamentos/processar", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": checkoutKey },
        body: JSON.stringify({
          aluno_id: alunoId,
          ano_letivo_id: anoLetivoId || null,
          origem: "pos_virada",
          metodo_pagamento: method,
          detalhes: {
            referencia: reference.trim() || null,
            evidencia_url: evidenceUrl.trim() || null,
          },
          itens: toDebtReceiptItems(allocations),
        }),
      });
      const json = await response.json().catch(() => ({}));
      if (json?.code === "IDEMPOTENCY_KEY_CONFLICT") {
        // Uma tentativa anterior, com outros dados, já foi registada. Reler o
        // saldo antes de aceitar uma cobrança nova com outra chave.
        receiptWindow?.close();
        const verified = await onSuccess().catch(() => false);
        if (verified) pendingCheckoutKey.current = null;
        setMessage({
          type: "error",
          text: verified
            ? "A tentativa anterior já tinha sido registada. O saldo foi actualizado; confira-o antes de cobrar outro valor."
            : "A tentativa anterior já tinha sido registada, mas o saldo não foi confirmado. Não repita a cobrança.",
        });
        return;
      }
      if (!response.ok || !json?.ok) {
        throw new Error(json?.error || "Não foi possível registar o lote de pagamentos.");
      }

      // Só o servidor decide se o valor está liquidado: TPA e transferência
      // podem ficar registados à espera de validação.
      const { state: estado } = resolveCheckoutPaymentState(json);
      const receipt = resolveBalcaoReceipt(json.recibo);
      const paidNow = allocations.reduce((sum, item) => sum + item.amount, 0);
      pendingCheckoutKey.current = null;
      setResultado({
        estado,
        valor: paidNow,
        metodo: methods.find((item) => item.id === method)?.label ?? method,
        saldo: "a_confirmar",
      });
      if (receipt.state === "available") {
        setRecibos([{
          label: allocations.length > 1
            ? `Recibo consolidado (${allocations.length} mensalidades)`
            : allocations[0].item.nome,
          url: receipt.url,
        }]);
        // Se o browser bloquear a janela, o recibo continua neste painel.
        if (receiptWindow) receiptWindow.location.replace(receipt.url);
      } else {
        receiptWindow?.close();
        // A mensalidade parcialmente liquidada não é elegível para o RPC
        // emitir_recibo. Não oferecer recuperação impossível neste caso.
        if (fullyPaid && estado === "settled") {
          setRecoverableMensalidadeId(allocations[allocations.length - 1]?.item.id ?? null);
        }
      }
      const verified = await confirmarSaldo();
      if (verified && fullyPaid && estado === "settled") onFullyPaid?.();
    } catch (error) {
      receiptWindow?.close();
      setMessage({
        type: "error",
        text: `${error instanceof Error ? error.message : "Não foi possível confirmar o pagamento."} Não repita a cobrança sem verificar o histórico financeiro.`,
      });
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const recoverReceipt = async () => {
    if (!recoverableMensalidadeId || submitting) return;
    setSubmitting(true);
    // Open synchronously in the click handler so browser popup blockers do not
    // discard the recovered document after the authenticated network request.
    const receiptWindow = window.open("about:blank", "_blank");
    if (receiptWindow) receiptWindow.opener = null;
    try {
      const response = await fetch("/api/secretaria/recibos/recuperar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mensalidade_id: recoverableMensalidadeId }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result?.ok || typeof result.print_url !== "string") {
        throw new Error(result?.error || "Não foi possível recuperar o recibo.");
      }
      setRecibos((previous) => [...previous, {
        label: "Recibo recuperado",
        url: result.print_url,
      }]);
      setRecoverableMensalidadeId(null);
      setMessage({ type: "success", text: "Recibo disponível para impressão. Não foi registado um novo pagamento." });
      if (receiptWindow) receiptWindow.location.replace(result.print_url);
    } catch (error) {
      receiptWindow?.close();
      setMessage({ type: "error", text: error instanceof Error ? error.message : "Falha ao recuperar recibo." });
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const rotuloBotao = submitting
    ? "A registar pagamento…"
    : numericAmount >= total
      ? `Liquidar saldo · ${money.format(total)}`
      : `Registar pagamento · ${money.format(Number.isFinite(numericAmount) ? numericAmount : 0)}`;
  const motivo = bloqueado && !submitting ? "A aguardar a confirmação do saldo no servidor." : disabledReason;
  const voltar = itensGuardados > 0
    ? `Voltar à selecção (${itensGuardados})`
    : "Voltar às cobranças";
  const podeContinuar = resultado?.saldo === "confirmado" && resultado.estado === "settled" && total > 0;

  const cabecalho = (
    <div className="shrink-0 border-b border-border px-5 py-4">
      {embedded ? (
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          disabled={submitting}
          className="-ml-1 mb-2 inline-flex min-h-9 items-center gap-1.5 rounded-lg px-1 text-xs font-bold text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {voltar}
        </button>
      ) : null}
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-black text-foreground">Regularizar dívida</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">Da mensalidade mais antiga para a mais recente.</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-xs text-muted-foreground">Em atraso</p>
          <strong className="text-lg font-black text-foreground">
            {resultado && resultado.saldo !== "confirmado" ? "—" : money.format(total)}
          </strong>
        </div>
      </div>
    </div>
  );

  const comprovativos = (
    <>
      {recibos.map((recibo) => (
        <a
          key={recibo.url}
          href={recibo.url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="truncate">{recibo.label}</span>
          <span className="inline-flex shrink-0 items-center gap-1.5"><Printer className="h-4 w-4" aria-hidden="true" /> Abrir recibo</span>
        </a>
      ))}
      {recoverableMensalidadeId ? (
        <button
          type="button"
          disabled={submitting}
          onClick={() => void recoverReceipt()}
          className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-amber px-3 text-xs font-bold text-foreground hover:bg-amber/10 disabled:opacity-50"
        >
          <Printer className="h-4 w-4" aria-hidden="true" />
          Recuperar recibo sem repetir o pagamento
        </button>
      ) : null}
    </>
  );

  const aviso = message ? (
    <p role={message.type === "error" ? "alert" : "status"} className={`flex items-start gap-2 rounded-xl p-3 text-sm ${
      message.type === "success" ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"
    }`}>
      {message.type === "success" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : null}
      {message.text}
    </p>
  ) : null;

  const corpoResultado = resultado ? (
    <div className="space-y-3">
      <div role="status" className="rounded-xl border border-border bg-muted/50 p-4">
        <p className="flex items-center gap-2 text-sm font-bold text-foreground">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald" aria-hidden="true" />
          {resultado.estado === "settled" ? "Pagamento confirmado" : "Pagamento registado"} · {money.format(resultado.valor)}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {resultado.metodo}
          {resultado.estado === "settled" ? "" : " · aguarda validação. Não volte a cobrar."}
        </p>
        <p className="mt-3 text-sm text-foreground">
          {resultado.saldo === "a_confirmar"
            ? "A confirmar o saldo no servidor…"
            : resultado.saldo === "por_confirmar"
              ? "O pagamento está registado, mas o saldo ainda não foi confirmado."
              : total > 0
                ? `Continuam ${money.format(total)} em atraso.`
                : "Sem mensalidades em atraso."}
        </p>
      </div>
      {resultado.estado === "settled" && recibos.length === 0 && !recoverableMensalidadeId ? (
        <p className="text-xs text-muted-foreground">
          Recibo ainda indisponível. Consulte-o em Perfil › Financeiro, sem repetir a cobrança.
        </p>
      ) : null}
      {comprovativos}
      {aviso}
    </div>
  ) : null;

  const formulario = (
    <div className="space-y-4">
      <ol className="divide-y divide-border rounded-xl border border-border">
        {ordered.map((item) => (
          <li key={item.id} className="flex items-center justify-between gap-4 px-3 py-2.5 text-xs">
            <span className="min-w-0 truncate font-bold text-foreground">{item.nome}</span>
            <strong className="shrink-0 text-foreground">{money.format(item.preco)}</strong>
          </li>
        ))}
      </ol>

      <div>
        <div className="mb-1.5 flex items-center justify-between gap-3">
          <label htmlFor="divida-valor" className="text-xs font-bold text-muted-foreground">Valor a pagar agora</label>
          <button
            type="button"
            onClick={() => setAmount(String(total))}
            disabled={submitting}
            className="text-xs font-bold text-emerald hover:underline disabled:opacity-50"
          >
            Usar saldo total
          </button>
        </div>
        <input
          id="divida-valor"
          type="number"
          inputMode="decimal"
          min="1"
          max={total}
          value={amount}
          onChange={(event) => {
            setAmount(event.target.value);
            setMessage(null);
          }}
          placeholder={`Até ${money.format(total)}`}
          className="w-full rounded-xl border border-border bg-card px-3.5 py-2.5 text-lg font-black text-foreground outline-none transition focus:border-border focus:ring-4 focus:ring-ring"
          disabled={submitting}
        />
        {numericAmount > 0 && numericAmount < total ? (
          <p className="mt-1.5 text-xs text-muted-foreground">
            Pagamento parcial · ficará {money.format(Math.max(0, total - numericAmount))} em aberto.
          </p>
        ) : null}
      </div>

      <div>
        <p className="mb-1.5 text-xs font-bold text-muted-foreground">Forma de pagamento</p>
        <div className="grid grid-cols-5 gap-1.5">
          {methods.map(({ id, label, icon: Icon }) => {
            const active = method === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setMethod(id);
                  setMessage(null);
                }}
                disabled={submitting}
                className={[
                  "flex min-w-0 flex-col items-center gap-1 rounded-xl border py-2.5 text-[10px] font-bold transition",
                  active
                    ? "border-amber bg-amber/10 text-foreground"
                    : "border-border bg-card text-muted-foreground hover:border-amber/40 hover:bg-amber/5",
                ].join(" ")}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {method === "tpa" || method === "mcx" || method === "kiwk" ? (
        <div>
          <label htmlFor="divida-referencia" className="mb-1.5 block text-xs font-bold text-muted-foreground">
            Referência {method === "tpa" ? "*" : ""}
          </label>
          <input
            id="divida-referencia"
            value={reference}
            onChange={(event) => {
              setReference(event.target.value);
              setMessage(null);
            }}
            placeholder={method === "tpa" ? "Referência do TPA" : "Referência (opcional)"}
            className="w-full rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm font-semibold text-foreground outline-none transition focus:border-border focus:ring-4 focus:ring-ring"
            disabled={submitting}
          />
        </div>
      ) : null}

      {method === "transfer" ? (
        <div>
          <label htmlFor="divida-comprovativo" className="mb-1.5 block text-xs font-bold text-muted-foreground">
            Comprovativo *
          </label>
          <input
            id="divida-comprovativo"
            value={evidenceUrl}
            onChange={(event) => {
              setEvidenceUrl(event.target.value);
              setMessage(null);
            }}
            placeholder="URL do comprovativo"
            className="w-full rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm font-semibold text-foreground outline-none transition focus:border-border focus:ring-4 focus:ring-ring"
            disabled={submitting}
          />
        </div>
      ) : null}

      {aviso}
    </div>
  );

  const accoesResultado = resultado ? (
    <div className="flex flex-wrap gap-2">
      {resultado.saldo === "por_confirmar" ? (
        <button
          type="button"
          onClick={() => void confirmarSaldo()}
          className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-bold text-foreground hover:bg-muted"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Confirmar saldo
        </button>
      ) : null}
      {podeContinuar ? (
        <button
          type="button"
          onClick={() => {
            limparResultado();
            setAmount(String(total));
          }}
          className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl border border-border bg-card px-3 text-sm font-bold text-foreground hover:bg-muted"
        >
          Registar outro pagamento
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => onOpenChange(false)}
        disabled={submitting}
        className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl bg-klasse-gold px-3 text-sm font-bold text-klasse-gold-900 hover:brightness-95 disabled:opacity-50"
      >
        {embedded ? voltar : "Concluir"}
      </button>
    </div>
  ) : null;

  const accaoPagar = (
    <>
      <button
        type="button"
        onClick={() => void pay()}
        disabled={!canSubmit}
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 text-sm font-bold text-klasse-gold-900 transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
        {rotuloBotao}
      </button>
      {!canSubmit && !submitting && motivo ? (
        <p className="mt-2 text-center text-xs font-medium text-muted-foreground">{motivo}</p>
      ) : null}
    </>
  );

  const panel = (
    <>
      {cabecalho}
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{corpoResultado ?? formulario}</div>
      {/* No telemóvel, a confirmação passa para a barra fixa do balcão. */}
      <div className={`shrink-0 border-t border-border px-5 py-4 ${barraMovel && !resultado ? "hidden lg:block" : ""}`}>
        {accoesResultado ?? accaoPagar}
      </div>
    </>
  );

  if (embedded) {
    return (
      <section
        ref={painelRef}
        id="payment-debt"
        aria-label="Regularizar dívida"
        className={`flex scroll-mt-24 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm ${COLUNA_PAGAMENTO_FIXA}`}
      >
        {panel}
        {barraMovel && !resultado ? createPortal(
          <BalcaoBarraPagamento
            rotulo="A pagar agora"
            valor={money.format(Number.isFinite(numericAmount) ? numericAmount : 0)}
            detalhe={submitting ? null : motivo ?? methods.find((item) => item.id === method)?.label}
            acao={numericAmount >= total ? "Liquidar saldo" : "Registar"}
            onAcao={() => void pay()}
            disabled={!canSubmit}
            aProcessar={submitting}
          />,
          barraMovel,
        ) : null}
        {barraMovel && resultado ? createPortal(
          <BalcaoBarraPagamento
            rotulo={resultado.estado === "settled" ? "Pagamento confirmado" : "Aguarda validação"}
            valor={money.format(resultado.valor)}
            detalhe={resultado.saldo === "a_confirmar"
              ? "A confirmar o saldo…"
              : resultado.saldo === "por_confirmar"
                ? "Saldo por confirmar"
                : total > 0 ? `Em atraso: ${money.format(total)}` : "Sem mensalidades em atraso"}
          >
            {recibos[0] ? (
              <a
                href={recibos[0].url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-12 shrink-0 items-center gap-2 rounded-xl border border-border px-4 text-sm font-bold text-foreground"
              >
                <Printer className="h-4 w-4" aria-hidden="true" /> Abrir recibo
              </a>
            ) : (
              <button
                type="button"
                onClick={() => painelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
                className="inline-flex min-h-12 shrink-0 items-center rounded-xl border border-border px-4 text-sm font-bold text-foreground"
              >
                Ver detalhe
              </button>
            )}
          </BalcaoBarraPagamento>,
          barraMovel,
        ) : null}
      </section>
    );
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!submitting) onOpenChange(next); }}>
      <DialogContent className="flex max-h-[90dvh] max-w-xl flex-col gap-0 overflow-hidden rounded-2xl p-0">
        <DialogHeader>
          <DialogTitle className="sr-only">Regularizar mensalidades</DialogTitle>
          <DialogDescription className="sr-only">
            O valor será aplicado às mensalidades mais antigas primeiro.
          </DialogDescription>
        </DialogHeader>
        {panel}
      </DialogContent>
    </Dialog>
  );
}
