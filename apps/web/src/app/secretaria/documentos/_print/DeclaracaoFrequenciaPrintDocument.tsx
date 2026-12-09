import QRCode from "@/components/ui/DocumentQRCode";
import { getRequestOrigin, normalizeValidationBaseUrl } from "@/lib/serverUrl";
import PrintTrigger from "@/app/secretaria/documentos/_print/PrintTrigger";
import styles from "@/app/secretaria/documentos/_print/print.module.css";
import { getDocumentoEmitido } from "@/app/secretaria/documentos/_print/getDocumento";
import { formatTurmaDisplayName, formatTurnoDisplay } from "@/utils/formatters";

export default async function DeclaracaoFrequenciaPrintDocument({
  docId,
  requireStudentOwnership = false,
}: { docId: string; requireStudentOwnership?: boolean }) {
  const data = await getDocumentoEmitido(docId, { requireStudentOwnership });

  if ("error" in data) {
    return <div className="p-8">{data.error}</div>;
  }

  const { doc, escolaNome, validationBaseUrl, logoUrl } = data;
  if (doc.tipo !== "declaracao_frequencia") {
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

  const hoje = new Date().toLocaleDateString("pt-PT");

  return (
    <div className={`min-h-screen ${styles.printRoot} font-serif text-foreground`}>
      <PrintTrigger autoPrint={false} />
      <div className={`${styles.sheet} shadow-lg`}>
        <div className="space-y-8">
          <header className="text-center space-y-2">
            <div className="flex justify-center">
              <img
                src={logoUrl ?? "/insignia_med.png"}
                alt="Insígnia da República de Angola"
                className="h-20 w-20 max-h-20 max-w-20 object-contain"
              />
            </div>
            <p className="text-xs font-semibold uppercase text-foreground">
              República de Angola · Ministério da Educação
            </p>
            <h1 className="text-2xl font-semibold">{escolaNome}</h1>
            <p className="text-sm font-semibold uppercase">
              Ficha de Declaração de Frequência
            </p>
            <p className="text-xs text-foreground">Data: {hoje}</p>
            {numero ? (
              <p className="text-[11px] text-foreground">Nº {String(numero).padStart(4, "0")}</p>
            ) : null}
          </header>

          <section className="space-y-3 text-sm leading-relaxed">
            <p>
              Declara-se, para os devidos efeitos, que <strong>{snapshot.aluno_nome || "—"}</strong>,
              portador do BI nº <strong>{snapshot.aluno_bi || "—"}</strong>, consta como
              matriculado na <strong>{snapshot.classe_nome || "—"}</strong>, Turma
              <strong> {snapshot.turma_nome ? formatTurmaDisplayName({ turma_nome: snapshot.turma_nome, turma_turno: snapshot.turma_turno }) : "—"}</strong>, Turno
              <strong> {formatTurnoDisplay(snapshot.turma_turno) || "—"}</strong>, no ano letivo
              <strong> {snapshot.ano_letivo || "—"}</strong>.
            </p>

            <p>
              Por ser verdade e me ter sido solicitada, mandei passar a presente declaração que
              vai por mim assinada e autenticada com o carimbo a óleo em uso nesta instituição.
            </p>
          </section>

          <section className="flex items-end justify-between gap-6 pt-6">
            <div className="space-y-2">
              <p className="text-xs text-foreground">Assinatura do funcionário</p>
              <div className="h-10 w-64 border-b border-border" />
            </div>

            {urlValidacao ? (
              <div className="text-center text-[10px] text-foreground">
                <QRCode value={urlValidacao} size={96} />
                <div className="mt-2">Validar autenticidade</div>
              </div>
            ) : null}
          </section>
        </div>
      </div>
    </div>
  );
}
