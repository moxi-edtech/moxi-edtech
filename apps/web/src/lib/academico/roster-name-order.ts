const rosterNames = new Intl.Collator("pt-AO", { sensitivity: "base" })

/** Alphabetical display only; never reassign a student's recorded roll number. */
export function orderRosterByStudentName<T>(rows: readonly T[], name: (row: T) => string | null | undefined, key: (row: T) => string): T[] {
  return [...rows].sort((a, b) => {
    const left = name(a)?.trim()
    const right = name(b)?.trim()
    if (!!left !== !!right) return left ? -1 : 1
    return rosterNames.compare(left ?? "", right ?? "") || key(a).localeCompare(key(b))
  })
}

export const MAX_CLASS_GRADE_ROSTER = 200
