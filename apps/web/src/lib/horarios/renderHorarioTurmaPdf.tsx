import React from "react";
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import { QuadroHorarioPdf } from "@/templates/pdf/horarios/QuadroHorario";
import { buildPublishedPdfGrid } from "./published-pdf-grid";
import { lerTerritorioEscola } from "@/lib/documentos/escolaTerritorio.server";

type SupabaseLike = any;

export class HorarioPdfError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
const unavailable = () => new HorarioPdfError("Não foi possível consultar o horário. Tente novamente.", 503);

type TurmaRow = {
  id: string;
  escola_id: string;
  nome: string | null;
  turma_codigo?: string | null;
  sala: string | null;
  turno: string | null;
  ano_letivo: number | null;
  curso_id: string | null;
  classe_id: string | null;
};

type SlotRow = {
  id: string;
  dia_semana: number | null;
  inicio: string | null;
  fim: string | null;
};

function sanitizeFilename(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80) || "horario";
}

async function resolvePublishedVersionId(
  supabase: SupabaseLike,
  escolaId: string,
  turmaId: string,
  requestedVersionId?: string | null
) {
  // Versão pedida explicitamente só é aceite se for publicada desta turma
  // nesta escola; rascunho, outra turma ou outra escola são recusados sem
  // revelar qual dos casos é.
  let query = supabase
    .from("horario_versoes")
    .select("id")
    .eq("escola_id", escolaId)
    .eq("turma_id", turmaId)
    .eq("status", "publicada");
  if (requestedVersionId) query = query.eq("id", requestedVersionId);
  const { data, error } = await query
    .order("publicado_em", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw unavailable();
  if (!data?.id) {
    throw new HorarioPdfError(
      requestedVersionId
        ? "A versão indicada não é o horário publicado desta turma."
        : "Esta turma ainda não tem horário publicado.",
      409,
    );
  }
  return data.id;
}

async function readAllExact(supabase: SupabaseLike, table: string, columns: string, apply: (q: any) => any) {
  const rows: any[] = [];
  let expected: number | null = null;
  for (let from = 0; ; from += 500) {
    const { data, error, count } = await apply(
      supabase.from(table).select(columns, { count: "exact" }),
    ).order("id", { ascending: true }).range(from, from + 499);
    if (error || !data || count === null) throw unavailable();
    if (expected === null) expected = count;
    if (count !== expected) throw unavailable();
    rows.push(...data);
    if (rows.length >= (expected as number)) break;
    if (data.length === 0) throw unavailable();
  }
  if (rows.length !== expected) throw unavailable();
  return rows;
}

function disciplinaLabel(nome?: string | null) {
  const value = String(nome ?? "").trim();
  return value.slice(0, 3).toUpperCase() || "DISC";
}

export async function renderHorarioTurmaPdfBuffer({
  supabase,
  escolaId,
  turmaId,
  versaoId,
  anoLetivoId,
}: {
  supabase: SupabaseLike;
  escolaId: string;
  turmaId: string;
  versaoId?: string | null;
  anoLetivoId?: string | null;
}) {
  const { data: turma, error: turmaError } = await supabase
    .from("turmas")
    .select("id, escola_id, nome, turma_codigo, sala, turno, ano_letivo, ano_letivo_id, curso_id, classe_id")
    .eq("id", turmaId)
    .eq("escola_id", escolaId)
    .maybeSingle();

  if (turmaError) throw unavailable();
  if (!turma) throw new HorarioPdfError("Turma não encontrada", 404);
  if (anoLetivoId && (turma as any).ano_letivo_id !== anoLetivoId) {
    throw new HorarioPdfError("O ano lectivo indicado não corresponde a esta turma.", 409);
  }

  const effectiveVersionId = await resolvePublishedVersionId(supabase, escolaId, turmaId, versaoId);

  const [escolaRes, cursoRes, classeRes, quadroRes, territorio] = await Promise.all([
    supabase.from("escolas").select("nome").eq("id", escolaId).maybeSingle(),
    (turma as TurmaRow).curso_id
      ? supabase.from("cursos").select("nome").eq("id", (turma as TurmaRow).curso_id).eq("escola_id", escolaId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    (turma as TurmaRow).classe_id
      ? supabase.from("classes").select("nome").eq("id", (turma as TurmaRow).classe_id).eq("escola_id", escolaId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    readAllExact(supabase, "quadro_horarios", "id, slot_id, disciplina_id", (q) =>
      q.eq("escola_id", escolaId).eq("turma_id", turmaId).eq("versao_id", effectiveVersionId)),
    lerTerritorioEscola(supabase, escolaId),
  ]);

  if (escolaRes.error || cursoRes.error || classeRes.error) throw unavailable();

  const quadroItems = quadroRes as {slot_id:string;disciplina_id:string}[];
  if (quadroItems.length === 0) throw new HorarioPdfError("Esta turma ainda não tem horário publicado.", 409);
  const slotIds = [...new Set(quadroItems.map(item => item.slot_id))];
  // A retired time is still authoritative where this version refers to its ID.
  const slots = (await readAllExact(supabase, "horario_slots", "id, dia_semana, inicio, fim", (q) =>
    q.eq("escola_id", escolaId).in("id", slotIds))) as SlotRow[];

  const disciplinaIds = Array.from(new Set(quadroItems.map((item: any) => item.disciplina_id).filter(Boolean))) as string[];
  const disciplinas = disciplinaIds.length
    ? await readAllExact(supabase, "disciplinas_catalogo", "id, nome", (q) =>
        q.eq("escola_id", escolaId).in("id", disciplinaIds))
    : [];

  const disciplinaById = new Map<string, string>();
  for (const disciplina of disciplinas ?? []) {
    disciplinaById.set(String(disciplina.id), disciplinaLabel(disciplina.nome));
  }

  const grid = buildPublishedPdfGrid(slots, quadroItems, disciplinaById);

  const turmaRow = turma as TurmaRow;
  const turmaNome = turmaRow.turma_codigo || turmaRow.nome || "Turma";
  const element = (
    <QuadroHorarioPdf
      escola={escolaRes.data?.nome ?? "Escola"}
      provinciaCodigo={territorio.provinciaCodigo}
      municipioCodigo={territorio.municipioCodigo}
      curso={cursoRes.data?.nome ?? "Curso"}
      classe={classeRes.data?.nome ?? "Classe"}
      turma={turmaNome}
      turno={turmaRow.turno ?? "Turno"}
      sala={turmaRow.sala ?? null}
      anoLetivo={turmaRow.ano_letivo ?? null}
      {...grid}
      generatedAt={new Date().toLocaleString("pt-PT")}
    />
  ) as React.ReactElement<DocumentProps>;

  return {
    buffer: await renderToBuffer(element),
    filename: `Horario_${sanitizeFilename(turmaNome)}${turmaRow.sala ? `_Sala-${sanitizeFilename(turmaRow.sala)}` : ""}.pdf`,
  };
}
