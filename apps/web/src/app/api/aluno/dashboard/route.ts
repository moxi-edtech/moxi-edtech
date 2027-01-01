import { canUseFinanceChargeMessages } from "@/lib/school-profile/finance-capabilities";
import { resolveSchoolOperatingProfile } from "@/lib/school-profile/resolve-school-profile";
import { checkBoletimAccess } from "@/lib/aluno/boletimAccess";
import { NextResponse } from "next/server";
import { getAlunoContext } from "@/lib/alunoContext";
import { applyKf2ListInvariants } from "@/lib/kf2";
import type { Database } from "~types/supabase";
import type { SupabaseClient } from "@supabase/supabase-js";
import { escolherProximaAula, normalizeIsoWeekday } from "@/lib/agenda/proximaAula";

type DatabaseWithAvisos = Database & {
  public: Database["public"] & {
    Tables: Database["public"]["Tables"] & {
      avisos: {
        Row: {
          id: string;
          titulo: string | null;
          resumo: string | null;
          origem: string | null;
          created_at: string | null;
          escola_id: string | null;
        };
      };
    };
  };
};

type ProximaAulaRow = {
  slot_id: string | null;
  weekday: number | null;
  inicio: string | null;
  fim: string | null;
  sala: string | null;
  ordem?: number | null;
};
type QuadroProximaAulaRow = {
  slot_id: string | null;
  sala_id: string | null;
  sala?: { nome: string | null } | null;
  slot?: { dia_semana: number | null; inicio: string | null; fim: string | null; ordem: number | null; is_intervalo: boolean | null } | null;
};
type NotaRow = { valor: number | null; created_at: string | null };
type MensalidadeRow = { status: string | null };
type StatusFinanceiro = { emDia: boolean; pendentes: number; error?: string };
type AvisoRow = { id: string; titulo: string | null; resumo: string | null; origem: string | null; created_at: string | null };

type DadosPagamento = {
  iban?: string;
  banco?: string;
  titular?: string;
  titular_conta?: string;
  kwik_chave?: string;
};

type DatabaseWithHorarioVersoes = Database & {
  public: Database["public"] & {
    Tables: Database["public"]["Tables"] & {
      horario_versoes: {
        Row: {
          id: string;
          escola_id: string;
          turma_id: string;
          status: string | null;
          publicado_em: string | null;
        };
      };
    };
  };
};

export async function GET() {
  const startedAt = performance.now();
  try {
    const { supabase, ctx } = await getAlunoContext();
    const contextMs = performance.now() - startedAt;
    if (!ctx) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
    const { escolaId, matriculaId, turmaId, anoLetivo } = ctx;

    // O contexto da sessão é resolvido uma vez. Consultas independentes arrancam
    // juntas; regras RLS e a autorização do boletim permanecem em cada consulta.
    const turmaNomePromise = escolaId && turmaId
      ? supabase.from("turmas").select("nome").eq("escola_id", escolaId).eq("id", turmaId)
          .maybeSingle().then(({ data }) => data?.nome ?? null)
      : Promise.resolve(null);

    const proximaAulaPromise = (async (): Promise<ProximaAulaRow | null> => {
    // Próxima aula (lê apenas versão publicada do quadro oficial)
    let proxima_aula: ProximaAulaRow | null = null;
    try {
      if (turmaId && escolaId) {
        const now = new Date();
        const supabaseHorarios = supabase as SupabaseClient<DatabaseWithHorarioVersoes>;
        const versaoPublicada = (
          await supabaseHorarios
            .from('horario_versoes')
            .select('id')
            .eq('escola_id', escolaId)
            .eq('turma_id', turmaId)
            .eq('status', 'publicada')
            .order('publicado_em', { ascending: false })
            .limit(1)
            .maybeSingle()
        ).data as { id: string } | null;

        const { data: quadroRows } = versaoPublicada?.id
          ? await supabase
              .from('quadro_horarios')
              .select('slot_id, sala_id, sala:salas(nome), slot:horario_slots!inner(dia_semana, inicio, fim, ordem, is_intervalo)')
              .eq('escola_id', escolaId)
              .eq('turma_id', turmaId)
              .eq('versao_id', versaoPublicada.id)
              .order('slot_id', { ascending: true })
          : { data: [] as QuadroProximaAulaRow[] };

        const normalizedSlots: ProximaAulaRow[] = ((quadroRows || []) as QuadroProximaAulaRow[])
          .filter((row) => row.slot && !row.slot.is_intervalo)
          .map((row) => ({
            slot_id: row.slot_id,
            weekday: row.slot?.dia_semana ? normalizeIsoWeekday(row.slot.dia_semana) : null,
            inicio: row.slot?.inicio ?? null,
            fim: row.slot?.fim ?? null,
            sala: row.sala?.nome ?? null,
            ordem: row.slot?.ordem ?? null,
          }));

        const nextSlot = escolherProximaAula(normalizedSlots, now);
        proxima_aula = nextSlot
          ? {
              slot_id: nextSlot.slot_id,
              weekday: nextSlot.weekday,
              inicio: nextSlot.inicio,
              fim: nextSlot.fim,
              sala: nextSlot.sala,
            }
          : null;
      }
    } catch {}

      return proxima_aula;
    })();

    const notasPromise = (async () => {
    // A Dashboard não pode contornar o pagamento protegido nos restantes endpoints.
    let ultima_nota: NotaRow | null = null;
    let notas_acesso_indisponivel = false;
    try {
      if (matriculaId && escolaId && ctx.alunoId) {
        const access = await checkBoletimAccess(supabase, { escolaId, alunoId: ctx.alunoId, matriculaId });
        if (access.error) notas_acesso_indisponivel = true;
        if (access.granted) {
          const { data: ns } = await supabase
          .from('notas')
          .select('valor, created_at')
          .not('valor', 'is', null)
          .eq('escola_id', escolaId)
          .eq('matricula_id', matriculaId)
          .order('created_at', { ascending: false })
          .limit(1);
          ultima_nota = ns?.[0] ?? null;
        }
      }
    } catch { notas_acesso_indisponivel = true; }

      return { ultima_nota, notas_acesso_indisponivel };
    })();

    const financeiroPromise = (async (): Promise<StatusFinanceiro> => {
    // Apenas mensalidades vencidas são pendências acionáveis; parcelas futuras
    // continuam na área financeira e não geram avisos de atraso.
    let status_financeiro: StatusFinanceiro = { emDia: true, pendentes: 0 };
    try {
      // Old monthly fees are not an obligation where the school no longer charges them.
      if (escolaId && !canUseFinanceChargeMessages(await resolveSchoolOperatingProfile(supabase as any, escolaId))) return status_financeiro;
      const { data: matriculaData, error: matriculaError } = escolaId && matriculaId
        ? await supabase
            .from('matriculas')
            .select('aluno_id')
            .eq('id', matriculaId)
            .eq('escola_id', escolaId)
            .single()
        : { data: null, error: null };

      if (matriculaError) throw matriculaError;

      if (matriculaData && escolaId) {
        const todayLuanda = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Luanda', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
        let mensalidadesQuery = supabase
          .from('mensalidades')
          .select('status, data_vencimento')
          .eq('escola_id', escolaId)
          .eq('aluno_id', matriculaData.aluno_id)
          .in('status', ['pendente', 'atrasado', 'pago_parcial'])
          .lt('data_vencimento', todayLuanda);
        if (matriculaId) mensalidadesQuery = mensalidadesQuery.eq('matricula_id', matriculaId);
        if (typeof anoLetivo === 'number') {
          mensalidadesQuery = mensalidadesQuery.or(`ano_letivo.eq.${anoLetivo},ano_referencia.eq.${anoLetivo}`);
        }


        mensalidadesQuery = applyKf2ListInvariants(mensalidadesQuery, {
          defaultLimit: 50,
          order: [{ column: 'created_at', ascending: false }],
        });

        const { data: mens, error: mensalidadesError } = await mensalidadesQuery;

        if (mensalidadesError) throw mensalidadesError;

        const pend = (mens as MensalidadeRow[] | null ?? []).length;
        status_financeiro = { emDia: pend === 0, pendentes: pend };
      }
    } catch (e) {
      console.error('Erro ao buscar status financeiro:', e);
      status_financeiro = { emDia: false, pendentes: 0, error: 'Falha ao carregar' };
    }

      return status_financeiro;
    })();

    const avisosPromise = (async () => {
    // Avisos recentes (até 3)
    let avisos_recentes: Array<{ id: string; titulo: string | null; resumo: string | null; origem: string | null; data: string | null }> = [];
    try {
      if (escolaId) {
        const supabaseAvisos = supabase as unknown as import("@supabase/supabase-js").SupabaseClient<DatabaseWithAvisos>;
        const { data: avs } = await supabaseAvisos
          .from('avisos')
          .select('id, titulo, resumo, origem, created_at')
          .eq('escola_id', escolaId)
          .order('created_at', { ascending: false })
          .limit(3);
        avisos_recentes = (avs || []).map((a: AvisoRow) => ({
          id: a.id,
          titulo: a.titulo,
          resumo: a.resumo,
          origem: a.origem,
          data: a.created_at,
        }));
      }
    } catch {}

      return avisos_recentes;
    })();

    const dadosPagamentoPromise = (async (): Promise<DadosPagamento | null> => {
      try {
        if (!escolaId) return null;
        const { data: escola } = await supabase
          .from("escolas")
          .select("dados_pagamento")
          .eq("id", escolaId)
          .maybeSingle();
        if (!escola?.dados_pagamento) return null;
        const raw = escola.dados_pagamento as Record<string, unknown>;
        return {
          iban: typeof raw.iban === "string" ? raw.iban : undefined,
          banco: typeof raw.banco === "string" ? raw.banco : undefined,
          titular: typeof raw.titular === "string" ? raw.titular : undefined,
          titular_conta: typeof raw.titular_conta === "string" ? raw.titular_conta : undefined,
          kwik_chave: typeof raw.kwik_chave === "string" ? raw.kwik_chave : undefined,
        };
      } catch (e) {
        console.error("Erro ao buscar dados de pagamento:", e);
        return null;
      }
    })();

    const [turma_nome, proxima_aula, notas, status_financeiro, avisos_recentes, dados_pagamento] =
      await Promise.all([
        turmaNomePromise, proximaAulaPromise, notasPromise, financeiroPromise,
        avisosPromise, dadosPagamentoPromise,
      ]);
    const totalMs = performance.now() - startedAt;
    const response = NextResponse.json({
      ok: true,
      proxima_aula,
      ano_letivo: anoLetivo,
      turma_nome,
      ultima_nota: notas.ultima_nota,
      notas_acesso_indisponivel: notas.notas_acesso_indisponivel,
      status_financeiro,
      avisos_recentes,
      dados_pagamento,
    });
    // Não inclui IDs, dados pessoais ou conteúdo académico nos diagnósticos.
    response.headers.set("Server-Timing", `context;dur=${contextMs.toFixed(1)},data;dur=${(totalMs - contextMs).toFixed(1)},total;dur=${totalMs.toFixed(1)}`);
    if (totalMs >= 1000) {
      console.info(JSON.stringify({
        event: "aluno_dashboard_slow",
        context_ms: Math.round(contextMs),
        data_ms: Math.round(totalMs - contextMs),
        total_ms: Math.round(totalMs),
      }));
    }
    return response;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
