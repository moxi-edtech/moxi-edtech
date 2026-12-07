import { canManageSchoolSecretaries } from "@/lib/auth/school-secretaries";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import FuncionariosPage from "../../funcionarios/page";

export const dynamic = "force-dynamic";

export default async function OperacoesFuncionariosPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) notFound();
  const escolaId = await resolveEscolaIdForUser(supabase, user.id, id);
  if (!escolaId) notFound();
  const { data: membership, error } = await supabase.from("escola_users")
    .select("papel, role").eq("escola_id", escolaId).eq("user_id", user.id).maybeSingle();
  if (error || !canManageSchoolSecretaries(membership?.papel ?? membership?.role)) notFound();
  return <FuncionariosPage embedded secretaryOnly />;
}
