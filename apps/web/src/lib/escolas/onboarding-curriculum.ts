import "server-only";
import { onboardingCoursesSchema } from "@/lib/crm/onboarding-courses";
type Result = { ok: boolean; status: "not_requested" | "pending" | "published"; message?: string };
type Db = { from: (table: string) => any; rpc: (name: string, args: Record<string, unknown>) => any };

// The scoped RPC remains the only path into the curricular installer.
// Never manufacture a preset for a custom course or auto-generate groups.
export async function installOnboardingCurriculum(db: Db, requestId: string, schoolId: string, yearId: string | null | undefined): Promise<Result> {
  if (!yearId) return { ok: false, status: "pending", message: "Ano lectivo por confirmar." };
  try {
    const { data: row, error } = await db.from("onboarding_requests")
      .select("curriculum_preset,financeiro,cursos_curriculares,curso_personalizado")
      .eq("id", requestId).eq("escola_id", schoolId).maybeSingle();
    if (error || !row) return { ok: false, status: "pending", message: "Pedido académico por confirmar." };
    const parsed = onboardingCoursesSchema.safeParse(row.cursos_curriculares ?? []);
    if (!parsed.success) return { ok: false, status: "pending", message: "Estrutura académica requer revisão." };
    const courses = parsed.data;
    if (courses.length) {
      let pending = Boolean(row.curso_personalizado);
      for (const course of courses) {
        if (!course.preset_id) { pending = true; continue; }
        // Each RPC uses a fresh transaction; the canonical installer owns
        // class/subject selection and publication. Custom offers remain pending.
        const { data: installed, error: installError } = await db.rpc("super_admin_install_onboarding_curriculum", {
          p_request_id: requestId, p_escola_id: schoolId, p_ano_letivo_id: yearId, p_preset_id: course.preset_id,
        });
        if (installError || installed?.ok !== true || !["published", "already_published"].includes(installed.status)) pending = true;
      }
      return pending
        ? { ok: false, status: "pending", message: "Alguns cursos requerem revisão na configuração académica." }
        : { ok: true, status: "published" };
    }
    if (row.curso_personalizado) return { ok: false, status: "pending", message: "Curso personalizado por confirmar." };
    const { data, error: installError } = await db.rpc("super_admin_install_onboarding_curriculum", {
      p_request_id: requestId, p_escola_id: schoolId, p_ano_letivo_id: yearId,
    });
    if (installError || data?.ok !== true) return { ok: false, status: "pending", message: "Instalação curricular não concluída. Retome a configuração académica." };
    if (data.status === "published" || data.status === "already_published") return { ok: true, status: "published" };
    if (data.status === "not_requested") return { ok: true, status: "not_requested" };
    return { ok: false, status: "pending", message: "Instalação curricular por confirmar." };
  } catch {
    return { ok: false, status: "pending", message: "Instalação curricular por confirmar." };
  }
}
