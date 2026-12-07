import { loadLegacyCompetencies } from "@/lib/financeiro/legacy-competencies";
import { loadCurricularSelection } from "@/lib/academico/matricula-curricular";
import type { supabaseServer } from "@/lib/supabaseServer";
import { readStudentRecord, studentRecordPatchSchema, studentRecordChanges } from "@/lib/student-records/contract";
import { studentIntakeProjectionSchema, readIntakeContext } from "@/lib/student-records/intake-context";
import { normalizeDossier } from "@/lib/aluno/normalize";
import type { RawDossier, RawDossierMensalidade } from "@/lib/aluno/types";
import { loadIssuedMonthlyReceipts } from "@/lib/financeiro/issued-monthly-receipts";
import { extractServicosFromPagamentos, extractServicosFromPedidos } from "@/lib/financeiro/servicosPagamento";

/**
 * Same authoritative dossier pipeline for the full student route and
 * Command Center's inline profile. No edit-only model or separate
 * student-finance implementation.
 */
export class DossierReadError extends Error {
  constructor(public readonly status: 403 | 503) {
    super("Não foi possível carregar a ficha integral. Tente novamente.");
    this.name = "DossierReadError";
  }
}

export async function loadAlunoDossierData({
  supabase,
  escolaId: resolvedEscolaId,
  alunoId,
  selectedYear,
}: {
  supabase: Awaited<ReturnType<typeof supabaseServer>>;
  escolaId: string;
  alunoId: string;
  selectedYear?: number | null;
}) {
  const { data: raw, error } = await (supabase as any).rpc(selectedYear != null ? "get_aluno_dossier_contextual" : "get_aluno_dossier", {
    p_escola_id: resolvedEscolaId,
    p_aluno_id: alunoId,
    ...(selectedYear != null ? { p_ano_letivo: selectedYear } : {}),
  });
  if (error) throw new DossierReadError(error.code === "42501" ? 403 : 503);

  const dossier = raw as RawDossier | null;
  let enrichedRaw: RawDossier | unknown = raw;
  const rawMensalidades = Array.isArray(dossier?.financeiro?.mensalidades)
    ? (dossier?.financeiro?.mensalidades as RawDossierMensalidade[])
    : [];
  const mensalidadeIds = rawMensalidades
    .map((item) => (typeof item?.id === "string" ? item.id : null))
    .filter((item): item is string => Boolean(item));

  if (mensalidadeIds.length > 0) {
    const [reciboByMensalidadeId, { data: pagamentos }] = await Promise.all([
      loadIssuedMonthlyReceipts(supabase, { escolaId: resolvedEscolaId, alunoId, mensalidadeIds }),
      supabase
        .from("pagamentos")
        .select("id, mensalidade_id, status, created_at")
        .eq("escola_id", resolvedEscolaId)
        .eq("aluno_id", alunoId)
        .in("mensalidade_id", mensalidadeIds)
        .in("status", ["settled", "concluido", "pago"])
        .order("created_at", { ascending: false }),
    ]);

    const pagamentoByMensalidadeId = new Map<string, string>();
    for (const pagamento of pagamentos ?? []) {
      const mensalidadeId =
        typeof pagamento.mensalidade_id === "string" ? pagamento.mensalidade_id : null;
      if (mensalidadeId && !pagamentoByMensalidadeId.has(mensalidadeId)) {
        pagamentoByMensalidadeId.set(mensalidadeId, pagamento.id);
      }
    }

    enrichedRaw = {
      ...(dossier as RawDossier),
      financeiro: {
        ...(dossier?.financeiro ?? {}),
        mensalidades: rawMensalidades.map((mensalidade) => {
          const mensalidadeId = typeof mensalidade?.id === "string" ? mensalidade.id : null;
          return {
            ...mensalidade,
            recibo_id: mensalidadeId ? reciboByMensalidadeId.get(mensalidadeId) ?? null : null,
            pagamento_reversivel_id: mensalidadeId ? pagamentoByMensalidadeId.get(mensalidadeId) ?? null : null,
          };
        }),
      },
    };
  }

  const aluno = normalizeDossier(alunoId, enrichedRaw, selectedYear);
  if (!aluno) return null;
  if (aluno.perfil.escola_id === resolvedEscolaId) {
    aluno.financeiro.competencias_legadas = await loadLegacyCompetencies(supabase, { escolaId: resolvedEscolaId, alunoId, selectedYear });
  }
  const curricularMatricula = aluno.matricula_atual;
  if (aluno.perfil.escola_id === resolvedEscolaId && curricularMatricula?.matricula_id &&
    (selectedYear == null || String(selectedYear) === curricularMatricula.ano_letivo)) {
    const selection = await loadCurricularSelection(supabase, resolvedEscolaId, curricularMatricula.matricula_id);
    if (selection) aluno.curriculo_matricula = selection;
  }
  // Do not select campos_extras directly. Only the scoped projection may enrich
  // the dossier, and never for a student belonging to another tenant.
  if (aluno.perfil.escola_id === resolvedEscolaId) {
    let yearId: string | null = null;
    let yearResolved = selectedYear == null;
    if (selectedYear != null) {
      const { data: year, error: yearError } = await supabase.from("anos_letivos")
        .select("id").eq("escola_id", resolvedEscolaId).eq("ano", selectedYear).maybeSingle();
      if (!yearError && year?.id) { yearId = year.id; yearResolved = true; }
    }
    if (yearResolved) {
      const { data, error: recordError } = await (supabase as any).rpc("student_year_intake_get", {
        p_escola_id: resolvedEscolaId, p_aluno_id: alunoId, p_ano_letivo_id: yearId,
      });
      if (!recordError) {
        const parsed = studentIntakeProjectionSchema.safeParse(data);
        if (parsed.success && (selectedYear == null || parsed.data.ano_letivo === selectedYear)) {
          const record = readStudentRecord({ student_record_v1: parsed.data.student_record });
          // Reuse the validated contract; no arbitrary extension JSON is serialized.
          if (studentRecordPatchSchema.safeParse(studentRecordChanges(record, readStudentRecord(null))).success) {
            aluno.registo_complementar = {
              studentRecord: record,
              intake: {
                ano_letivo: parsed.data.ano_letivo,
                source: parsed.data.source,
                conflict: parsed.data.conflict === true,
                declaration: readIntakeContext(parsed.data.conflict ? null : parsed.data.declaration),
              },
            };
          }
        }
      }
    }
  }
  const { data: pagamentosServicos } = await supabase
    .from("pagamentos")
    .select("id, status, created_at, meta")
    .eq("escola_id", resolvedEscolaId)
    .eq("aluno_id", alunoId)
    .order("created_at", { ascending: false })
    .limit(100);
  const { data: pedidosServicos } = await supabase
    .from("servico_pedidos")
    .select("id, status, servico_codigo, servico_nome, valor_cobrado, created_at")
    .eq("escola_id", resolvedEscolaId)
    .eq("aluno_id", alunoId)
    .order("created_at", { ascending: false })
    .limit(100);
  const servicosPagamentos = extractServicosFromPagamentos(pagamentosServicos ?? []);
  const codigosRegistados = new Set(servicosPagamentos.map((servico) => servico.servico_codigo).filter(Boolean));
  const servicos = [
    ...servicosPagamentos,
    ...extractServicosFromPedidos(pedidosServicos ?? []).filter((servico) => !servico.servico_codigo || !codigosRegistados.has(servico.servico_codigo)),
  ];
  return { aluno, servicos };
}
