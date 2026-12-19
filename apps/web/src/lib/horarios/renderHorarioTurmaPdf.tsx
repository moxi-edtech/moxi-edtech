import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import { QuadroHorarioPdf } from "@/templates/pdf/horarios/QuadroHorario";
import { buildPublishedPdfGrid } from "./published-pdf-grid";

type SupabaseLike = any;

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
  let query = supabase
    .from("horario_versoes")
    .select("id")
    .eq("escola_id", escolaId)
    .eq("turma_id", turmaId)
    .eq("status", "publicada");
  if (requestedVersionId) query = query.eq("id", requestedVersionId);
  const { data, error } = await query
    .order("publicado_em", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data?.id ?? null;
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
}: {
  supabase: SupabaseLike;
  escolaId: string;
  turmaId: string;
  versaoId?: string | null;
}) {
  const { data: turma, error: turmaError } = await supabase
    .from("turmas")
    .select("id, escola_id, nome, turma_codigo, sala, turno, ano_letivo, curso_id, classe_id")
    .eq("id", turmaId)
    .eq("escola_id", escolaId)
    .maybeSingle();

  if (turmaError) throw new Error(turmaError.message);
  if (!turma) throw new Error("Turma não encontrada");

  const effectiveVersionId = await resolvePublishedVersionId(supabase, escolaId, turmaId, versaoId);
  if (!effectiveVersionId) throw new Error("Esta turma ainda não tem horário publicado.");

  const [escolaRes, cursoRes, classeRes, quadroRes] = await Promise.all([
    supabase.from("escolas").select("nome").eq("id", escolaId).maybeSingle(),
    (turma as TurmaRow).curso_id
      ? supabase.from("cursos").select("nome").eq("id", (turma as TurmaRow).curso_id).eq("escola_id", escolaId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    (turma as TurmaRow).classe_id
      ? supabase.from("classes").select("nome").eq("id", (turma as TurmaRow).classe_id).eq("escola_id", escolaId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    supabase
      .from("quadro_horarios")
      .select("slot_id, disciplina_id")
      .eq("escola_id", escolaId)
      .eq("turma_id", turmaId)
      .eq("versao_id", effectiveVersionId),
  ]);

  if (escolaRes.error) throw new Error(escolaRes.error.message);
  if (cursoRes.error) throw new Error(cursoRes.error.message);
  if (classeRes.error) throw new Error(classeRes.error.message);
  if (quadroRes.error) throw new Error(quadroRes.error.message);

  const quadroItems = (quadroRes.data ?? []) as {slot_id:string;disciplina_id:string}[];
  if (quadroItems.length === 0) throw new Error("Esta turma ainda não tem horário publicado.");
  const slotIds = [...new Set(quadroItems.map(item => item.slot_id))];
  // A retired time is still authoritative where this version refers to its ID.
  const slotsRes = await supabase.from("horario_slots").select("id, dia_semana, inicio, fim")
    .eq("escola_id", escolaId).in("id", slotIds);
  if (slotsRes.error) throw new Error(slotsRes.error.message);
  const slots = (slotsRes.data ?? []) as SlotRow[];

  const disciplinaIds = Array.from(new Set(quadroItems.map((item: any) => item.disciplina_id).filter(Boolean))) as string[];
  const { data: disciplinas, error: disciplinasError } = disciplinaIds.length
    ? await supabase
        .from("disciplinas_catalogo")
        .select("id, nome")
        .eq("escola_id", escolaId)
        .in("id", disciplinaIds)
    : { data: [] as any[], error: null };

  if (disciplinasError) throw new Error(disciplinasError.message);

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
