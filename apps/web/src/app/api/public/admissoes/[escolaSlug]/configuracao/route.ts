// apps/web/src/app/api/public/admissoes/[escolaSlug]/configuracao/route.ts
import { NextRequest, NextResponse } from "next/server";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
import { resolveEscolaParam } from "@/lib/tenant/resolveEscolaParam";
import { getAnoLetivoAdmissoesFromConfig, getAnoLetivoFormaisAbertasFromConfig, getModoPortalAdmissoesFromConfig } from "@/lib/admissoes/reserva";
import { publicAcademicOptions } from "@/lib/admissoes/public-academic-options";
import { formatAnoLetivoDisplay } from "@/utils/formatters";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ escolaSlug: string }> }
) {
  try {
    const { escolaSlug } = await params;
    const supabase = supabaseServerRole();

    // 1. Resolve school
    const { escolaId, slug } = await resolveEscolaParam(supabase, escolaSlug);

    if (!escolaId) {
      return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 404 });
    }

    // 2. Fetch public config and data in parallel
    const [escolaRes, anosRes, cursosRes, classesRes, turmasRes] = await Promise.all([
      supabase
        .from("escolas")
        .select("id, nome, logo_url, cor_primaria, status, config_portal_admissao")
        .eq("id", escolaId)
        .maybeSingle(),
      supabase
        .from("anos_letivos")
        .select("id, ano, ativo, data_inicio, data_fim")
        .eq("escola_id", escolaId)
        .order("ano", { ascending: false }) // Pegar o ano mais recente (ex: 2025)
        .limit(20),
      supabase
        .from("cursos")
        .select("id, nome")
        .eq("escola_id", escolaId)
        .order("nome", { ascending: true }),
      supabase
        .from("classes")
        .select("id, nome, curso_id")
        .eq("escola_id", escolaId)
        .order("nome", { ascending: true }),
      supabase
        .from("turmas")
        .select("curso_id, classe_id, turno, ano_letivo")
        .eq("escola_id", escolaId)
        .eq("status_validacao", "ativo"),
    ]);

    if (escolaRes.error || !escolaRes.data) {
      return NextResponse.json({ ok: false, error: "Erro ao carregar dados da escola" }, { status: 500 });
    }

    if (escolaRes.data.status !== "ativa") {
      return NextResponse.json({ ok: false, error: "Escola não está aceitando novas inscrições no momento" }, { status: 403 });
    }

    if (anosRes.error || cursosRes.error || classesRes.error || turmasRes.error) throw new Error("Oferta académica indisponível");
    const anosLetivos = Array.isArray(anosRes.data) ? anosRes.data : [];
    const fallbackAno = Number(anosLetivos.find((ano) => ano.ativo)?.ano ?? anosLetivos[0]?.ano);
    const configuredAno = getAnoLetivoAdmissoesFromConfig(
      escolaRes.data.config_portal_admissao,
      fallbackAno
    );
    const activeAno = Number(configuredAno);
    const selectedAnoLetivo = anosLetivos.find((ano) => Number(ano.ano) === activeAno) ?? anosLetivos[0] ?? null;
    const modoPortalAdmissoes = getModoPortalAdmissoesFromConfig(escolaRes.data.config_portal_admissao);
    const anoFormaisAberto = getAnoLetivoFormaisAbertasFromConfig(escolaRes.data.config_portal_admissao);
    const anoAtivoReal = Number(anosLetivos.find((ano) => ano.ativo)?.ano);
    const formalAberto = modoPortalAdmissoes !== "ingresso_imediato"
      || anoFormaisAberto === activeAno
      || (anoFormaisAberto === null && anoAtivoReal === activeAno);
    const isPreCandidatura = modoPortalAdmissoes === "pre_candidatura_proximo_ano";
    const turmasAtivas = (turmasRes.data || []).filter((turma) => {
      if (isPreCandidatura) return false;
      if (!Number.isFinite(activeAno)) return true;
      return Number(turma.ano_letivo) === activeAno;
    });
    return NextResponse.json({
      ok: true,
      config: {
        escola: {
          id: escolaRes.data.id,
          nome: escolaRes.data.nome,
          logo_url: escolaRes.data.logo_url,
          cor_primaria: escolaRes.data.cor_primaria,
          slug: slug,
        },
        ano_letivo: selectedAnoLetivo
          ? { ...selectedAnoLetivo, label: formatAnoLetivoDisplay(selectedAnoLetivo) }
          : null,
        modo_portal_admissoes: modoPortalAdmissoes,
        candidaturas_formais_abertas: formalAberto,
      cursos: cursosRes.data || [],
      classes: classesRes.data || [],
        turmas: [], // Legacy field retained without internal data.
        oferta: formalAberto ? publicAcademicOptions(turmasAtivas) : [],
      },
    });
  } catch (err) {
    console.error("[Public Config Error]:", err);
    return NextResponse.json({ ok: false, error: "Erro interno ao processar requisição" }, { status: 500 });
  }
}
