import React from "react";
import QRCode from "@/components/ui/DocumentQRCode";

export type ReciboPagamentoCompactoProps = {
  escolaNome: string;
  alunoNome: string;
  alunoBi: string;
  classeNome: string;
  cursoNome: string;
  turmaNome: string;
  referencia: string;
  tipoComprovativo?: "pagamento" | "matricula" | "confirmacao";
  referenciasDetalhadas?: string[];
  itensDetalhados?: Array<{ referencia: string; valor: number; quantidade?: number; valorUnitario?: number }>;
  metodo: string;
  valorPago: number;
  /** O que falta pagar do mês depois deste pagamento. */
  emFalta?: number;
  dataPagamento: string;
  numero: string | null;
  publicId: string;
  urlValidacao: string | null;
  logoUrl: string | null;
  emitidoEm?: string | null;
  banco?: string | null;
  titularConta?: string | null;
  iban?: string | null;
  kwikChave?: string | null;
  /** Fiscal document of this payment. The receipt itself stays operational. */
  notaFiscal?: string | null;
};

type CompactFieldProps = {
  label: string;
  value: string;
  clamp?: "one" | "two";
  className?: string;
};

const formatMoney = (value: number) =>
  new Intl.NumberFormat("pt-AO", {
    style: "currency",
    currency: "AOA",
    minimumFractionDigits: 2,
  }).format(value || 0);

function CompactField({ label, value, clamp = "one", className = "" }: CompactFieldProps) {
  const clampClass = clamp === "two" ? "line-clamp-2" : "truncate";

  return (
    <div className={`min-w-0 space-y-1 ${className}`}>
      <p className="text-[9px] font-bold uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`${clampClass} text-xs font-semibold leading-snug text-slate-900`} title={value}>
        {value || "—"}
      </p>
    </div>
  );
}

function groupReferenciasByAno(referencias: string[]) {
  const grouped = new Map<string, string[]>();

  for (const referencia of referencias) {
    const clean = referencia.trim();
    if (!clean) continue;
    const [mes, ano] = clean.split("/");
    const bucket = ano?.trim() || "Outros";
    const mesLabel = mes?.trim() || clean;
    const current = grouped.get(bucket) ?? [];
    current.push(mesLabel);
    grouped.set(bucket, current);
  }

  return Array.from(grouped.entries()).map(([ano, meses]) => ({
    ano,
    label: `${ano}: ${meses.join(", ")}`,
  }));
}

function normalizeReferencia(raw: string) {
  return raw.replace(/^mensalidade\s+/i, "").trim();
}

export default function ReciboPagamentoCompacto({
  escolaNome,
  alunoNome,
  alunoBi,
  classeNome,
  cursoNome,
  turmaNome,
  referencia,
  tipoComprovativo = "pagamento",
  referenciasDetalhadas = [],
  itensDetalhados = [],
  metodo,
  valorPago,
  emFalta = 0,
  dataPagamento,
  numero,
  publicId,
  urlValidacao,
  logoUrl,
  emitidoEm,
  banco = null,
  titularConta = null,
  iban = null,
  kwikChave = null,
  notaFiscal = null,
}: ReciboPagamentoCompactoProps) {
  const classeCurso = `${classeNome}${cursoNome ? ` - ${cursoNome}` : ""}`;
  const emissao = emitidoEm || "—";
  const effectiveLogoUrl = logoUrl?.trim() ? logoUrl.trim() : "/insignia_med.png";
  const referencias = referenciasDetalhadas.filter((item) => item && item.trim().length > 0);
  const detailedItems = itensDetalhados
    .filter((item) => item?.referencia?.trim())
    .map((item) => ({
      referencia: normalizeReferencia(item.referencia),
      valor: item.valor,
      quantidade: item.quantidade ?? 1,
      valorUnitario: item.valorUnitario ?? item.valor,
    }));
  const itemCount = detailedItems.length || referencias.length;
  const isPrintCompact = itemCount >= 2;
  const isDensePrint = itemCount >= 8;
  const isUltraDensePrint = itemCount >= 11;
  const hasReferenciaDetalhada = detailedItems.length > 0 || referencias.length > 1;
  const referenciasAgrupadas = groupReferenciasByAno(referencias);
  const titulo = tipoComprovativo === "matricula"
    ? "Comprovativo de Matrícula"
    : tipoComprovativo === "confirmacao"
      ? "Comprovativo de Confirmação"
      : "Recibo de Pagamento";

  return (
    <div className={`receipt-via-content flex h-full flex-col space-y-4 bg-white font-sans text-slate-900 ${isDensePrint ? "print:space-y-1.5" : isPrintCompact ? "print:space-y-1.75" : "print:space-y-2"}`}>
      <header className={`grid grid-cols-[auto_1fr_auto] items-start gap-4 border-b border-slate-200 pb-4 ${isDensePrint ? "print:gap-2 print:pb-1.5" : isPrintCompact ? "print:gap-2 print:pb-1.75" : "print:pb-2"}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={effectiveLogoUrl}
          alt={logoUrl?.trim() ? `Logotipo de ${escolaNome}` : "Insígnia da República de Angola"}
          className={`h-12 w-12 shrink-0 object-contain ${isUltraDensePrint ? "print:h-8 print:w-8" : isDensePrint ? "print:h-9 print:w-9" : "print:h-10 print:w-10"}`}
        />

        <div className={`min-w-0 space-y-1.5 ${isDensePrint ? "print:space-y-0" : "print:space-y-0.5"}`}>
          <p className={`line-clamp-2 text-[10px] font-bold uppercase leading-snug tracking-[0.14em] text-slate-500 ${isUltraDensePrint ? "print:text-[7px]" : "print:text-[9px]"}`} title={escolaNome}>
            {escolaNome}
          </p>
          <h1 className={`text-lg font-bold uppercase tracking-tight text-slate-900 ${isUltraDensePrint ? "print:text-[13px]" : "print:text-base"}`}>{titulo}</h1>
        </div>

        <div className={`min-w-[92px] max-w-[150px] space-y-1.5 text-right text-[10px] leading-tight text-slate-500 ${isDensePrint ? "print:space-y-0" : "print:space-y-0.5"}`}>
          <p className={`font-bold uppercase tracking-wide text-slate-400 ${isUltraDensePrint ? "print:text-[7px]" : "print:text-[8px]"}`}>Nº / Emitido</p>
          <p className={`truncate font-semibold text-slate-900 ${isUltraDensePrint ? "print:text-[8px]" : "print:text-[9px]"}`} title={numero || "Sem número"}>
            {numero ? `Nº ${numero}` : "Sem número"}
          </p>
          <p className={`line-clamp-1 font-medium text-slate-600 ${isUltraDensePrint ? "print:text-[7px]" : "print:text-[8px]"}`} title={emissao}>
            {emissao}
          </p>
        </div>
      </header>

      <section className="flex flex-1 flex-col rounded-2xl border border-slate-200 bg-white print:rounded-xl">
        <div className={`grid grid-cols-3 gap-4 border-b border-slate-200 px-4 py-4 ${isUltraDensePrint ? "print:gap-1.5 print:px-2.5 print:py-1.5" : isDensePrint ? "print:gap-2 print:px-3 print:py-1.5" : isPrintCompact ? "print:gap-2 print:px-3 print:py-1.75" : "print:gap-2 print:px-3 print:py-2"}`}>
          <CompactField label="Aluno" value={alunoNome} clamp="two" className="col-span-3 sm:col-span-1" />
          <CompactField label="Classe / Curso" value={classeCurso} />
          <CompactField label="Turma" value={turmaNome} />
          <CompactField label="NIF / BI" value={alunoBi} />
          <CompactField label="Referência" value={referencia} clamp={hasReferenciaDetalhada ? "two" : "one"} />
          <CompactField label="Método" value={metodo} />
        </div>

        {hasReferenciaDetalhada ? (
          <div className={`space-y-2 border-b border-slate-200 px-4 py-4 ${isUltraDensePrint ? "print:space-y-0.5 print:px-2.5 print:py-1" : isPrintCompact ? "print:space-y-0.75 print:px-3 print:py-1.25" : "print:space-y-1 print:px-3 print:py-1.5"}`}>
            <div className="space-y-1">
              <p className={`text-[9px] font-bold uppercase tracking-[0.14em] text-slate-500 ${isUltraDensePrint ? "print:text-[7px]" : "print:text-[8px]"}`}>Itens Pagos</p>
              <p className="text-[11px] font-medium text-slate-400 print:hidden">
                {(detailedItems.length || referencias.length)} {(detailedItems.length || referencias.length) === 1 ? "item" : "itens"} incluído(s) neste recibo
              </p>
            </div>
            {detailedItems.length > 0 ? (
              <div className="overflow-hidden rounded-xl border border-slate-200">
                <div className={`grid grid-cols-[minmax(0,1fr)_32px_76px_82px] bg-slate-50 px-3 py-1.5 text-[9px] font-bold uppercase tracking-wide text-slate-500 ${isUltraDensePrint ? "print:px-2 print:py-0.5 print:text-[6px]" : "print:px-2 print:py-1 print:text-[7px]"}`}>
                  <span>Serviço / descrição</span>
                  <span className="text-center">Qtd</span>
                  <span className="text-right">Unitário</span>
                  <span className="text-right">Total</span>
                </div>
                <div>
                  {detailedItems.map((item, index) => (
                    <div
                      key={`${item.referencia}-${index}`}
                      className={`grid grid-cols-[minmax(0,1fr)_32px_76px_82px] items-center gap-2 border-t border-slate-100 px-3 py-1.5 text-[11px] text-slate-700 ${isUltraDensePrint ? "print:gap-1 print:px-2 print:py-0.5 print:text-[7px]" : "print:px-2 print:py-0.5 print:text-[8px]"}`}
                    >
                      <span className="truncate font-medium" title={item.referencia}>{item.referencia}</span>
                      <span className="text-center tabular-nums">{item.quantidade}</span>
                      <span className="text-right tabular-nums">{formatMoney(item.valorUnitario ?? item.valor)}</span>
                      <span className="text-right font-semibold tabular-nums">{formatMoney(item.valor)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2.5 print:gap-1.5" title={referencias.join(", ")}>
                {referenciasAgrupadas.map((item) => (
                  <span
                    key={`${item.ano}-${item.label}`}
                    className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-semibold text-slate-700 print:px-2 print:py-0.5 print:text-[9px]"
                  >
                    {item.label}
                  </span>
                ))}
              </div>
            )}
          </div>
        ) : null}

        <div className={`grid grid-cols-[1fr_auto] items-center gap-4 border-b border-slate-200 px-4 py-4 ${isUltraDensePrint ? "print:gap-2 print:px-2.5 print:py-1.5" : isPrintCompact ? "print:gap-3 print:px-3 print:py-1.5" : "print:px-3 print:py-2"}`}>
          <div className="min-w-0">
            <p className={`text-[9px] font-bold uppercase tracking-wide text-slate-500 ${isUltraDensePrint ? "print:text-[7px]" : "print:text-[8px]"}`}>Valor Pago</p>
            <p className={`truncate text-xl font-bold leading-tight text-amber ${isUltraDensePrint ? "print:text-[15px]" : "print:text-lg"}`} title={formatMoney(valorPago)}>
              {formatMoney(valorPago)}
            </p>
            {emFalta > 0 ? <p className="text-[10px] font-semibold text-slate-700 print:text-[9px]">Falta pagar {formatMoney(emFalta)}</p> : null}
          </div>
          <div className="min-w-[120px] text-right">
            <p className={`text-[9px] font-bold uppercase tracking-wide text-slate-500 ${isUltraDensePrint ? "print:text-[7px]" : "print:text-[8px]"}`}>Data Pagamento</p>
            <p className={`truncate text-xs font-semibold text-slate-900 ${isUltraDensePrint ? "print:text-[8px]" : "print:text-[10px]"}`} title={dataPagamento}>
              {dataPagamento}
            </p>
          </div>
        </div>

        {banco || titularConta || iban || kwikChave ? (
          <div className={`grid grid-cols-2 gap-4 border-b border-slate-200 px-4 py-4 ${isUltraDensePrint ? "print:gap-1.5 print:px-2.5 print:py-1.5" : isPrintCompact ? "print:gap-2 print:px-3 print:py-1.5" : "print:gap-2 print:px-3 print:py-2"}`}>
            <CompactField label="Banco" value={banco || "—"} />
            <CompactField label="Titular" value={titularConta || "—"} />
            <CompactField label="IBAN" value={iban || "—"} clamp="two" />
            <CompactField label="KWIK" value={kwikChave || "—"} />
          </div>
        ) : null}

        {notaFiscal ? (
          <p className={`line-clamp-2 break-words border-b border-inherit px-4 py-2 text-[10px] font-medium ${isUltraDensePrint ? "print:px-2.5 print:py-0.5 print:text-[7px]" : "print:px-3 print:py-1 print:text-[8px]"}`} title={notaFiscal}>
            {notaFiscal}
          </p>
        ) : null}

        <div className={`mt-auto grid grid-cols-2 gap-5 px-4 py-4 ${isUltraDensePrint ? "print:gap-3 print:px-2.5 print:py-1.5" : isPrintCompact ? "print:gap-3 print:px-3 print:py-1.5" : "print:px-3 print:py-2"}`}>
          <section className={`min-w-0 space-y-3 ${isDensePrint ? "print:space-y-0.5" : "print:space-y-1"}`}>
            <p className={`text-[9px] font-bold uppercase tracking-wide text-slate-500 ${isUltraDensePrint ? "print:text-[7px]" : "print:text-[8px]"}`}>Validação</p>
            {urlValidacao ? (
              <div className={`flex min-w-0 items-center gap-4 ${isUltraDensePrint ? "print:gap-1.5" : "print:gap-2"}`}>
                <QRCode value={urlValidacao} size={60} className={isUltraDensePrint ? "print:h-10 print:w-10" : "print:h-12 print:w-12"} />
                <div className={`min-w-0 space-y-1 ${isDensePrint ? "print:space-y-0" : "print:space-y-0"}`}>
                  <p className={`line-clamp-2 max-w-[170px] text-[8px] leading-tight text-slate-500 ${isUltraDensePrint ? "print:text-[6px]" : "print:text-[7px]"}`}>
                    Valide este recibo no portal oficial através do QR Code.
                  </p>
                  <p className={`max-w-[170px] truncate font-mono text-[8px] text-slate-500 ${isUltraDensePrint ? "print:text-[6px]" : "print:text-[7px]"}`} title={publicId}>
                    ID: {publicId || "—"}
                  </p>
                </div>
              </div>
            ) : (
              <div className={`flex min-w-0 items-center gap-4 ${isUltraDensePrint ? "print:gap-1.5" : "print:gap-2"}`}>
                <div className={`flex h-[60px] w-[60px] shrink-0 items-center justify-center rounded-xl border border-dashed border-slate-200 text-center text-[8px] text-slate-500 ${isUltraDensePrint ? "print:h-8 print:w-8 print:text-[6px]" : "print:h-10 print:w-10 print:text-[7px]"}`}>
                  QR indisponível
                </div>
                <p className={`max-w-[170px] truncate font-mono text-[8px] text-slate-500 ${isUltraDensePrint ? "print:text-[6px]" : "print:text-[7px]"}`} title={publicId}>
                  ID: {publicId || "—"}
                </p>
              </div>
            )}
          </section>

          <section className="flex min-w-0 flex-col justify-end text-center">
            <div className="border-b border-slate-200 pb-1" />
            <p className={`mt-2 text-[10px] font-bold uppercase text-slate-900 ${isUltraDensePrint ? "print:mt-0.5 print:text-[8px]" : "print:mt-1 print:text-[9px]"}`}>A Secretaria</p>
            <p className={`line-clamp-1 text-[8px] italic text-slate-500 ${isUltraDensePrint ? "print:text-[6px]" : "print:text-[7px]"}`}>Documento processado por computador</p>
          </section>
        </div>
      </section>

    </div>
  );
}


export function ReciboPagamentoDuasVias(props: ReciboPagamentoCompactoProps) {
  const vias = ["Via da Secretaria", "Via do Aluno/Encarregado"];
  const itemCount = props.itensDetalhados?.length || props.referenciasDetalhadas?.length || 0;
  const isPrintCompact = itemCount >= 2;
  const isDensePrint = itemCount >= 8;

  return (
    <div className={`receipt-vias space-y-6 bg-white font-sans text-slate-900 print:space-y-0 ${isDensePrint ? "print:grid print:h-[277mm] print:grid-rows-[minmax(0,1fr)_minmax(0,1fr)] print:gap-2" : isPrintCompact ? "print:grid print:h-[277mm] print:grid-rows-[minmax(0,1fr)_minmax(0,1fr)] print:gap-2.5" : "print:grid print:h-[277mm] print:grid-rows-[minmax(0,1fr)_minmax(0,1fr)] print:gap-3"}`}>
      {vias.map((via, index) => (
        <section key={via} className="receipt-via break-inside-avoid bg-white print:flex print:h-full print:min-h-0 print:flex-col print:overflow-visible">
          <p className={`mb-3 text-right text-[9px] font-bold uppercase tracking-wide text-slate-500 ${isDensePrint ? "print:mb-0.5 print:text-[8px]" : isPrintCompact ? "print:mb-0.5 print:text-[8px]" : "print:mb-1"}`}>
            {via}
          </p>
          <ReciboPagamentoCompacto {...props} />
          {index === 0 ? <div className="mt-5 border-t border-dashed border-slate-300 print:hidden" /> : null}
        </section>
      ))}
    </div>
  );
}
