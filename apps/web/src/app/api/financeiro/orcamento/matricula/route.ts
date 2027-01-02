import { NextRequest, NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabaseServer";
import { normalizeAnoLetivo, resolveTabelaPreco } from "@/lib/financeiro/tabela-preco";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";
import { lerUltimoMesExame } from "@/lib/financeiro/inicio-cobranca";
import { buildMensalidadesPreview } from "@/lib/financeiro/mensalidades-preview";
import { type SupabaseClient, type User } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";

import { deriveSchoolFinanceCapabilities } from "@/lib/school-profile/finance-capabilities";
import { resolveSchoolOperatingProfile } from "@/lib/school-profile/resolve-school-profile";

export const dynamic = "force-dynamic";

function isUUID(value?: string | null) {
  if (!value) return false;
  return /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(value);
}

type ProfileRow = Database["public"]["Tables"]["profiles"]["Row"];
type EscolaAdminRow = Database["public"]["Tables"]["escola_administradores"]["Row"];

async function usuarioTemAcessoEscola(client: SupabaseClient<Database>, userId: string, escolaId: string) {
  if (!escolaId) return false;

  try {
    const { data: prof } = await client
      .from("profiles")
      .select("current_escola_id, escola_id, role")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1);

    const perfil = prof?.[0] as ProfileRow | undefined;
    const role = perfil?.role as string | undefined;
    if (role === "super_admin") return true;
    if (perfil?.current_escola_id === escolaId || perfil?.escola_id === escolaId) return true;
  } catch {}

  try {
    const { data: vinc } = await client
      .from("escola_users")
      .select("papel")
      .eq("escola_id", escolaId)
      .eq("user_id", userId)
      .maybeSingle();
    if (vinc?.papel) return true;
  } catch {}

  try {
    const { data: adminLink } = await client
      .from("escola_administradores")
      .select("user_id")
      .eq("escola_id", escolaId)
      .eq("user_id", userId)
      .limit(1);
    const links = adminLink as EscolaAdminRow[] | null;
    if (links && links.length > 0) return true;
  } catch {}

  return false;
}

function parseAnoLetivoStrict(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;

  if (typeof value === "number" && Number.isFinite(value)) {
    const year = Math.trunc(value);
    if (year >= 1900 && year <= 3000) return year;
  }

  const texto = String(value).trim();
  const match = texto.match(/(19|20)\d{2}/);
  if (match && match[0]) {
    const year = Number(match[0]);
    if (year >= 1900 && year <= 3000) return year;
  }

  const digits = texto.replace(/\D+/g, "");
  const numeric = Number(digits);
  if (Number.isFinite(numeric)) {
    const year = Math.trunc(numeric);
    if (year >= 1900 && year <= 3000) return year;
  }

  return null;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const sessionId = searchParams.get("session_id"); // compat: agora mapeado para anos_letivos.id
  const turmaId = (searchParams.get("turma_id") || "").trim() || undefined;
  const alunoId = (searchParams.get("aluno_id") || "").trim() || undefined;
  if (alunoId && !isUUID(alunoId)) {
    return NextResponse.json({ ok: false, error: "Aluno inválido." }, { status: 400 });
  }
  const cursoId = (searchParams.get("curso_id") || "").trim() || undefined;
  const classeId = (searchParams.get("classe_id") || "").trim() || undefined;
  // O ano letivo idealmente vem da sessão ativa, mas aceitamos parâmetro manual
  const anoParam = parseAnoLetivoStrict(searchParams.get("ano"));
  const descontoParam = Math.min(100, Math.max(0, Number(searchParams.get("desconto") ?? 0) || 0));

  try {
    const supabase = await supabaseServer();

    const { data: userRes } = await supabase.auth.getUser();
    const user = userRes?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    type AnoLetivoSession = Pick<
      Database["public"]["Tables"]["anos_letivos"]["Row"],
      "id" | "escola_id" | "ano" | "data_inicio" | "data_fim" | "ativo"
    >;
    let session: AnoLetivoSession | null = null;
    if (sessionId && isUUID(sessionId)) {
      try {
        const { data } = await supabase
          .from("anos_letivos")
          .select("id, escola_id, ano, data_inicio, data_fim, ativo")
          .eq("id", sessionId)
          .maybeSingle();
        session = data || null;
      } catch {}
    }

    const resolvedFromSession = session?.escola_id && isUUID(session.escola_id)
      ? await resolveEscolaIdForUser(supabase, user.id, session.escola_id)
      : null;
    const escolaId =
      resolvedFromSession ||
      (await resolveEscolaIdForUser(supabase, user.id, searchParams.get("escola_id")));

    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 400 });

    const autorizado = await usuarioTemAcessoEscola(supabase, user.id, escolaId);
    if (!autorizado) {
      return NextResponse.json({ ok: false, error: "Sem permissão para consultar preços" }, { status: 403 });
    }
    // A class price quote is public to school staff; a pupil's payment ledger
    // is not. Only roles authorized for Balcão payment may request aluno_id.
    if (alunoId) {
      const authz = await requireRoleInSchool({
        supabase,
        escolaId,
        roles: ["secretaria", "admin_secretaria", "admin_secretario", "secretaria_financeiro", "admin_financeiro", "admin", "admin_escola", "staff_admin", "diretor"],
      });
      if (authz.error) return authz.error;
    }

    // Prioriza ano fornecido explicitamente; se não houver, tenta derivar da sessão
    const anoDerivadoDaSessao =
      parseAnoLetivoStrict(session?.ano) ||
      (session?.data_inicio ? new Date(session.data_inicio).getFullYear() : null) ||
      (session?.data_fim ? new Date(session.data_fim).getFullYear() : null);

    let anoLetivo = anoParam || anoDerivadoDaSessao || null;
    let resolvedCursoId = cursoId ?? null;
    let resolvedClasseId = classeId ?? null;
    let resolvedSessionId = session?.id ?? null;

    if (!anoLetivo && escolaId) {
      try {
        const { data: ativo } = await supabase
          .from('anos_letivos')
          .select('ano')
          .eq('escola_id', escolaId)
          .eq('ativo', true)
          .order('ano', { ascending: false })
          .maybeSingle();
        if (ativo?.ano) anoLetivo = Number(ativo.ano);
      } catch {}
    }

    anoLetivo = anoLetivo || normalizeAnoLetivo(null);

    if (turmaId && isUUID(turmaId)) {
      const { data: turma, error: turmaError } = await supabase
        .from("turmas")
        .select("curso_id, classe_id, ano_letivo, session_id")
        .eq("id", turmaId)
        .eq("escola_id", escolaId)
        .maybeSingle();

      if (turmaError) throw turmaError;
      if (!turma) {
        return NextResponse.json({ ok: false, error: "Turma inválida para esta escola." }, { status: 400 });
      }

      resolvedCursoId = turma.curso_id ?? resolvedCursoId;
      resolvedClasseId = turma.classe_id ?? resolvedClasseId;
      resolvedSessionId = turma.session_id ?? resolvedSessionId;
      const turmaAno = parseAnoLetivoStrict(turma.ano_letivo);
      if (turmaAno) anoLetivo = turmaAno;
    }

    const pricingParams = {
      escolaId,
      anoLetivo,
      cursoId: resolvedCursoId,
      classeId: resolvedClasseId,
      allowMensalidadeFallback: true, // permite usar regras legadas de mensalidade se não houver tabela específica
    } as const;

    const [{ tabela, origem }, profile] = await Promise.all([
      resolveTabelaPreco(supabase, pricingParams),
      resolveSchoolOperatingProfile(supabase as any, escolaId),
    ]);
    const capabilities = deriveSchoolFinanceCapabilities(profile);

    // Without monthly fees a missing price means there is nothing to pay, not a configuration error.
    if (!capabilities.recurringTuition) {
      return NextResponse.json({
        ok: true,
        data: {
          valor_matricula: capabilities.emoluments ? Math.max(0, Number(tabela?.valor_matricula ?? 0)) : 0,
          valor_mensalidade: 0,
          dia_vencimento: null,
          multa: 0,
          origem_regra: origem,
          mensalidades: [],
          cobra_mensalidades: false,
          cobra_servicos: capabilities.emoluments,
        },
      });
    }

    if (!tabela) {
      return NextResponse.json(
        {
          ok: false,
          error: "Nenhuma tabela de preços encontrada para este cenário.",
          code: "NO_PRICE_TABLE",
        },
        { status: 404 },
      );
    }

    let mensalidades: ReturnType<typeof buildMensalidadesPreview> = [];
    if (turmaId && isUUID(turmaId) && Number(tabela.valor_mensalidade ?? 0) > 0) {
      if (!resolvedSessionId) {
        const { data: anoRow } = await supabase
          .from("anos_letivos")
          .select("id")
          .eq("escola_id", escolaId)
          .eq("ano", anoLetivo)
          .order("ativo", { ascending: false })
          .limit(1)
          .maybeSingle();
        resolvedSessionId = anoRow?.id ?? null;
      }

      if (resolvedSessionId) {
        const { data: janela, error: janelaError } = await (supabase as any)
          .rpc("resolve_turma_janela_cobranca", {
            p_turma_id: turmaId,
            p_ano_letivo_id: resolvedSessionId,
          })
          .maybeSingle();

        if (janelaError) throw janelaError;
        if (janela?.data_inicio && janela?.data_fim) {
          mensalidades = buildMensalidadesPreview({
            dataInicio: String(janela.data_inicio),
            dataFim: String(janela.data_fim),
            isClasseExame: Boolean(janela.is_classe_exame),
            valorMensalidade: Number(tabela.valor_mensalidade ?? 0),
            diaVencimento: tabela.dia_vencimento,
            descontoPercentual: descontoParam,
          });
        }
      }
    }

    if (resolvedSessionId && mensalidades.length > 0) {
      const { data: inicio, error: inicioError } = await (supabase as any).from("financeiro_inicio_cobranca").select("inicio")
        .eq("escola_id", escolaId).eq("ano_letivo_id", resolvedSessionId).maybeSingle();
      if (inicioError) throw inicioError;
      // A escola só recebe propinas a partir do mês em que começou a cobrar; `infinity` = ainda não começou.
      if (inicio) mensalidades = inicio.inicio === "infinity" ? [] : mensalidades.filter((item) => item.competencia >= String(inicio.inicio).slice(0, 7));
      const ultimoMes = await lerUltimoMesExame(supabase, escolaId, resolvedSessionId);
      if (ultimoMes) mensalidades = mensalidades.filter((item) => item.competencia <= ultimoMes);
    }

    // A price-table preview is not a statement of outstanding debt. When a
    // pupil has a prepared destination, its real monthly ledger is authoritative:
    // paid/waived months must not appear again in the reenrollment basket.
    if (alunoId && turmaId && resolvedSessionId && mensalidades.length > 0) {
      const { data: destino, error: matriculaError } = await supabase
        .from("matriculas")
        .select("id")
        .eq("escola_id", escolaId)
        .eq("aluno_id", alunoId)
        .eq("session_id", resolvedSessionId)
        .eq("turma_id", turmaId)
        .in("status", ["pendente", "ativo", "ativa", "active", "aprovado", "aprovada"])
        .limit(1)
        .maybeSingle();
      if (matriculaError) throw matriculaError;
      if (destino) {
        const { data: valoresReais, error: ledgerError } = await supabase
          .from("mensalidades")
          .select("ano_referencia, mes_referencia, valor_previsto, valor, valor_pago_total, status")
          .eq("escola_id", escolaId)
          .eq("aluno_id", alunoId)
          .eq("matricula_id", destino.id);
        if (ledgerError) throw ledgerError;
        if ((valoresReais ?? []).length > 0) {
          const abertos = new Map((valoresReais ?? [])
            .map(row => {
              const saldo = Math.max(0, Number(row.valor_previsto ?? row.valor ?? 0) - Number(row.valor_pago_total ?? 0));
              const competencia = `${row.ano_referencia}-${String(row.mes_referencia).padStart(2, "0")}`;
              return [competencia, { saldo, status: String(row.status ?? "").toLowerCase() }] as const;
            }));
          mensalidades = mensalidades
            .filter(row => {
              const item = abertos.get(row.competencia);
              return item && item.saldo > 0 && !["pago", "isento", "cancelado"].includes(item.status);
            })
            .map(row => ({ ...row, valor: abertos.get(row.competencia)!.saldo }));
        }
      }
    }

    // Sucesso
    return NextResponse.json({
      ok: true,
      data: {
        valor_matricula: tabela.valor_matricula,
        valor_mensalidade: tabela.valor_mensalidade,
        dia_vencimento: tabela.dia_vencimento,
        multa: tabela.multa_atraso_percentual,
        origem_regra: origem,
        mensalidades,
        cobra_mensalidades: true,
        cobra_servicos: true,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erro interno";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
