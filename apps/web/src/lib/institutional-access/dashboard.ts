import { recognizedCapabilities, type Capability } from "./catalog";
const metric = (label: string, capability: Capability, icon: string) => ({label,capability,icon});
export const institutionalMetrics = {
  alunos: metric("Alunos matriculados","academic.summary","Users"),
  turmas: metric("Turmas","academic.summary","UsersRound"),
  aproveitamento: metric("Aproveitamento escolar","academic.summary","BookOpen"),
  receitas: metric("Recebimentos do mês","finance.summary","Wallet"),
  propinas_atraso: metric("Propinas em atraso","finance.summary","Wallet"),
  docentes: metric("Professores activos","staff.summary","UserCheck"),
  pendencias: metric("Pendências operacionais","operations.summary","ClipboardCheck"),
  provas: metric("Provas por rever","exams.review","ClipboardCheck"),
  planos: metric("Planos de aula por rever","lessons.review","BookOpen"),
  atribuicoes: metric("Turmas sem docente","teachers.assign","UserCheck"),
  notas: metric("Notas em falta","grades.read","ClipboardCheck"),
  frequencia: metric("Frequência","attendance.read","CalendarCheck"),
  admissoes: metric("Admissões pendentes","admissions.read","Users"),
  matriculas: metric("Matrículas pendentes","enrollments.read","UsersRound"),
  documentos: metric("Documentos solicitados","documents.read","FileText"),
  carga: metric("Carga horária docente","staff.workload","Clock"),
  assiduidade: metric("Assiduidade docente","staff.attendance","CalendarCheck"),
  comprovativos: metric("Comprovativos pendentes","payments.validate","FileText"),
} as const;
export type MetricId = keyof typeof institutionalMetrics;
export type MetricValue = string | number;
export type InstitutionalMetricValues = Partial<Record<MetricId, MetricValue>>;
export function selectInstitutionalMetrics(granted: readonly unknown[]): MetricId[] {
  const caps = recognizedCapabilities(granted);
  if (!caps.has("dashboard.read")) return [];
  return (Object.keys(institutionalMetrics) as MetricId[]).filter(key=>caps.has(institutionalMetrics[key].capability));
}
/** Select before serializing. Not a substitute for query-level authorization. */
export function projectInstitutionalMetrics(granted: readonly unknown[], values: InstitutionalMetricValues): InstitutionalMetricValues {
  return Object.fromEntries(selectInstitutionalMetrics(granted).flatMap(key=>{
    const value = values[key];
    return typeof value === "string" || (typeof value === "number" && Number.isFinite(value)) ? [[key,value]] : [];
  }));
}
