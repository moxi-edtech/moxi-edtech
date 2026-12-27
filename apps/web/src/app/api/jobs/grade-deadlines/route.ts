import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { luandaToday } from "@/lib/api/gradeLaunchSnapshot";
import { enqueueOutboxEvent } from "@/lib/outbox";
import { dispatchDirectorNotificacao } from "@/lib/notificacoes/dispatchDirectorNotificacao";
import { planGradeDeadlineSchool } from "@/lib/notificacoes/grade-deadline-job";
import { executeAndClaimGradeDeadlineAction, excludeClaimedGradeDeadlineActions, filterCurrentlyOptedIn } from "@/lib/notificacoes/grade-deadline-action";
import { parseAcademicEmailPayload } from "@/lib/notificacoes/academic-email-report";
import { queueAcademicWhatsapp } from "@/lib/notificacoes/academic-whatsapp-dispatch";
import { queueDirectorWhatsapp,isDirectorWhatsappReady } from "@/lib/notificacoes/director-whatsapp-dispatch";

/**
 * Job diário dos prazos de notas (marcos 7/3/1/expirado).
 *
 * Padrão existente dos jobs (/api/jobs/outbox): token x-job-token/
 * CRON_SECRET + cliente admin service_role — é o único service_role aqui,
 * justificado por não haver sessão de utilizador num cron; o mesmo padrão
 * já serve outbox/billing. Agendamento: Edge Function schedule diária
 * (runbook outbox), sem polling no cliente.
 *
 * Fail-closed: gate por escola desligado por omissão; sem as tabelas/
 * contrato do candidato grade_deadline_digest_job_v1.sql aplicado, responde
 * 503 contrato_pendente e nada é enviado. O snapshot vem de
 * grade_deadline_job_snapshot_v1 (só service_role, escola gated), que
 * reutiliza o núcleo partilhado do leitor canónico — sem impersonar
 * utilizador nem segundo diagnóstico.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

function isAuthorizedJobRequest(req: Request) {
  const token = req.headers.get("x-job-token") ||
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const expected = [process.env.OUTBOX_JOB_TOKEN, process.env.CRON_SECRET]
    .map((value) => String(value || "").trim()).filter(Boolean);
  return Boolean(token && expected.includes(token.trim()));
}

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}

type SnapshotContract = {
  snapshot: Parameters<typeof planGradeDeadlineSchool>[0]["snapshot"];
  // Contrato v4 (aditivo): escola/ano/prazo original e todas as pautas.
  // Snapshot antigo sem estes campos continua válido (relatório resumido).
  escola_nome?: string | null;
  ano_letivo_id?: string | null;
  prazo_original_em?: string | null;
  prorrogado?: boolean;
  prazo_oferta_especifica?: boolean;
  data_snapshot?: string;
  turmas_resumo?: unknown;
  alunos_resumo?: unknown;
  pautas_resumo?: unknown;
  turmas?: unknown;
  resumo_por_professor?: unknown;
  alunos_unicos_sem_notas?: number | null;
  alunos_unicos_sem_notas_por_professor?: Record<string, number | null> | null;
  pautas?: Array<{
    professor_id: string | null; professor_nome?: string | null;
    turma_nome: string; turma_classe_num?: number | null;
    turma_curso_nome?: string | null; turma_turno?: string | null;
    turma_letra?: string | null; disciplina_nome: string;
    estado: "concluida" | "por_concluir" | "notas_pendentes" | "sem_alunos" | "indisponivel";
    componentes_previstos?: number | null;
    componentes_preenchidos?: number | null;
    notas_em_falta?: number | null;
    alunos_sem_notas?: number | null; alunos_total?: number | null;
    lancar_url?: string | null;
  }> | null;
  directores: Array<{ user_id: string; email: string | null }>;
  professores: Array<{ professor_id: string; user_id: string | null; email: string | null }>;
  pendencias: Array<{
    professor_id: string; professor_nome?: string | null;
    turma_nome: string; turma_classe_num?: number | null;
    turma_curso_nome?: string | null; turma_turno?: string | null;
    turma_letra?: string | null; disciplina_nome: string;
    alunos_sem_notas?: number | null; alunos_total?: number | null;
    notas_em_falta: number; lancar_url: string | null;
    estado?: "por_concluir" | "notas_pendentes";
    componentes_previstos?: number | null;
    componentes_preenchidos?: number | null;
  }>;
};

async function runJob(req: Request) {
  if (!isAuthorizedJobRequest(req)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const admin = getAdminClient();
  if (!admin) {
    return NextResponse.json({ ok: false, error: "Server misconfigured" }, { status: 500 });
  }

  const { data: gates, error: gatesError } = await admin
    .from("grade_deadline_digest_gates")
    .select("escola_id")
    .eq("enabled", true);
  if (gatesError) {
    // Candidato SQL ainda não aplicado: nada enviado, sem fingir sucesso.
    return NextResponse.json(
      { ok: false, error: "contrato_pendente", escolas: 0, accoes: 0 },
      { status: 503 },
    );
  }

  const todayLuanda = luandaToday();
  const weekdayLuanda = new Date(`${todayLuanda}T12:00:00Z`).getUTCDay();
  let accoes = 0;
  let directorSnapshot:SnapshotContract|null=null;
  const escolas: Array<{ escola_id: string; accoes: number; erro?: string }> = [];

  for (const gate of gates ?? []) {
    const escolaId = String(gate.escola_id);
    try {
      const { data, error } = await (admin as any).rpc(
        "grade_deadline_job_snapshot_v1", { p_escola_id: escolaId });
      if (error) {
        escolas.push({ escola_id: escolaId, accoes: 0, erro: "snapshot_indisponivel" });
        continue;
      }
      if (!data) {
        // Gate desligado entre a leitura e o snapshot: nada acontece.
        escolas.push({ escola_id: escolaId, accoes: 0 });
        continue;
      }
      const contract = data as SnapshotContract;
      if(escolaId===process.env.WHATSAPP_ACADEMIC_PILOT_SCHOOL_ID)directorSnapshot=contract;

      const { data: prefs, error: prefsError } = await admin
        .from("notificacao_email_preferencias")
        .select("user_id, enabled, cadence")
        .eq("escola_id", escolaId);
      if (prefsError) throw new Error("grade_deadline_preferences_unavailable");
      const prefByUser = new Map((prefs ?? []).map((p: any) => [
        String(p.user_id),
        { enabled: p.enabled === true, cadence: p.cadence },
      ]));

      const snapshot = contract.snapshot;
      const planned = planGradeDeadlineSchool({
        escolaId,
        dashboardUrl: `https://app.klasse.ao/escola/${encodeURIComponent(escolaId)}/direccao?area=notas`,
        professorDashboardUrl: `https://app.klasse.ao/escola/${encodeURIComponent(escolaId)}/professor/notas`,
        escolaNome: contract.escola_nome ?? null,
        resumoAcademico: contract.turmas_resumo === undefined && contract.alunos_resumo === undefined && contract.pautas_resumo === undefined && contract.turmas === undefined
          ? null : { turmas_resumo: contract.turmas_resumo, alunos_resumo: contract.alunos_resumo, pautas_resumo: contract.pautas_resumo, turmas: contract.turmas },
        resumoAcademicoPorProfessor: contract.resumo_por_professor ?? null,
        alunosUnicosSemNotas: contract.alunos_unicos_sem_notas ?? null,
        alunosUnicosSemNotasPorProfessor: contract.alunos_unicos_sem_notas_por_professor ?? null,
        anoLetivoId: contract.ano_letivo_id ?? null,
        gateEnabled: true,
        snapshot,
        pautas: contract.pautas ? contract.pautas.map((p) => ({
          professorId: p.professor_id,
          professorNome: p.professor_nome ?? null,
          turmaNome: p.turma_nome,
          turmaClasseNum: p.turma_classe_num ?? null,
          turmaCursoNome: p.turma_curso_nome ?? null,
          turmaTurno: p.turma_turno ?? null,
          turmaLetra: p.turma_letra ?? null,
          disciplinaNome: p.disciplina_nome,
          estado: p.estado,
          componentesPrevistos: p.componentes_previstos ?? null,
          componentesPreenchidos: p.componentes_preenchidos ?? null,
          notasEmFalta: p.notas_em_falta ?? null,
          alunosSemNotas: p.alunos_sem_notas ?? null,
          alunosTotal: p.alunos_total ?? null,
          lancarUrl: p.lancar_url ?? null,
        })) : null,
        prazoOriginalEm: contract.prazo_original_em ?? null,
        prorrogado: contract.prorrogado === true,
        prazoOfertaEspecifica: contract.prazo_oferta_especifica === true,
        dataSnapshot: contract.data_snapshot,
        directores: (contract.directores ?? []).map((d) => ({
          userId: d.user_id, email: d.email,
          preference: prefByUser.get(d.user_id) ?? null,
        })),
        professores: (contract.professores ?? []).map((p) => ({
          professorId: p.professor_id, userId: p.user_id, email: p.email,
          // Opt-in persistido por user_id (profile); sem preferência
          // registada não envia (fail-closed).
          preference: (p.user_id ? prefByUser.get(p.user_id) : undefined) ?? null,
        })),
        pendencias: (contract.pendencias ?? []).map((p) => ({
          professorId: p.professor_id, escolaId,
          trimestre: snapshot?.trimestre ?? 0,
          turmaNome: p.turma_nome, disciplinaNome: p.disciplina_nome,
          turmaClasseNum: p.turma_classe_num ?? null,
          turmaCursoNome: p.turma_curso_nome ?? null,
          turmaTurno: p.turma_turno ?? null,
          turmaLetra: p.turma_letra ?? null,
          professorNome: p.professor_nome ?? null,
          alunosSemNotas: p.alunos_sem_notas ?? null,
          alunosTotal: p.alunos_total ?? null,
          notasEmFalta: p.notas_em_falta,
          estado: p.estado,
          componentesPrevistos: p.componentes_previstos ?? null,
          componentesPreenchidos: p.componentes_preenchidos ?? null,
          prorrogado: contract.prorrogado === true,
          prazoOfertaEspecifica: contract.prazo_oferta_especifica === true,
          prazoEfectivoEm: snapshot?.prazo_efectivo_em ?? null,
          lancarUrl: p.lancar_url,
        })),
        alreadySent: new Set<string>(),
        todayLuanda,
        weekdayLuanda,
      });

      const actions = await excludeClaimedGradeDeadlineActions(planned, async keys => {
        const { data: claimed, error: claimsError } = await admin
          .from("grade_deadline_dispatch_log").select("idempotency_key, created_at")
          .eq("escola_id", escolaId).in("idempotency_key", keys);
        // Não se pode assumir "nenhum já enviado" se a leitura falhar.
        if (claimsError) throw new Error("grade_deadline_claims_unavailable");
        // Consultar apenas eventos candidatos (inclusive enqueue cujo claim
        // falhou), sem ler corpo, destinatários ou histórico não relacionado.
        const professorKeys = keys.filter(key => key.startsWith("professor-digest:"));
        const { data: queued, error: queuedError } = professorKeys.length
          ? await admin.from("outbox_events")
              .select("idempotency_key, created_at, status, effective_deadline:payload->report->>prazoEfectivoEm")
              .eq("escola_id", escolaId).eq("event_type", "grade_deadline_digest_email")
              .in("idempotency_key", professorKeys)
          : { data: [], error: null };
        if (queuedError) throw new Error("grade_deadline_claims_unavailable");
        const queuedKeys = new Set((queued ?? []).map((r: any) => String(r.idempotency_key)));
        return [
          ...(claimed ?? []).filter((r: any) => !queuedKeys.has(String(r.idempotency_key)))
            .map((r: any) => ({key: String(r.idempotency_key), createdAt: r.created_at})),
          ...(queued ?? []).map((r: any) => ({key: String(r.idempotency_key),
            createdAt: r.created_at, effectiveDeadline: r.effective_deadline, status:r.status})),
        ];
      });
      // Gate/opt-in relidos imediatamente antes de enfileirar: quem
      // desligou entre o snapshot e o envio não recebe.
      const { data: gateNow } = await admin
        .from("grade_deadline_digest_gates")
        .select("enabled").eq("escola_id", escolaId).maybeSingle();
      if (!gateNow?.enabled) {
        escolas.push({ escola_id: escolaId, accoes: 0, erro: "gate_desligado" });
        continue;
      }
      const { data: prefsNow, error: prefsNowError } = await admin
        .from("notificacao_email_preferencias")
        .select("user_id, enabled").eq("escola_id", escolaId);
      if (prefsNowError) throw new Error("grade_deadline_preferences_unavailable");
      const optInNow = new Set((prefsNow ?? [])
        .filter((p: any) => p.enabled === true).map((p: any) => String(p.user_id)));
      const allowed = filterCurrentlyOptedIn(actions, optInNow);

      // Enqueue antes do claim: se o enqueue falhar, a chave não fica
      // reivindicada e a próxima execução tenta outra vez; se o claim
      // falhar depois do enqueue, a repetição usa a mesma
      // idempotency_key e a outbox deduplica. Falha numa acção não
      // bloqueia as restantes.
      let escolaAccoes = 0;
      let falhas = 0;
      for (const action of allowed) {
        try {
          await executeAndClaimGradeDeadlineAction(action, {
            enqueueEmail: async (emailAction) => {
              if (emailAction.payload && (!parseAcademicEmailPayload(emailAction.payload)
                || emailAction.payload.report.escolaId !== escolaId
                || emailAction.payload.recipientUserId !== emailAction.recipientUserId)) {
                throw new Error("ACADEMIC_EMAIL_PAYLOAD_INVALID");
              }
              const eventId = await enqueueOutboxEvent(admin, {
                escolaId,
                eventType: "grade_deadline_digest_email",
                payload: emailAction.payload
                  ? { ...emailAction.payload }
                  : { to: emailAction.to, subject: emailAction.subject, text: emailAction.text },
                idempotencyKey: emailAction.idempotencyKey,
              });
              if (!eventId) throw new Error("ACADEMIC_EMAIL_ENQUEUE_NOT_CONFIRMED");
            },
            dispatchDirector: (directorAction) => dispatchDirectorNotificacao({
              supabase: admin as any,
              escolaId,
              key: directorAction.notificacaoKey,
              params: {
                trimestre: directorAction.trimestre,
                diasParaPrazo: directorAction.diasParaPrazo,
                pautasPendentes: directorAction.pautasPendentes,
                professoresFaltam: directorAction.professoresFaltam,
              },
              agrupamentoSufixo: directorAction.agrupamentoSufixo,
              agrupamentoTTLHoras: 24 * 30,
            }),
            claim: async (claimedAction) => {
              const { error: claimError } = await admin
                .from("grade_deadline_dispatch_log")
                .upsert({
                  escola_id: escolaId,
                  idempotency_key: claimedAction.idempotencyKey,
                  kind: claimedAction.kind,
                }, { onConflict: "idempotency_key", ignoreDuplicates: true });
              if (claimError) throw claimError;
            },
          });
          escolaAccoes += 1;
        } catch {
          falhas += 1;
        }
      }
      // Avisos WhatsApp são opcionais e nunca impedem e-mails ou notificações.
      try { escolaAccoes += await queueAcademicWhatsapp(admin as any, escolaId, contract, todayLuanda); }
      catch { falhas += 1; }
      if (falhas > 0) {
        escolas.push({ escola_id: escolaId, accoes: escolaAccoes, erro: `falhas_${falhas}` });
        accoes += escolaAccoes;
        continue;
      }
      accoes += escolaAccoes;
      escolas.push({ escola_id: escolaId, accoes: escolaAccoes });
    } catch {
      escolas.push({ escola_id: escolaId, accoes: 0, erro: "falha_escola" });
    }
  }

  // Existing job invocation; collections remains available even if the school academic digest gate is off.
  if(isDirectorWhatsappReady()){
    const school=process.env.WHATSAPP_ACADEMIC_PILOT_SCHOOL_ID!;
    try{const queued=await queueDirectorWhatsapp(admin as any,school,directorSnapshot as Parameters<typeof queueDirectorWhatsapp>[2]);accoes+=queued;return NextResponse.json({ok:true,escolas,accoes,director_whatsapp:{queued}});}
    catch{return NextResponse.json({ok:true,escolas,accoes,director_whatsapp:{queued:0,error:"director_whatsapp_unavailable"}});}
  }
  return NextResponse.json({ ok: true, escolas, accoes });
}

export async function POST(req: Request) {
  return runJob(req);
}

