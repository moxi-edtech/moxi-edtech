import { formatDocumentoIdentificacao } from "@/lib/aluno/documento-identificacao";
import { kf2Range } from "@/lib/db/kf2";
import {
  alunoListFiltersSchema,
  type AlunoListFilters,
  type AlunoListItem,
} from "@/lib/schemas/aluno.schema";
import type { SupabaseClient } from "@supabase/supabase-js";

type ListOptions = {
  /** Select only academic fields before any mixed RPC or enrichment. */
  academicOnly?: boolean;
  includeFinanceiro?: boolean;
  includeResumo?: boolean;
  includeDocumento?: boolean;
  academicYearId?: string;
  /** Pré-seleção opcional para reduzir enriquecimento por lote em exportações filtradas. */
  matchingAlunoIds?: ReadonlySet<string>;
  /** Export scans one raw RPC batch at a time. */
  scanSingleBatch?: boolean;
};

type ListPage = {
  limit: number;
  offset: number;
  nextOffset: number | null;
  hasMore: boolean;
  nextCursor: { created_at: string; id: string } | null;
};

type ListResult = {
  items: AlunoListItem[];
  page: ListPage;
};

type MatriculaResumo = {
  id: string;
  aluno_id: string;
  status: string | null;
  turma_id: string | null;
  created_at: string | null;
  updated_at?: string | null;
  numero_chamada?: number | null;
  bolsa_integral?: boolean | null;
  bolsa_parcial_percentagem?: number | null;
};

type MensalidadeResumo = {
  aluno_id: string;
  status: string | null;
  data_vencimento: string | null;
  valor_previsto: number | null;
  valor: number | null;
  valor_pago_total: number | null;
};

const mapStatusForRpc = (status?: string | null) => {
  if (!status) return "ativo";
  const normalized = status.toLowerCase();
  if (normalized === "active") return "ativo";
  if (normalized === "archived") return "arquivado";
  return normalized;
};

export class InvalidAlunoFiltersError extends Error {}

export function parseAlunoListFilters(url: URL): AlunoListFilters {
  const cursor = url.searchParams.get("cursor");
  const [cursorCreatedAt, cursorId] = cursor ? cursor.split(",") : [];
  const parsed = alunoListFiltersSchema.safeParse({
    q: url.searchParams.get("q") || url.searchParams.get("search") || undefined,
    status: url.searchParams.get("status") || undefined,
    ano: url.searchParams.get("ano") || url.searchParams.get("ano_letivo") || undefined,
    turmaId: url.searchParams.get("turma_id") || url.searchParams.get("turmaId") || undefined,
    classeId: url.searchParams.get("classe_id") || undefined,
    turno: url.searchParams.get("turno") || undefined,
    bolsa: url.searchParams.get("bolsa") || undefined,
    documento: url.searchParams.get("documento") || undefined,
    limit: url.searchParams.get("limit") || url.searchParams.get("pageSize") || undefined,
    page: url.searchParams.get("page") || undefined,
    offset: url.searchParams.get("offset") || undefined,
    cursorCreatedAt: url.searchParams.get("cursor_created_at") || cursorCreatedAt || undefined,
    cursorId: url.searchParams.get("cursor_id") || cursorId || undefined,
    situacaoFinanceira: url.searchParams.get("situacao_financeira") || undefined,
    statusMatricula: url.searchParams.get("status_matricula") || undefined,
    orderBy: url.searchParams.get("order_by") || undefined,
    includeResumo: url.searchParams.get("includeResumo") === "1" || undefined,
  });

  if (!parsed.success) {
    throw new InvalidAlunoFiltersError("Filtros de alunos inválidos.");
  }

  return parsed.data;
}

// Normaliza os valores antigos (M/T/N) e descritivos sem confundir turmas.
function turnoCanonico(turno: string | null | undefined): "manha" | "tarde" | "noite" | null {
  const normalizado = (turno ?? "").trim().toLocaleLowerCase("pt-AO").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (normalizado === "m" || normalizado.startsWith("manha")) return "manha";
  if (normalizado === "t" || normalizado.startsWith("tarde")) return "tarde";
  if (normalizado === "n" || normalizado.startsWith("noite")) return "noite";
  return null;
}

export async function listAlunos(
  supabase: SupabaseClient,
  escolaId: string,
  filters: AlunoListFilters,
  options: ListOptions = {}
): Promise<ListResult> {
  if (options.academicOnly) return listAcademicAlunos(supabase, escolaId, filters, options.academicYearId);
  const hasCursor = Boolean(filters.cursorCreatedAt && filters.cursorId);
  const { limit, from } = kf2Range(filters.limit, hasCursor ? 0 : filters.offset ?? (filters.page ? (filters.page - 1) * (filters.limit || 20) : undefined));
  const status = mapStatusForRpc(filters.status);
  let targetAno = Number.isFinite(filters.ano) ? filters.ano : undefined;
  const pageLimit = Math.min(limit, 50);
  const includeResumo = options.includeResumo || Boolean(filters.includeResumo) || Boolean(filters.turmaId);
  const includeFinanceiro = Boolean(
    options.includeFinanceiro || filters.situacaoFinanceira || filters.statusMatricula || filters.turmaId || filters.classeId || filters.turno || filters.bolsa
  );

  if (!targetAno) {
    const { data: anoRow } = await supabase
      .from("anos_letivos")
      .select("ano")
      .eq("escola_id", escolaId)
      .eq("ativo", true)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (anoRow?.ano) {
      targetAno = Number(anoRow.ano);
    }
  }

  if (filters.turmaId) {
    // A rota de gestão de alunos não recebe academicYearId. Nunca comparar
    // session_id com string vazia: isso exclui todas as turmas válidas.
    const { data: turmaRow, error: turmaErr } = await supabase
      .from("turmas")
      .select("id, session_id, ano_letivo")
      .eq("id", filters.turmaId)
      .eq("escola_id", escolaId)
      .maybeSingle();
    if (turmaErr) throw turmaErr;
    // A turma tem de pertencer ao ano selecionado e, se fornecida, à
    // sessão oficial exata. Recusar divergências em vez de trocar de ano.
    if (!turmaRow?.session_id ||
        (options.academicYearId && turmaRow.session_id !== options.academicYearId) ||
        (targetAno && turmaRow.ano_letivo !== targetAno)) {
      return {
        items: [],
        page: { limit: pageLimit, offset: from, nextOffset: null, hasMore: false, nextCursor: null },
      };
    }
  }

  let items: AlunoListItem[] = [];
  let lastCursorItem: any = null;
  let batchCount = 0;
  let cursorCreated = filters.cursorCreatedAt ?? undefined;
  let cursorKey = filters.cursorId ?? undefined;
  let offset = hasCursor ? 0 : from;
  let exhausted = false;

  const includeDocumento = Boolean(options.includeDocumento || filters.documento);
  const needsPostFilter = Boolean(filters.documento || filters.turmaId || filters.classeId || filters.turno || filters.bolsa || filters.situacaoFinanceira || filters.statusMatricula);

  while (items.length < pageLimit) {
    const { data, error } = await supabase.rpc("secretaria_list_alunos_kf2", {
      p_escola_id: escolaId,
      p_status: status,
      p_q: filters.q ?? undefined,
      p_ano_letivo: targetAno ?? undefined,
      p_limit: pageLimit,
      p_offset: offset,
      p_cursor_created_at: cursorCreated,
      p_cursor_id: cursorKey,
    });

    if (error) throw error;

    const mapped = (data ?? []).map((row: any) => ({
      id: row.id,
      aluno_id: row.aluno_id ?? null,
      origem: row.origem ?? "aluno",
      nome: row.nome ?? null,
      email: row.email ?? null,
      responsavel: row.responsavel ?? null,
      telefone_responsavel: row.telefone_responsavel ?? null,
      status: row.status ?? null,
      created_at: row.created_at ?? null,
      numero_processo_login: row.numero_processo_login ?? null,
      numero_processo: row.numero_processo ?? null,
    }));

    if (mapped.length === 0) {
      exhausted = true;
      break;
    }

    lastCursorItem = mapped[mapped.length - 1];

    // A RPC KF2 mantém a paginação por cursor. Não fazer N consultas de
    // propinas/turmas para candidatos que nunca podem corresponder ao filtro.
    // O cursor continua a usar o lote bruto, nunca o subconjunto pré-selecionado.
    const scoped = options.matchingAlunoIds
      ? mapped.filter((row) => row.origem === "aluno" &&
          options.matchingAlunoIds!.has(row.aluno_id ?? row.id))
      : mapped;
    let enriched: AlunoListItem[] = scoped;
    const biPorRegisto = includeDocumento
      ? new Map<string, string | null>((data ?? []).map((row: any) => [row.id, row.bi_numero ?? null]))
      : null;
    if (includeDocumento) {
      enriched = enriched.map(row => row.origem === "aluno" ? row : {
        ...row,
        documento_identificacao: formatDocumentoIdentificacao({ bi_numero: biPorRegisto?.get(row.id) }),
      });
    }
    let alunoIds = scoped
      .filter((row) => row.origem === "aluno")
      .map((row) => row.aluno_id ?? row.id)
      .filter(Boolean) as string[];

    if (alunoIds.length > 0) {
      const { data: alunosDetails, error: alunosDetailsError } = await supabase
        .from("alunos")
        .select(
          "id, responsavel, responsavel_nome, responsavel_contato, encarregado_nome, encarregado_telefone, telefone_responsavel" +
          (includeDocumento ? ", tipo_documento, numero_documento, bi_numero" : "")
        )
        .in("id", alunoIds)
        .eq("escola_id", escolaId);

      if (includeDocumento && alunosDetailsError) throw alunosDetailsError;
      const responsavelMap = new Map(
        (alunosDetails ?? []).map((row: any) => [row.id, row])
      );

      enriched = enriched.map((row) => {
        if (row.origem !== "aluno") return row;
        const alunoId = row.aluno_id ?? row.id;
        const detail = responsavelMap.get(alunoId);
        if (!detail) return row;
        return {
          ...row,
          ...(includeDocumento ? {
            documento_identificacao: formatDocumentoIdentificacao({
              tipo_documento: detail.tipo_documento,
              numero_documento: detail.numero_documento,
              bi_numero: detail.bi_numero?.trim() || biPorRegisto?.get(row.id),
            }),
          } : {}),
          responsavel:
            row.responsavel ??
            detail.responsavel ??
            detail.responsavel_nome ??
            detail.encarregado_nome ??
            null,
          telefone_responsavel:
            row.telefone_responsavel ??
            detail.telefone_responsavel ??
            detail.responsavel_contato ??
            detail.encarregado_telefone ??
            null,
        };
      });
    }

    if (filters.documento === "sem") {
      // Ausência de leitura não equivale a ausência de documento.
      enriched = enriched.filter(row => row.documento_identificacao === null);
      alunoIds = enriched.filter(row => row.origem === "aluno").map(row => row.aluno_id ?? row.id);
    }

    if (includeResumo && alunoIds.length > 0) {
      const { data: resumoRows } = await supabase
        .from("vw_secretaria_alunos_resumo")
        .select("aluno_id, turma_nome, total_em_atraso")
        .in("aluno_id", alunoIds);

      const resumoByAluno = new Map(
        (resumoRows ?? []).map((row: any) => [row.aluno_id, row])
      );

      enriched = enriched.map((row) => {
        if (row.origem !== "aluno") return row;
        const alunoId = row.aluno_id ?? row.id;
        const resumo = resumoByAluno.get(alunoId);
        return {
          ...row,
          turma_nome: resumo?.turma_nome ?? null,
          total_em_atraso: Number(resumo?.total_em_atraso ?? 0),
        };
      });
    }

    if (includeFinanceiro && alunoIds.length > 0) {
      let matriculasQuery = supabase
        .from("matriculas")
        .select(
          "id, aluno_id, status, turma_id, created_at, updated_at, numero_chamada, session_id, bolsa_integral, bolsa_parcial_percentagem"
        )
        .eq("escola_id", escolaId)
        .in("aluno_id", alunoIds)
        .in("status", ["ativo", "ativa"])
        .order("updated_at", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false, nullsFirst: false });
      if (options.academicYearId) {
        matriculasQuery = matriculasQuery.eq("session_id", options.academicYearId);
      } else if (targetAno) {
        matriculasQuery = matriculasQuery.eq("ano_letivo", targetAno);
      }
      const { data: matriculas, error: matriculasError } = await matriculasQuery;
      if (matriculasError) throw matriculasError;

      const turmaIds = Array.from(
        new Set(
          ((matriculas as MatriculaResumo[] | null) ?? [])
            .map((row) => row.turma_id)
            .filter(Boolean)
        )
      ) as string[];

      const turmaMap = new Map<
        string,
        {
          nome: string | null;
          turma_codigo: string | null;
          ano_letivo: number | null;
          curso_nome: string | null;
          classe_id: string | null;
          classe_nome: string | null;
          turno: string | null;
        }
      >();

      if (turmaIds.length > 0) {
        const { data: turmas, error: turmasError } = await supabase
          .from("turmas")
          .select("id, nome, turma_codigo, ano_letivo, classe_id, turno, classes ( nome ), cursos ( nome )")
          .eq("escola_id", escolaId)
          .in("id", turmaIds);

        if (turmasError) throw turmasError;
        (turmas ?? []).forEach((row: any) => {
          const curso = Array.isArray(row.cursos) ? row.cursos[0] : row.cursos;
          const classe = Array.isArray(row.classes) ? row.classes[0] : row.classes;
          turmaMap.set(row.id, {
            nome: row.nome ?? null,
            turma_codigo: row.turma_codigo ?? null,
            ano_letivo: row.ano_letivo ?? null,
            curso_nome: curso?.nome ?? null,
            classe_id: row.classe_id ?? null,
            classe_nome: classe?.nome ?? null,
            turno: row.turno ?? null,
          });
        });
      }

      const matriculaMap = new Map<
        string,
        {
          status: string | null;
          turma_id: string | null;
          turma_nome: string | null;
          turma_codigo: string | null;
          turma_ano: number | null;
          turma_curso: string | null;
          classe_id: string | null;
          classe_nome: string | null;
          turno: string | null;
          bolsa_integral: boolean;
          bolseiro: boolean;
        }
      >();

      (matriculas as MatriculaResumo[] | null)?.forEach((row) => {
        if (!row?.aluno_id || matriculaMap.has(row.aluno_id)) return;
        const turma = row.turma_id ? turmaMap.get(row.turma_id) : null;
        matriculaMap.set(row.aluno_id, {
          status: row.status ?? null,
          turma_id: row.turma_id ?? null,
          turma_nome: turma?.nome ?? null,
          turma_codigo: turma?.turma_codigo ?? null,
          turma_ano: turma?.ano_letivo ?? null,
          turma_curso: turma?.curso_nome ?? null,
          classe_id: turma?.classe_id ?? null,
          classe_nome: turma?.classe_nome ?? null,
          turno: turma?.turno ?? null,
          bolsa_integral: row.bolsa_integral === true,
          bolseiro: row.bolsa_integral === true || Number(row.bolsa_parcial_percentagem ?? 0) > 0,
        });
      });

      const mensalidadeMap = new Map<
        string,
        { situacao: "em_dia" | "em_atraso" | "sem_registo"; meses: number; valor: number }
      >();

      const { data: mensalidades } = await supabase
        .from("mensalidades")
        .select("aluno_id, status, data_vencimento, valor_previsto, valor, valor_pago_total")
        .eq("escola_id", escolaId)
        .in("aluno_id", alunoIds);

      const today = new Date();
      (mensalidades as MensalidadeResumo[] | null)?.forEach((row) => {
        if (!row?.aluno_id) return;
        const entry = mensalidadeMap.get(row.aluno_id) ?? {
          situacao: "sem_registo" as const,
          meses: 0,
          valor: 0,
        };

        const dueDate = row.data_vencimento ? new Date(row.data_vencimento) : null;
        const statusValue = (row.status ?? "").toLowerCase();
        const isPago = statusValue === "pago" || statusValue === "isento" || statusValue === "cancelado";
        const isOverdue = !isPago && !!dueDate && dueDate < today;

        entry.situacao = entry.situacao === "sem_registo" ? "em_dia" : entry.situacao;
        if (isOverdue) {
          entry.situacao = "em_atraso";
          entry.meses += 1;
          const valorPrevisto = Number(row.valor_previsto ?? row.valor ?? 0);
          const valorPago = Number(row.valor_pago_total ?? 0);
          entry.valor += Math.max(valorPrevisto - valorPago, 0);
        }

        mensalidadeMap.set(row.aluno_id, entry);
      });

      enriched = enriched.map((row) => {
        if (row.origem !== "aluno") {
          return {
            ...row,
            turma_id: null,
            turma_codigo: null,
            turma_ano: null,
            turma_curso: null,
            classe_id: null,
            classe_nome: null,
            turno: null,
            bolsa_integral: null,
            bolseiro: null,
            situacao_financeira: "sem_registo",
            meses_atraso: 0,
            valor_em_divida: 0,
            status_matricula: "sem_matricula",
          };
        }

        const alunoId = row.aluno_id ?? row.id;
        const matricula = matriculaMap.get(alunoId);
        const statusRaw = (matricula?.status ?? "").toLowerCase();
        const statusMatricula = ["ativa", "ativo", "active", "matriculado"].includes(statusRaw)
          ? "matriculado"
          : ["pendente", "rascunho"].includes(statusRaw)
            ? "pendente"
            : "sem_matricula";

        const financeiro = mensalidadeMap.get(alunoId) ?? {
          situacao: "sem_registo" as const,
          meses: 0,
          valor: 0,
        };

        return {
          ...row,
          turma_nome: matricula?.turma_nome ?? row.turma_nome ?? null,
          turma_id: matricula?.turma_id ?? null,
          turma_codigo: matricula?.turma_codigo ?? null,
          turma_ano: matricula?.turma_ano ?? null,
          turma_curso: matricula?.turma_curso ?? null,
          classe_id: matricula?.classe_id ?? null,
          classe_nome: matricula?.classe_nome ?? null,
          turno: matricula?.turno ?? null,
          bolsa_integral: matricula?.bolsa_integral ?? null,
          bolseiro: matricula?.bolseiro ?? null,
          situacao_financeira: financeiro.situacao,
          meses_atraso: financeiro.meses,
          valor_em_divida: financeiro.valor,
          status_matricula: statusMatricula,
        };
      });
    }

    if (filters.turmaId) {
      // Nomes de turmas podem repetir-se entre anos, turnos e polos.
      enriched = enriched.filter((row) => row.turma_id === filters.turmaId);
    }

    if (filters.classeId) {
      enriched = enriched.filter((row) => row.classe_id === filters.classeId);
    }

    if (filters.turno) {
      enriched = enriched.filter((row) => turnoCanonico(row.turno) === filters.turno);
    }

    // Apenas matrículas do ano selecionado: ausência de matrícula não é "não bolseiro".
    if (filters.bolsa) {
      enriched = enriched.filter((row) => row.bolseiro === (filters.bolsa === "sim"));
    }

    if (filters.situacaoFinanceira) {
      enriched = enriched.filter((row) => row.situacao_financeira === filters.situacaoFinanceira);
    }

    if (filters.statusMatricula) {
      enriched = enriched.filter((row) => row.status_matricula === filters.statusMatricula);
    }

    if (options.scanSingleBatch) {
      items = enriched;
      exhausted = mapped.length < pageLimit;
      break;
    }

    // Cursor deve apontar para o último item efetivamente devolvido, caso
    // uma página filtrada seja completada a meio do lote da RPC.
    const remaining = pageLimit - items.length;
    if (enriched.length >= remaining) {
      const lastReturned = enriched[remaining - 1];
      lastCursorItem = mapped.find((row: AlunoListItem) => row.id === lastReturned?.id) ?? lastReturned;
      items = items.concat(enriched.slice(0, remaining));
      exhausted = mapped.length < pageLimit && lastReturned?.id === mapped[mapped.length - 1]?.id;
      break;
    }
    items = items.concat(enriched);

    if (!needsPostFilter && mapped.length < pageLimit) {
      exhausted = true;
      break;
    }

    if (mapped.length < pageLimit) {
      exhausted = true;
      break;
    }

    cursorCreated = lastCursorItem?.created_at ?? undefined;
    cursorKey = lastCursorItem?.id ?? undefined;
    offset = 0;
    batchCount += 1;
    // Não devolver listas incompletas silenciosamente para filtros esparsos.
    if (batchCount > 220) throw new Error("Limite de leitura atingido ao filtrar alunos.");
  }

  if (items.length > pageLimit) {
    items = items.slice(0, pageLimit);
  }

  const hasMore = Boolean(lastCursorItem) && !exhausted;
  const nextCursor = lastCursorItem
    ? { created_at: lastCursorItem.created_at, id: lastCursorItem.id }
    : null;
  const nextOffset = hasMore ? from + items.length : null;

  return {
    items,
    page: {
      limit: pageLimit,
      offset: from,
      nextOffset,
      hasMore,
      nextCursor,
    },
  };
}

/**
 * Pré-seleciona matrículas elegíveis para os filtros académicos antes dos
 * enriquecimentos financeiros da exportação. A seleção é sempre limitada
 * à escola e ao ano; o filtro final continua em listAlunos (sem alterar SSOT).
 *
 * Não usar para filtrar por dívida: a situação financeira depende de todos os
 * pagamentos e competências e é calculada na camada canónica existente.
 */
export async function preselectExportAlunoIds(
  supabase: SupabaseClient,
  escolaId: string,
  filters: AlunoListFilters,
  options: Pick<ListOptions, "academicYearId"> = {},
): Promise<ReadonlySet<string> | null> {
  if (!filters.turmaId && !filters.classeId && !filters.turno && !filters.bolsa) return null;

  let targetAno = filters.ano;
  if (!targetAno) {
    let anoQuery = supabase
      .from("anos_letivos")
      .select("ano")
      .eq("escola_id", escolaId);
    if (options.academicYearId) anoQuery = anoQuery.eq("id", options.academicYearId);
    else anoQuery = anoQuery.eq("ativo", true);
    const { data: ano, error } = await anoQuery
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    if (!ano) return new Set();
    targetAno = Number(ano.ano);
  }

  // A base pode ter turnos históricos "M"/"T"/"N" ou nomes por extenso.
  let turmaIds: string[] | null = filters.turmaId ? [filters.turmaId] : null;
  if (filters.classeId || filters.turno) {
    const scopedTurmas: string[] = [];
    for (let offset = 0; offset < 10000; offset += 500) {
      let query = supabase.from("turmas").select("id,turno")
        .eq("escola_id", escolaId).eq("ano_letivo", targetAno)
        .order("id", { ascending: true }).range(offset, offset + 499);
      if (filters.classeId) query = query.eq("classe_id", filters.classeId);
      if (options.academicYearId) query = query.eq("session_id", options.academicYearId);
      const { data, error } = await query;
      if (error) throw error;
      const turmas = data ?? [];
      for (const turma of turmas) {
        if (!filters.turno || turnoCanonico(turma.turno) === filters.turno) scopedTurmas.push(turma.id);
      }
      if (turmas.length < 500) break;
      if (offset >= 9500) throw new Error("Demasiadas turmas para exportação filtrada.");
    }
    turmaIds = filters.turmaId
      ? scopedTurmas.filter((id) => id === filters.turmaId)
      : scopedTurmas;
  }
  if (turmaIds !== null && turmaIds.length === 0) return new Set();

  const matching = new Set<string>();
  // Evitar URL com milhares de UUIDs: PostgREST aceita conjuntos pequenos.
  const turmaChunks = turmaIds === null
    ? [null] as Array<string[] | null>
    : Array.from({ length: Math.ceil(turmaIds.length / 40) }, (_, i) =>
        turmaIds!.slice(i * 40, (i + 1) * 40));
  for (const chunk of turmaChunks) {
    for (let offset = 0; offset < 10000; offset += 500) {
      let query = supabase.from("matriculas").select("aluno_id")
        .eq("escola_id", escolaId).eq("ano_letivo", targetAno)
        .in("status", ["ativo", "ativa"])
        .order("aluno_id", { ascending: true }).range(offset, offset + 499);
      if (options.academicYearId) query = query.eq("session_id", options.academicYearId);
      if (chunk !== null) query = chunk.length === 1
        ? query.eq("turma_id", chunk[0]) : query.in("turma_id", chunk);
      if (filters.bolsa === "sim") query = query.or("bolsa_integral.eq.true,bolsa_parcial_percentagem.gt.0");
      else if (filters.bolsa === "nao") query = query.eq("bolsa_integral", false).eq("bolsa_parcial_percentagem", 0);
      const { data, error } = await query;
      if (error) throw error;
      const matriculas = data ?? [];
      for (const matricula of matriculas) {
        if (matricula.aluno_id) matching.add(matricula.aluno_id);
      }
      if (matriculas.length < 500) break;
      if (offset >= 9500) throw new Error("A exportação excede 10.000 matrículas por escopo.");
    }
  }
  return matching;
}

type AcademicStudentTurma = {
    id: string; nome: string; turma_codigo: string | null; ano_letivo: number | null; classe_id: string | null; turno: string | null;
};
type AcademicStudentRow = {
  id: string; nome: string | null; numero_processo: string | null; status: string | null; created_at: string | null;
  matriculas: Array<{ status: string | null; turma: AcademicStudentTurma | AcademicStudentTurma[] | null }>;
};

/** Same list service, minimal academic projection. No credentials, finance or family payload. */
async function listAcademicAlunos(supabase: SupabaseClient, escolaId: string, filters: AlunoListFilters, yearId?: string): Promise<ListResult> {
  if (filters.situacaoFinanceira || filters.bolsa || filters.documento) {
    throw new InvalidAlunoFiltersError("Filtro não disponível na consulta académica.");
  }
  if (Boolean(filters.cursorCreatedAt) !== Boolean(filters.cursorId) ||
      (filters.cursorCreatedAt && !/^\d{4}-\d{2}-\d{2}T[0-9:.+-]+Z?$/.test(filters.cursorCreatedAt)) ||
      (filters.orderBy && filters.cursorId) || (filters.q && filters.q.length > 120)) {
    throw new InvalidAlunoFiltersError("Paginação ou pesquisa inválida.");
  }
  const limit = Math.min(filters.limit ?? 20, 50);
  const offset = filters.cursorId ? 0 : filters.offset ?? ((filters.page ?? 1) - 1) * limit;
  // Resolve the exact school year before joining enrolments; no calendar-year inference.
  let years = supabase.from("anos_letivos").select("id,ano").eq("escola_id", escolaId);
  if (yearId) years = years.eq("id", yearId);
  if (filters.ano) years = years.eq("ano", filters.ano);
  if (!yearId && !filters.ano) years = years.eq("ativo", true);
  const year = await years.order("ano", { ascending: false }).order("id").limit(1).maybeSingle();
  if (year.error) throw year.error;
  const empty = { items: [], page: { limit, offset, nextOffset: null, hasMore: false, nextCursor: null } };
  if (!year.data) return empty;
  let query = supabase.from("alunos")
    .select("id,nome,numero_processo,status,created_at,matriculas!matriculas_aluno_id_fkey!inner(id,status,turma_id,numero_chamada,created_at,turma:turmas!matriculas_turma_id_fkey!inner(id,nome,turma_codigo,ano_letivo,classe_id,turno))")
    .eq("escola_id", escolaId).is("deleted_at", null).eq("status", mapStatusForRpc(filters.status))
    .eq("matriculas.escola_id", escolaId).eq("matriculas.session_id", year.data.id)
    .eq("matriculas.ano_letivo", year.data.ano)
    .eq("matriculas.turma.escola_id", escolaId).eq("matriculas.turma.session_id", year.data.id)
    .eq("matriculas.turma.ano_letivo_id", year.data.id).eq("matriculas.turma.ano_letivo", year.data.ano);
  if (filters.turmaId) query = query.eq("matriculas.turma_id", filters.turmaId);
  if (filters.classeId) query = query.eq("matriculas.turma.classe_id", filters.classeId);
  if (filters.turno) {
    const turnos = { manha: ["M","Manhã","manha","manhã"], tarde: ["T","Tarde","tarde"], noite: ["N","Noite","noite"] };
    query = query.in("matriculas.turma.turno", turnos[filters.turno]);
  }
  if (filters.statusMatricula) query = query.eq("matriculas.status", filters.statusMatricula);
  if (filters.q) {
    const q = filters.q.replace(/[\\%_"]/g, character => "\\" + character);
    query = query.or(`nome.ilike."%${q}%",numero_processo.ilike."%${q}%"`);
  }
  if (filters.cursorCreatedAt && filters.cursorId) {
    query = query.or(`created_at.lt.${filters.cursorCreatedAt},and(created_at.eq.${filters.cursorCreatedAt},id.lt.${filters.cursorId})`);
  }
  query = filters.orderBy === "nome_asc" ? query.order("nome").order("id") :
    query.order("created_at", { ascending: false }).order("id", { ascending: false });
  const result = await query.order("created_at", { referencedTable: "matriculas", ascending: false })
    .order("id", { referencedTable: "matriculas", ascending: false }).range(offset, offset + limit - 1);
  if (result.error) throw result.error;
  // Untyped Supabase clients infer embedded relations as arrays. Accept only
  // an unambiguous many-to-one class, matching the installed foreign key.
  const rows = (result.data ?? []) as unknown as AcademicStudentRow[];
  const items = rows.map((row): AlunoListItem => {
    const enrolment = row.matriculas?.[0], relation = enrolment?.turma;
    if (Array.isArray(relation) && relation.length > 1) throw new InvalidAlunoFiltersError("Turma ambígua nesta matrícula.");
    const turma = Array.isArray(relation) ? relation[0] : relation;
    return { id: row.id, aluno_id: row.id, origem: "aluno", nome: row.nome, numero_processo: row.numero_processo,
      status: row.status, created_at: row.created_at, status_matricula: enrolment?.status ?? null,
      turma_id: turma?.id ?? null, turma_nome: turma?.nome ?? null, turma_codigo: turma?.turma_codigo ?? null,
      turma_ano: turma?.ano_letivo ?? null, classe_id: turma?.classe_id ?? null, turno: turma?.turno ?? null };
  });
  const last = items[items.length - 1];
  const hasMore = items.length === limit;
  return { items, page: { limit, offset, hasMore, nextOffset: hasMore ? offset + limit : null,
    nextCursor: hasMore && !filters.orderBy && last?.created_at ? { created_at: last.created_at, id: last.id } : null } };
}

export async function listAllAlunos(
  supabase: SupabaseClient,
  escolaId: string,
  filters: AlunoListFilters,
  options: ListOptions = {}
): Promise<AlunoListItem[]> {
  if (options.academicOnly) {
    const all: AlunoListItem[] = [];
    for (let offset = 0; offset <= 10000; offset += 50) {
      const page = await listAlunos(supabase, escolaId, { ...filters, limit: 50, offset, page: undefined, cursorId: undefined, cursorCreatedAt: undefined }, options);
      all.push(...page.items);
      if (all.length > 10000) throw new InvalidAlunoFiltersError("Refine os filtros para exportar até 10000 alunos.");
      if (!page.page.hasMore) return all;
    }
    throw new InvalidAlunoFiltersError("A exportação excede o limite seguro.");
  }
  let cursorCreatedAt: string | undefined;
  let cursorId: string | undefined;
  const all: AlunoListItem[] = [];
  let iterations = 0;
  const matchingAlunoIds = await preselectExportAlunoIds(supabase, escolaId, filters, options);
  if (matchingAlunoIds && matchingAlunoIds.size === 0) return [];

  while (true) {
    const { items, page } = await listAlunos(
      supabase,
      escolaId,
      {
        ...filters,
        limit: 50,
        cursorCreatedAt,
        cursorId,
        page: undefined,
        offset: undefined,
      },
      { ...options, matchingAlunoIds: matchingAlunoIds ?? undefined, scanSingleBatch: true }
    );

    all.push(...items);

    if (all.length > 10000) throw new Error("A exportação excede o limite seguro de registos; refine os filtros.");
    if (!page.hasMore) break;
    if (!page.nextCursor?.created_at || !page.nextCursor.id ||
        (cursorCreatedAt === page.nextCursor.created_at && cursorId === page.nextCursor.id)) {
      throw new Error("Não foi possível avançar a paginação da exportação.");
    }

    cursorCreatedAt = page.nextCursor.created_at;
    cursorId = page.nextCursor.id;

    iterations += 1;
    if (iterations > 220) {
      throw new Error("A exportação excede o limite seguro de registos; refine os filtros.");
    }
  }

  return all;
}
