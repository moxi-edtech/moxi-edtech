"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Banknote, Calculator, CheckCircle, CreditCard,
  Loader2, RotateCcw, Smartphone, Wallet, X,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ReciboImprimivel } from "@/components/financeiro/ReciboImprimivel";
import { useConfirm, useToast } from "@/components/feedback/FeedbackSystem";
import { FluxoPosAccao, ConfirmacaoContextual, Passo } from "@/components/harmonia";
import { useRouter, usePathname } from "next/navigation";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildContextualPortalHref } from "@/lib/navigation";
import { useFinanceiroModais } from "@/components/financeiro/FinanceiroModais";
import { ReceiptBlockReclassificacaoModal } from "@/components/secretaria/virada-ano/ReclassificacaoFinalistasClient";
import { reserveReceiptWindow, showIssuedReceipt, showReceiptPending } from "@/lib/financeiro/recover-receipt-after-payment";

// ─── Tipos ────────────────────────────────────────────────────────────────────

type MetodoPagamento = "cash" | "tpa" | "transfer" | "mcx" | "kiwk";

type MetodoDetalhes = {
  referencia:    string;
  evidencia_url: string;
  gateway_ref:   string;
  partial_reason?: string;
  promise_date?:   string;
};

type ReciboState = { url_validacao: string | null; logo_url?: string | null } | null;

type MensalidadeOption = {
  id: string;
  mes: number;
  ano: number;
  valor: number;
  vencimento?: string;
  status: string;
};

type ReciboBatchItem = {
  id: string;
  url_validacao: string | null;
  valor: number;
  referencia: string;
  escola_nome?: string;
  aluno_nome?: string;
  aluno_bi?: string | null;
  classe_nome?: string | null;
  curso_nome?: string | null;
  turma_nome?: string | null;
  logo_url?: string | null;
  numero?: string | null;
  public_id?: string | null;
  emitido_em?: string | null;
  banco?: string | null;
  titular_conta?: string | null;
  iban?: string | null;
  kwik_chave?: string | null;
  referenciasDetalhadas?: string[];
  itensDetalhados?: Array<{ referencia: string; valor: number }>;
};

type PagamentoConcluido = {
  pagamento_id: string;
  referencia: string;
  valor: number;
};

type PagamentoAlunoApiItem = {
  id: string;
  status: string | null;
  valor_pago: number | null;
  referencia: string | null;
  created_at: string | null;
};

export interface ModalPagamentoRapidoProps {
  escolaId?:    string | null;
  anoLetivoId?: string | null;
  aluno: {
    id:    string;
    nome:  string;
    turma?: string;
    bi?:    string;
  };
  mensalidade: MensalidadeOption | null;
  mensalidades?: MensalidadeOption[];
  initialSelectedIds?: string[];
  open:       boolean;
  onClose:    () => void;
  onSuccess?: () => void;
  posViradaContext?: {
    anoLetivoId: string;
    matriculaOrigemId: string;
  };
}

// ─── Constantes ───────────────────────────────────────────────────────────────

const MESES = ["Jan","Fev","Mar","Abr","Mai","Jun",
               "Jul","Ago","Set","Out","Nov","Dez"] as const;

const METODOS_CONFIG = [
  { id: "cash"     as const, label: "Cash",       helper: "Balcão",       icon: Banknote   },
  { id: "tpa"      as const, label: "TPA",        helper: "Cartão",       icon: CreditCard },
  { id: "transfer" as const, label: "Transferência", helper: "Comprovativo", icon: Wallet  },
  { id: "mcx"      as const, label: "Multicaixa", helper: "MCX",          icon: Smartphone },
  { id: "kiwk"     as const, label: "KIWK",       helper: "Instantâneo",  icon: Smartphone },
] as const;

const DETALHES_VAZIOS: MetodoDetalhes = {
  referencia: "", evidencia_url: "", gateway_ref: "", partial_reason: "", promise_date: "",
};

// ─── Formatters ───────────────────────────────────────────────────────────────

const moneyAOA = new Intl.NumberFormat("pt-AO", {
  style: "currency", currency: "AOA", minimumFractionDigits: 2,
});

function safeNumber(input: string): number {
  const n = Number(input.replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

function mesAnoLabel(mes?: number | null, ano?: number | null): string {
  if (!mes || mes < 1 || mes > 12 || !ano) return "Mensalidade";
  return `${MESES[mes - 1]}/${ano}`;
}

function sortMensalidades(items: MensalidadeOption[]) {
  return [...items].sort((a, b) => {
    if (a.ano !== b.ano) return a.ano - b.ano;
    return a.mes - b.mes;
  });
}

function getUnlockedMensalidadeIds(items: MensalidadeOption[], selectedIds: string[]) {
  const unlocked = new Set<string>();
  const selected = new Set(selectedIds);
  const ordered = sortMensalidades(items);

  for (let i = 0; i < ordered.length; i += 1) {
    const item = ordered[i];
    if (i === 0) {
      unlocked.add(item.id);
      continue;
    }

    const allPreviousSelected = ordered.slice(0, i).every((prev) => selected.has(prev.id));
    if (allPreviousSelected) unlocked.add(item.id);
  }

  return unlocked;
}

function getFirstMissingPriorMensalidade(items: MensalidadeOption[], targetId: string, selectedIds: string[]) {
  const selected = new Set(selectedIds);
  const ordered = sortMensalidades(items);
  const targetIndex = ordered.findIndex((item) => item.id === targetId);
  if (targetIndex <= 0) return null;
  return ordered.slice(0, targetIndex).find((item) => !selected.has(item.id)) ?? null;
}

function statusConfig(status?: string | null) {
  const s = (status ?? "").toLowerCase();
  if (s === "pago")
    return { label: "Pago",      cls: "bg-klasse-green/10 text-klasse-green dark:text-klasse-green-300 border-klasse-green/20" };
  if (s === "pago_parcial")
    return { label: "Parcial",   cls: "bg-klasse-gold/10 text-klasse-gold-700 dark:text-klasse-gold-300 border-klasse-gold/20" };
  if (s === "pendente")
    return { label: "Pendente",  cls: "bg-klasse-gold/10 text-klasse-gold-700 dark:text-klasse-gold-300 border-klasse-gold/20" };
  if (s === "em_atraso" || s === "atraso")
    return { label: "Em atraso", cls: "bg-rose-50 text-rose-700 border-rose-200" };
  return { label: status ?? "—", cls: "bg-muted text-muted-foreground border-border" };
}

function summarizeReferencias(referencias: string[]) {
  const limpas = referencias.filter((item) => item && item.trim().length > 0);
  if (limpas.length <= 1) return limpas[0] ?? "Mensalidade";
  return `${limpas.length} mensalidades liquidadas`;
}

function MensalidadesSelector({
  mensalidades,
  selectedIds,
  onToggle,
  unlockedIds,
  disabled,
}: {
  mensalidades: MensalidadeOption[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  unlockedIds: Set<string>;
  disabled?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-border bg-muted p-4 space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
          Mensalidades
        </p>
        <span className="text-[11px] font-semibold text-muted-foreground">
          {selectedIds.length} selecionada(s)
        </span>
      </div>
      <p className="text-[11px] text-muted-foreground">
        O pagamento segue a ordem da competência mais antiga para a mais recente.
      </p>

      <div className="space-y-2">
        {mensalidades.map((item) => {
          const checked = selectedIds.includes(item.id);
          const blocked = !checked && !unlockedIds.has(item.id);
          const { cls, label } = statusConfig(item.status);
          const vencimentoLabel = item.vencimento
            ? new Date(item.vencimento).toLocaleDateString("pt-PT")
            : null;

          return (
            <label
              key={item.id}
              className={[
                "flex items-start gap-3 rounded-2xl border px-3 py-3 transition-all",
                checked ? "border-klasse-gold bg-card ring-2 ring-klasse-gold/10" : "border-border bg-card",
                disabled || blocked ? "opacity-60 cursor-not-allowed" : "cursor-pointer hover:border-border",
              ].join(" ")}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => onToggle(item.id)}
                disabled={disabled || blocked}
                className="mt-1 h-4 w-4 rounded border-border text-klasse-gold-700 dark:text-klasse-gold-300 focus:ring-klasse-gold"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-foreground">{mesAnoLabel(item.mes, item.ano)}</p>
                    {vencimentoLabel ? (
                      <p className="text-[11px] text-muted-foreground">Venc. {vencimentoLabel}</p>
                    ) : null}
                  </div>
                  <p className="text-sm font-black text-foreground">{moneyAOA.format(item.valor)}</p>
                </div>
                <div className="mt-2">
                  <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${cls}`}>
                    {label}
                  </span>
                  {blocked ? (
                    <span className="ml-2 inline-flex items-center rounded-full border border-border px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
                      Regularize a anterior
                    </span>
                  ) : null}
                </div>
              </div>
            </label>
          );
        })}
      </div>
    </div>
  );
}

// ─── Sub-componentes ──────────────────────────────────────────────────────────

function MetodoGrid({
  value,
  onChange,
  disabled,
}: {
  value:    MetodoPagamento;
  onChange: (v: MetodoPagamento) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {METODOS_CONFIG.map(({ id, label, helper, icon: Icon }) => {
        const active = value === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onChange(id)}
            disabled={disabled}
            className={[
              "flex items-center gap-3 rounded-xl border px-3 py-3 text-left transition-all",
              "disabled:opacity-50 disabled:cursor-not-allowed",
              active
                ? "border-klasse-gold ring-4 ring-klasse-gold/10 bg-card"
                : "border-border bg-card hover:bg-muted",
            ].join(" ")}
          >
            <div className={[
              "h-9 w-9 rounded-xl border flex items-center justify-center flex-shrink-0",
              active
                ? "border-klasse-gold/30 bg-klasse-gold/10"
                : "border-border bg-muted",
            ].join(" ")}>
              <Icon className={`h-4 w-4 ${active ? "text-klasse-gold-700 dark:text-klasse-gold-300" : "text-muted-foreground"}`} />
            </div>
            <div>
              <p className="text-sm font-bold text-foreground">{label}</p>
              <p className="text-[11px] text-muted-foreground">{helper}</p>
            </div>
          </button>
        );
      })}
    </div>
  );
}

function DetalhesMetodo({
  metodo,
  detalhes,
  onChange,
  disabled,
}: {
  metodo:   MetodoPagamento;
  detalhes: MetodoDetalhes;
  onChange: (d: Partial<MetodoDetalhes>) => void;
  disabled?: boolean;
}) {
  if (metodo === "cash") return null;

  const inputCls = [
    "w-full rounded-xl border border-border px-3 py-2.5 text-sm font-semibold",
    "text-foreground outline-none transition-all",
    "focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20",
    disabled ? "opacity-50 cursor-not-allowed" : "",
  ].join(" ");

  return (
    <div className="rounded-2xl border border-border bg-muted p-4 space-y-3">
      {/* Referência — obrigatória para TPA, opcional para outros */}
      {(metodo === "tpa" || metodo === "mcx" || metodo === "kiwk") && (
        <div>
          <label className="block text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1.5">
            Referência {metodo === "tpa" ? <span className="text-rose-500">*</span> : "(opcional)"}
          </label>
          <input
            value={detalhes.referencia}
            onChange={e => onChange({ referencia: e.target.value })}
            disabled={disabled}
            placeholder={metodo === "tpa" ? "TPA-2026-000882" : "Opcional"}
            className={inputCls}
          />
        </div>
      )}

      {/* Gateway ref — MCX e KIWK */}
      {(metodo === "mcx" || metodo === "kiwk") && (
        <div>
          <label className="block text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1.5">
            Ref. gateway (opcional)
          </label>
          <input
            value={detalhes.gateway_ref}
            onChange={e => onChange({ gateway_ref: e.target.value })}
            disabled={disabled}
            placeholder={metodo === "kiwk" ? "KIWK-ref" : "Gateway ref"}
            className={inputCls}
          />
        </div>
      )}

      {/* Comprovativo — transferência */}
      {metodo === "transfer" && (
        <div>
          <label className="block text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1.5">
            URL do comprovativo <span className="text-rose-500">*</span>
          </label>
          <input
            value={detalhes.evidencia_url}
            onChange={e => onChange({ evidencia_url: e.target.value })}
            disabled={disabled}
            placeholder="https://..."
            className={inputCls}
          />
        </div>
      )}
    </div>
  );
}

function ValorInput({
  valor,
  onChange,
  sugestoes,
  disabled,
}: {
  valor:     string;
  onChange:  (v: string) => void;
  sugestoes: number[];
  disabled?: boolean;
}) {
  return (
    <div className="space-y-2">
      <label className="block text-sm font-bold text-foreground">
        Valor recebido
      </label>
      <div className="relative">
        <input
          type="text"
          inputMode="decimal"
          value={valor}
          onChange={e => onChange(e.target.value)}
          placeholder="0,00"
          disabled={disabled}
          aria-label="Valor recebido em AOA"
          className={[
            "w-full rounded-2xl border border-border bg-card",
            "px-4 py-3 pr-16 text-xl font-black text-foreground outline-none transition-all",
            "focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20",
            disabled ? "opacity-50 cursor-not-allowed" : "",
          ].join(" ")}
        />
        <span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm font-bold text-muted-foreground">
          AOA
        </span>
      </div>

      {sugestoes.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-1">
          {sugestoes.map(v => (
            <button
              key={v}
              type="button"
              onClick={() => onChange(String(v))}
              disabled={disabled}
              className="rounded-full border border-border bg-card px-3 py-1.5
                text-xs font-semibold text-muted-foreground hover:bg-muted hover:border-border
                transition-colors disabled:opacity-50"
            >
              {moneyAOA.format(v)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function TrocoCard({ troco, valido }: { troco: number; valido: boolean }) {
  return (
    <div className={[
      "flex items-center justify-between rounded-2xl border p-4",
      valido ? "border-border bg-card" : "border-rose-200 bg-rose-50",
    ].join(" ")}>
      <div className="flex items-center gap-3">
        <div className="h-9 w-9 rounded-xl bg-muted border border-border
          flex items-center justify-center">
          <Calculator className="h-4 w-4 text-muted-foreground" />
        </div>
        <div>
          <p className="text-sm font-bold text-foreground">Troco</p>
          <p className="text-[11px] text-muted-foreground">A devolver no balcão</p>
        </div>
      </div>
      <div className="text-right">
        <p className="text-[10px] text-muted-foreground mb-0.5">Valor</p>
        <p className={`text-xl font-black ${valido ? "text-foreground" : "text-rose-600"}`}>
          {moneyAOA.format(troco)}
        </p>
      </div>
    </div>
  );
}

function ResumoCard({
  valorDevido,
  valorPago,
  troco,
  trocoValido,
}: {
  valorDevido: number;
  valorPago:   number;
  troco:       number;
  trocoValido: boolean;
}) {
  const isPartial = valorPago > 0 && valorPago < valorDevido;
  const saldoRestante = valorDevido - valorPago;

  return (
    <div className="rounded-2xl border border-border bg-muted p-4 space-y-3">
      <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
        Resumo
      </p>
      <div className="space-y-2 text-sm">
        {[
          { label: "Valor da mensalidade", value: moneyAOA.format(valorDevido) },
          { label: "Valor recebido",        value: moneyAOA.format(valorPago) },
        ].map(({ label, value }) => (
          <div key={label} className="flex items-center justify-between">
            <span className="text-muted-foreground">{label}</span>
            <span className="font-semibold text-foreground">{value}</span>
          </div>
        ))}
        {isPartial ? (
          <div className="border-t border-border pt-2 flex items-center justify-between">
            <span className="font-bold text-amber-600">Saldo restante</span>
            <span className="font-black text-amber-600">{moneyAOA.format(saldoRestante)}</span>
          </div>
        ) : (
          <div className="border-t border-border pt-2 flex items-center justify-between">
            <span className="font-bold text-foreground">Troco</span>
            <span className="font-black text-foreground">{moneyAOA.format(troco)}</span>
          </div>
        )}
      </div>

      {!trocoValido && !isPartial && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2
          text-xs text-rose-700 font-medium">
          O valor recebido deve ser igual ou superior ao valor da mensalidade.
        </div>
      )}

      {isPartial && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2
          text-xs text-amber-800 font-medium">
          Pagamento parcial detectado. Justificativa e promessa são obrigatórias.
        </div>
      )}
    </div>
  );
}

function EstadoConcluido({ 
  aluno, 
  valor, 
  mesAno, 
  escolaId, 
  pagamentos,
  loadingPagamentos,
  revertingId,
  reversedIds,
  onReverter,
  onClose 
}: { 
  aluno: ModalPagamentoRapidoProps["aluno"]; 
  valor: number; 
  mesAno: string; 
  escolaId: string | null;
  pagamentos: PagamentoConcluido[];
  loadingPagamentos: boolean;
  revertingId: string | null;
  reversedIds: Set<string>;
  onReverter: (pagamento: PagamentoConcluido) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { escolaSlug } = useEscolaId();
  const escolaParam = escolaSlug || escolaId;
  const modais = useFinanceiroModais();
  const irPara = (ecra: "historico" | "cobrancas", path: string) => {
    if (!modais) { router.push(buildContextualPortalHref(escolaParam, path, pathname)); return; }
    // No painel, o ecrã seguinte abre por cima dele, depois de este modal sair.
    onClose();
    window.setTimeout(() => modais.abrir(ecra), 0);
  };
  return (
    <div className="py-2 space-y-6">
      <ConfirmacaoContextual
        acaoId="pagamento.registado"
        contexto={{
          valor: moneyAOA.format(valor),
          nome: aluno.nome,
          mes: mesAno,
        }}
        onClose={() => {}}
      />

      <FluxoPosAccao
        acaoId="pagamento.registado"
        contexto={{
          valor: moneyAOA.format(valor),
          nome: aluno.nome,
          mes: mesAno,
        }}
        onEscolher={(passo: Passo) => {
          if (passo.id === "emitir_recibo" && escolaParam) {
            irPara("historico", "/financeiro/pagamentos");
          } else if (passo.id === "ver_atrasos" && escolaParam) {
            irPara("cobrancas", "/financeiro/cobrancas");
          } else if (passo.id === "novo_pagamento") {
            onClose();
          }
        }}
        onDismiss={onClose}
      />

      {pagamentos.length > 0 || loadingPagamentos ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4">
          <div className="mb-3">
            <p className="text-[10px] font-bold uppercase tracking-widest text-rose-700">
              Pagamentos pagos do aluno
            </p>
            <p className="mt-1 text-xs text-rose-700">
              Cada pagamento realizado pode ser revertido com motivo obrigatório.
            </p>
          </div>
          <div className="space-y-2">
            {loadingPagamentos ? (
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-card px-3 py-2 text-xs font-semibold text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Carregando pagamentos pagos...
              </div>
            ) : null}
            {pagamentos.map((pagamento) => {
              const reversed = reversedIds.has(pagamento.pagamento_id);
              return (
                <div
                  key={pagamento.pagamento_id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-card px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-foreground">{pagamento.referencia}</p>
                    <p className="text-[11px] font-semibold text-muted-foreground">
                      {moneyAOA.format(pagamento.valor)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onReverter(pagamento)}
                    disabled={reversed || revertingId === pagamento.pagamento_id}
                    className="inline-flex items-center gap-2 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {revertingId === pagamento.pagamento_id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="h-3.5 w-3.5" />
                    )}
                    {reversed ? "Revertido" : "Reverter"}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ─── Hook: lógica de submissão ────────────────────────────────────────────────

function usePagamentoSubmit({
  escolaId,
  anoLetivoId,
  aluno,
  mensalidadesSelecionadas,
  metodo,
  detalhes,
  valorPagoNum,
  trocoValido,
  onConcluido,
  onRecibos,
  onReceiptStatus,
  onPagamentosConcluidos,
  safeClose,
  onSuccess,
  posViradaContext,
  setReclassificacaoBlockOpen,
}: {
  escolaId?: string | null;
  anoLetivoId?: string | null;
  aluno:          ModalPagamentoRapidoProps["aluno"];
  mensalidadesSelecionadas: MensalidadeOption[];
  metodo:         MetodoPagamento;
  detalhes:       MetodoDetalhes;
  valorPagoNum:   number;
  trocoValido:    boolean;
  onConcluido:    () => void;
  onRecibos:      (r: ReciboBatchItem[]) => void;
  onReceiptStatus: (value: { url: string | null; pagamentoId: string | null; pending: boolean }) => void;
  onPagamentosConcluidos: (p: PagamentoConcluido[]) => void;
  safeClose:      () => void;
  onSuccess?:     () => void;
  posViradaContext?: ModalPagamentoRapidoProps["posViradaContext"];
  setReclassificacaoBlockOpen: (open: boolean) => void;
}) {
  const [processando, setProcessando] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  // Network uncertainty reuses the same key; changing checkout data creates a new attempt.
  const pendingCheckout = useRef<{ fingerprint: string; key: string } | null>(null);
  const { error } = useToast();

  useEffect(() => () => abortRef.current?.abort(), []);

  const submit = useCallback(async () => {
    if (mensalidadesSelecionadas.length === 0 || !trocoValido || processando) return;

    if (metodo === "tpa" && !detalhes.referencia.trim()) {
      error("Referência obrigatória para TPA."); return;
    }
    if (metodo === "transfer" && !detalhes.evidencia_url.trim()) {
      error("Comprovativo obrigatório para Transferência."); return;
    }

    // Reserve the print tab while still in the user's click event.
    const receiptWindow = reserveReceiptWindow();
    let paymentCommitted = false;
    setProcessando(true);
    abortRef.current?.abort();
    abortRef.current = new AbortController();

    try {
      // O dinheiro a mais é troco: regista-se só o que se deve.
      const itens = mensalidadesSelecionadas.map((mensalidade) => ({
        id: mensalidade.id,
        tipo: "mensalidade" as const,
        nome: `Mensalidade ${mesAnoLabel(mensalidade.mes, mensalidade.ano)}`,
        preco: mensalidadesSelecionadas.length === 1 ? Math.min(valorPagoNum || mensalidade.valor, mensalidade.valor) : mensalidade.valor,
        origem_matricula_id: posViradaContext?.matriculaOrigemId ?? null,
      }));
      const fingerprint = JSON.stringify({
        escolaId, anoLetivoId, alunoId: aluno.id, metodo, detalhes, valorPagoNum,
        itens, origem: posViradaContext ?? null,
      });
      if (!pendingCheckout.current || pendingCheckout.current.fingerprint !== fingerprint) {
        pendingCheckout.current = { fingerprint, key: crypto.randomUUID() };
      }
      const res = await fetch("/api/secretaria/pagamentos/processar" + (escolaId ? "?" + new URLSearchParams({ escola_id: escolaId }) : ""), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": pendingCheckout.current.key,
        },
        signal: abortRef.current.signal,
        body: JSON.stringify({
          aluno_id: aluno.id,
          matricula_id: posViradaContext?.matriculaOrigemId ?? null,
          ano_letivo_id: posViradaContext?.anoLetivoId ?? (anoLetivoId || null),
          origem: posViradaContext ? "pos_virada" : "pagamento_rapido",
          metodo_pagamento: metodo,
          detalhes: {
            referencia: detalhes.referencia || null,
            evidencia_url: detalhes.evidencia_url || null,
            gateway_ref: detalhes.gateway_ref || null,
          },
          itens,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || "Não foi possível processar o lote de pagamentos.");
      }

      const pagamentos = Array.isArray(json.pagamentos) ? json.pagamentos : [];
      const terminalPaymentId = typeof json.data?.id === "string"
        ? json.data.id
        : (typeof pagamentos[pagamentos.length - 1]?.id === "string"
            ? pagamentos[pagamentos.length - 1].id
            : null);
      // Single-item checkout delegates to the canonical endpoint, which
      // returns data.id and no pagamentos[] array. Never synthesize a
      // doc-id/monthly-id string as an actual payment reference.
      const pagamentosConcluidos: PagamentoConcluido[] = mensalidadesSelecionadas.flatMap((mensalidade, index) => {
        const id = typeof pagamentos[index]?.id === "string"
          ? pagamentos[index].id
          : (mensalidadesSelecionadas.length === 1 ? terminalPaymentId : null);
        return id ? [{
          pagamento_id: id,
          referencia: mesAnoLabel(mensalidade.mes, mensalidade.ano),
          valor: Number(itens[index]?.preco ?? mensalidade.valor),
        }] : [];
      });
      const referenciasDetalhadas = mensalidadesSelecionadas.map((item) => mesAnoLabel(item.mes, item.ano));
      const recibosGerados: ReciboBatchItem[] = json.recibo?.print_url
        ? [{
            id: json.recibo.doc_id ?? `batch:${mensalidadesSelecionadas.map((item) => item.id).join(",")}`,
            url_validacao: null,
            valor: itens.reduce((sum, item) => sum + item.preco, 0),
            referencia: summarizeReferencias(referenciasDetalhadas),
            referenciasDetalhadas,
            itensDetalhados: mensalidadesSelecionadas.map((item, index) => ({
              referencia: mesAnoLabel(item.mes, item.ano),
              valor: Number(itens[index]?.preco ?? item.valor),
            })),
          }]
        : [];

      const immediateUrl = typeof json.recibo?.print_url === "string"
        && json.recibo.print_url.startsWith("/secretaria/documentos/")
        ? json.recibo.print_url : null;
      // The DB-authoritative terminal payment identifies the consolidated
      // receipt, even when the terminal item is a service (no mensalidade_id).
      // Never use the last selected mensalidade as a receipt locator.
      paymentCommitted = true;
      pendingCheckout.current = null;

      // Transfer the reserved window to a durable, authenticated GET-only page
      // BEFORE lifecycle callbacks can close/unmount this modal. Receipt
      // processing and manual retries continue even if the Balcão disappears.
      if (immediateUrl) {
        showIssuedReceipt(receiptWindow, immediateUrl);
      } else if (terminalPaymentId) {
        showIssuedReceipt(
          receiptWindow,
          "/secretaria/recibos/acompanhar?pagamento_id=" + encodeURIComponent(terminalPaymentId)
            + (escolaId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(escolaId)
                ? "&escola_id=" + encodeURIComponent(escolaId) : ""),
        );
      } else {
        showReceiptPending(receiptWindow);
        console.warn("[BALCAO-RECEIPT-HANDOFF][MISSING_PAYMENT_ID]");
      }

      onReceiptStatus({ url: immediateUrl, pagamentoId: terminalPaymentId, pending: !immediateUrl });
      onRecibos(recibosGerados);
      onPagamentosConcluidos(pagamentosConcluidos);
      // Success means settlement, NOT proof of an issued receipt. The
      // follow-up tab/history handles receipt readiness independently.
      onConcluido();
      if (onSuccess) onSuccess();

    } catch (err: any) {
      // A confirmed settlement must NEVER turn into a "payment failed"
      // message because a UI callback or receipt handoff threw afterwards.
      if (paymentCommitted) {
        console.warn("[BALCAO-POST-COMMIT-UI][FAILED]");
        error("Pagamento confirmado. Consulte o recibo no histórico financeiro do aluno.");
        return;
      }
      receiptWindow?.close();
      if (err?.name === "AbortError") return;
      error(err instanceof Error ? err.message : "Não foi possível processar o pagamento.");
    } finally {
      setProcessando(false);
    }
  }, [
    mensalidadesSelecionadas, trocoValido, processando, metodo, detalhes,
    valorPagoNum, aluno.id,
    onConcluido, onRecibos, onReceiptStatus, onSuccess, error,
    onPagamentosConcluidos,
    posViradaContext, escolaId, anoLetivoId,
  ]);

  return { processando, submit };
}

// ═════════════════════════════════════════════════════════════════════════════
// Componente principal
// ═════════════════════════════════════════════════════════════════════════════

export function ModalPagamentoRapido({
  escolaId,
  anoLetivoId,
  aluno,
  mensalidade,
  mensalidades,
  initialSelectedIds,
  open,
  onClose,
  onSuccess,
  posViradaContext,
}: ModalPagamentoRapidoProps) {
  // ── Estado do formulário ─────────────────────────────────────────────────
  const [metodo,   setMetodo]   = useState<MetodoPagamento>("cash");
  const [detalhes, setDetalhes] = useState<MetodoDetalhes>(DETALHES_VAZIOS);
  const [valor,    setValor]    = useState("");
  const [concluido, setConcluido] = useState(false);
  const [recibos,   setRecibos]   = useState<ReciboBatchItem[]>([]);
  const [receiptHandoff, setReceiptHandoff] = useState<{
    url: string | null; pagamentoId: string | null; pending: boolean;
  } | null>(null);
  const [pagamentosConcluidos, setPagamentosConcluidos] = useState<PagamentoConcluido[]>([]);
  const [pagamentosPagosAluno, setPagamentosPagosAluno] = useState<PagamentoConcluido[]>([]);
  const [loadingPagamentosPagos, setLoadingPagamentosPagos] = useState(false);
  const [reversedPagamentoIds, setReversedPagamentoIds] = useState<Set<string>>(new Set());
  const [revertingPagamentoId, setRevertingPagamentoId] = useState<string | null>(null);
  const [reclassificacaoBlockOpen, setReclassificacaoBlockOpen] = useState(false);
  const [escolaNome, setEscolaNome] = useState<string | null>(null);
  const [escolaLogoUrl, setEscolaLogoUrl] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);
  const confirm = useConfirm();
  const { toast } = useToast();
  const toastSuccess = useCallback((title: string, message?: string) => {
    toast({ variant: "success", title, message });
  }, [toast]);
  const toastError = useCallback((title: string, message?: string) => {
    toast({ variant: "error", title, message, duration: 6000 });
  }, [toast]);
  const availableMensalidades = useMemo(() => {
    if (mensalidades?.length) return sortMensalidades(mensalidades);
    return mensalidade ? [mensalidade] : [];
  }, [mensalidade, mensalidades]);
  const isBatchMode = availableMensalidades.length > 1;
  const unlockedMensalidadeIds = useMemo(
    () => getUnlockedMensalidadeIds(availableMensalidades, selectedIds),
    [availableMensalidades, selectedIds]
  );
  const mensalidadesSelecionadas = useMemo(
    () => availableMensalidades.filter((item) => selectedIds.includes(item.id)),
    [availableMensalidades, selectedIds]
  );
  const mensalidadePrincipal = mensalidadesSelecionadas[0] ?? availableMensalidades[0] ?? null;

  // ── Derivados ────────────────────────────────────────────────────────────
  const valorNum   = useMemo(() => safeNumber(valor), [valor]);
  const valorDevido = useMemo(
    () => mensalidadesSelecionadas.reduce((sum, item) => sum + item.valor, 0),
    [mensalidadesSelecionadas]
  );
  const troco      = valorNum - valorDevido;
  const trocoValido = isBatchMode
    ? mensalidadesSelecionadas.length > 0
    : Number.isFinite(troco) && troco >= 0;
  const isPartial = !isBatchMode && valorNum > 0 && valorNum < valorDevido;
  const mesAno     = useMemo(
    () => {
      if (mensalidadesSelecionadas.length > 1) return `${mensalidadesSelecionadas.length} mensalidades`;
      return mesAnoLabel(mensalidadePrincipal?.mes, mensalidadePrincipal?.ano);
    },
    [mensalidadePrincipal?.mes, mensalidadePrincipal?.ano, mensalidadesSelecionadas.length]
  );

  const sugestoes = useMemo(() => {
    if (isBatchMode || metodo !== "cash" || valorDevido <= 0) return [];
    return Array.from(new Set([
      valorDevido,
      Math.ceil(valorDevido / 100) * 100,
      Math.ceil(valorDevido / 500) * 500,
    ])).sort((a, b) => a - b);
  }, [isBatchMode, metodo, valorDevido]);

  const canConfirm = mensalidadesSelecionadas.length > 0 && (trocoValido || (isPartial && !!detalhes.partial_reason?.trim() && !!detalhes.promise_date));

  const safeClose = useCallback(() => { onClose(); }, [onClose]);
  const loadPagamentosPagosAluno = useCallback(async () => {
    if (!aluno.id) return;
    setLoadingPagamentosPagos(true);
    try {
      const params = new URLSearchParams({
        aluno_id: aluno.id,
        status: "realizados",
        days: "all",
      });
      const response = await fetch(`/api/financeiro/pagamentos?${params.toString()}`, {
        cache: "no-store",
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json?.ok) {
        throw new Error(json?.error || "Falha ao carregar pagamentos pagos.");
      }

      const items = Array.isArray(json.items) ? json.items as PagamentoAlunoApiItem[] : [];
      setPagamentosPagosAluno(
        items.map((item) => ({
          pagamento_id: item.id,
          referencia: item.referencia || (item.created_at ? new Date(item.created_at).toLocaleDateString("pt-PT") : "Pagamento"),
          valor: Number(item.valor_pago || 0),
        }))
      );
    } catch (err) {
      toastError("Erro", err instanceof Error ? err.message : "Não foi possível carregar pagamentos pagos.");
      setPagamentosPagosAluno([]);
    } finally {
      setLoadingPagamentosPagos(false);
    }
  }, [aluno.id, toastError]);

  const pagamentosReversiveis = useMemo(() => {
    const map = new Map<string, PagamentoConcluido>();
    for (const pagamento of pagamentosConcluidos) map.set(pagamento.pagamento_id, pagamento);
    for (const pagamento of pagamentosPagosAluno) map.set(pagamento.pagamento_id, pagamento);
    return Array.from(map.values());
  }, [pagamentosConcluidos, pagamentosPagosAluno]);

  const handleReverterPagamento = useCallback(async (pagamento: PagamentoConcluido) => {
    const motivo = await confirm({
      title: "Reverter pagamento",
      message: "Informe o motivo da reversão. A mensalidade será recalculada e a operação ficará auditada.",
      confirmLabel: "Reverter",
      variant: "danger",
      inputType: "text",
      placeholder: "Ex: pagamento registado por engano",
    });

    if (motivo === null) return;
    if (motivo.trim().length < 5) {
      toastError("Motivo obrigatório", "Informe um motivo com pelo menos 5 caracteres.");
      return;
    }

    setRevertingPagamentoId(pagamento.pagamento_id);
    try {
      const response = await fetch(`/api/financeiro/pagamentos/${pagamento.pagamento_id}/reverter`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `secretaria-reverter-pagamento-${pagamento.pagamento_id}-${crypto.randomUUID()}`,
        },
        body: JSON.stringify({ motivo: motivo.trim() }),
        cache: "no-store",
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json?.ok) {
        throw new Error(json?.error || "Não foi possível reverter o pagamento.");
      }

      setReversedPagamentoIds((prev) => new Set([...prev, pagamento.pagamento_id]));
      toastSuccess("Pagamento revertido", "A mensalidade foi recalculada e a reversão ficou auditada.");
      await loadPagamentosPagosAluno();
      onSuccess?.();
    } catch (err) {
      toastError("Erro", err instanceof Error ? err.message : "Não foi possível reverter o pagamento.");
    } finally {
      setRevertingPagamentoId(null);
    }
  }, [confirm, loadPagamentosPagosAluno, onSuccess, toastError, toastSuccess]);

  const toggleMensalidade = useCallback((id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((currentId) => currentId !== id);

      const unlocked = getUnlockedMensalidadeIds(availableMensalidades, prev);
      if (!unlocked.has(id)) return prev;

      return [...prev, id];
    });
  }, [availableMensalidades]);

  // ── Reset ao abrir ───────────────────────────────────────────────────────
  // Só ao abrir: a lista por trás actualiza-se depois de pagar e não pode repor o formulário.
  const iniciado = useRef(false);
  useEffect(() => {
    if (!open) { iniciado.current = false; return; }
    if (iniciado.current) return;
    iniciado.current = availableMensalidades.length > 0;
    setConcluido(false);
    setMetodo("cash");
    setDetalhes(DETALHES_VAZIOS);
    const fallbackSelectedIds = initialSelectedIds?.length
      ? initialSelectedIds.filter((id) => availableMensalidades.some((item) => item.id === id))
      : availableMensalidades[0]?.id
        ? [availableMensalidades[0].id]
        : [];
    const orderedSelectedIds: string[] = [];
    for (const item of availableMensalidades) {
      if (!fallbackSelectedIds.includes(item.id)) break;
      orderedSelectedIds.push(item.id);
    }
    setSelectedIds(orderedSelectedIds);
    const initialTotal = orderedSelectedIds.reduce((sum, id) => {
      const item = availableMensalidades.find((mens) => mens.id === id);
      return sum + Number(item?.valor ?? 0);
    }, 0);
    setValor(initialTotal > 0 ? String(initialTotal) : "");
    setRecibos([]);
    setReceiptHandoff(null);
    setPagamentosConcluidos([]);
    setPagamentosPagosAluno([]);
    setReversedPagamentoIds(new Set());
    setRevertingPagamentoId(null);
    setTimeout(() => confirmBtnRef.current?.focus(), 50);
  }, [open, initialSelectedIds, availableMensalidades]);

  useEffect(() => {
    if (!open) return;
    loadPagamentosPagosAluno();
  }, [loadPagamentosPagosAluno, open]);

  useEffect(() => {
    if (!concluido) return;
    loadPagamentosPagosAluno();
  }, [concluido, loadPagamentosPagosAluno]);

  // ── Reset detalhes ao mudar método ──────────────────────────────────────
  useEffect(() => { setDetalhes(DETALHES_VAZIOS); }, [metodo]);

  useEffect(() => {
    if (!isBatchMode) return;
    setValor(valorDevido > 0 ? String(valorDevido) : "");
  }, [isBatchMode, valorDevido]);

  // ── Buscar nome da escola ────────────────────────────────────────────────
  useEffect(() => {
    if (!open || !escolaId) return;
    fetch(`/api/escolas/${escolaId}/nome`, { cache: "no-store" })
      .then(r => r.json())
      .then(j => {
        if (j?.ok && j?.nome) setEscolaNome(j.nome);
        if (j?.ok) setEscolaLogoUrl(j.logo_url ?? null);
      })
      .catch(() => {});
  }, [escolaId, open]);

  // The canonical receipt page owns window.print(). Never open a second
  // print dialog for the payment modal rather than the issued document.

  // ── Submissão ────────────────────────────────────────────────────────────
  const { processando, submit } = usePagamentoSubmit({
    escolaId, anoLetivoId, aluno, mensalidadesSelecionadas, metodo, detalhes, valorPagoNum: valorNum,
    trocoValido,
    onConcluido: () => setConcluido(true),
    onRecibos:   (payload) => setRecibos(payload),
    onReceiptStatus: setReceiptHandoff,
    onPagamentosConcluidos: (payload) => setPagamentosConcluidos(payload),
    safeClose, onSuccess,
    posViradaContext,
    setReclassificacaoBlockOpen,
  });

  // ── Teclado ──────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !concluido && !processando) { safeClose(); return; }
      if (e.key === "Enter") {
        const t = e.target as HTMLElement;
        const typing = t?.tagName === "INPUT" || t?.tagName === "TEXTAREA";
        if (!typing) { e.preventDefault(); submit(); }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, concluido, processando, safeClose, submit]);

  if (!open) return null;

  const { label: statusLabel, cls: statusCls } = statusConfig(mensalidadePrincipal?.status);
  const vencimentoLabel = mensalidadePrincipal?.vencimento
    ? new Date(mensalidadePrincipal.vencimento).toLocaleDateString("pt-PT")
    : null;

  return (
    <>
      {/* Overlay + modal */}
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
        <div className="w-full max-w-md rounded-2xl bg-card shadow-2xl
          ring-1 ring-ring overflow-hidden">

          {/* ── Header ──────────────────────────────────────────────────── */}
          <div className="relative border-b border-border px-6 py-4">
            {/* Faixa dourada topo */}
            <div className="pointer-events-none absolute inset-x-0 top-0 h-0.5
              bg-gradient-to-r from-transparent via-klasse-gold/60 to-transparent" />

            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                {/* Ícone */}
                <div className="h-11 w-11 rounded-2xl bg-muted border border-border
                  flex items-center justify-center flex-shrink-0">
                  {concluido
                    ? <CheckCircle className="h-6 w-6 text-klasse-green dark:text-klasse-green-300" />
                    : <CreditCard  className="h-6 w-6 text-muted-foreground" />
                  }
                </div>

                {/* Título + aluno */}
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base font-black text-foreground">
                      {concluido ? "Pagamento concluído" : "Pagamento rápido"}
                    </h2>
                    {mensalidadePrincipal && !concluido && (
                      <span className={`inline-flex items-center rounded-full border
                        px-2 py-0.5 text-[10px] font-bold ${statusCls}`}>
                        {statusLabel}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-sm text-muted-foreground truncate">{aluno.nome}</p>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {aluno.turma && (
                      <span className="inline-flex rounded-full border border-border
                        px-2 py-0.5 text-[10px] text-muted-foreground">{aluno.turma}</span>
                    )}
                    {aluno.bi && (
                      <span className="inline-flex rounded-full border border-border
                        px-2 py-0.5 text-[10px] text-muted-foreground">BI: {aluno.bi}</span>
                    )}
                  </div>
                </div>
              </div>

              {!concluido && !processando && (
                <button
                  type="button"
                  onClick={safeClose}
                  aria-label="Fechar"
                  className="flex-shrink-0 rounded-xl p-2 transition hover:bg-muted
                    focus:outline-none focus:ring-4 focus:ring-klasse-gold/20"
                >
                  <X className="h-5 w-5 text-muted-foreground" />
                </button>
              )}
            </div>
          </div>

          {/* ── Body ────────────────────────────────────────────────────── */}
          <div className="max-h-[70vh] overflow-y-auto px-6 py-5 space-y-5">
            {concluido ? (
              <div className="space-y-3">
              <EstadoConcluido 
                aluno={aluno}
                valor={isBatchMode ? valorDevido : Math.min(valorNum || valorDevido, valorDevido)}
                mesAno={mesAno} 
                escolaId={escolaId ?? null}
                pagamentos={pagamentosReversiveis}
                loadingPagamentos={loadingPagamentosPagos}
                revertingId={revertingPagamentoId}
                reversedIds={reversedPagamentoIds}
                onReverter={handleReverterPagamento}
                onClose={safeClose}
              />
              <div aria-live="polite" className="rounded-xl border border-border bg-muted p-4 text-sm">
                {receiptHandoff?.url ? (
                  <>
                    <p className="font-semibold text-emerald-800">Recibo emitido — disponível para impressão</p>
                    <a href={receiptHandoff.url} target="_blank" rel="noopener noreferrer"
                      className="mt-3 inline-flex min-h-10 items-center rounded-lg border border-emerald-600 bg-card px-4 py-2 text-sm font-semibold text-emerald-800">
                      Imprimir recibo
                    </a>
                  </>
                ) : receiptHandoff?.pending && receiptHandoff.pagamentoId ? (
                  <>
                    <p className="font-semibold text-amber-900">Pagamento confirmado — recibo em preparação</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      O documento é processado separadamente. Não repita o pagamento.
                    </p>
                    <a
                      href={"/secretaria/recibos/acompanhar?pagamento_id=" + encodeURIComponent(receiptHandoff.pagamentoId)
                        + (escolaId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(escolaId)
                            ? "&escola_id=" + encodeURIComponent(escolaId) : "")}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-3 inline-flex min-h-10 items-center rounded-lg border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground"
                    >
                      Consultar recibo
                    </a>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">Pode consultar os recibos já emitidos no perfil financeiro do aluno.</p>
                )}
              </div>
              </div>
            ) : (
              <>
                {/* Card da mensalidade */}
                {availableMensalidades.length > 0 ? (
                  isBatchMode ? (
                    <MensalidadesSelector
                      mensalidades={availableMensalidades}
                      selectedIds={selectedIds}
                      onToggle={toggleMensalidade}
                      unlockedIds={unlockedMensalidadeIds}
                      disabled={processando}
                    />
                  ) : (
                    <div className="rounded-2xl border border-border bg-muted p-4">
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                            Mensalidade
                          </p>
                          <p className="mt-1 text-base font-bold text-foreground">{mesAno}</p>
                          {vencimentoLabel && (
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              Venc. <span className="font-semibold text-foreground">{vencimentoLabel}</span>
                            </p>
                          )}
                        </div>
                        <div className="text-right flex-shrink-0">
                          <p className="text-[10px] text-muted-foreground">Valor</p>
                          <p className="text-xl font-black text-foreground">
                            {moneyAOA.format(mensalidadePrincipal?.valor ?? 0)}
                          </p>
                        </div>
                      </div>
                    </div>
                  )
                ) : (
                  <div className="rounded-2xl border border-klasse-gold/20 bg-klasse-gold/5
                    p-4 text-sm text-muted-foreground">
                    Nenhuma mensalidade seleccionada.
                  </div>
                )}

                {/* Método de pagamento */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-bold text-foreground">Método</p>
                    <span className="text-[11px] text-muted-foreground">Padrão: Cash</span>
                  </div>
                  <MetodoGrid value={metodo} onChange={setMetodo} disabled={processando} />
                  <DetalhesMetodo
                    metodo={metodo}
                    detalhes={detalhes}
                    onChange={d => setDetalhes(prev => ({ ...prev, ...d }))}
                    disabled={processando}
                  />
                </div>

                {/* Valor recebido */}
                {isBatchMode ? (
                  <div className="rounded-2xl border border-border bg-muted p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                          Total automático
                        </p>
                        <p className="mt-1 text-base font-bold text-foreground">
                          {mensalidadesSelecionadas.length} mensalidade(s)
                        </p>
                      </div>
                      <p className="text-2xl font-black text-foreground">{moneyAOA.format(valorDevido)}</p>
                    </div>
                  </div>
                ) : (
                  <ValorInput
                    valor={valor}
                    onChange={setValor}
                    sugestoes={sugestoes}
                    disabled={processando}
                  />
                )}

                {/* Bloco de Justificativa para Pagamento Parcial */}
                {isPartial && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 space-y-3">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-amber-600">
                      Justificativa do Pagamento Parcial
                    </p>
                    <div className="space-y-3">
                      <div>
                        <label className="block text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1.5">
                          Motivo <span className="text-rose-500">*</span>
                        </label>
                        <textarea
                          value={detalhes.partial_reason}
                          onChange={e => setDetalhes(prev => ({ ...prev, partial_reason: e.target.value }))}
                          disabled={processando}
                          placeholder="Ex: Aluno esqueceu parte do valor..."
                          className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm font-semibold text-foreground outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-400/10 min-h-[60px]"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1.5">
                          Próximo pagamento (Promessa) <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="date"
                          value={detalhes.promise_date}
                          onChange={e => setDetalhes(prev => ({ ...prev, promise_date: e.target.value }))}
                          disabled={processando}
                          className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-semibold text-foreground outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-400/10"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Troco (só cash) */}
                {!isBatchMode && metodo === "cash" && valorNum > 0 && (
                  <TrocoCard troco={troco} valido={trocoValido} />
                )}

                {/* Resumo */}
                <ResumoCard
                  valorDevido={valorDevido}
                  valorPago={valorNum}
                  troco={troco}
                  trocoValido={trocoValido}
                />
              </>
            )}
          </div>

          {/* ── Footer ──────────────────────────────────────────────────── */}
          <div className="border-t border-border bg-card px-6 py-4">
            {concluido ? null : (
              <div className="flex gap-3">
                <Button
                  variant="outline"
                  onClick={safeClose}
                  disabled={processando}
                  className="flex-1 rounded-xl"
                >
                  Cancelar
                </Button>
                <Button
                  ref={confirmBtnRef}
                  onClick={submit}
                  disabled={!canConfirm || processando}
                  tone="gold"
                  className="flex-1 rounded-xl"
                >
                  {processando ? (
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      A processar…
                    </span>
                  ) : (
                    `Confirmar — ${moneyAOA.format(isBatchMode ? valorDevido : (valorNum || valorDevido))}`
                  )}
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Recibo (imprimível, fora do modal) */}
      {recibos.map((recibo) => (
        <ReciboImprimivel
          key={recibo.id}
          escolaNome={recibo.escola_nome ?? escolaNome ?? "Escola"}
          alunoNome={recibo.aluno_nome ?? aluno.nome}
          valor={recibo.valor}
          data={recibo.emitido_em ?? new Date().toISOString()}
          urlValidacao={recibo.url_validacao}
          alunoBi={recibo.aluno_bi ?? undefined}
          classeNome={recibo.classe_nome ?? undefined}
          cursoNome={recibo.curso_nome ?? undefined}
          turmaNome={recibo.turma_nome ?? undefined}
          numero={recibo.numero ?? null}
          publicId={recibo.public_id ?? "—"}
          logoUrl={recibo.logo_url?.trim() || escolaLogoUrl?.trim() || null}
          referencia={recibo.referencia}
          referenciasDetalhadas={recibo.referenciasDetalhadas}
          itensDetalhados={recibo.itensDetalhados}
          emitidoEm={recibo.emitido_em ?? null}
          banco={recibo.banco ?? null}
          titularConta={recibo.titular_conta ?? null}
          iban={recibo.iban ?? null}
          kwikChave={recibo.kwik_chave ?? null}
        />
      ))}

      <ReceiptBlockReclassificacaoModal
        open={reclassificacaoBlockOpen}
        alunoId={aluno.id}
        onClose={() => setReclassificacaoBlockOpen(false)}
        onResolved={() => {
          setReclassificacaoBlockOpen(false);
          submit();
        }}
      />
    </>
  );
}
