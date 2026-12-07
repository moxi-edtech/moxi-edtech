type Identificacao = {
  tipo_documento?: string | null;
  numero_documento?: string | null;
  bi_numero?: string | null;
};

/** A lista recebe apenas uma representação mascarada, nunca o número integral. */
export function formatDocumentoIdentificacao(doc: Identificacao): string | null {
  const numeroDocumento = doc.numero_documento?.trim();
  const bi = doc.bi_numero?.trim();
  const numero = numeroDocumento || bi;
  if (!numero) return null;
  const tipo = numeroDocumento
    ? doc.tipo_documento?.trim() || (numeroDocumento === bi ? "BI" : "Documento")
    : "BI";
  const sufixo = numero.length > 4 ? numero.slice(-4) : "";
  return `${tipo}: ••••${sufixo}`;
}
