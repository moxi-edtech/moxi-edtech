export type CohortChoices = Record<string, string>;
export type CohortGroup = {
  key: string;
  options: { id: string; nome: string }[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GROUP = /^[a-z][a-z0-9_-]{0,63}$/;

export function parseCohortChoices(value: unknown): CohortChoices | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > 64 || entries.some(([key, id]) => !GROUP.test(key) ||
    typeof id !== "string" || !UUID.test(id))) return null;
  return Object.fromEntries(entries) as CohortChoices;
}

export function choicesMatch(a: CohortChoices, b: CohortChoices): boolean {
  return Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([key, id]) => Object.prototype.hasOwnProperty.call(b, key) && b[key] === id);
}

export function validCohortChoices(groups: readonly CohortGroup[], choices: CohortChoices): boolean {
  return Object.keys(choices).length === groups.length &&
    groups.every(group => group.options.some(option => option.id === choices[group.key]));
}

export function validEffectiveCohort(
  groups: readonly CohortGroup[],
  choices: CohortChoices,
  offers: readonly { key: string; id: string }[],
): boolean {
  return validCohortChoices(groups, choices) && offers.length === groups.length &&
    groups.every(group => offers.filter(offer => offer.key === group.key && offer.id === choices[group.key]).length === 1);
}

export function initialCohortChoices(groups: readonly CohortGroup[], preferred?: CohortChoices | null): CohortChoices {
  return Object.fromEntries(groups.flatMap(group => {
    const existing = preferred?.[group.key];
    if (existing && group.options.some(option => option.id === existing)) return [[group.key, existing]];
    return group.options.length === 1 ? [[group.key, group.options[0].id]] : [];
  }));
}

export function compatibleCohortTurmas<T extends { id: string; opcoes_curriculares_turma?: CohortChoices; vagas_disponiveis?: number | null }>(
  rows: readonly T[], groups: readonly CohortGroup[], choices: CohortChoices,
): T[] {
  if (!validCohortChoices(groups, choices)) return [];
  return rows.filter(row => {
    const actual = parseCohortChoices(row.opcoes_curriculares_turma ?? {});
    return actual !== null && choicesMatch(choices, actual);
  });
}

export function cohortGroupLabel(key: string): string {
  const label = key.replace(/[_-]+/g, " ");
  if (key === "lingua_estrangeira") return "Língua estrangeira";
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Only for creating a new group. Existing group identities are never renamed. */
export function newCohortGroupKey(name: string): string | null {
  const key = name.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return GROUP.test(key) ? key : null;
}

export function cohortGroupsFromDisciplines(rows: readonly { nome: string; grupo_opcao_turma?: string | null }[]) {
  const groups = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!row.grupo_opcao_turma) continue;
    const names = groups.get(row.grupo_opcao_turma) ?? new Set<string>();
    names.add(row.nome);
    groups.set(row.grupo_opcao_turma, names);
  }
  return Array.from(groups, ([key, names]) => ({ key, label: cohortGroupLabel(key), names: [...names].sort((a,b) => a.localeCompare(b, "pt")) }))
    .sort((a,b) => a.label.localeCompare(b.label, "pt"));
}

export type PublishedDisciplineRow = { classe_id: string; disciplina_id: string; nome: string; grupo_opcao_turma?: string | null };

export function groupsByClass(rows: readonly PublishedDisciplineRow[]): Record<string, CohortGroup[]> {
  const result = new Map<string, Map<string, Map<string,string>>>();
  for (const row of rows) {
    const groups = result.get(row.classe_id) ?? new Map<string, Map<string,string>>();
    result.set(row.classe_id, groups);
    if (!row.grupo_opcao_turma) continue;
    const options = groups.get(row.grupo_opcao_turma) ?? new Map<string,string>();
    if (options.has(row.disciplina_id)) throw new Error("Currículo com disciplinas duplicadas.");
    options.set(row.disciplina_id, row.nome);
    groups.set(row.grupo_opcao_turma, options);
  }
  return Object.fromEntries([...result].map(([id,groups])=>[id,[...groups].map(([key,options])=>({key,options:[...options].map(([id,nome])=>({id,nome})).sort((a,b)=>a.nome.localeCompare(b.nome,"pt"))})).sort((a,b)=>cohortGroupLabel(a.key).localeCompare(cohortGroupLabel(b.key),"pt"))]));
}

/** Groups for a single class, reusing the canonical multi-class projection. */
export function cohortGroupsForClass(
  rows: readonly { disciplina_id?: string | null; nome: string; grupo_opcao_turma?: string | null }[],
  classeId: string,
): CohortGroup[] {
  return groupsByClass(rows.flatMap((row) => row.disciplina_id
    ? [{ classe_id: classeId, disciplina_id: row.disciplina_id, nome: row.nome, grupo_opcao_turma: row.grupo_opcao_turma }]
    : []))[classeId] ?? [];
}

/** Read the existing school matrix projection, never infer from a name or a draft. */
export async function loadPublishedCohortGroups(escolaId: string, cursoId: string, yearId: string): Promise<Record<string,CohortGroup[]>> {
  const rows: PublishedDisciplineRow[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const params = new URLSearchParams({curso_id:cursoId,published_year_id:yearId,limit:"200"});
    if (cursor) params.set("cursor",cursor);
    const response = await fetch(`/api/escolas/${escolaId}/disciplinas?${params}`,{cache:"no-store"});
    const body = await response.json();
    if (!response.ok || body.ok !== true || !Array.isArray(body.data)) throw new Error("Não foi possível carregar as disciplinas das turmas.");
    rows.push(...body.data);
    cursor = body.next_cursor ?? null;
    if (cursor && (seen.has(cursor) || seen.size >= 99)) throw new Error("Não foi possível carregar todas as disciplinas.");
    if (cursor) seen.add(cursor);
  } while (cursor);
  return groupsByClass(rows);
}

export function resizeCohortChoices(groups: readonly CohortGroup[], previous: readonly CohortChoices[], count: number): CohortChoices[] {
  return Array.from({length:Math.min(10,Math.max(1,Math.trunc(count)||1))},(_,index)=>initialCohortChoices(groups,previous[index]));
}

export type PresetSubjectOption = { classification: "core" | "complementar" | "optativa"; group?: string | null };

/** Same choice validation for onboarding UI and server, before any installation. */
export function validPresetCohortPlan(options: Record<string,PresetSubjectOption>, choices: readonly CohortChoices[] | undefined, count: number): boolean {
  if (!Number.isInteger(count) || count < 0 || count > 26) return false;
  const groups = new Map<string,CohortGroup>();
  for (const [id,option] of Object.entries(options)) {
    if (!UUID.test(id)) return false;
    if (option.group == null) continue;
    if (!GROUP.test(option.group) || option.classification !== "optativa") return false;
    const group=groups.get(option.group)??{key:option.group,options:[]};
    group.options.push({id,nome:""});
    groups.set(option.group,group);
  }
  const list=[...groups.values()];
  if (list.some(group=>group.options.length<2)) return false;
  if (!list.length) return true;
  return Array.from({length:count},(_,index)=>choices?.[index]).every(choice=>{
    const parsed=parseCohortChoices(choice);
    return parsed!==null&&validCohortChoices(list,parsed);
  });
}
