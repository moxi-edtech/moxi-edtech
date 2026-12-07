import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveTabelaPreco } from "@/lib/financeiro/tabela-preco";
import { applyKf2ListInvariants } from "@/lib/kf2";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { dispatchSecretariaNotificacao } from "@/lib/notificacoes/dispatchSecretariaNotificacao";
import { dispatchFinanceiroNotificacao } from "@/lib/notificacoes/dispatchFinanceiroNotificacao";

function parseAnoLetivo(value: unknown) {
  const n = typeof value === "string" ? Number(value) : Number(value ?? "");
  if (!Number.isFinite(n)) return null;
  const year = Math.trunc(n);
  if (year < 1900 || year > 3000) return null;
  return year;
}

function dinheiroValido(v: any) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Number(n.toFixed(2));
}

function clampDiaVencimento(v: any) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.max(1, Math.min(31, Math.trunc(n)));
}

export async function GET(req: Request) {
  try {
    const s = await supabaseServer();
    const { data: userRes } = await s.auth.getUser();
    const user = userRes?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const url = new URL(req.url);
    const escolaParam = url.searchParams.get("escola_id");
    const anoParam = url.searchParams.get("ano_letivo") || url.searchParams.get("ano");
    const cursoId = url.searchParams.get("curso_id");
    const classeId = url.searchParams.get("classe_id");

    const anoLetivo = parseAnoLetivo(anoParam ?? new Date().getFullYear());
    if (!anoLetivo) {
      return NextResponse.json({ ok: false, error: "Ano letivo inválido" }, { status: 400 });
    }

    const metaEscolaId = (user.app_metadata as { escola_id?: string | null } | null)?.escola_id ?? null;
    const escolaId = await resolveEscolaIdForUser(
      s as any,
      user.id,
      escolaParam,
      metaEscolaId ? String(metaEscolaId) : null
    );
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 400 });

    let query = s
      .from("financeiro_tabelas")
      .select(
        "id, escola_id, ano_letivo, curso_id, classe_id, valor_matricula, valor_mensalidade, valor_confirmacao, dia_vencimento, multa_atraso_percentual, created_at, updated_at"
      )
      .eq("escola_id", escolaId)
      .eq("ano_letivo", anoLetivo)
      .order("created_at", { ascending: false });

    // Explicit paginated catalogue for the pricing workspace; legacy callers retain their contract.
    const pageParam = url.searchParams.get("page");
    const page = pageParam === null ? null : Number(pageParam);
    if (page !== null && (!Number.isSafeInteger(page) || page < 0 || page > 1000)) {
      return NextResponse.json({ ok: false, error: "Página inválida" }, { status: 400 });
    }
    query = page === null
      ? applyKf2ListInvariants(query, { defaultLimit: 50 })
      : query.order("id", { ascending: true }).range(page * 50, page * 50 + 49);

    const { data, error } = await query;

    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });

    let resolved: any = null;
    if (cursoId || classeId) {
      try {
        resolved = await resolveTabelaPreco(s as any, {
          escolaId,
          anoLetivo,
          cursoId: cursoId || undefined,
          classeId: classeId || undefined,
          allowMensalidadeFallback: true,
        });
      } catch {}
    }

    return NextResponse.json({ ok: true, items: data || [], resolved, ...(page !== null ? { next_page: data?.length === 50 ? page + 1 : null } : {}) });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const s = await supabaseServer();
    const { data: userRes } = await s.auth.getUser();
    const user = userRes?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const {
      escola_id,
      ano_letivo,
      curso_id,
      classe_id,
      valor_matricula,
      valor_mensalidade,
      valor_confirmacao,
      dia_vencimento,
      multa_atraso_percentual,
      create_only,
    } = body || {};

    const metaEscolaId = (user.app_metadata as { escola_id?: string | null } | null)?.escola_id ?? null;
    const escolaId = await resolveEscolaIdForUser(
      s as any,
      user.id,
      escola_id,
      metaEscolaId ? String(metaEscolaId) : null
    );
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 400 });

    const anoLetivo = parseAnoLetivo(ano_letivo ?? new Date().getFullYear());
    if (!anoLetivo) return NextResponse.json({ ok: false, error: "Ano letivo inválido" }, { status: 400 });

    const valorMatriculaNum = dinheiroValido(valor_matricula);
    const valorMensalidadeNum = dinheiroValido(valor_mensalidade);
    const valorConfirmacaoNum = dinheiroValido(valor_confirmacao);
    if (valorMatriculaNum === null && valorMensalidadeNum === null && valorConfirmacaoNum === null) {
      return NextResponse.json({ ok: false, error: "Informe matrícula, mensalidade ou confirmação" }, { status: 400 });
    }

    const payload: any = {
      escola_id: escolaId,
      ano_letivo: anoLetivo,
      curso_id: curso_id || null,
      classe_id: classe_id || null,
      valor_matricula: valorMatriculaNum ?? 0,
      valor_mensalidade: valorMensalidadeNum ?? 0,
      valor_confirmacao: valorConfirmacaoNum,
      dia_vencimento: clampDiaVencimento(dia_vencimento),
      updated_at: new Date().toISOString(),
    };
    if (multa_atraso_percentual !== undefined) {
      const multa = dinheiroValido(multa_atraso_percentual);
      if (multa !== null) payload.multa_atraso_percentual = multa;
    }

    if (create_only === true) {
      if (!classe_id || valorMatriculaNum === null || valorMatriculaNum < 0 || valorMensalidadeNum === null || valorMensalidadeNum <= 0 || (valorConfirmacaoNum !== null && valorConfirmacaoNum < 0)) {
        return NextResponse.json({ ok: false, error: "Informe os valores e a classe." }, { status: 400 });
      }
      const { data: classe, error: classeError } = await s.from("classes").select("id, curso_id").eq("escola_id", escolaId).eq("id", classe_id).maybeSingle();
      if (classeError || !classe || (classe.curso_id ?? null) !== (curso_id ?? null)) {
        return NextResponse.json({ ok: false, error: "Classe inválida para esta escola e curso." }, { status: 400 });
      }
    }
    const writer = s.from("financeiro_tabelas");
    const { data, error } = await (create_only === true
      ? writer.insert(payload)
      : writer.upsert(payload, { onConflict: "escola_id, ano_letivo, curso_id, classe_id" }))
      .select()
      .single();

    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });

    const { data: escolaRow } = await s
      .from("escolas")
      .select("slug")
      .eq("id", escolaId)
      .maybeSingle();
    const escolaParam = escolaRow?.slug ? String(escolaRow.slug) : escolaId;

    await dispatchSecretariaNotificacao({
      escolaId,
      key: "PROPINA_DEFINIDA",
      params: {
        anoLetivo,
        actionUrl: `/escola/${escolaParam}/secretaria`,
      },
      agrupamentoTTLHoras: 24,
    });

    await dispatchFinanceiroNotificacao({
      escolaId,
      key: "CATALOGO_PRECOS_ATIVADO",
      params: { actionUrl: `/escola/${escolaParam}/financeiro` },
      actorRole: "admin",
      agrupamentoTTLHoras: 24,
    });

    return NextResponse.json({ ok: true, item: data });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const s = await supabaseServer();
    const { data: userRes } = await s.auth.getUser();
    const user = userRes?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const { id, ano_letivo, valor_matricula, valor_mensalidade, valor_confirmacao, dia_vencimento, multa_atraso_percentual, expected_updated_at, escola_id } = body || {};
    if (!id) return NextResponse.json({ ok: false, error: "id é obrigatório" }, { status: 400 });

    const { data: existente, error: findErr } = await s
      .from("financeiro_tabelas")
      .select("id, escola_id")
      .eq("id", id)
      .maybeSingle();
    if (findErr) return NextResponse.json({ ok: false, error: findErr.message }, { status: 400 });
    if (!existente) return NextResponse.json({ ok: false, error: "Registro não encontrado" }, { status: 404 });

    const metaEscolaId = (user.app_metadata as { escola_id?: string | null } | null)?.escola_id ?? null;
    const allowedEscolaId = await resolveEscolaIdForUser(
      s as any,
      user.id,
      (existente as any).escola_id as string,
      metaEscolaId ? String(metaEscolaId) : null
    );
    if (!allowedEscolaId || (escola_id && escola_id !== existente.escola_id)) return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });

    const updates: any = { updated_at: new Date().toISOString() };
    if (ano_letivo !== undefined) {
      const parsedAno = parseAnoLetivo(ano_letivo);
      if (!parsedAno) return NextResponse.json({ ok: false, error: "Ano letivo inválido" }, { status: 400 });
      updates.ano_letivo = parsedAno;
    }
    if (valor_matricula !== undefined) {
      const v = dinheiroValido(valor_matricula);
      if (v === null || v < 0) return NextResponse.json({ ok: false, error: "Valor de matrícula inválido" }, { status: 400 });
      updates.valor_matricula = v;
    }
    if (valor_mensalidade !== undefined) {
      const v = dinheiroValido(valor_mensalidade);
      if (v === null || v < 0) return NextResponse.json({ ok: false, error: "Valor de mensalidade inválido" }, { status: 400 });
      updates.valor_mensalidade = v;
    }
    if (valor_confirmacao !== undefined) {
      const v = dinheiroValido(valor_confirmacao);
      if (v === null || v < 0) return NextResponse.json({ ok: false, error: "Valor de confirmação inválido" }, { status: 400 });
      updates.valor_confirmacao = v;
    }
    if (dia_vencimento !== undefined) {
      const v = clampDiaVencimento(dia_vencimento);
      if (v === null) updates.dia_vencimento = null;
      else updates.dia_vencimento = v;
    }
    if (multa_atraso_percentual !== undefined) {
      const multa = dinheiroValido(multa_atraso_percentual);
      if (multa !== null) updates.multa_atraso_percentual = multa;
    }

    if (Object.keys(updates).length <= 1) {
      return NextResponse.json({ ok: false, error: "Nenhum campo para atualizar" }, { status: 400 });
    }

    let updateQuery = s.from("financeiro_tabelas").update(updates).eq("id", id).eq("escola_id", allowedEscolaId);
    if (expected_updated_at !== undefined) {
      updateQuery = expected_updated_at === null ? updateQuery.is("updated_at", null) : updateQuery.eq("updated_at", expected_updated_at);
    }
    const { data, error } = await updateQuery.select().single();

    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });

    const { data: escolaRow } = await s
      .from("escolas")
      .select("slug")
      .eq("id", (existente as any).escola_id as string)
      .maybeSingle();
    const escolaParam = escolaRow?.slug ? String(escolaRow.slug) : (existente as any).escola_id;

    await dispatchSecretariaNotificacao({
      escolaId: (existente as any).escola_id as string,
      key: "PROPINA_DEFINIDA",
      params: {
        anoLetivo: updates.ano_letivo ?? data?.ano_letivo ?? null,
        actionUrl: `/escola/${escolaParam}/secretaria`,
      },
      agrupamentoTTLHoras: 24,
    });

    await dispatchFinanceiroNotificacao({
      escolaId: (existente as any).escola_id as string,
      key: "CATALOGO_PRECOS_ATIVADO",
      params: { actionUrl: `/escola/${escolaParam}/financeiro` },
      actorRole: "admin",
      agrupamentoTTLHoras: 24,
    });

    return NextResponse.json({ ok: true, item: data });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
