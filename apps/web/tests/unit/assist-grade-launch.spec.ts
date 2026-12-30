import assert from "node:assert/strict";
import test from "node:test";
import { gradeLaunchFinding, gradeLaunchDaysToDeadline } from "../../src/lib/assist/grade-launch";
import { filterSnapshotForAcademicScope, isAcademicFinding } from "../../src/lib/assist/academic-snapshot";
import { ambientResolutionCandidate, assistAssignmentTarget, contextualQueueCodes, KNOWN_SETUP_FINDING_CODES } from "../../src/lib/setupContextualResolution";
import { deriveOperationalAssistContext } from "../../src/lib/assistant/derive-widget-context";

const snap = (over: Record<string, unknown> = {}) => ({
  periodo_id: "p1", trimestre: 2, ano: 2026, prazo_efectivo_em: "2026-12-25",
  total: 40, concluidas: 30, por_concluir: 4, notas_pendentes: 6,
  sem_alunos: 0, indisponivel: 0, professores_terminaram: 8, professores_faltam: 3, sem_professor: 0,
  ...over,
}) as any;

test("finding só com facto canónico: sem pautas pendentes, sem finding", () => {
  assert.equal(gradeLaunchFinding(snap({ por_concluir: 0, notas_pendentes: 0 }), "2026-12-20"), null);
  const f = gradeLaunchFinding(snap(), "2026-12-20");
  assert.equal(f?.code, "GRADES_LAUNCH_PENDING");
  assert.match(f?.detail ?? "", /10 pautas por concluir/);
  assert.match(f?.detail ?? "", /3 professores por terminar/);
});

test("sem prazo real não inventa urgência; regra declarada de 7 dias", () => {
  assert.equal(gradeLaunchFinding(snap({ prazo_efectivo_em: null }), "2026-12-20")?.advisory, true);
  assert.equal(gradeLaunchFinding(snap({ prazo_efectivo_em: "2027-01-20" }), "2026-12-20")?.advisory, true);
  assert.equal(gradeLaunchFinding(snap({ prazo_efectivo_em: "2026-12-27" }), "2026-12-20")?.advisory, false);
  assert.equal(gradeLaunchFinding(snap({ prazo_efectivo_em: "2026-12-19" }), "2026-12-20")?.severity, "high");
  assert.equal(gradeLaunchDaysToDeadline(null, "2026-12-20"), null);
});

const fullPayload = () => ({
  escola_id: "e1", actor_id: "u1", ano_letivo_id: "y1", ano_letivo_ativo: true, ano_letivo: 2026,
  blockers: [
    { code: "FINANCE_PRICING_MISSING", title: "Propinas", detail: "x" },
    { code: "FINANCE_IBAN_MISSING", title: "IBAN", detail: "x" },
    { code: "GRADES_LAUNCH_PENDING", title: "Notas", detail: "10 pautas" },
    { code: "TEAM_TEACHERS_MISSING", title: "Professores", detail: "x" },
    { code: "CODIGO_DESCONHECIDO", title: "?", detail: "x" },
  ],
  next_action: { key: "FINANCE_PRICING_MISSING", label: "Preços" },
  operational_readiness: {
    ok: true, ano_letivo: 2026,
    summary: { academico_ok: false, financeiro_ok: false, equipe_ok: true, horarios_ok: true },
    metrics: { ofertas_sem_preco: 5 },
    blockers: [
      { code: "FINANCE_START_PENDING", title: "Cobranças", detail: "x" },
      { code: "GRADES_LAUNCH_PENDING", title: "Notas", detail: "10 pautas" },
    ],
    resolution: {
      session_id: "y1", active: true,
      prices: [{ curso_id: "c", valor_mensalidade: 50000 }],
      financial_start: [{ pending_count: 9 }],
      teachers: { registered: 12, checks: [], classes: [] },
      grade_launch: snap(),
    },
  },
});

test("DP: projecção académica sem nenhum finding/dado financeiro", () => {
  const filtered = filterSnapshotForAcademicScope(fullPayload() as any) as any;
  const text = JSON.stringify(filtered);
  for (const banned of ["FINANCE_", "financial_start", "ofertas_sem_preco", "50000", "financeiro_ok", "CODIGO_DESCONHECIDO"]) {
    assert.ok(!text.includes(banned), banned);
  }
  assert.deepEqual(filtered.blockers.map((b: any) => b.code), ["GRADES_LAUNCH_PENDING", "TEAM_TEACHERS_MISSING"]);
  assert.deepEqual(filtered.operational_readiness.resolution.prices, []);
  assert.equal(filtered.operational_readiness.resolution.grade_launch.professores_faltam, 3);
  assert.equal(filtered.next_action, undefined);
  assert.equal(isAcademicFinding({ code: "FINANCE_PRICING_MISSING" }), false);
});

test("ambiente na Direcção: discreto, contagens, sem nomes; outra escola não sugere", () => {
  assert.equal(deriveOperationalAssistContext("/escola/e1/direccao"), "direccao");
  const finding = gradeLaunchFinding(snap(), "2026-12-20")!;
  const state: any = {
    escola_id: "123e4567-e89b-12d3-a456-426614174000", ano_letivo_id: "y1", ano_letivo_ativo: true, ano_letivo: 2026,
    badges: {}, blockers: [finding], onboarding_finalizado: true,
    operational_readiness: { ok: true, ano_letivo: 2026, blockers: [finding],
      resolution: { session_id: "y1", active: true, prices: [], grade_launch: snap() } },
  };
  const candidate = ambientResolutionCandidate(state, "/escola/123e4567-e89b-12d3-a456-426614174000/direccao");
  assert.equal(candidate?.code, "GRADES_LAUNCH_PENDING");
  // Dashboard transversal também sugere, com o mesmo facto canónico.
  assert.equal(ambientResolutionCandidate(state, "/escola/123e4567-e89b-12d3-a456-426614174000/operacoes/dashboard")?.code, "GRADES_LAUNCH_PENDING");
  assert.ok(!/professor [A-Z]/.test(candidate?.detail ?? ""));
  // Cross-tenant: segmento UUID divergente nunca sugere.
  assert.equal(ambientResolutionCandidate(state, "/escola/123e4567-e89b-12d3-a456-426614174001/direccao"), null);
  // Advisory (sem prazo próximo) não interrompe: fora da fila e do ambiente.
  const advisory = gradeLaunchFinding(snap({ prazo_efectivo_em: null }), "2026-12-20")!;
  const advisoryState = { ...state, blockers: [advisory],
    operational_readiness: { ...state.operational_readiness, blockers: [advisory] } };
  assert.equal(ambientResolutionCandidate(advisoryState, "/escola/123e4567-e89b-12d3-a456-426614174000/direccao"), null);
  assert.deepEqual(contextualQueueCodes(advisoryState), []);
  assert.deepEqual(contextualQueueCodes(state), ["GRADES_LAUNCH_PENDING"]);
  // Atribuir: sem escritor canónico para este finding, não se oferece.
  assert.equal(assistAssignmentTarget("GRADES_LAUNCH_PENDING"), null);
});

test("allowlist académica cobre todos os códigos conhecidos não financeiros", () => {
  const nonAcademic = new Set(["FINANCE_START_PENDING", "FINANCE_ZERO_PRICE_REVIEW",
    "FINANCE_PRICING_MISSING", "FINANCE_IBAN_MISSING", "FINANCE_CONFIG_MISSING",
    "SCHOOL_STATUS_BLOCKED", "PORTAL_ALUNO_DISABLED", "TEAM_ADMIN_MISSING"]);
  for (const code of KNOWN_SETUP_FINDING_CODES) {
    assert.equal(isAcademicFinding({ code }), !nonAcademic.has(code), code);
  }
});
