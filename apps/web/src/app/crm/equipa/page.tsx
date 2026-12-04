import { readPasswordRotationStatus, passwordRotationRecoveryPath } from "@moxi/auth-middleware";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabaseServer";
import InternalCrm from "@/components/super-admin/InternalCrm";
import SignOutButton from "@/components/auth/SignOutButton";

export const dynamic = "force-dynamic";
export default async function TeamPage() {
  const supabase = await supabaseServer();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) redirect("/login?redirect=%2Fcrm%2Fequipa");
  const rotation = await readPasswordRotationStatus(supabase).catch(() => null);
  if (!rotation || rotation.session_stale) redirect("/login");
  if (rotation.required) redirect(passwordRotationRecoveryPath(rotation));
  const { data: access, error: accessError } = await (supabase as any).rpc("crm_internal_access");
  if (!accessError && access === "admin") redirect("/super-admin/crm");
  return <main className="min-h-screen bg-background">
    <header className="flex items-center justify-between border-b border-border bg-card px-4 py-3 sm:px-8">
      <span className="font-bold text-klasse-green">KLASSE</span>
      <SignOutButton redirectTo="/login" />
    </header>
    <div className="mx-auto max-w-7xl p-4 sm:p-8">
      {accessError || !access ? <p role="alert">Não tem acesso à equipa. Contacte o responsável da KLASSE.</p> : <InternalCrm />}
    </div>
  </main>;
}
