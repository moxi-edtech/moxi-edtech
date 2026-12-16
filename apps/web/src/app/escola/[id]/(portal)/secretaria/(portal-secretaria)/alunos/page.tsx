import { redirect } from "next/navigation";
import AuditPageView from "@/components/audit/AuditPageView";
import AlunosListClient from "@/components/escola-admin/AlunosListClient";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { listAlunos } from "@/lib/services/alunos.service";
import { createSchoolRoleGuard } from "@/lib/authz";
import { K12_ADMIN_SECRETARIA_ROLE_GROUP } from "@/lib/roles";
import type { Database } from "~types/supabase";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id: escolaId } = await params;
  const supabase = await supabaseServerTyped<Database>();
  const guard = await createSchoolRoleGuard(supabase);
  const { user } = guard;

  if (!user) {
    redirect("/redirect");
  }

  const resolvedEscolaId = await resolveEscolaIdForUser(supabase, user.id, escolaId);
  if (!resolvedEscolaId) {
    redirect("/redirect");
  }

  // Direção reuses this page. Match the search API's permission before
  // requesting the masked identification on the first server-rendered page.
  const { error: documentoRoleError } = await guard.requireRoleInSchool({
    escolaId: resolvedEscolaId,
    roles: [...K12_ADMIN_SECRETARIA_ROLE_GROUP],
  });

  const { items: initialAlunos, page } = await listAlunos(
    supabase,
    resolvedEscolaId,
    { status: "active", limit: 30 },
    {
      includeFinanceiro: true,
      includeResumo: true,
      includeDocumento: !documentoRoleError,
    }
  );

  const { data: anoAtivo } = await supabase
    .from("anos_letivos")
    .select("ano")
    .eq("escola_id", resolvedEscolaId)
    .eq("ativo", true)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  let turmasQuery = supabase
    .from("turmas")
    .select("id, nome, turma_codigo, ano_letivo, curso_id, classe_id, turno, classes ( nome )")
    .eq("escola_id", resolvedEscolaId)
    .order("nome", { ascending: true })
    .limit(200);
  if (anoAtivo?.ano) turmasQuery = turmasQuery.eq("ano_letivo", Number(anoAtivo.ano));
  const { data: turmasData } = await turmasQuery;

  const initialTurmas = (turmasData || []).map((t: any) => ({
    id: t.id,
    nome: t.nome,
    turma_codigo: t.turma_codigo,
    ano_letivo: t.ano_letivo,
    classe_id: t.classe_id ?? null,
    classe_nome: (Array.isArray(t.classes) ? t.classes[0] : t.classes)?.nome ?? null,
    turno: t.turno ?? null,
  }));

  const initialCursor = page.nextCursor ? `${page.nextCursor.created_at},${page.nextCursor.id}` : null;

  return (
    <>
      <AuditPageView portal="secretaria" acao="PAGE_VIEW" entity="alunos_list" />
      <AlunosListClient
        escolaId={resolvedEscolaId}
        staffUserScope={user.id}
        initialAlunos={initialAlunos as any}
        initialTurmas={initialTurmas}
      initialAno={anoAtivo?.ano ?? null}
        initialCursor={initialCursor}
      />
    </>
  );
}
