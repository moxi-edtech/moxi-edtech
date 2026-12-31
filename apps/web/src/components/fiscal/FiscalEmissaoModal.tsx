"use client";

import { FormEvent, useMemo, useState } from "react";
import { Loader2, Plus, X } from "lucide-react";

import { useToast } from "@/components/feedback/FeedbackSystem";
import { fieldControlClass, fieldFocusClass } from "@/components/ui/fieldStyles";
import type { EmissaoPayload, FiscalDoc, TipoDocumento } from "@/components/fiscal/types";

type FiscalEmissaoModalProps = {
  onClose: () => void;
  onCreated?: (doc: FiscalDoc) => void;
};

type ApiResponse = {
  ok?: boolean;
  data?: {
    documento_id?: string;
    numero?: number;
    numero_formatado?: string;
    hash_control?: string;
    key_version?: number;
    pdf_url?: string;
    created_at?: string;
  };
  error?: {
    code?: string;
    message?: string;
  };
};

type ItemState = {
  descricao: string;
  valor: string;
  taxa: string;
  isencaoCodigo: string;
  isencaoMotivo: string;
};

const DOCUMENT_TYPE_OPTIONS: Array<{ value: TipoDocumento; label: string }> = [
  { value: "FT", label: "FT (Factura)" },
  { value: "FR", label: "FR (Factura-Recibo)" },
  { value: "RC", label: "RC (Recibo)" },
  { value: "NC", label: "NC (Nota de Crédito)" },
  { value: "ND", label: "ND (Nota de Débito)" },
  { value: "PP", label: "PP (Pró-forma)" },
  { value: "GR", label: "GR (Guia de Remessa)" },
  { value: "GT", label: "GT (Guia de Transporte)" },
  { value: "FG", label: "FG (Factura Global)" },
];

function defaultItem(): ItemState {
  return { descricao: "", valor: "", taxa: "", isencaoCodigo: "", isencaoMotivo: "" };
}

/** The rate is always typed by who issues; an empty or exempt-without-code item cannot be sent. */
function taxInvalid(item: ItemState) {
  const rate = Number(item.taxa);
  if (item.taxa.trim() === "" || !Number.isFinite(rate) || rate < 0 || rate > 100) return true;
  return rate === 0 && (!item.isencaoCodigo.trim() || !item.isencaoMotivo.trim());
}

export function FiscalEmissaoModal({ onClose, onCreated }: FiscalEmissaoModalProps) {
  const currentYear = new Date().getUTCFullYear();
  const [tipoDocumento, setTipoDocumento] = useState<TipoDocumento>("FT");
  const [anoFiscal, setAnoFiscal] = useState<number>(currentYear);
  const [clienteNome, setClienteNome] = useState("");
  const [paymentMechanism, setPaymentMechanism] = useState<"NU" | "TB" | "CC" | "MB">("TB");
  const [documentoOrigemId, setDocumentoOrigemId] = useState("");
  const [rectificaDocumentoId, setRectificaDocumentoId] = useState("");
  const [itens, setItens] = useState<ItemState[]>([defaultItem()]);
  const [loading, setLoading] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const { success, warning, error } = useToast();

  const requiresPaymentMechanism = tipoDocumento === "RC";
  const requiresDocumentoOrigem = tipoDocumento === "ND";
  const requiresRectificaDocumento = tipoDocumento === "NC";

  const formInvalid = useMemo(() => {
    if (clienteNome.trim().length < 2) return true;
    if (anoFiscal < 2024) return true;
    if (itens.length === 0) return true;
    if (requiresDocumentoOrigem && documentoOrigemId.trim().length === 0) return true;
    if (requiresRectificaDocumento && rectificaDocumentoId.trim().length === 0) return true;
    return itens.some((item) => item.descricao.trim().length < 2 || Number(item.valor) <= 0 || taxInvalid(item));
  }, [
    anoFiscal,
    clienteNome,
    itens,
    requiresDocumentoOrigem,
    requiresRectificaDocumento,
    documentoOrigemId,
    rectificaDocumentoId,
  ]);

  const updateItem = (index: number, patch: Partial<ItemState>) => {
    setItens((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  };

  const removeItem = (index: number) => {
    setItens((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== index) : prev));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (loading || formInvalid) return;

    const payload: EmissaoPayload = {
      ano_fiscal: anoFiscal,
      tipo_documento: tipoDocumento,
      cliente_nome: clienteNome.trim(),
      payment_mechanism: requiresPaymentMechanism ? paymentMechanism : undefined,
      documento_origem_id: requiresDocumentoOrigem ? documentoOrigemId.trim() : undefined,
      rectifica_documento_id: requiresRectificaDocumento ? rectificaDocumentoId.trim() : undefined,
      itens: itens.map((item) => ({
        descricao: item.descricao.trim(),
        valor: Number(item.valor),
        taxa_iva: Number(item.taxa),
        ...(Number(item.taxa) === 0
          ? { tax_exemption_code: item.isencaoCodigo.trim(), tax_exemption_reason: item.isencaoMotivo.trim() }
          : {}),
      })),
    };

    setLoading(true);
    try {
      const response = await fetch("/api/fiscal/documentos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = (await response.json().catch(() => ({}))) as ApiResponse;

      if (response.status === 409) {
        const code = json.error?.code ?? "";
        if (code === "CHAVE_FISCAL_INDISPONIVEL" || code === "SERIE_NAO_ENCONTRADA") {
          warning(
            "Atenção: A configuração fiscal para este ano ainda não foi aberta ou a chave expirou. Contacte o Administrador Global."
          );
          return;
        }
        warning("Conflito fiscal", json.error?.message ?? "Não foi possível concluir a emissão.");
        return;
      }

      if (response.status >= 500) {
        error("Erro interno. Tente novamente.");
        return;
      }

      if (response.ok === false || json.ok !== true || json.data === undefined) {
        error("Falha na emissão", json.error?.message ?? "Não foi possível emitir o documento.");
        return;
      }

      const numeroFormatado = json.data.numero_formatado ?? `${tipoDocumento} ${anoFiscal}/----`;
      success(`${numeroFormatado} emitida com sucesso`);

      onCreated?.({
        id: json.data.documento_id ?? crypto.randomUUID(),
        numero: numeroFormatado,
        emitido_em: json.data.created_at ?? new Date().toISOString(),
        cliente_nome: clienteNome.trim(),
        total_aoa: payload.itens.reduce((sum, item) => sum + item.valor, 0),
        hash_control: json.data.hash_control ?? "",
        key_version: String(json.data.key_version ?? "1"),
        status: "EMITIDO",
      });

      onClose();

      if (typeof json.data.pdf_url === "string" && json.data.pdf_url.length > 0) {
        setPdfUrl(json.data.pdf_url);
      }
    } catch {
      error("Erro interno. Tente novamente.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
        <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="font-sora text-lg font-semibold text-slate-900">Nova Emissão Fiscal</h3>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
              aria-label="Fechar"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-sm text-slate-700">
                <span className="font-medium">Tipo de Documento</span>
                <select
                  value={tipoDocumento}
                  onChange={(event) => setTipoDocumento(event.target.value as TipoDocumento)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 outline-none focus:border-[#1F6B3B] focus:ring-2 focus:ring-[#1F6B3B]/20"
                >
                  {DOCUMENT_TYPE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-sm text-slate-700">
                <span className="font-medium">Ano Fiscal</span>
                <input
                  type="number"
                  min={2024}
                  value={anoFiscal}
                  onChange={(event) => setAnoFiscal(Number(event.target.value))}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 outline-none focus:border-[#1F6B3B] focus:ring-2 focus:ring-[#1F6B3B]/20"
                />
              </label>
            </div>

            {requiresPaymentMechanism ? (
              <label className="block space-y-1 text-sm text-slate-700">
                <span className="font-medium">Meio de Pagamento (RC)</span>
                <select
                  value={paymentMechanism}
                  onChange={(event) => setPaymentMechanism(event.target.value as "NU" | "TB" | "CC" | "MB")}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 outline-none focus:border-[#1F6B3B] focus:ring-2 focus:ring-[#1F6B3B]/20"
                >
                  <option value="TB">TB (Transferência Bancária)</option>
                  <option value="NU">NU (Numerário)</option>
                  <option value="CC">CC (Cartão Crédito)</option>
                  <option value="MB">MB (Multicaixa)</option>
                </select>
              </label>
            ) : null}

            {requiresDocumentoOrigem ? (
              <label className="block space-y-1 text-sm text-slate-700">
                <span className="font-medium">Documento de Origem (UUID)</span>
                <input
                  type="text"
                  value={documentoOrigemId}
                  onChange={(event) => setDocumentoOrigemId(event.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 outline-none focus:border-[#1F6B3B] focus:ring-2 focus:ring-[#1F6B3B]/20"
                  placeholder="UUID do documento de origem"
                />
              </label>
            ) : null}

            {requiresRectificaDocumento ? (
              <label className="block space-y-1 text-sm text-slate-700">
                <span className="font-medium">Documento a Rectificar (UUID)</span>
                <input
                  type="text"
                  value={rectificaDocumentoId}
                  onChange={(event) => setRectificaDocumentoId(event.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 outline-none focus:border-[#1F6B3B] focus:ring-2 focus:ring-[#1F6B3B]/20"
                  placeholder="UUID do documento a rectificar"
                />
              </label>
            ) : null}

            <label className="block space-y-1 text-sm text-slate-700">
              <span className="font-medium">Cliente</span>
              <input
                type="text"
                value={clienteNome}
                onChange={(event) => setClienteNome(event.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 outline-none focus:border-[#1F6B3B] focus:ring-2 focus:ring-[#1F6B3B]/20"
                placeholder="Nome do cliente"
              />
            </label>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-slate-700">Itens</span>
                <button
                  type="button"
                  onClick={() => setItens((prev) => [...prev, defaultItem()])}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5" /> Adicionar item
                </button>
              </div>

              <div className="space-y-2">
                {itens.map((item, index) => (
                  <div key={index} className="grid gap-2 sm:grid-cols-[1fr_150px_90px_42px]">
                    <input
                      type="text"
                      value={item.descricao}
                      onChange={(event) => updateItem(index, { descricao: event.target.value })}
                      placeholder="Descrição"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-[#1F6B3B] focus:ring-2 focus:ring-[#1F6B3B]/20"
                    />
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={item.valor}
                      onChange={(event) => updateItem(index, { valor: event.target.value })}
                      placeholder="Valor AOA"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-[#1F6B3B] focus:ring-2 focus:ring-[#1F6B3B]/20"
                    />
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.01"
                      value={item.taxa}
                      onChange={(event) => updateItem(index, { taxa: event.target.value })}
                      placeholder="IVA %"
                      aria-label="Taxa de IVA (%)"
                      className={`${fieldControlClass} ${fieldFocusClass}`}
                    />
                    <button
                      type="button"
                      onClick={() => removeItem(index)}
                      className="rounded-xl border border-slate-200 text-slate-500 transition hover:bg-red-50 hover:text-red-600"
                      title="Remover item"
                      aria-label="Remover item"
                    >
                      <X className="mx-auto h-4 w-4" />
                    </button>
                    {item.taxa.trim() !== "" && Number(item.taxa) === 0 ? (
                      <div className="grid gap-2 sm:col-span-4 sm:grid-cols-[150px_1fr]">
                        <input
                          type="text"
                          maxLength={64}
                          value={item.isencaoCodigo}
                          onChange={(event) => updateItem(index, { isencaoCodigo: event.target.value })}
                          placeholder="Código de isenção"
                          aria-label="Código de isenção"
                          className={`${fieldControlClass} ${fieldFocusClass}`}
                        />
                        <input
                          type="text"
                          maxLength={500}
                          value={item.isencaoMotivo}
                          onChange={(event) => updateItem(index, { isencaoMotivo: event.target.value })}
                          placeholder="Motivo da isenção"
                          aria-label="Motivo da isenção"
                          className={`${fieldControlClass} ${fieldFocusClass}`}
                        />
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={formInvalid || loading}
                className="inline-flex items-center gap-2 rounded-xl bg-[#1F6B3B] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#18542e] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {loading ? "A emitir..." : "Pagar e Emitir Fiscal"}
              </button>
            </div>
          </form>
        </div>
      </div>

      {pdfUrl ? (
        <div className="fixed inset-0 z-50 bg-black/90">
          <button
            type="button"
            onClick={() => setPdfUrl(null)}
            className="absolute right-4 top-4 rounded-xl border border-white/20 bg-black/40 p-2 text-white hover:bg-black/60"
            aria-label="Fechar visualizador PDF"
          >
            <X className="h-5 w-5" />
          </button>
          <iframe title="Fiscal PDF Viewer" src={pdfUrl} className="h-full w-full" />
        </div>
      ) : null}
    </>
  );
}
