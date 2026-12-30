import TurmasListClient from "@/components/secretaria/TurmasListClient";
import AuditPageView from "@/components/audit/AuditPageView";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { resolveAcademicYearScope } from "@/lib/academic-year/context";
import { readLiveClassDirectory } from "@/lib/academico/live-class-directory";
import { authorizeClassDirectoryRead } from "@/lib/escola/disciplinas";

export const dynamic = 'force-dynamic';

export default async function Page({ 
  params,
  searchParams,
}: { 
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ ano_letivo_id?: string }>;
}) {
  const { id: escolaIdParam } = await params;
  const { ano_letivo_id: anoLetivoIdParam } = (await searchParams) || {};
  const supabase = await supabaseServer();

  const { data: { user } } = await supabase.auth.getUser();
  const escolaId = user ? await resolveEscolaIdForUser(supabase as any, user.id, escolaIdParam) : null;

  if (!escolaId || !user || !(await authorizeClassDirectoryRead(supabase as any, escolaId, user.id)).allowed) {
    return <div className="p-8 text-center text-muted-foreground">Escola não identificada.</div>;
  }

  // A sessão é resolvida no servidor: nenhuma consulta de turmas sem ano.
  let academicYearId: string;
  try {
    const scope = await resolveAcademicYearScope(supabase as any, {
      escolaId,
      requestedAcademicYearId: anoLetivoIdParam ?? null,
      operation: "READ",
    });
    academicYearId = scope.id;
  } catch {
    return <div role="alert" className="mx-4 rounded-xl border border-destructive/30 bg-card p-5 text-sm text-destructive">
      Não foi possível confirmar o ano letivo desta consulta. Verifique a configuração da escola.
    </div>;
  }

  // The same current operational roster powers SSR and subsequent filters.
  // A failed initial read falls back to the client retry, never a valid empty list.
  const initialData = await readLiveClassDirectory(supabase, { schoolId: escolaId, yearId: academicYearId, limit: 100 })
    .catch(() => null);

  return (
    <>
      <AuditPageView
        portal="admin_escola"
        acao="PAGE_VIEW"
        entity="turmas_list"
        entityId={null}
        escolaId={escolaId}
      />
      <TurmasListClient adminMode initialData={initialData as any} />
    </>
  );
}
