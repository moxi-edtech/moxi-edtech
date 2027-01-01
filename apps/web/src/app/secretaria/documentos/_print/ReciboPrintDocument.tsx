import ReceiptPrintTrigger from "@/app/secretaria/documentos/_print/ReceiptPrintTrigger";
import { getDocumentoEmitido } from "@/app/secretaria/documentos/_print/getDocumento";
import { loadReceiptFiscalNote } from "@/lib/fiscal/receiptFiscalNote.server";
import styles from "@/app/secretaria/documentos/_print/print.module.css";
import { ReciboPagamentoDuasVias } from "@/components/financeiro/ReciboPagamentoCompacto";
import { formatReceiptDate } from "@/lib/financeiro/receiptDate";
import { resolveReceiptAcademicContext } from "@/lib/financeiro/receipt-academic-context";
import { getRequestOrigin, normalizeValidationBaseUrl } from "@/lib/serverUrl";
import { formatTurmaDisplayName } from "@/utils/formatters";

const getSnapshotString = (value: unknown, fallback = "—") => {
  if (typeof value === "string" && value.trim()) return value;
  if (typeof value === "number") return String(value);
  return fallback;
};

export async function ReciboPrintDocument({
  docId,
  requireStudentOwnership = false,
}: {
  docId: string;
  requireStudentOwnership?: boolean;
}) {
  const data = await getDocumentoEmitido(docId, {
    requireStudentOwnership,
  });

  if ("error" in data) return <div className="p-8">{data.error}</div>;

  const { doc, escolaNome, validationBaseUrl, logoUrl, dadosPagamento } = data;
  if (String(doc.tipo) !== "recibo") {
    return <div className="p-8">Documento inválido para esta página.</div>;
  }

  const snapshot = (doc.dados_snapshot || {}) as Record<string, unknown>;
  let fallbackAlunoNome: string | null = null;
  let fallbackAlunoBi: string | null = null;
  let fallbackTurmaNome: string | null = null;
  let fallbackClasseNome: string | null = null;
  let fallbackCursoNome: string | null = null;

  if (
    doc.aluno_id &&
    (!snapshot.aluno_nome || !snapshot.aluno_bi || !snapshot.turma_nome || !snapshot.classe_nome)
  ) {
    const { supabaseServerTyped } = await import("@/lib/supabaseServer");
    const supabase = await supabaseServerTyped();
    const { data: aluno } = await supabase
      .from("alunos")
      .select("nome, bi_numero")
      .eq("id", doc.aluno_id)
      .eq("escola_id", doc.escola_id)
      .maybeSingle();
    fallbackAlunoNome = aluno?.nome ?? null;
    fallbackAlunoBi = aluno?.bi_numero ?? null;

    // The receipt's mensalidade determines the historical enrollment.
    // Never pick the student's latest updated enrollment (2025 reconciliations
    // can be newer than the active 2026/2027 enrollment).
    const academia = await resolveReceiptAcademicContext(supabase, {
      escolaId: doc.escola_id,
      alunoId: doc.aluno_id,
      mensalidadeId: doc.mensalidade_id ?? (typeof snapshot.mensalidade_id === "string" ? snapshot.mensalidade_id : null),
    });
    fallbackTurmaNome = academia?.turmaNome ?? null;
    fallbackClasseNome = academia?.classeNome ?? null;
    fallbackCursoNome = academia?.cursoNome ?? null;
  }

  const baseUrl = normalizeValidationBaseUrl(
    process.env.NEXT_PUBLIC_VALIDATION_BASE_URL ?? validationBaseUrl ?? (await getRequestOrigin())
  );
  const hash = typeof snapshot.hash_validacao === "string" ? snapshot.hash_validacao : "";
  const urlValidacao = hash ? `${String(baseUrl).replace(/\/$/, "")}/documentos/${doc.public_id}?hash=${hash}` : null;

  const referencia = getSnapshotString(snapshot.referencia, "Mensalidade");
  const tipoComprovativo = snapshot.tipo_comprovativo === "matricula" || snapshot.tipo_comprovativo === "confirmacao"
    ? snapshot.tipo_comprovativo
    : "pagamento";
  const itensDetalhados = Array.isArray(snapshot.itens_pagamento)
    ? snapshot.itens_pagamento
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
        .map((item) => ({
          referencia: getSnapshotString(item.descricao ?? item.referencia ?? item.nome, "Item pago"),
          valor: Number(item.valor ?? item.amount ?? item.preco ?? item.valor_unitario ?? item.valorUnitario ?? 0),
          quantidade: Number(item.quantidade ?? item.qtd ?? 1),
          valorUnitario: Number(item.valor_unitario ?? item.valorUnitario ?? item.preco ?? item.valor ?? 0),
        }))
        .filter((item) => Number.isFinite(item.valor) && item.valor >= 0 && Number.isFinite(item.quantidade) && item.quantidade > 0)
    : [{ referencia, valor: Number(snapshot.valor_pago ?? 0) }];
  const totalItensDetalhados = itensDetalhados.reduce((total, item) => total + item.valor, 0);
  const valorPago = totalItensDetalhados > 0 ? totalItensDetalhados : Number(snapshot.valor_pago ?? 0);
  const dataPagamento = formatReceiptDate(
    typeof snapshot.data_pagamento === "string" ? snapshot.data_pagamento : null
  );
  const metodo = getSnapshotString(snapshot.metodo);
  const numero = snapshot.numero_sequencial ? String(snapshot.numero_sequencial).padStart(6, "0") : null;
  const emitidoEm = new Date(String(doc.created_at)).toLocaleString("pt-PT", { timeZone: "Africa/Luanda" });

  const alunoNome = getSnapshotString(snapshot.aluno_nome, fallbackAlunoNome ?? "—");
  const alunoBi = getSnapshotString(snapshot.aluno_bi, fallbackAlunoBi ?? "—");
  const turmaNomeRaw = getSnapshotString(snapshot.turma_nome, fallbackTurmaNome ?? "—");
  const turmaNome = turmaNomeRaw === "—" ? turmaNomeRaw : formatTurmaDisplayName({ turma_nome: turmaNomeRaw });
  const classeNome = getSnapshotString(snapshot.classe_nome, fallbackClasseNome ?? "—");
  const cursoNome = getSnapshotString(snapshot.curso_nome, fallbackCursoNome ?? "");

  const notaFiscal = await loadReceiptFiscalNote(doc.id);

  return (
    <div className={`min-h-screen ${styles.printRoot} text-slate-900`}>
      <ReceiptPrintTrigger docId={doc.id} initialCount={Number(doc.print_count ?? 0)} requireStudentOwnership={requireStudentOwnership} />
      <div className={`${styles.sheet} ${styles.receiptCompactSheet} shadow-lg`}>
        <ReciboPagamentoDuasVias
          escolaNome={escolaNome}
          alunoNome={alunoNome}
          alunoBi={alunoBi}
          classeNome={classeNome}
          cursoNome={cursoNome}
          turmaNome={turmaNome}
          referencia={referencia}
          tipoComprovativo={tipoComprovativo}
          itensDetalhados={itensDetalhados}
          metodo={metodo}
          valorPago={valorPago}
          emFalta={Number(snapshot.em_falta ?? 0)}
          dataPagamento={dataPagamento}
          numero={numero}
          publicId={doc.public_id}
          urlValidacao={urlValidacao}
          logoUrl={logoUrl}
          emitidoEm={emitidoEm}
          banco={dadosPagamento?.banco ?? null}
          titularConta={dadosPagamento?.titular_conta ?? null}
          iban={dadosPagamento?.iban ?? null}
          kwikChave={dadosPagamento?.kwik_chave ?? null}
          notaFiscal={notaFiscal}
        />
      </div>
    </div>
  );
}
