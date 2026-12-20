import { formatTurnoDisplay } from "@/utils/formatters";
export type AdmissionShift = "M" | "T" | "N";
export type PublicAcademicOption = { curso_id: string; classe_id: string; turno: AdmissionShift };
export function normalizeAdmissionShift(raw: unknown): AdmissionShift | null {
  if (typeof raw !== "string") return null;
  const label = formatTurnoDisplay(raw);
  return label === "Manhã" ? "M" : label === "Tarde" ? "T" : label === "Noite" ? "N" : null;
}
export function publicAcademicOptions(rows: ReadonlyArray<{ curso_id: string | null; classe_id: string | null; turno: string | null }>): PublicAcademicOption[] {
  const result = new Map<string, PublicAcademicOption>();
  for (const row of rows) {
    const turno = normalizeAdmissionShift(row.turno);
    if (!row.curso_id || !row.classe_id || !turno) continue;
    const key = [row.curso_id,row.classe_id,turno].join(":");
    result.set(key,{ curso_id: row.curso_id, classe_id: row.classe_id, turno });
  }
  return Array.from(result.values()).sort((a,b) => a.curso_id.localeCompare(b.curso_id) || a.classe_id.localeCompare(b.classe_id) || ["M","T","N"].indexOf(a.turno)-["M","T","N"].indexOf(b.turno));
}
