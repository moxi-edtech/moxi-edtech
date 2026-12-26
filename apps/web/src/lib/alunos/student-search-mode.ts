const KLASSE_PREFIX = /^klasse\s*:\s*/i;

export function isKlasseStudentSearch(query: string): boolean {
  return KLASSE_PREFIX.test(query);
}

export function studentSearchValue(query: string): string {
  return query.replace(KLASSE_PREFIX, "");
}

export function studentSearchQuery(value: string, klasse: boolean): string {
  return klasse ? `KLASSE: ${studentSearchValue(value)}` : value;
}
