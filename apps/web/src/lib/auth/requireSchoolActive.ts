import { canPrepareSchoolClasses } from "@/lib/academic-year/class-plan";
import { canManageDirectorGeneralStaff } from "@/lib/auth/school-secretaries";
import { supabaseServer } from "@/lib/supabaseServer";
import { redirect } from "next/navigation";
import { resolveEscolaParam } from "@/lib/tenant/resolveEscolaParam";
import { isSuperAdminRole } from "./requireSuperAdminAccess";
import { communicationAccess } from "@/lib/klasse-connect/communication-view";
import { getAcademicYearSidebarState } from "@/lib/operacoes-academicas/academic-year-rollover-gate";

/**
 * Utilitário Server-Side para garantir que a escola está activa.
 * Redireciona para /escola/suspensa se estiver suspensa.
 * Ignora o bloqueio se o utilizador for Super Admin.
 */
export async function requireSchoolActive(escolaId: string, includeConnectAccess = false) {
  const supabase = await supabaseServer();
  
  // 1. Verificar se o utilizador é Super Admin
  const { data: { user } } = await supabase.auth.getUser();
  if (user) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("role")
      .eq("user_id", user.id)
      .single();
    
    if (isSuperAdminRole(profile?.role)) {
      return { status: 'ativa', isSuperAdmin: true, canManageConnect: false, canManageSecretaries: false, canPrepareClasses: false, showAcademicYearRollover: false, showPreviousAcademicYear: false, directionScope: null };
    }
  }

  // 2. Verificar Status da Escola
  const resolved = await resolveEscolaParam(supabase as any, escolaId);
  if (!resolved.escolaId && resolved.paramType === "slug") {
    return { status: 'not_found', canManageConnect: false, canManageSecretaries: false, canPrepareClasses: false, showAcademicYearRollover: false, showPreviousAcademicYear: false, directionScope: null };
  }

  const resolvedId = resolved.escolaId ?? escolaId;

  const { data: escola, error } = await supabase
    .from("escolas")
    .select("status")
    .eq("id", resolvedId)
    .single();

  if (error || !escola) return { status: 'not_found', canManageConnect: false, canManageSecretaries: false, canPrepareClasses: false, showAcademicYearRollover: false, showPreviousAcademicYear: false, directionScope: null };

  if (escola.status === 'suspensa') {
    redirect('/escola/suspensa');
  }

  let canManageConnect = false;
  let canManageSecretaries = false;
  let showAcademicYearRollover = false;
  let showPreviousAcademicYear = false;
  let directionScope: { userId: string; schoolParam: string; portal?: "admin" } | null = null;
  let canPrepareClasses = false;
  if (includeConnectAccess && user) {
    const { data: membership, error: membershipError } = await supabase
      .from("escola_users").select("papel,role,tenant_type")
      .eq("escola_id", resolvedId).eq("user_id", user.id).maybeSingle();
    canManageConnect = !membershipError && !!membership &&
      communicationAccess(membership.papel ?? membership.role, membership.tenant_type).smsManagement;
    const membershipRole = membership?.papel ?? membership?.role;
    canPrepareClasses = !membershipError && canPrepareSchoolClasses(membershipRole, membership?.tenant_type);
    canManageSecretaries = !membershipError && membership?.tenant_type === "k12" && escola.status === "ativa" && canManageDirectorGeneralStaff(membership.papel);
    if (!membershipError && membership?.tenant_type === "k12" && membershipRole === "admin_financeiro") {
      directionScope = { userId: user.id, schoolParam: escolaId };
    } else if (!membershipError && membership?.tenant_type === "k12" && ["admin","admin_escola","staff_admin"].includes(String(membershipRole))) {
      directionScope = { userId: user.id, schoolParam: escolaId, portal: "admin" };
    }
    if (!membershipError && membershipRole) {
      const calendar = await getAcademicYearSidebarState(supabase, resolvedId, membershipRole);
      showAcademicYearRollover = calendar.showAcademicYearRollover;
      showPreviousAcademicYear = calendar.showPreviousAcademicYear;
    }
  }
  return { status: escola.status, isSuperAdmin: false, canManageConnect, canManageSecretaries, canPrepareClasses, showAcademicYearRollover, showPreviousAcademicYear, directionScope };
}
