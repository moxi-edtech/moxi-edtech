import { enforceScheduledAdmissionReadiness } from "@/lib/admissoes/public-cycle-server";
// apps/web/src/app/api/public/admissoes/[escolaSlug]/candidatar/route.ts
import { initialAdmissionState } from "@/lib/admissoes/admission-state";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
import { resolveEscolaParam } from "@/lib/tenant/resolveEscolaParam";
import { resolvePublicAdmissionCycle } from "@/lib/admissoes/reserva";
import { normalizeAdmissionShift } from "@/lib/admissoes/public-academic-options";
import type { Json } from "~types/supabase";

const CandidaturaSchema = z.object({
  // Dados do Candidato (Aluno)
  nome_completo: z.string().trim().min(5, "Nome completo deve ter pelo menos 5 caracteres"),
  tipo_documento: z.string().optional().default("BI"),
  numero_documento: z.string().trim().optional().nullable().transform(v => v === "" ? null : v),
  email: z.string().trim().email("Email inválido").optional().nullable().or(z.literal("")).transform(v => v === "" ? null : v),
  telefone: z.string().trim().min(7, "Telefone inválido").optional().nullable().or(z.literal("")).transform(v => v === "" ? null : v),
  data_nascimento: z.string().optional().nullable().transform(v => v === "" ? null : v),
  sexo: z.enum(["M", "F", "O", "N"]).optional().nullable().or(z.literal("")).transform(v => v === "" ? null : v),
  pai_nome: z.string().trim().max(160).optional().nullable().transform(v => v === "" ? null : v),
  mae_nome: z.string().trim().max(160).optional().nullable().transform(v => v === "" ? null : v),
  
  // Dados do Encarregado
  responsavel_nome: z.string().trim().min(5, "Nome do responsável deve ter pelo menos 5 caracteres"),
  responsavel_contato: z.string().trim().min(7, "Contato do responsável inválido"),
  
  // Dados Acadêmicos Pretendidos
  curso_id: z.string().uuid("Nível de ensino obrigatório"),
  classe_id: z.string().uuid().optional().nullable().or(z.literal("")).transform(v => v === "" ? null : v),
  ano_letivo: z.coerce.number().int().optional().nullable(),
  turma_preferencial_id: z.string().uuid().optional().nullable().or(z.literal("")).transform(v => v === "" ? null : v),
  turno: z.string().optional().nullable().transform(v => v === "" ? null : v),

  // Anti-spam (Honeypot)
  hp_field: z.string().max(0).optional(), // Deve estar vazio

  // Documentos e Metadados
  draftId: z.string().uuid().optional(),
  documentos: z.record(z.string()).optional(),
  campos_extras: z.record(z.unknown()).optional(),
});

function normalizeName(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
}

function normalizePhone(value: string | null | undefined) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length === 9) return `244${digits}`;
  if (digits.length > 9 && !digits.startsWith("244")) return `244${digits}`;
  return digits;
}

function normalizeDocument(value: string | null | undefined) {
  const normalized = String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]/g, "")
    .toUpperCase();
  return normalized || null;
}

function toJsonObject(record: Record<string, unknown> | undefined): Json {
  const out: { [key: string]: Json | undefined } = {};
  for (const [key, value] of Object.entries(record ?? {})) {
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null
    ) {
      out[key] = value;
    }
  }
  return out;
}

function isJsonRecord(value: Json | null | undefined): value is Record<string, Json> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function getRequiredDocumentIds(config: Json | null | undefined) {
  if (!isJsonRecord(config)) return [];
  const required = config.documentos_obrigatorios;
  if (!Array.isArray(required)) return [];
  return Array.from(
    new Set(
      required.filter((item): item is string =>
        typeof item === "string" && /^[a-z0-9_-]{1,120}$/.test(item)
      )
    )
  );
}

function isSafeDraftDocumentPath(path: string, escolaId: string, draftId: string) {
  if (path.includes("..") || path.startsWith("/") || path.includes("\\")) return false;
  return path.startsWith(`${escolaId}/${draftId}/`);
}

async function admissionDocumentExists(path: string, escolaId: string, draftId: string) {
  if (!isSafeDraftDocumentPath(path, escolaId, draftId)) return false;

  const fileName = path.split("/").pop();
  if (!fileName) return false;

  const supabase = supabaseServerRole();
  const { data, error } = await supabase.storage
    .from("candidaturas")
    .list(`${escolaId}/${draftId}`, { limit: 100, search: fileName });

  if (error) {
    console.error("[Public Admission Document Validation Error]:", error);
    return false;
  }

  return (data ?? []).some((item) => item.name === fileName);
}

type PostgrestLikeError = {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
};

type DisponibilidadePublica = "disponivel" | "ultimas_vagas" | "lista_espera";

function disponibilidadePublica(capacidade: number | null, matriculadosAtivos: number): DisponibilidadePublica {
  if (capacidade === null) return "disponivel";
  const vagas = capacidade - matriculadosAtivos;
  if (vagas <= 0) return "lista_espera";
  if (vagas <= 5) return "ultimas_vagas";
  return "disponivel";
}

function duplicateAdmissionResponse(error: PostgrestLikeError) {
  if (error.code !== "23505") return null;

  const text = `${error.message ?? ""} ${error.details ?? ""} ${error.hint ?? ""}`;
  if (
    text.includes("ux_candidaturas_doc_normalizado") ||
    text.includes("ux_candidaturas_pre_doc_normalizado")
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "ADMISSION_DUPLICATE_DOCUMENT",
        error: "Já existe uma candidatura com este documento para este nível de ensino e ano letivo.",
      },
      { status: 409 }
    );
  }

  if (
    text.includes("ux_candidaturas_resp_phone_nome_normalizado") ||
    text.includes("ux_candidaturas_pre_resp_phone_nome_normalizado")
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "ADMISSION_DUPLICATE_GUARDIAN_CONTACT",
        error: "Já existe uma candidatura com este nome e contato do encarregado para este nível de ensino e ano letivo.",
      },
      { status: 409 }
    );
  }

  if (
    text.includes("ux_candidaturas_phone_nome_normalizado") ||
    text.includes("ux_candidaturas_pre_phone_nome_normalizado")
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "ADMISSION_DUPLICATE_STUDENT_CONTACT",
        error: "Já existe uma candidatura com este nome e telefone do aluno para este nível de ensino e ano letivo.",
      },
      { status: 409 }
    );
  }

  return NextResponse.json(
    {
      ok: false,
      code: "ADMISSION_DUPLICATE",
      error: "Já existe uma candidatura com estes dados para este nível de ensino e ano letivo.",
    },
    { status: 409 }
  );
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ escolaSlug: string }> }
) {
  try {
    const { escolaSlug } = await params;
    const body = await req.json();

    // 1. Validate Payload (Allowlist via Zod)
    const validation = CandidaturaSchema.safeParse(body);
    if (!validation.success) {
      // Se for erro no honeypot, retornar sucesso falso para desencorajar bots
      const isHoneypotError = validation.error.issues.some(i => i.path.includes("hp_field"));
      if (isHoneypotError) {
        return NextResponse.json({ ok: true, message: "Inscrição processada." }, { status: 201 });
      }

      return NextResponse.json(
        { ok: false, error: validation.error.issues[0]?.message || "Dados inválidos" },
        { status: 400 }
      );
    }
    const data = validation.data;

    // 2. Resolve School
    const supabase = supabaseServerRole();
    const { escolaId } = await resolveEscolaParam(supabase, escolaSlug);

    if (!escolaId) {
      return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 404 });
    }

    const { data: escolaConfig, error: escolaConfigError } = await supabase
      .from("escolas")
      .select("status, config_portal_admissao")
      .eq("id", escolaId)
      .maybeSingle();

    if (escolaConfigError) {
      console.error("[Public Admission Config Error]:", escolaConfigError);
      return NextResponse.json({ ok: false, error: "Erro ao validar configuração da escola." }, { status: 500 });
    }
    if (!escolaConfig || escolaConfig.status !== "ativa") {
      return NextResponse.json(
        { ok: false, error: "Esta escola não está aceitando novas inscrições online no momento." },
        { status: 403 }
      );
    }

    const { data: activeYearRow, error: activeYearError } = await supabase.from("anos_letivos")
      .select("ano, ativo").eq("escola_id", escolaId)
      .order("ativo", { ascending: false }).order("ano", { ascending: false }).limit(1).maybeSingle();
    if (activeYearError) throw activeYearError;
    const actualYear = activeYearRow?.ativo ? activeYearRow.ano : null;
    const intake = await enforceScheduledAdmissionReadiness(supabase, escolaId, resolvePublicAdmissionCycle(escolaConfig.config_portal_admissao, actualYear, activeYearRow?.ano ?? null));
    const isPreCandidatura = intake.pre;
    const modoPortalAdmissoes = isPreCandidatura ? "pre_candidatura_proximo_ano" : "ingresso_imediato";
    const anoLetivo = isPreCandidatura ? null : intake.year;
    if (!isPreCandidatura && !intake.open) {
      return NextResponse.json({ ok: false, code: "ADMISSION_FORMAL_NOT_OPEN", error: "Os pedidos de matrícula ainda não estão abertos." }, { status: 409 });
    }
    if ((intake.cutover || data.ano_letivo != null) && (data.ano_letivo ?? null) !== anoLetivo) {
      return NextResponse.json({ ok: false, code: "ADMISSION_YEAR_CHANGED", error: "O ano dos novos pedidos mudou. Reabra o formulário para ver a oferta do novo ano." }, { status: 409 });
    }
    const requiredDocumentIds = isPreCandidatura ? [] : getRequiredDocumentIds(escolaConfig?.config_portal_admissao);
    if (requiredDocumentIds.length > 0) {
      if (!data.draftId) {
        return NextResponse.json(
          { ok: false, error: "Envie os documentos obrigatórios antes de finalizar a inscrição." },
          { status: 400 }
        );
      }

      const documents = data.documentos ?? {};
      const missingDocumentId = requiredDocumentIds.find((id) => !documents[id]);
      if (missingDocumentId) {
        return NextResponse.json(
          { ok: false, error: "Existem documentos obrigatórios pendentes." },
          { status: 400 }
        );
      }

      const invalidDocumentId = requiredDocumentIds.find((id) => {
        const path = documents[id];
        return typeof path !== "string" || !isSafeDraftDocumentPath(path, escolaId, data.draftId as string);
      });
      if (invalidDocumentId) {
        return NextResponse.json(
          { ok: false, error: "Documento obrigatório inválido." },
          { status: 400 }
        );
      }

      for (const id of requiredDocumentIds) {
        const exists = await admissionDocumentExists(documents[id], escolaId, data.draftId);
        if (!exists) {
          return NextResponse.json(
            { ok: false, error: "Documento obrigatório inválido ou não encontrado." },
            { status: 400 }
          );
        }
      }
    }

    // Academic scope comes from the current school and its configured admission year.
    const [courseCheck, classeRes] = await Promise.all([
      supabase.from("cursos").select("id, nome").eq("id", data.curso_id).eq("escola_id", escolaId).maybeSingle(),
      data.classe_id ? supabase.from("classes").select("id, nome, curso_id").eq("id", data.classe_id).eq("escola_id", escolaId).maybeSingle() : Promise.resolve({ data: null, error: null }),
    ]);
    if (courseCheck.error || classeRes.error) throw new Error("Falha ao validar a oferta académica.");
    const classeCheck = classeRes.data;
    if (!courseCheck.data) return NextResponse.json({ ok: false, error: "Curso inválido para esta escola." }, { status: 400 });
    if (data.classe_id && (!classeCheck || classeCheck.curso_id !== data.curso_id)) return NextResponse.json({ ok: false, error: "Classe inválida para o curso." }, { status: 400 });
    if ((isPreCandidatura || !data.turma_preferencial_id) && !data.classe_id) return NextResponse.json({ ok: false, error: "Seleccione a classe pretendida." }, { status: 400 });
    const shift = normalizeAdmissionShift(data.turno);
    if (data.turno && !shift) return NextResponse.json({ ok: false, error: "Turno inválido." }, { status: 400 });
    data.turno = shift;
    let disponibilidade: DisponibilidadePublica = "disponivel";
    if (isPreCandidatura) {
      data.turma_preferencial_id = null;
    } else {
      if (!data.turma_preferencial_id && !shift) return NextResponse.json({ ok: false, error: "Seleccione o turno pretendido." }, { status: 400 });
      // The browser never needs official turma identifiers. Resolve an internal
      // preference on submission only; the canonical approval/conversion still
      // controls reservation and matriculation. Legacy submissions stay valid.
      let query = supabase.from("turmas").select("id, curso_id, classe_id, ano_letivo, turno, capacidade_maxima")
        .eq("escola_id", escolaId).eq("curso_id", data.curso_id).eq("ano_letivo", anoLetivo!)
        .eq("status_validacao", "ativo").order("id", { ascending: true });
      if (data.classe_id) query = query.eq("classe_id", data.classe_id);
      if (data.turma_preferencial_id) query = query.eq("id", data.turma_preferencial_id);
      const { data: rows, error: turmaError } = await query.limit(51);
      if (turmaError) throw turmaError;
      if ((rows?.length ?? 0) > 50) return NextResponse.json({ ok: false, error: "Oferta em actualização. Contacte a secretaria." }, { status: 409 });
      const matches = (rows ?? []).filter(t => !shift || normalizeAdmissionShift(t.turno) === shift);
      if (!matches.length) return NextResponse.json({ ok: false, error: "Classe ou turno indisponível para este ano lectivo." }, { status: 409 });
      let chosen = matches[0];
      disponibilidade = "lista_espera";
      // Check only the requested class/shift and stop at the first eligible
      // preference. No occupancy RPCs at page load. No reservation here.
      for (const turma of matches) {
        const { data: occupancy, error } = await supabase.rpc("admissao_turma_ocupacao_reservada", { p_escola_id: escolaId, p_turma_id: turma.id });
        if (error) throw error;
        const current = disponibilidadePublica(turma.capacidade_maxima, occupancy ?? 0);
        if (current !== "lista_espera") { chosen = turma; disponibilidade = current; break; }
      }
      data.turma_preferencial_id = chosen.id;
      data.classe_id = chosen.classe_id ?? data.classe_id;
      data.turno = normalizeAdmissionShift(chosen.turno) ?? shift;
    }
    const nomeNormalizado = normalizeName(data.nome_completo);
    const telefoneNormalizado = normalizePhone(data.telefone);
    const responsavelContatoNormalizado = normalizePhone(data.responsavel_contato);
    const documentoNormalizado = normalizeDocument(data.numero_documento);
    const statusInicial = initialAdmissionState(isPreCandidatura, disponibilidade === "lista_espera");

    const dedupeBase = () => {
      let query = supabase
        .from("candidaturas")
        .select("id, protocolo_publico")
        .eq("escola_id", escolaId)
        .eq("curso_id", data.curso_id)
        .limit(1);
      query = anoLetivo === null ? query.is("ano_letivo", null) : query.eq("ano_letivo", anoLetivo);
      return query;
    };

    let existing: { id: string; protocolo_publico: string | null } | null = null;

    if (documentoNormalizado) {
      const { data: existingByDocument } = await dedupeBase()
        .eq("documento_normalizado", documentoNormalizado)
        .maybeSingle();
      existing = existingByDocument;
    }

    if (!existing && responsavelContatoNormalizado) {
      const { data: existingByGuardianPhone } = await dedupeBase()
        .eq("responsavel_contato_normalizado", responsavelContatoNormalizado)
        .eq("nome_normalizado", nomeNormalizado)
        .maybeSingle();
      existing = existingByGuardianPhone;
    }

    if (!existing && telefoneNormalizado) {
      const { data: existingByStudentPhone } = await dedupeBase()
        .eq("telefone_normalizado", telefoneNormalizado)
        .eq("nome_normalizado", nomeNormalizado)
        .maybeSingle();
      existing = existingByStudentPhone;
    }

    // Fallback legacy para candidaturas antigas sem colunas normalizadas.
    if (!existing && documentoNormalizado) {
      const { data: existingByDocumentJson } = await dedupeBase()
        .contains("dados_candidato", { documento_normalizado: documentoNormalizado })
        .maybeSingle();
      existing = existingByDocumentJson;
    }

    if (!existing && responsavelContatoNormalizado) {
      const { data: existingByGuardianPhoneJson } = await dedupeBase()
        .contains("dados_candidato", { responsavel_contato_normalizado: responsavelContatoNormalizado })
        .contains("dados_candidato", { nome_normalizado: nomeNormalizado })
        .maybeSingle();
      existing = existingByGuardianPhoneJson;
    }

    if (!existing && telefoneNormalizado) {
      const { data: existingByStudentPhoneJson } = await dedupeBase()
        .contains("dados_candidato", { telefone_normalizado: telefoneNormalizado })
        .contains("dados_candidato", { nome_normalizado: nomeNormalizado })
        .maybeSingle();
      existing = existingByStudentPhoneJson;
    }

    // Fallback legado anterior aos normalizados.
    if (!existing) {
      let existingLegacyQuery = supabase
        .from("candidaturas")
        .select("id, protocolo_publico")
        .eq("escola_id", escolaId)
        .eq("nome_candidato", data.nome_completo)
        .eq("curso_id", data.curso_id)
        .contains("dados_candidato", { responsavel_contato: data.responsavel_contato });
      existingLegacyQuery = anoLetivo === null
        ? existingLegacyQuery.is("ano_letivo", null)
        : existingLegacyQuery.eq("ano_letivo", anoLetivo);
      const { data: existingLegacy } = await existingLegacyQuery.maybeSingle();
      existing = existingLegacy;
    }

    if (existing) {
      return NextResponse.json({
        ok: true,
        alreadyReceived: true,
        status: null,
        message: "Já recebemos uma inscrição com estes dados. Nossa secretaria entrará em contato em breve.",
        protocolo: existing.protocolo_publico,
      }, { status: 200 });
    }

    // 6. Insert Candidacy
    const draftId = data.draftId ?? crypto.randomUUID();
    const tempProtocol = draftId.split("-")[0].toUpperCase();
    const interesse: Record<string, Json> | null = isPreCandidatura
      ? {
          curso_id: data.curso_id,
          curso_nome: typeof courseCheck.data?.nome === "string" ? courseCheck.data.nome : null,
          classe_id: data.classe_id ?? null,
          classe_nome: classeCheck?.nome ?? null,
          turno: data.turno ?? null,
          ano_alvo_label: "Próximo ano letivo",
        }
      : null;
    const dadosCandidato: Record<string, Json> = {
      nome_completo: data.nome_completo,
      nome_normalizado: nomeNormalizado,
      tipo_documento: data.tipo_documento,
      numero_documento: data.numero_documento ?? null,
      documento_normalizado: documentoNormalizado,
      // Fallback para bi_numero para compatibilidade com Portal do Aluno
      // Se não houver número (ex: folha de 25 linhas), usamos o protocolo temporariamente
      bi_numero: data.numero_documento || `TEMP-${tempProtocol}`,
      email: data.email || null,
      telefone: data.telefone || null,
      telefone_normalizado: telefoneNormalizado,
      data_nascimento: data.data_nascimento || null,
      sexo: data.sexo || null,
      pai_nome: data.pai_nome || null,
      mae_nome: data.mae_nome || null,
      responsavel_nome: data.responsavel_nome,
      responsavel_contato: data.responsavel_contato,
      responsavel_contato_normalizado: responsavelContatoNormalizado,
      ano_letivo: anoLetivo,
      documentos: toJsonObject(data.documentos),
      campos_extras: toJsonObject(data.campos_extras),
      draft_id: draftId,
      modo_portal_admissoes: modoPortalAdmissoes,
      disponibilidade_submissao: disponibilidade,
      pre_candidatura: isPreCandidatura,
      ...(interesse ? { interesse } : {}),
    };
    const insertPayload = {
      escola_id: escolaId,
      curso_id: data.curso_id,
      ano_letivo: anoLetivo,
      status: statusInicial,
      source: "online",
      turma_preferencial_id: isPreCandidatura ? null : data.turma_preferencial_id || null,
      classe_id: data.classe_id ?? null,
      dados_candidato: dadosCandidato as any,
      nome_candidato: data.nome_completo,
      nome_normalizado: nomeNormalizado,
      documento_normalizado: documentoNormalizado,
      telefone_normalizado: telefoneNormalizado,
      responsavel_contato_normalizado: responsavelContatoNormalizado,
      turno: data.turno || null,
      protocolo_publico: null as any, // Let DB trigger handle it
    };

    const { data: candidatura, error: insertErr } = await supabase
      .from("candidaturas")
      .insert(insertPayload)
      .select("id, protocolo_publico")
      .single();

    if (insertErr) {
      console.error("[Public Candidacy Insert Error]:", insertErr);
      const duplicateResponse = duplicateAdmissionResponse(insertErr);
      if (duplicateResponse) return duplicateResponse;
      return NextResponse.json({ ok: false, error: "Erro ao processar sua inscrição. Tente novamente." }, { status: 500 });
    }

    await supabase.from("candidaturas_status_log").insert({
      escola_id: escolaId,
      candidatura_id: candidatura.id,
      from_status: null,
      to_status: statusInicial,
      motivo:
        statusInicial === "pre_candidatura"
          ? "Pré-candidatura pública para próximo ano recebida"
          :
        statusInicial === "lista_espera"
          ? "Candidatura pública em lista de espera por classe/turma lotada"
          : "Candidatura pública submetida",
      metadata: {
        source: "public_form",
        modo_portal_admissoes: modoPortalAdmissoes,
        turma_id: isPreCandidatura ? null : data.turma_preferencial_id ?? null,
        disponibilidade,
      },
    });

    // 7. Audit Log
    await supabase.from("audit_logs").insert({
      escola_id: escolaId,
      action: "CANDIDATURA_PUBLICA_CRIADA",
      entity: "candidaturas",
      entity_id: candidatura.id,
      portal: "portal_publico_k12",
      details: { 
        nome: data.nome_completo, 
        curso_id: data.curso_id,
        status: statusInicial,
        modo_portal_admissoes: modoPortalAdmissoes,
        disponibilidade,
        source: "public_form"
      }
    });

    // 8. Return generic success
    return NextResponse.json({ 
      ok: true, 
      message: isPreCandidatura
        ? "Pré-candidatura realizada com sucesso! A secretaria entrará em contato quando o próximo período estiver preparado."
        : "Inscrição realizada com sucesso! A secretaria entrará em contato em breve.",
      protocolo: candidatura.protocolo_publico,
      status: statusInicial,
    }, { status: 201 });

  } catch (err) {
    console.error("[Public Candidacy Error]:", err);
    return NextResponse.json({ ok: false, error: "Erro interno ao processar requisição" }, { status: 500 });
  }
}
