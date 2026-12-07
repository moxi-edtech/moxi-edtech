"use server";

import type { CurriculumKey } from "@/lib/academico/curriculum-presets";
import { createClient } from "@/utils/supabase/server";

type CurriculumDisciplineBlueprint = {
  nome: string;
  classe: string;
  componente: string;
  tipo?: string;
  horas?: number | null;
};

const COMMON_TRUNK_SUBJECTS = [
  "Português",
  "Matemática",
  "Inglês",
  "Educação Física",
];

const normalize = (value?: string | null): string =>
  (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const normalizeNomeNorm = (value?: string | null): string =>
  (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

const normalizeClasse = (value?: string | null): string =>
  normalize(value).replace(/classe/g, "").replace(/[^a-z0-9]/g, "");

const detectPresetByCourse = (
  nome?: string | null,
  codigo?: string | null,
): CurriculumKey | null => {
  const haystack = `${normalize(nome)} ${normalize(codigo)}`;

  const mappings: Array<{ preset: CurriculumKey; keywords: string[] }> = [
    {
      preset: "pre_escolar",
      keywords: ["pre escolar", "pre-escolar", "pré escolar", "pré-escolar", "creche", "infantil"],
    },
    {
      preset: "tec_contabilidade",
      keywords: ["contabilidade", "gestao", "administracao"],
    },
    {
      preset: "tec_informatica_gestao",
      keywords: ["informatica", "computador", "sistemas", "programacao", "ti"],
    },
    {
      preset: "tec_financas",
      keywords: ["financas", "finance", "credito"],
    },
    {
      preset: "tec_comercio",
      keywords: ["comercio", "comercial", "logistica"],
    },
    {
      preset: "tec_recursos_humanos",
      keywords: ["recursos humanos", "rh", "pessoal"],
    },
    {
      preset: "tec_comunicacao_social",
      keywords: ["comunicação social", "comunicacao social", "coms"],
    },
    {
      preset: "tec_secretariado",
      keywords: ["secretariado", "secretaria"],
    },
    {
      preset: "tec_saude_enfermagem",
      keywords: ["enfermagem", "enfermage"],
    },
    {
      preset: "tec_saude_analises",
      keywords: ["analises", "análises", "laboratorio", "laboratório"],
    },
    {
      preset: "tec_saude_farmacia",
      keywords: ["farmacia", "farmácia"],
    },
    {
      preset: "tec_saude_radiologia",
      keywords: ["radiologia"],
    },
    {
      preset: "tec_saude_fisioterapia",
      keywords: ["fisioterapia"],
    },
    {
      preset: "tec_saude_nutricao",
      keywords: ["nutricao", "nutrição"],
    },
    {
      preset: "tec_saude_estomatologia",
      keywords: ["estomatologia"],
    },
    {
      preset: "tec_construcao_civil",
      keywords: ["construcao", "construção", "civil", "obras"],
    },
    {
      preset: "tec_energia_eletrica",
      keywords: ["energia", "electrica", "elétrica", "eletricidade"],
    },
    {
      preset: "tec_mecanica_manut",
      keywords: ["mecanica", "mecânica", "manutencao", "manutenção"],
    },
    {
      preset: "tec_informatica_sistemas",
      keywords: ["informatica sistemas", "sistemas", "redes"],
    },
    {
      preset: "tec_desenhador_projectista",
      keywords: ["desenhador", "projectista", "projetista", "projeto"],
    },
    {
      preset: "tec_electronica_telecom",
      keywords: ["telecom", "telecomunicacoes", "telecomunicações"],
    },
    {
      preset: "tec_electronica_automacao",
      keywords: ["automacao", "automação", "industrial"],
    },
    {
      preset: "tec_energias_renovaveis",
      keywords: ["energias renovaveis", "energia solar", "eolica", "eólica"],
    },
    {
      preset: "tec_geologia_petroleo",
      keywords: ["geologia", "petroleo", "petróleo"],
    },
    {
      preset: "tec_perfuracao_producao",
      keywords: ["perfuracao", "perfuração", "producao", "produção"],
    },
    {
      preset: "tec_minas",
      keywords: ["minas", "mineracao", "mineração"],
    },
    {
      preset: "tec_producao_metalomecanica",
      keywords: ["metalomecanica", "metalomecânica"],
    },
    {
      preset: "tec_informatica",
      keywords: ["informatica", "hardware", "suporte"],
    },
    {
      preset: "tec_gestao_sistemas",
      keywords: ["gestao sistemas", "gestão sistemas", "sistemas informaticos"],
    },
  ];

  for (const mapping of mappings) {
    if (mapping.keywords.some((kw) => haystack.includes(kw))) {
      return mapping.preset;
    }
  }

  return null;
};

const buildFallbackPreset = (
  classes: Array<{ id?: string; nome?: string | null }>,
): CurriculumDisciplineBlueprint[] =>
  classes
    .filter((cls) => !!cls.nome)
    .flatMap((cls) =>
      COMMON_TRUNK_SUBJECTS.map((nome) => ({
        nome,
        classe: cls.nome as string,
        tipo: "core",
        componente: "GERAL",
        horas: 4,
      })),
    );

const loadPresetBlueprint = async (
  supabase: Awaited<ReturnType<typeof createClient>>,
  escolaId: string,
  presetKey: CurriculumKey,
): Promise<CurriculumDisciplineBlueprint[]> => {
  const { data: presetRows, error: presetErr } = await supabase
    .from("curriculum_preset_subjects")
    .select("id, name, grade_level, component, weekly_hours, subject_type")
    .eq("preset_id", presetKey);

  if (presetErr) throw presetErr;

  const presetIds = (presetRows || []).map((row: any) => row.id).filter(Boolean);
  if (presetIds.length === 0) return [];

  const { data: schoolRows, error: schoolErr } = await supabase
    .from("school_subjects")
    .select("preset_subject_id, custom_name, custom_weekly_hours, is_active")
    .eq("escola_id", escolaId)
    .in("preset_subject_id", presetIds);

  if (schoolErr) throw schoolErr;

  const schoolMap = new Map(
    (schoolRows || []).map((row: any) => [row.preset_subject_id, row])
  );

  return (presetRows || [])
    .map((row: any) => {
      const override = schoolMap.get(row.id) as
        | {
            custom_name?: string | null;
            custom_weekly_hours?: number | null;
            is_active?: boolean | null;
          }
        | undefined;
      if (override?.is_active === false) return null;
      return {
        nome: String(override?.custom_name ?? row.name ?? "").trim(),
        classe: String(row.grade_level ?? "").trim(),
        componente: row.component ?? "GERAL",
        tipo: row.subject_type ?? "core",
        horas: Number(override?.custom_weekly_hours ?? row.weekly_hours ?? 0),
      } as CurriculumDisciplineBlueprint;
    })
    .filter((row): row is CurriculumDisciplineBlueprint => Boolean(row && row.nome && row.classe));
};

export async function hydrateCourseCurriculum(
  escolaId: string,
  cursoId: string,
) {
  const supabase = await createClient();

  const { data: curso, error: cursoError } = await supabase
    .from("cursos")
    .select("id, nome, codigo")
    .eq("id", cursoId)
    .eq("escola_id", escolaId)
    .maybeSingle();

  if (cursoError) throw cursoError;
  if (!curso) throw new Error("Curso não encontrado para hidratação.");

  const { data: classes, error: classesError } = await supabase
    .from("classes")
    .select("id, nome")
    .eq("escola_id", escolaId)
    .eq("curso_id", cursoId);

  if (classesError) throw classesError;
  if (!classes || classes.length === 0) return;

  const presetKey = detectPresetByCourse((curso as any).nome, (curso as any).codigo);
  const preset = presetKey ? await loadPresetBlueprint(supabase, escolaId, presetKey) : null;
  const buildRowsFromBlueprint = (source: CurriculumDisciplineBlueprint[]) =>
    classes.flatMap((cls) => {
      if (!cls?.nome) return [] as any[];
      const classKey = normalizeClasse(cls.nome);
      const disciplinas = source.filter((d) => normalizeClasse(d.classe) === classKey);

      return disciplinas.map((disc) => ({
        nome: disc.nome,
        classe_id: cls.id ?? null,
        tipo: disc.tipo || "core",
      }));
    });

  let rows = buildRowsFromBlueprint(preset ?? []);
  if (!rows.length) {
    rows = buildRowsFromBlueprint(buildFallbackPreset(classes));
  }

  if (!rows.length) return;

  const disciplinaByNorm = new Map<string, string>();
  for (const row of rows) {
    if (!row?.nome) continue;
    const norm = normalizeNomeNorm(row.nome);
    if (!norm) continue;
    if (!disciplinaByNorm.has(norm)) disciplinaByNorm.set(norm, row.nome);
  }

  if (disciplinaByNorm.size === 0) return;

  const catalogRows = Array.from(disciplinaByNorm.entries()).map(([_, nome]) => ({
    escola_id: escolaId,
    nome,
  }));

  const { error: upsertError } = await supabase
    .from("disciplinas_catalogo")
    .upsert(catalogRows, {
      onConflict: "escola_id,nome_norm",
      ignoreDuplicates: false,
    });

  if (upsertError) throw upsertError;

  const { data: catalogo, error: catalogoError } = await supabase
    .from("disciplinas_catalogo")
    .select("id, nome_norm")
    .eq("escola_id", escolaId)
    .in("nome_norm", Array.from(disciplinaByNorm.keys()));

  if (catalogoError) throw catalogoError;

  const disciplinaIdByNorm = new Map<string, string>();
  for (const row of catalogo || []) {
    if (row?.nome_norm && row?.id) disciplinaIdByNorm.set(row.nome_norm, row.id);
  }

  const classIds = Array.from(new Set(rows.map((row) => row.classe_id).filter(Boolean))) as string[];
  const disciplinaIds = Array.from(new Set(disciplinaIdByNorm.values()));

  if (!classIds.length || !disciplinaIds.length) return;

  const { data: existingMatrix, error: existingError } = await supabase
    .from("curso_matriz")
    .select("classe_id, disciplina_id")
    .eq("escola_id", escolaId)
    .eq("curso_id", cursoId)
    .in("classe_id", classIds)
    .in("disciplina_id", disciplinaIds);

  if (existingError) throw existingError;

  const existingKeys = new Set(
    (existingMatrix || []).map((row) => `${row.classe_id}:${row.disciplina_id}`)
  );

  const matrixRows = rows
    .map((row) => {
      if (!row?.classe_id || !row?.nome) return null;
      const norm = normalizeNomeNorm(row.nome);
      const disciplinaId = disciplinaIdByNorm.get(norm);
      if (!disciplinaId) return null;
      const key = `${row.classe_id}:${disciplinaId}`;
      if (existingKeys.has(key)) return null;
      return {
        escola_id: escolaId,
        curso_id: cursoId,
        classe_id: row.classe_id,
        disciplina_id: disciplinaId,
        obrigatoria: row.tipo === "core",
      };
    })
    .filter(Boolean) as Array<{ escola_id: string; curso_id: string; classe_id: string; disciplina_id: string; obrigatoria: boolean }>;

  if (!matrixRows.length) return;

  const { error: matrixError } = await supabase.from("curso_matriz").insert(matrixRows);

  if (matrixError) throw matrixError;
}
