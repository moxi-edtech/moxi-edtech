import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRoleInSchool } from "@/lib/authz";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { fetchAcademicCarryovers } from "@/lib/academico/dependencias-transicao-server";
import type { AcademicCarryoverStatus } from "@/lib/academico/dependencias-transicao";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const querySchema = z.object({
  aluno_id: z.string().uuid().optional(),
  ano_letivo_id: z.string().uuid().optional(),
  intake_offset: z.coerce.number().int().min(0).max(1000000).optional(),
  include_intake: z.literal("1").optional(),
  status: z.enum([
    "pendente",
    "em_recurso",
    "resolvida_aprovada",
    "resolvida_reprovada",
    "cancelada",
  ]).optional(),
});

export async function GET(request: Request) {
  const supabase = await supabaseServerTyped<any>();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

  const escolaId = await resolveEscolaIdForUser(supabase, auth.user.id);
  if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 400 });

  const authz = await requireRoleInSchool({
    supabase,
    escolaId,
    roles: ["admin", "admin_escola", "staff_admin", "admin_secretaria", "diretor", "secretaria"],
  });
  if (authz.error) return authz.error;

  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Filtros inválidos" }, { status: 400 });
  }

  try {
    const statuses = parsed.data.status
      ? [parsed.data.status as AcademicCarryoverStatus]
      : undefined;
    const items = await fetchAcademicCarryovers(supabase as any, {
      escolaId,
      alunoId: parsed.data.aluno_id,
      statuses,
      limit: 200,
    });

    // Intake declarations are optional and never enter the official items/summary.
    // Preserve the existing endpoint during the incremental database rollout.
    let intake: unknown = null;
    let intakeUnavailable = false;
    if (parsed.data.include_intake === "1") {
      const { data, error } = await supabase.rpc("raa_intake_dependencies", {
        p_escola_id: escolaId,
        p_ano_letivo_id: parsed.data.ano_letivo_id ?? null,
        p_aluno_id: parsed.data.aluno_id ?? null,
        p_offset: parsed.data.intake_offset ?? 0,
      });
      if (error) {
        if (error.code === "PGRST202" || error.code === "42883" || error.code === "42501") {
          intakeUnavailable = true;
        } else {
          // Do not fail the official RAA queue because of a source-read failure.
          console.error("[raa-intake] projection unavailable", { code: error.code });
          intakeUnavailable = true;
        }
      } else {
        intake = data;
      }
    }

    const alunoIds = [...new Set(items.map((item) => item.aluno_id))];
    const { data: alunos } = alunoIds.length
      ? await supabase
          .from("alunos")
          .select("id, nome, nome_completo, numero_processo")
          .eq("escola_id", escolaId)
          .in("id", alunoIds)
      : { data: [] };
    const alunoById = new Map((alunos ?? []).map((aluno: any) => [aluno.id, aluno]));

    return NextResponse.json({
      ok: true,
      ...(parsed.data.include_intake === "1" ? { intake, intake_unavailable: intakeUnavailable } : {}),
      summary: {
        total: items.length,
        abertas: items.filter((item) =>
          item.status === "pendente"
          || item.status === "em_recurso"
          || item.status === "resolvida_reprovada"
        ).length,
        resolvidas: items.filter((item) => item.status === "resolvida_aprovada").length,
      },
      items: items.map((item) => ({
        ...item,
        aluno: (() => {
          const aluno = alunoById.get(item.aluno_id) as any;
          return {
            id: item.aluno_id,
            nome: aluno?.nome_completo ?? aluno?.nome ?? "Aluno",
            numero_processo: aluno?.numero_processo ?? null,
          };
        })(),
      })),
    });
  } catch (error) {
    return NextResponse.json({
      ok: false,
      error: error instanceof Error ? error.message : "Não foi possível carregar a fila de dependências.",
    }, { status: 500 });
  }
}
