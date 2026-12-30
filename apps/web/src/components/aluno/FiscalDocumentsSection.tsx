export type PortalFiscalDocument = {
  id: string;
  document_type: string;
  document_number: string;
  issue_date: string;
  total: string;
  simulated: boolean;
  agt_status: string;
  identified_purchaser: boolean;
  credited: boolean;
  pdf_available: boolean;
};

const names: Record<string, string> = { FR: "Factura-recibo", NC: "Nota de crédito", FT: "Factura" };
const money = new Intl.NumberFormat("pt-AO", { style: "currency", currency: "AOA" });

/** null means the documents could not be read, which is not the same as having none. */
export function FiscalDocumentsSection({ documents, studentId }: {
  documents: readonly PortalFiscalDocument[] | null;
  studentId: string | null;
}) {
  if (documents?.length === 0) return null;
  return (
    <section aria-label="Documentos fiscais" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4">
      <h2 className="text-sm font-semibold text-foreground">Documentos fiscais</h2>
      {documents === null ? (
        <p role="alert" className="text-sm text-muted-foreground">Não foi possível consultar os documentos fiscais. Isto não altera os pagamentos registados.</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {documents.map(doc => (
            <li key={doc.id} className="min-w-0 rounded-xl border border-border p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="text-sm font-semibold text-foreground">{names[doc.document_type] ?? doc.document_type}</p>
                <p className="text-sm font-bold tabular-nums text-foreground">{money.format(Number(doc.total))}</p>
              </div>
              <p className="break-all text-xs text-muted-foreground">{doc.document_number}</p>
              <p className="text-xs text-muted-foreground">
                {doc.issue_date.split("-").reverse().join("/")} · {doc.identified_purchaser ? "Em nome do adquirente identificado" : "Consumidor final"}
              </p>
              {doc.credited && <p className="text-xs text-foreground">Anulado por nota de crédito</p>}
              <p className="mt-1 text-xs font-medium text-foreground">
                {doc.simulated ? "Simulação, sem valor fiscal" : doc.agt_status === "accepted" ? "Aceite pela AGT" : "Sem confirmação da AGT"}
              </p>
              {doc.pdf_available && (
                <a className="mt-1 inline-block text-xs font-semibold text-foreground underline"
                  href={`/api/aluno/financeiro/fiscal/${doc.id}/pdf${studentId ? `?studentId=${encodeURIComponent(studentId)}` : ""}`}>
                  {doc.simulated ? "Descarregar PDF de teste" : "Descarregar PDF oficial"}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
