/** Proposed K12 capabilities. This catalogue is NOT an authorization source.
 * Do not use presets, CRM contacts or client claims to grant access. */
export const capabilities = [
  "dashboard.read", "academic.summary", "finance.summary", "staff.summary", "operations.summary",
  "students.read", "classes.read", "classes.create", "classes.edit", "curriculum.read", "curriculum.manage",
  "teachers.workload.manage", "teachers.regime.manage",
  "teachers.read", "teachers.assign", "teachers.replace", "teachers.remove", "schedules.read", "schedules.manage", "schedules.publish_initial", "schedules.sync_assignments",
  "documents.academic.read", "documents.academic.issue",
  "lessons.review", "exams.author", "exams.distribute", "exams.read", "exams.review", "exams.approve", "exams.print",
  "grades.read", "grades.reopen", "grades.write", "academic.close", "attendance.read",
  "admissions.read", "admissions.create", "enrollments.read", "enrollments.create",
  "enrollments.exceptions", "transfers.manage", "documents.read", "documents.request", "documents.approve", "documents.issue",
  "desk.use", "staff.read", "staff.manage", "staff.attendance", "staff.workload",
  "finance.read", "payments.receive", "payments.validate", "payments.reverse", "finance.close", "finance.reconcile",
  "finance.pricing", "finance.fiscal", "reports.academic", "reports.finance", "reports.operations",
  "calendar.read", "calendar.manage", "academic.settings.manage", "school.settings", "access.manage",
] as const;
export type Capability = typeof capabilities[number];
export type InstitutionalPortal = "admin" | "operacoes" | "secretaria" | "financeiro";
type Preset = { label: string; portal: InstitutionalPortal; requested: readonly Capability[] };
const executive = ["dashboard.read", "academic.summary", "finance.summary", "staff.summary", "operations.summary", "calendar.read"] as const;
const secretary = ["dashboard.read", "operations.summary", "students.read", "desk.use", "admissions.read", "admissions.create", "enrollments.read", "enrollments.create", "documents.read", "documents.request", "calendar.read"] as const;
export const institutionalPresets = {
  director_geral: { label: "Director Geral", portal: "operacoes", requested: executive },
  assessor: { label: "Assessor do Director Geral", portal: "admin", requested: ["dashboard.read","academic.summary","finance.summary","operations.summary","calendar.read"] },
  director_escola: { label: "Director da Escola", portal: "admin", requested: [...executive,"students.read","classes.read","teachers.read","curriculum.read","curriculum.manage","schedules.read","grades.read","attendance.read","exams.read","reports.academic","reports.operations","enrollments.read","documents.read"] },
  pedagogico: { label: "Subdirector Pedagógico", portal: "operacoes", requested: ["dashboard.read","academic.summary","classes.read","curriculum.read","curriculum.manage","teachers.read","teachers.assign","schedules.read","schedules.manage","lessons.review","exams.read","exams.review","grades.read","attendance.read","calendar.read","reports.academic"] },
  chefe_secretaria: { label: "Chefe da Secretaria Geral", portal: "secretaria", requested: [...secretary,"enrollments.exceptions","transfers.manage","documents.approve","documents.issue","reports.operations"] },
  auxiliar_administrativo: { label: "Auxiliar administrativo", portal: "secretaria", requested: secretary },
  recursos_humanos: { label: "Chefe dos Recursos Humanos", portal: "operacoes", requested: ["dashboard.read","staff.summary","teachers.read","staff.read","staff.manage","staff.attendance","staff.workload","schedules.read"] },
  financeiro: { label: "Responsável financeiro", portal: "financeiro", requested: ["dashboard.read","finance.summary","finance.read","payments.receive","payments.validate","finance.reconcile","reports.finance","calendar.read"] },
} as const satisfies Record<string, Preset>;
export type InstitutionalPreset = keyof typeof institutionalPresets;
const known = new Set<string>(capabilities);
export function recognizedCapabilities(values: readonly unknown[]): ReadonlySet<Capability> {
  return new Set(values.filter((value): value is Capability => typeof value === "string" && known.has(value)));
}
