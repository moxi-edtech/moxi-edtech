import QRCode from "@/components/ui/DocumentQRCode";
import { getRequestOrigin, normalizeValidationBaseUrl } from "@/lib/serverUrl";
import PrintTrigger from "@/app/secretaria/documentos/_print/PrintTrigger";
import styles from "@/app/secretaria/documentos/_print/print.module.css";
import { getDocumentoEmitido } from "@/app/secretaria/documentos/_print/getDocumento";
import { linhasCabecalhoDocumento } from "@/lib/pdf/cabecalhoDocumento";
import { formatTurmaDisplayName } from "@/utils/formatters";

export default async function CartaoEstudantePrintDocument({
  docId,
  requireStudentOwnership = false,
}: { docId: string; requireStudentOwnership?: boolean }) {
  const data = await getDocumentoEmitido(docId, { requireStudentOwnership });

  if ("error" in data) {
    return <div className="p-8">{data.error}</div>;
  }

  const { doc, escolaNome, validationBaseUrl, logoUrl, escolaProvinciaCodigo, escolaMunicipioCodigo } = data;
  if (String(doc.tipo) !== "cartao_estudante") {
    return <div className="p-8">Documento inválido para esta página.</div>;
  }

  const snapshot = doc.dados_snapshot || {};
  const baseUrl = normalizeValidationBaseUrl(
    process.env.NEXT_PUBLIC_VALIDATION_BASE_URL ??
      validationBaseUrl ??
      (await getRequestOrigin())
  );
  const hash = snapshot.hash_validacao || "";
  const numero = snapshot.numero_sequencial;
  const urlValidacao = hash
    ? `${String(baseUrl).replace(/\/$/, "")}/documentos/${doc.public_id}?hash=${hash}`
    : null;

  return (
    <div className={`min-h-screen ${styles.printRoot} text-foreground`}>
      <PrintTrigger autoPrint={false} />
      <div className={`${styles.sheet} shadow-lg`}>
        <div className="max-w-md border border-border rounded-xl p-6 space-y-4">
          <header className="text-center space-y-1">
          <div className="flex justify-center">
            <img
              src={logoUrl ?? "/insignia_med.png"}
              alt="Insígnia da República de Angola"
              className="h-12 w-12 max-h-12 max-w-12 object-contain"
            />
          </div>
            {linhasCabecalhoDocumento({ escola: escolaNome, documento: "Cartão de Estudante", natureza: "oficial", tutela: "ministerio", provinciaCodigo: escolaProvinciaCodigo, municipioCodigo: escolaMunicipioCodigo }).tutela.map((linha) => (
              <p key={linha} className="text-xs font-semibold uppercase text-muted-foreground">{linha}</p>
            ))}
            <p className="text-xs uppercase tracking-[0.2em] text-foreground">Cartão de Estudante</p>
            <h1 className="text-lg font-semibold">{escolaNome}</h1>
            {numero ? (
              <p className="text-[11px] text-foreground">Nº {String(numero).padStart(4, "0")}</p>
            ) : null}
          </header>

          <section className="flex items-center gap-4">
            <div className="h-16 w-16 rounded-full bg-card flex items-center justify-center text-muted-foreground">
              Foto
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold">{snapshot.aluno_nome || "—"}</p>
              <p className="text-xs text-foreground">BI: {snapshot.aluno_bi || "—"}</p>
              <p className="text-xs text-foreground">
                Turma: {snapshot.turma_nome ? formatTurmaDisplayName({ turma_nome: snapshot.turma_nome }) : "—"} • {snapshot.classe_nome || "—"}
              </p>
            </div>
          </section>

          {urlValidacao ? (
            <div className="flex items-center justify-between">
              <div className="text-[10px] text-foreground">Validar autenticidade</div>
              <QRCode value={urlValidacao} size={64} />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
