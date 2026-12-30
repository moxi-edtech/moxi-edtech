import { readAnnualMedCalendarProfiles } from "@/lib/academic-calendar/annual-med-profile-reader";
import { effectiveGradeDeadline, gradePeriodState } from "@/lib/academico/grade-period-context";
import { randomUUID } from "crypto";
import { readClosureEnrollments } from "@/lib/secretaria/closure-enrollments.server";
import { CanonicalPeriodReadError } from "@/lib/academico/verify-canonical-periods-read";
import { readVerifiedAcademicTrimesters, requireVerifiedTrimester } from "@/lib/academico/read-verified-academic-trimesters";

import type { RelatorioSanidadeFechamento, PendenciaFechamento } from "./types";

type SnapshotStatus = "aberto" | "fechado" | "reaberto";

export async function executarValidacoesFechamento(params: {
  supabase: any;
  escolaId: string;
  acao: "fechar_trimestre" | "fechar_ano";
  anoLetivoId: string;
  periodoLetivoId?: string;
  turmaIds?: string[];
  runId?: string;
  allowReabertoOverride?: boolean;
  strict?: boolean;
}): Promise<RelatorioSanidadeFechamento> {
  const { supabase, escolaId, acao, anoLetivoId, periodoLetivoId } = params;

  const { data: anoRow } = await supabase
    .from("anos_letivos")
    .select("ano")
    .eq("escola_id", escolaId)
    .eq("id", anoLetivoId)
    .single();

  if (!anoRow) throw new CanonicalPeriodReadError("Ano letivo não encontrado para a escola.");
  const anoNumero = Number(anoRow.ano);
  const verifiedPeriods = await readVerifiedAcademicTrimesters(supabase, {
    escolaId, anoLetivoId, yearBase: anoNumero,
  });
  // Explicit exceptions in closing cannot bypass MED provenance.
  const chosenPeriod = acao === "fechar_trimestre"
    ? requireVerifiedTrimester(verifiedPeriods, { id: periodoLetivoId })
    : null;
  const requested=[...new Set(params.turmaIds??[])];
  const enrollmentRows=await readClosureEnrollments(supabase,{escolaId,anoLetivoId,turmaIds:requested});
  let turmaQuery=supabase.from("turmas").select("id,curso_id,status_validacao",{count:"exact"}).eq("escola_id",escolaId)
    .eq("session_id",anoLetivoId).eq("ano_letivo_id",anoLetivoId);
  if(requested.length)turmaQuery=turmaQuery.in("id",requested);
  const {data:turmas,error:turmasError,count:turmasCount}=await turmaQuery.limit(1000);
  if(turmasError||turmasCount!==(turmas??[]).length||(requested.length&&requested.length!==(turmas??[]).length))
    throw new CanonicalPeriodReadError("Não foi possível confirmar todas as turmas do ano lectivo.");
  // Strict school-wide preflight uses the complete canonical enrollment projection.
  // Never omit an explicitly requested class or archived enrollment evidence.
  const enrolledClasses=new Set(enrollmentRows.map(m=>m.turma_id));
  const eligibleTurmas=params.strict&&!requested.length
    ?(turmas??[]).filter(t=>t.status_validacao!=="arquivado"||enrolledClasses.has(t.id))
    :(turmas??[]);
  const turmaIds=eligibleTurmas.map((t:{id:string})=>t.id);
  if(anoNumero>=2026){
    if(eligibleTurmas.some((t:{curso_id:string|null})=>!t.curso_id))throw new CanonicalPeriodReadError("Existe uma turma sem curso oficial associado.");
    const cursoIds=[...new Set<string>(eligibleTurmas.map((t:{curso_id:string})=>t.curso_id))];
    try {
      await readAnnualMedCalendarProfiles(supabase,{escolaId,anoLetivoId,yearBase:anoNumero,cursoIds,includeActivities:false});
    } catch {
      throw new CanonicalPeriodReadError("Não foi possível confirmar o perfil oficial das turmas para este ano lectivo.");
    }
  }

  const pendencias: PendenciaFechamento[] = [];
  if (chosenPeriod) {
    const estado=gradePeriodState(chosenPeriod);
    if (estado!=="locked" && estado!=="past") {
      pendencias.push({id:randomUUID(),regra:"PRAZO_ACADEMICO_ABERTO",severidade:"CRITICAL",
        mensagem:"O prazo de lançamento deste trimestre ainda não terminou.",pode_excecao:false,
        detalhe:{periodo_id:chosenPeriod.id,prazo_efectivo_em:effectiveGradeDeadline(chosenPeriod),estado}});
    }
  }

  const { data: snapshots, error: snapshotError, count: snapshotCount } = await supabase
    .from("historico_snapshot_locks")
    .select("id,matricula_id,status,allow_reopen",params.strict?{count:"exact"}:undefined)
    .eq("escola_id", escolaId)
    .eq("ano_letivo_id", anoLetivoId)
    .in("status", ["fechado", "reaberto"]);
  if(params.strict && (snapshotError || snapshotCount!==(snapshots??[]).length))
    throw new CanonicalPeriodReadError("Não foi possível confirmar todos os bloqueios de histórico do fecho.");

  const snapshotByMatricula = new Map<string, { id: string; status: SnapshotStatus; allow_reopen: boolean | null }>();
  (snapshots ?? []).forEach((row: any) => {
    snapshotByMatricula.set(String(row.matricula_id), {
      id: String(row.id),
      status: String(row.status) as SnapshotStatus,
      allow_reopen: row.allow_reopen ?? null,
    });
  });

  let periodoNumero: number | null = null;
  if (acao === "fechar_trimestre" && periodoLetivoId) {
    periodoNumero = chosenPeriod?.numero ?? null;
  }

  // Batch reads for the trimester checks: one query per table (chunked by
  // enrollment id) instead of three sequential queries per class. The loop
  // below only reads these maps, in the original order, so pendencies,
  // severities and strict-mode failures are unchanged.
  const matriculasByTurma = new Map<string, typeof enrollmentRows>();
  for (const m of enrollmentRows) {
    const rows = matriculasByTurma.get(m.turma_id) ?? [];
    rows.push(m);
    matriculasByTurma.set(m.turma_id, rows);
  }
  const pautaByTurma = new Map<string, { status: string | null }>();
  const notasByTurma = new Map<string, Set<string>>();
  const freqByTurma = new Map<string, Set<string>>();
  if (acao === "fechar_trimestre" && periodoNumero && turmaIds.length) {
    const activeIds = [...new Set(enrollmentRows
      .filter((m: any) => turmaIds.includes(m.turma_id) && ["ativo", "ativa", "active"].includes(String(m.status || "").toLowerCase()))
      .map((m: any) => String(m.id)))];
    const chunks: string[][] = [];
    for (let i = 0; i < activeIds.length; i += 100) chunks.push(activeIds.slice(i, i + 100));
    // PostgREST caps a response at 1000 rows: page with an exact count so a
    // large school is never silently truncated (the per-class reads never hit
    // the cap). Pages of one chunk run in parallel; chunks run in parallel.
    const fetchAll = async (makeQuery: () => any) => {
      const first = await makeQuery().range(0, 999);
      if (first.error || typeof first.count !== "number" || first.count <= (first.data ?? []).length) return first;
      const pages = await Promise.all(
        Array.from({ length: Math.ceil(first.count / 1000) - 1 }, (_, i) => makeQuery().range((i + 1) * 1000, (i + 2) * 1000 - 1)),
      );
      const failed = pages.find(page => page.error);
      if (failed) return failed;
      return { data: [...(first.data ?? []), ...pages.flatMap(page => page.data ?? [])], error: null, count: first.count };
    };
    const [pautas, notasChunks, freqChunks] = await Promise.all([
      fetchAll(() => supabase.from("pautas_oficiais").select("id,status,turma_id", { count: "exact" })
        .eq("escola_id", escolaId).in("turma_id", turmaIds)
        .eq("periodo_letivo_id", periodoLetivoId).eq("tipo", "trimestral")),
      Promise.all(chunks.map(ids => fetchAll(() => supabase.from("vw_boletim_por_matricula")
        .select("matricula_id,turma_id", { count: "exact" }).eq("escola_id", escolaId)
        .in("turma_id", turmaIds).eq("trimestre", periodoNumero).in("matricula_id", ids)))),
      Promise.all(chunks.map(ids => fetchAll(() => supabase.from("frequencia_status_periodo")
        .select("matricula_id,turma_id", { count: "exact" }).eq("escola_id", escolaId)
        .in("turma_id", turmaIds).eq("periodo_letivo_id", periodoLetivoId).in("matricula_id", ids)))),
    ]);
    if (params.strict && pautas.error) throw new CanonicalPeriodReadError("Não foi possível confirmar a pauta oficial.");
    for (const row of pautas.data ?? []) {
      if (!pautaByTurma.has(String(row.turma_id))) pautaByTurma.set(String(row.turma_id), { status: row.status ?? null });
    }
    for (const chunk of notasChunks) {
      if (params.strict && chunk.error) throw new CanonicalPeriodReadError("Não foi possível confirmar as notas do fecho.");
      for (const row of chunk.data ?? []) {
        const set = notasByTurma.get(String(row.turma_id)) ?? new Set<string>();
        set.add(String(row.matricula_id));
        notasByTurma.set(String(row.turma_id), set);
      }
    }
    for (const chunk of freqChunks) {
      if (params.strict && chunk.error) throw new CanonicalPeriodReadError("Não foi possível confirmar a frequência do fecho.");
      for (const row of chunk.data ?? []) {
        const set = freqByTurma.get(String(row.turma_id)) ?? new Set<string>();
        set.add(String(row.matricula_id));
        freqByTurma.set(String(row.turma_id), set);
      }
    }
  }

  for (const turmaId of turmaIds) {
    const turmaMatriculas = matriculasByTurma.get(turmaId) ?? [];
    const ativos = turmaMatriculas.filter((m: any) => ["ativo", "ativa", "active"].includes(String(m.status || "").toLowerCase()));

    for (const m of turmaMatriculas) {
      const st = String(m.status ?? "").toLowerCase();
      if ((st === "ativo" || st === "ativa" || st === "active") && !m.turma_id) {
        pendencias.push({
          id: randomUUID(),
          regra: "MATRICULA_INCONSISTENTE",
          severidade: "CRITICAL",
          turma_id: turmaId,
          matricula_id: String(m.id),
          aluno_id: String(m.aluno_id),
          mensagem: "Matrícula ativa sem turma vinculada.",
          detalhe: { status: m.status },
          pode_excecao: true,
        });
      }

      const snapshot = snapshotByMatricula.get(String(m.id));
      if (snapshot?.status === "fechado") {
        pendencias.push({
          id: randomUUID(),
          regra: "SNAPSHOT_LEGAL_CONFLITO",
          severidade: "CRITICAL",
          turma_id: turmaId,
          matricula_id: String(m.id),
          aluno_id: String(m.aluno_id),
          mensagem: "Histórico legal já congelado (status fechado). Reabertura auditada é obrigatória.",
          detalhe: { snapshot_lock_id: snapshot.id, snapshot_status: snapshot.status },
          pode_excecao: false,
        });
      }

      if (snapshot?.status === "reaberto" && !params.allowReabertoOverride) {
        pendencias.push({
          id: randomUUID(),
          regra: "SNAPSHOT_LEGAL_CONFLITO",
          severidade: "CRITICAL",
          turma_id: turmaId,
          matricula_id: String(m.id),
          aluno_id: String(m.aluno_id),
          mensagem: "Histórico em estado reaberto exige override explícito para nova consolidação.",
          detalhe: { snapshot_lock_id: snapshot.id, snapshot_status: snapshot.status, allow_reopen: snapshot.allow_reopen ?? false },
          pode_excecao: false,
        });
      }
    }

    if (acao === "fechar_trimestre" && periodoNumero) {
      const pauta = pautaByTurma.get(turmaId) ?? null;
      if (!pauta || pauta.status !== "SUCCESS") {
        pendencias.push({
          id: randomUUID(),
          regra: "PAUTA_NAO_EMITIDA",
          severidade: "CRITICAL",
          turma_id: turmaId,
          mensagem: "Pauta oficial trimestral ainda não emitida com sucesso.",
          detalhe: { periodo_letivo_id: periodoLetivoId, pauta_status: pauta?.status ?? null },
          pode_excecao: true,
        });
      }

      if (ativos.length > 0) {
        const notasSet = notasByTurma.get(turmaId) ?? new Set<string>();
        for (const m of ativos) {
          if (!notasSet.has(String(m.id))) {
            pendencias.push({
              id: randomUUID(),
              regra: "NOTAS_PENDENTES",
              severidade: "CRITICAL",
              turma_id: turmaId,
              matricula_id: String(m.id),
              aluno_id: String(m.aluno_id),
              mensagem: "Sem notas consolidadas no trimestre para matrícula ativa.",
              detalhe: { trimestre: periodoNumero },
              pode_excecao: true,
            });
          }
        }

        const freqSet = freqByTurma.get(turmaId) ?? new Set<string>();
        for (const m of ativos) {
          if (!freqSet.has(String(m.id))) {
            pendencias.push({
              id: randomUUID(),
              regra: "FREQUENCIAS_PENDENTES",
              severidade: "CRITICAL",
              turma_id: turmaId,
              matricula_id: String(m.id),
              aluno_id: String(m.aluno_id),
              mensagem: "Sem frequência consolidada no período para matrícula ativa.",
              detalhe: { periodo_letivo_id: periodoLetivoId },
              pode_excecao: true,
            });
          }
        }
      }
    }
  }

  const critical = pendencias.filter((p) => p.severidade === "CRITICAL").length;
  const warn = pendencias.length - critical;

  return {
    ok: critical === 0,
    acao,
    escola_id: escolaId,
    ano_letivo_id: anoLetivoId,
    periodo_letivo_id: periodoLetivoId,
    pendencias,
    summary: {
      total: pendencias.length,
      critical,
      warn,
      turmas_afetadas: new Set(pendencias.map((p) => p.turma_id).filter(Boolean)).size,
      matriculas_afetadas: new Set(pendencias.map((p) => p.matricula_id).filter(Boolean)).size,
    },
  };
}
