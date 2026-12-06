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
    if (courses.length || row.curso_personalizado) {
      // The currently installed RPC only accepts a single legacy preset,
      // without the selected classes, subjects and alternative groups.
      // Do not silently install the full preset instead of the declaration.
      return { ok: false, status: "pending", message: "Confirme os cursos, disciplinas e turmas na configuração académica." };
    }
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
