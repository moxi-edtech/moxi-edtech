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
