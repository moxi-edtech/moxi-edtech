import { createHash, randomUUID } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { recordAuditServer } from "@/lib/audit";

const FINAL_STATUSES = ["concluido", "transferido", "desistente", "trancado", "inativo", "ativa", "ativo", "matriculado"] as const;

type EmitParams = {
  supabase: SupabaseClient<Database>;
  escolaId: string;
  matriculaId: string;
  dataHoraEfetivacao: string;
  tipoOperacao?: "matricula" | "rematricula";
  observacao?: string;
  itensPagos?: Array<{
    descricao: string;
    valor: number;
    tipo?: "mensalidade" | "servico";
  }>;
  createdBy?: string | null;
  audit?: {
    portal: "admin_escola" | "secretaria" | "financeiro" | "professor" | "aluno" | "super_admin" | "outro";
    acao: string;
  };
};

type EmitSuccess = {
  ok: true;
  reused?: boolean;
  docId: string;
  publicId: string;
  hash: string;
  printUrl: string;
};

type EmitError = {
  ok: false;
  status: number;
  error: string;
  currentStatus?: string;
};

export type EmitComprovanteResult = EmitSuccess | EmitError;

export async function emitirComprovanteMatricula({
  supabase,
  escolaId,
  matriculaId,
  dataHoraEfetivacao,
  tipoOperacao = "matricula",
  observacao,
  itensPagos = [],
  createdBy,
  audit,
}: EmitParams): Promise<EmitComprovanteResult> {
  const { data: matricula, error: matriculaError } = await supabase
    .from("matriculas")
    .select(`
      id,
      escola_id,
      aluno_id,
      turma_id,
      ano_letivo,
      status,
      created_at,
      updated_at,
      data_matricula,
      alunos ( 
        id, nome, nome_completo, bi_numero, 
        pai_nome, mae_nome, data_nascimento, 
        naturalidade, provincia, endereco,
        encarregado_nome, encarregado_telefone
      ),
      turmas ( 
        id, nome, turno,
        classes ( nome ),
        cursos ( nome )
      )
    `)
    .eq("escola_id", escolaId)
    .eq("id", matriculaId)
    .single();

  if (matriculaError || !matricula) {
    return { ok: false, status: 404, error: "Matrícula não encontrada." };
  }

  // Fetch mensalidades
  const { data: mensalidades } = await supabase
    .from("mensalidades")
    .select("mes_referencia, ano_referencia, valor, valor_previsto, valor_pago_total, data_vencimento, data_pagamento_efetiva, status")
    .eq("matricula_id", matriculaId)
    .eq("antes_do_inicio", false)
    .order("data_vencimento", { ascending: true });

  const statusMatricula = String(matricula.status ?? "").toLowerCase();
  if (!FINAL_STATUSES.includes(statusMatricula as (typeof FINAL_STATUSES)[number])) {
    return {
      ok: false,
      status: 422,
      error: "Comprovante só pode ser emitido para matrícula em estado final.",
      currentStatus: statusMatricula,
    };
  }

  const { data: existingDoc } = await supabase
    .from("documentos_emitidos")
    .select("id, public_id, hash_validacao, created_at")
    .eq("escola_id", escolaId)
    .eq("aluno_id", String(matricula.aluno_id))
    .eq("tipo", "comprovante_matricula")
    .contains("dados_snapshot", { matricula_id: matriculaId })
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingDoc) {
    if (audit) {
      recordAuditServer({
        escolaId,
        portal: audit.portal,
        acao: audit.acao === "COMPROVANTE_MATRICULA_AUTOEMITIDO"
          ? "COMPROVANTE_MATRICULA_REUTILIZADO"
          : audit.acao,
        entity: "documentos_emitidos",
        entityId: existingDoc.id,
        details: {
          matriculaId,
          alunoId: String(matricula.aluno_id),
          documento_public_id: existingDoc.public_id,
          documento_hash: existingDoc.hash_validacao,
          status_final_matricula: statusMatricula,
          data_hora_efetivacao: dataHoraEfetivacao,
          reused: true,
        },
      }).catch(() => null);
    }
    return {
      ok: true,
      reused: true,
      docId: existingDoc.id,
      publicId: existingDoc.public_id,
      hash: existingDoc.hash_validacao,
      printUrl: `/secretaria/documentos/${existingDoc.id}/comprovante-matricula/print`,
    };
  }

  const { data: numeroSequencial, error: numeroError } = await supabase.rpc("next_documento_numero", {
    p_escola_id: escolaId,
  });
  if (numeroError) {
    return { ok: false, status: 400, error: numeroError.message };
  }

  const hashBase = `${randomUUID()}-${matriculaId}-${Date.now()}`;
  const hashValidacao = createHash("sha256").update(hashBase).digest("hex");
  const aluno = (matricula as any).alunos ?? {};
  const turma = (matricula as any).turmas ?? {};

  const snapshot = {
    tipo_documento: "comprovante_matricula",
    tipo_operacao: tipoOperacao,
    matricula_id: matriculaId,
    aluno_id: String(matricula.aluno_id),
    aluno_nome: aluno.nome_completo || aluno.nome || "",
    aluno_bi: aluno.bi_numero || null,
    aluno_pai: aluno.pai_nome || null,
    aluno_mae: aluno.mae_nome || null,
    aluno_nascimento: aluno.data_nascimento || null,
    aluno_naturalidade: aluno.naturalidade || null,
    aluno_provincia: aluno.provincia || null,
    aluno_endereco: aluno.endereco || null,
    encarregado_nome: aluno.encarregado_nome || null,
    encarregado_telefone: aluno.encarregado_telefone || null,
    turma_id: matricula.turma_id ?? null,
    turma_nome: turma.nome || null,
    turma_turno: turma.turno || null,
    classe_nome: turma.classes?.nome || null,
    curso_nome: turma.cursos?.nome || null,
    ano_letivo: matricula.ano_letivo ?? null,
    status_final_matricula: statusMatricula,
    data_hora_efetivacao: dataHoraEfetivacao,
    observacao: observacao ?? null,
    emitido_em: new Date().toISOString(),
    numero_sequencial: numeroSequencial ?? null,
    hash_validacao: hashValidacao,
    mensalidades: (mensalidades || []).map(m => ({
      mes: m.mes_referencia,
      ano: m.ano_referencia,
      valor: m.valor,
      valor_previsto: m.valor_previsto,
      valor_pago_total: m.valor_pago_total,
      vencimento: m.data_vencimento,
      pago_em: m.data_pagamento_efetiva,
      status: m.status
    })),
    valor_total_anual: (mensalidades || []).reduce((acc, m) => acc + Number(m.valor), 0),
    itens_pagos_balcao: itensPagos
      .filter((item) => item.descricao.trim() && Number.isFinite(item.valor) && item.valor > 0)
      .map((item) => ({
        descricao: item.descricao.trim(),
        valor: Number(item.valor),
        tipo: item.tipo ?? "servico",
      })),
    total_pago_balcao: itensPagos.reduce(
      (total, item) => total + (Number.isFinite(item.valor) && item.valor > 0 ? Number(item.valor) : 0),
      0,
    ),
  };

  const { data: doc, error: docError } = await supabase
    .from("documentos_emitidos")
    .insert({
      escola_id: escolaId,
      aluno_id: String(matricula.aluno_id),
      numero_sequencial: numeroSequencial ?? null,
      tipo: "comprovante_matricula" as Database["public"]["Tables"]["documentos_emitidos"]["Row"]["tipo"],
      dados_snapshot: snapshot as Database["public"]["Tables"]["documentos_emitidos"]["Row"]["dados_snapshot"],
      created_by: createdBy ?? null,
      hash_validacao: hashValidacao,
    })
    .select("id, public_id, hash_validacao")
    .single();

  if (docError || !doc) {
    return { ok: false, status: 400, error: docError?.message || "Falha ao emitir comprovante." };
  }

  if (audit) {
    recordAuditServer({
      escolaId,
      portal: audit.portal,
      acao: audit.acao,
      entity: "documentos_emitidos",
      entityId: doc.id,
      details: {
        matriculaId,
        alunoId: String(matricula.aluno_id),
        documento_public_id: doc.public_id,
        documento_hash: doc.hash_validacao,
        status_final_matricula: statusMatricula,
        data_hora_efetivacao: dataHoraEfetivacao,
        observacao: observacao ?? null,
        reused: false,
      },
    }).catch(() => null);
  }

  return {
    ok: true,
    docId: doc.id,
    publicId: doc.public_id,
    hash: doc.hash_validacao,
    printUrl: `/secretaria/documentos/${doc.id}/comprovante-matricula/print`,
  };
}
