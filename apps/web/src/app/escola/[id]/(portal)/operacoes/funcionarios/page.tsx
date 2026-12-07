import { canManageSchoolSecretaries } from "@/lib/auth/school-secretaries";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveSchoolStaffAccess } from "@/lib/auth/resolve-school-staff-access";
import FuncionariosPage from "../../funcionarios/page";

export const dynamic = "force-dynamic";

export default async function OperacoesFuncionariosPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) notFound();
  const access = await resolveSchoolStaffAccess(supabase as any, user.id, id);
  if (!access || !canManageSchoolSecretaries(access.papel)) notFound();
  return <FuncionariosPage embedded secretaryOnly />;
}
