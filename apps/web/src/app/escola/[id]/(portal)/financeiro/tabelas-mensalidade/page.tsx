import MensalidadesPrecosWorkspace from "./MensalidadesPrecosWorkspace";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ view?: string }> }) {
  const [{ id }, { view }] = await Promise.all([params, searchParams]);
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  const escolaId = user ? await resolveEscolaIdForUser(supabase, user.id, id) : null;
  return <MensalidadesPrecosWorkspace escolaId={escolaId} initialView={view === "precos" ? "precos" : "mensalidades"} />;
}
