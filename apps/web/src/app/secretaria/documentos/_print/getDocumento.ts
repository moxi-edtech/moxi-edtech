import "server-only";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_DOCUMENTOS_ROLE_GROUP } from "@/lib/roles";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { resolveAuthorizedStudentIds } from "@/lib/portalAlunoAuth";
import { lerTerritorioEscola } from "@/lib/documentos/escolaTerritorio.server";
import { resolverTerritorioEscola } from "@/lib/documentos/escolaTerritorio";

export type DocumentoSnapshot = {
  escola_nome?: string | null;
  aluno_id: string;
  aluno_nome?: string | null;
  aluno_bi?: string | null;
  matricula_id?: string | null;
  turma_id?: string | null;
  turma_nome?: string | null;
  turma_turno?: string | null;
  classe_nome?: string | null;
  curso_nome?: string | null;
  ano_letivo?: number | null;
  tipo_documento?: string | null;
  numero_sequencial?: number | null;
  hash_validacao?: string | null;
  escola_logo_url?: string | null;
  escola_provincia_codigo?: string | null;
  escola_municipio_codigo?: string | null;
  escola_banco?: string | null;
  escola_titular_conta?: string | null;
  escola_iban?: string | null;
  escola_kwik_chave?: string | null;
};

export type DocumentoEmitido = {
  print_count?: number | null;
  last_printed_at?: string | null;
  id: string;
  public_id: string;
  escola_id: string;
  aluno_id?: string | null;
  mensalidade_id?: string | null;
  tipo: string;
  created_at: string;
  hash_validacao?: string | null;
  dados_snapshot: DocumentoSnapshot;
};

function normalizeCustomLogoUrl(value: string | null | undefined) {
  const trimmed = value?.trim();
  if (!trimmed) return null;

  try {
    const pathname = trimmed.startsWith("http")
      ? new URL(trimmed).pathname
      : trimmed;
    const normalizedPath = pathname.toLowerCase();
    if (
      normalizedPath === "/insignia_med.png" ||
      normalizedPath.endsWith("/insignia_med.png")
    ) {
      return null;
    }
  } catch {
    if (trimmed.toLowerCase().includes("insignia_med.png")) return null;
  }

  return trimmed;
}

export async function getDocumentoEmitido(
  docId: string,
  opts?: { requireStudentOwnership?: boolean }
) {
  const supabase = await supabaseServerTyped();
  const { data: auth } = await supabase.auth.getUser();
  const user = auth?.user;

  if (!user) {
    return { error: "Não autenticado" } as const;
  }

  const { data: doc, error } = await supabase
    .from("documentos_emitidos")
    .select("id, public_id, escola_id, aluno_id, mensalidade_id, tipo, created_at, dados_snapshot, numero_sequencial, hash_validacao, print_count, last_printed_at")
    .eq("id", docId)
    .is("revoked_at", null)
    .single();

  if (error || !doc) {
    return { error: "Documento não encontrado" } as const;
  }

  const escolaId = await resolveEscolaIdForUser(supabase as any, user.id, doc.escola_id as string);
  if (!escolaId || escolaId !== doc.escola_id) {
    return { error: "Sem permissão" } as const;
  }

  // Os recibos administrativos contêm dados financeiros pessoais: pertencer
  // à escola não equivale a ter permissão para consultar os recibos de todos.
  // O portal do aluno mantém a verificação de titularidade própria abaixo.
  if (doc.tipo === "recibo" && !opts?.requireStudentOwnership) {
    const guard = await requireRoleInSchool({
      supabase,
      escolaId: doc.escola_id,
      roles: ["secretaria", "financeiro", "secretaria_financeiro", "admin_financeiro", "admin_secretaria", "admin", "admin_escola", "staff_admin", "diretor"],
    });
    if (guard.error) return { error: "Sem permissão" } as const;
  }

  if (!opts?.requireStudentOwnership && ["certificado", "historico", "declaracao_notas", "declaracao_frequencia", "cartao_estudante", "ficha_inscricao", "comprovante_matricula", "boletim_trimestral"].includes(doc.tipo)) {
    const authz = await requireRoleInSchool({
      supabase,
      escolaId: doc.escola_id,
      roles: [...K12_DOCUMENTOS_ROLE_GROUP],
    });
    if (authz.error) return { error: "Sem permissão" } as const;
  }

  if (opts?.requireStudentOwnership) {
    const authorizedIds = await resolveAuthorizedStudentIds({
      supabase,
      userId: user.id,
      escolaId: doc.escola_id,
      userEmail: user.email,
    });
    if (!doc.aluno_id || !authorizedIds.includes(doc.aluno_id)) {
      return { error: "Sem permissão" } as const;
    }
  }

  const rawSnapshot = doc.dados_snapshot;
  const snapshot =
    rawSnapshot && typeof rawSnapshot === "object" && !Array.isArray(rawSnapshot)
      ? (rawSnapshot as DocumentoSnapshot)
      : ({} as DocumentoSnapshot);

  const snapshotLogoUrl = normalizeCustomLogoUrl(snapshot.escola_logo_url);
  const hasSnapshotPaymentBranding =
    Boolean(snapshot.escola_banco?.trim()) ||
    Boolean(snapshot.escola_titular_conta?.trim()) ||
    Boolean(snapshot.escola_iban?.trim()) ||
    Boolean(snapshot.escola_kwik_chave?.trim());
  const needsLiveBranding = !snapshotLogoUrl || !hasSnapshotPaymentBranding;
  const needsLiveSchoolName = !snapshot.escola_nome?.trim();

  // Território do cabeçalho: snapshot da emissão tem precedência
  // (documento histórico não muda se a escola mudar de localização);
  // documentos antigos sem snapshot lêem o registo canónico actual.
  // Nunca naturalidade/província do aluno.
  const territorioSnapshot = resolverTerritorioEscola(
    snapshot.escola_provincia_codigo,
    snapshot.escola_municipio_codigo,
  );
  const [escolaInfoResult, brandingResult, territorioLive] = await Promise.all([
    needsLiveSchoolName
      ? supabase
          .from("vw_escola_info" as any)
          .select("nome")
          .eq("escola_id", doc.escola_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    needsLiveBranding
      ? (supabase as any).rpc("get_escola_document_branding", {
          p_escola_id: doc.escola_id,
        })
      : Promise.resolve({ data: null }),
    territorioSnapshot.provinciaCodigo
      ? Promise.resolve(territorioSnapshot)
      : lerTerritorioEscola(supabase, doc.escola_id),
  ]);
  const territorio = territorioSnapshot.provinciaCodigo ? territorioSnapshot : territorioLive;

  const escolaInfoRow = (escolaInfoResult?.data ?? null) as { nome?: string | null } | null;
  const brandingRow = brandingResult?.data ?? null;
  const escolaRow = (Array.isArray(brandingRow) ? brandingRow[0] : brandingRow) as {
    escola_id?: string | null;
    validation_base_url?: string | null;
    logo_url?: string | null;
    dados_pagamento?: Record<string, unknown> | null;
  } | null;
  const rawLogoUrl =
    normalizeCustomLogoUrl(escolaRow?.logo_url) || snapshotLogoUrl;
  const rawPagamento =
    (escolaRow?.dados_pagamento as Record<string, unknown> | null) ??
    ({
      banco: snapshot.escola_banco ?? null,
      titular_conta: snapshot.escola_titular_conta ?? null,
      iban: snapshot.escola_iban ?? null,
      kwik_chave: snapshot.escola_kwik_chave ?? null,
    } as Record<string, unknown>);

  return {
    actor: { id: user.id },
    doc: {
      id: doc.id,
      public_id: doc.public_id,
      escola_id: doc.escola_id,
      aluno_id: doc.aluno_id ?? null,
      mensalidade_id: doc.mensalidade_id ?? null,
      tipo: doc.tipo,
      created_at: doc.created_at,
      hash_validacao: doc.hash_validacao ?? null,
      print_count: doc.print_count ?? 0,
      last_printed_at: doc.last_printed_at ?? null,
      dados_snapshot: {
        ...snapshot,
        hash_validacao: snapshot.hash_validacao ?? doc.hash_validacao ?? null,
        numero_sequencial: doc.numero_sequencial ?? snapshot.numero_sequencial ?? null,
      },
    },
    escolaNome: snapshot.escola_nome?.trim() || escolaInfoRow?.nome || "Escola",
    escolaProvinciaCodigo: territorio.provinciaCodigo,
    escolaMunicipioCodigo: territorio.municipioCodigo,
    validationBaseUrl: escolaRow?.validation_base_url ?? null,
    logoUrl: rawLogoUrl,
    dadosPagamento: rawPagamento
      ? {
          banco: typeof rawPagamento.banco === "string" ? rawPagamento.banco : null,
          titular_conta: typeof rawPagamento.titular_conta === "string" ? rawPagamento.titular_conta : null,
          iban: typeof rawPagamento.iban === "string" ? rawPagamento.iban : null,
          kwik_chave: typeof rawPagamento.kwik_chave === "string" ? rawPagamento.kwik_chave : null,
        }
      : null,
  } as const;
}
