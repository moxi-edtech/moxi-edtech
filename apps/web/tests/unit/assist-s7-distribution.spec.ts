import assert from "node:assert/strict";
import test from "node:test";
import { deriveOperationalAssistContext } from "../../src/lib/assistant/derive-widget-context";
import {
  AMBIENT_RESOLUTION_KINDS,
  KNOWN_SETUP_FINDING_CODES,
  ambientResolutionCandidate,
  contextualResolution,
  setupFindingDisposition,
} from "../../src/lib/setupContextualResolution";

const route = (path: string) => `/escola/school/${path}`;

test("authorized surfaces derive a typed assist context by exact segments", () => {
  const positives: Array<[string, string]> = [
    // Operações
    ["operacoes/dashboard", "dashboard"],
    ["operacoes/professores", "teachers"],
    ["operacoes/turmas", "classes"],
    ["operacoes/classes", "classes"],
    ["operacoes/academico", "academic"],
    ["operacoes/calendario", "academic"],
    ["operacoes/horarios/quadro", "timetables"],
    ["operacoes/horarios/slots", "timetables"],
    ["operacoes/financeiro", "finance"],
    ["operacoes/financeiro/tabelas-mensalidade", "finance"],
    ["operacoes/radar", "finance"],
    ["operacoes/alunos", "secretaria"],
    ["operacoes/admissoes", "secretaria"],
    ["operacoes/notas", "evaluation"],
    ["operacoes/configuracoes/avaliacao", "evaluation"],
    ["operacoes/configuracoes/calendario", "academic"],
    ["operacoes/configuracoes/turmas", "classes"],
    ["operacoes/configuracoes/estrutura", "classes"],
    ["operacoes/configuracoes/financeiro", "finance"],
    ["operacoes/configuracoes/identidade", "finance"],
    // Admin (portal pedagógico)
    ["admin/dashboard", "dashboard"],
    ["admin/professores", "teachers"],
    ["admin/turmas", "classes"],
    ["admin/operacoes-academicas", "academic"],
    ["admin/notas", "evaluation"],
    ["admin/configuracoes/avaliacao", "evaluation"],
    ["admin/configuracoes/calendario", "academic"],
    ["admin/configuracoes/financeiro", "finance"],
    // Secretaria (sem kinds financeiros, mesmo em recebimentos)
    ["secretaria", "secretaria"],
    ["secretaria/dashboard", "secretaria"],
    ["secretaria/alunos", "secretaria"],
    ["secretaria/turmas", "classes"],
    ["secretaria/professores", "teachers"],
    ["secretaria/operacoes-academicas", "academic"],
    ["secretaria/calendario", "academic"],
    ["secretaria/recebimentos", "secretaria"],
    // Financeiro
    ["financeiro", "finance"],
    ["financeiro/dashboard", "finance"],
    ["financeiro/tabelas-mensalidade", "finance"],
    ["financeiro/cobrancas", "finance"],
    ["financeiro/configuracoes/precos", "finance"],
    // Módulos partilhados
    ["professores", "teachers"],
    ["turmas", "classes"],
    ["horarios/quadro", "timetables"],
    ["horarios/slots", "timetables"],
    ["avaliacoes", "evaluation"],
    ["dashboard", "dashboard"],
  ];
  for (const [path, context] of positives) {
    assert.equal(deriveOperationalAssistContext(route(path)), context, path);
    assert.equal(deriveOperationalAssistContext(route(path) + "/"), context, path + "/");
  }
});

test("student/teacher portals, print, detail pages and unknown routes get no ambient context", () => {
  const negatives = [
    // Portais fora da fence de setup: nunca distribuir.
    "aluno/dashboard", "aluno/financeiro", "aluno/academico",
    "professor", "professor/notas", "professor/calendario",
    // Impressão.
    "operacoes/turmas/print", "admin/configuracoes/sistema/print", "print",
    // A própria superfície de pendências: host/fila sim, toast ambiente não.
    "admin/configuracoes", "admin/configuracoes/sistema",
    "operacoes/configuracoes", "operacoes/configuracoes/sistema",
    // Configurações sem domínio de pendência mapeado.
    "admin/configuracoes/assinatura", "admin/configuracoes/sandbox",
    "admin/configuracoes/comunicacao", "operacoes/configuracoes/avancado",
    // Detalhe/edição: segmentos exactos, sem inferir de prefixos.
    "operacoes/turmas/123", "operacoes/turmas/123/editar", "operacoes/professores/123",
    "admin/turmas/preparar", "secretaria/alunos/123",
    // Superfícies reais mas fora da distribuição ambiente.
    "operacoes/relatorios", "operacoes/comunicacao", "operacoes/documentos",
    "admin/ai", "admin/funcionarios", "admin/alunos",
    "financeiro/relatorios", "financeiro/contabilidade", "financeiro/fiscal",
    "secretaria/relatorios", "biblioteca", "eventos", "funcionarios",
  ];
  for (const path of negatives) {
    assert.equal(deriveOperationalAssistContext(route(path)), null, path);
  }
  for (const path of ["", "/", "/operacoes/professores", "/escola/school", "/super-admin/escolas"]) {
    assert.equal(deriveOperationalAssistContext(path), null, path || "(vazio)");
  }
});

// Snapshot sintético mínimo, no padrão de setup-contextual-resolution.spec.ts.
function stateWith(codes: string[], extra: Record<string, unknown> = {}, resolutionExtra: Record<string, unknown> = {}) {
  return {
    escola_id: "school",
    actor_id: "actor",
    ano_letivo_id: "year",
    ano_letivo_ativo: true,
    ano_letivo: 2026,
    onboarding_finalizado: true,
    operational_readiness: {
      ok: true,
      ano_letivo: 2026,
      blockers: codes.map((code) => ({ code, title: `Título ${code}`, detail: `Detalhe ${code}` })),
      metrics: { ofertas_sem_preco: 1, ofertas_preco_zero_revisao: 1, matriculas_inicio_financeiro_pendente: 1 },
      resolution: {
        session_id: "year",
        active: true,
        prices: [],
        teachers: { registered: 0, checks: [], classes: [] },
        curricula: [{ curso_id: "curso", classe_id: "classe", curso_nome: "Curso", classe_nome: "10.ª classe", turmas_count: 1, draft_version: null }],
        calendar: { data_inicio: "2026-01-01", data_fim: "2026-12-31", periods: [] },
        ...resolutionExtra,
      },
    },
    ...extra,
  };
}

test("ambient kinds are restricted per surface", () => {
  const cases: Array<[string, string, boolean, Record<string, unknown>?]> = [
    // Financeiro: preços / início financeiro / bancário, nada académico.
    ["operacoes/financeiro", "FINANCE_PRICING_MISSING", true],
    ["operacoes/financeiro", "FINANCE_START_PENDING", true],
    ["financeiro/tabelas-mensalidade", "FINANCE_ZERO_PRICE_REVIEW", true],
    ["financeiro", "FINANCE_IBAN_MISSING", true],
    ["operacoes/configuracoes/identidade", "FINANCE_IBAN_MISSING", true],
    ["operacoes/financeiro", "TEAM_TEACHERS_MISSING", false],
    ["financeiro", "NO_CURRICULO_PUBLISHED", false],
    // Secretaria: professores/académico, sem financeiro.
    ["secretaria", "TEAM_TEACHERS_MISSING", true],
    ["secretaria", "NO_TURMAS", true, { onboarding_finalizado: false }],
    ["secretaria/recebimentos", "FINANCE_PRICING_MISSING", false],
    ["operacoes/alunos", "FINANCE_IBAN_MISSING", false],
    // Horários: só timetables.
    ["horarios/quadro", "HORARIOS_PUBLISH_MISSING", true],
    ["operacoes/horarios/slots", "HORARIOS_SLOTS_MISSING", true],
    ["horarios/quadro", "TEAM_TEACHERS_MISSING", false],
    // Avaliações: evaluation; realização é advisory, nunca ambiente.
    ["avaliacoes", "NO_AVALIACAO_MODEL", true],
    ["admin/configuracoes/avaliacao", "ACADEMIC_EVALUATION_MISSING", true],
    ["avaliacoes", "ASSESSMENT_REALIZATION_PENDING", false],
    ["avaliacoes", "FINANCE_IBAN_MISSING", false],
    // Turmas: currículo/académico.
    ["operacoes/turmas", "NO_CURRICULO_PUBLISHED", true],
    ["admin/turmas", "ACADEMIC_OFFER_CURRICULUM_MISSING", true],
    ["turmas", "NO_TURMAS", true, { onboarding_finalizado: false }],
    ["operacoes/turmas", "TEAM_TEACHERS_MISSING", false],
    // Académico: avaliação/calendário/currículo.
    ["operacoes/academico", "ACADEMIC_PERIODS_INVALID", true],
    ["operacoes/academico", "NO_AVALIACAO_MODEL", true],
    ["admin/operacoes-academicas", "NO_CURRICULO_PUBLISHED", true],
    ["secretaria/calendario", "PERIODOS_OVERLAP", true],
    ["operacoes/academico", "FINANCE_PRICING_MISSING", false],
    // Professores: só teachers; atribuições advisory não são ambiente.
    ["operacoes/professores", "TEAM_TEACHERS_MISSING", true],
    ["admin/professores", "TEAM_TEACHER_CONSISTENCY", true],
    ["professores", "TEACHER_ASSIGNMENTS_MISSING", false],
    ["operacoes/professores", "HORARIOS_PUBLISH_MISSING", false],
    // Dashboard: transversal, sem advisory.
    ["operacoes/dashboard", "FINANCE_PRICING_MISSING", true],
    ["admin/dashboard", "TEAM_TEACHERS_MISSING", true],
    ["dashboard", "HORARIOS_PUBLISH_MISSING", true],
    ["operacoes/dashboard", "ASSESSMENT_REALIZATION_PENDING", false],
    // Perfil oficial por conciliar: calendário, não preços.
    ["operacoes/academico", "OFFERING_MISSING", true],
    ["operacoes/configuracoes/calendario", "OFFICIAL_PROFILE_MISSING_OR_INVALID", true],
    ["financeiro", "OFFERING_AMBIGUOUS", false],
  ];
  for (const [path, code, expected, extra] of cases) {
    const candidate = ambientResolutionCandidate(stateWith([code], extra), route(path));
    assert.equal(candidate?.code ?? null, expected ? code : null, `${path} + ${code}`);
    if (expected) {
      assert.ok(candidate?.title && candidate?.detail && candidate?.actionLabel, `${path} + ${code} sem título/detail/label`);
    }
  }
});

test("ambient keeps snapshot guards, title/detail and school/year preservation", () => {
  const teachers = route("operacoes/professores");
  assert.equal(ambientResolutionCandidate(stateWith(["TEAM_TEACHERS_MISSING"], {}, { teachers: undefined }), teachers), null);
  assert.equal(ambientResolutionCandidate(stateWith(["NO_CURRICULO_PUBLISHED"], {}, { curricula: [] }), route("operacoes/turmas")), null);
  assert.equal(ambientResolutionCandidate(stateWith(["ACADEMIC_PERIODS_INVALID"], {}, { calendar: null }), route("operacoes/academico")), null);

  // Sem título/detail do finding não há sugestão (código sem copy própria).
  const bare = stateWith(["OFFERING_MISSING"]);
  bare.operational_readiness.blockers = [{ code: "OFFERING_MISSING", title: "Perfis oficiais", detail: "" }];
  assert.equal(ambientResolutionCandidate(bare, route("operacoes/academico")), null);

  // Ano inactivo ou snapshot indisponível: silêncio honesto.
  assert.equal(ambientResolutionCandidate(stateWith(["TEAM_TEACHERS_MISSING"], { ano_letivo_ativo: false }), teachers), null);
  assert.equal(ambientResolutionCandidate(stateWith(["TEAM_TEACHERS_MISSING"], { operational_readiness_unavailable: true }), teachers), null);

  // Escola: segmento UUID divergente do snapshot nunca sugere; slug resolve
  // pelo alias validado no fetch, por isso não bloqueia.
  const uuid = "123e4567-e89b-12d3-a456-426614174000";
  const otherUuid = "123e4567-e89b-12d3-a456-426614174001";
  const uuidState = stateWith(["TEAM_TEACHERS_MISSING"], { escola_id: uuid });
  assert.equal(ambientResolutionCandidate(uuidState, `/escola/${uuid}/operacoes/professores`)?.code, "TEAM_TEACHERS_MISSING");
  assert.equal(ambientResolutionCandidate(uuidState, `/escola/${otherUuid}/operacoes/professores`), null);
  assert.equal(ambientResolutionCandidate(uuidState, teachers)?.code, "TEAM_TEACHERS_MISSING");

  // Deferido/mostrado não bloqueia a pendência seguinte elegível.
  const two = stateWith(["FINANCE_PRICING_MISSING", "FINANCE_IBAN_MISSING"]);
  assert.equal(
    ambientResolutionCandidate(two, route("financeiro"), (code) => code === "FINANCE_IBAN_MISSING")?.code,
    "FINANCE_IBAN_MISSING",
  );
});

test("every known finding code has a tested disposition, none unverified", () => {
  assert.equal(new Set(KNOWN_SETUP_FINDING_CODES).size, KNOWN_SETUP_FINDING_CODES.length, "códigos duplicados");
  assert.equal(KNOWN_SETUP_FINDING_CODES.length, 43);
  assert.ok(KNOWN_SETUP_FINDING_CODES.includes("PAUTA_TRIMESTRAL_DISPONIVEL"));
  assert.deepEqual(setupFindingDisposition("PAUTA_TRIMESTRAL_DISPONIVEL"),
    { mode: "workspace", owner: "escola", path: "/operacoes/documentos-oficiais", label: "Consultar documentos" });
  for (const code of KNOWN_SETUP_FINDING_CODES) {
    const disposition = setupFindingDisposition(code);
    assert.notEqual(disposition.owner, "unverified", code);
    assert.ok(["contextual", "workspace", "information", "dependency"].includes(disposition.mode), code);
    // Contextual se e só se há resolvedor mapeado: sem formulário adivinhado
    // nem resolvedor órfão sem disposição.
    assert.equal(disposition.mode === "contextual", contextualResolution(code) !== null, code);
  }
  // Issues de perfil oficial: resolvedor de calendário da escola.
  for (const code of ["OFFERING_MISSING", "OFFERING_AMBIGUOUS", "OFFICIAL_PROFILE_MISSING_OR_INVALID"]) {
    assert.equal(contextualResolution(code), "calendar", code);
    assert.equal(setupFindingDisposition(code).mode, "contextual", code);
    assert.equal(setupFindingDisposition(code).owner, "escola", code);
  }
  // Código desconhecido continua a degradar honestamente.
  assert.equal(setupFindingDisposition("CODIGO_NOVO_DO_SERVIDOR").owner, "unverified");
  assert.equal(contextualResolution("CODIGO_NOVO_DO_SERVIDOR"), null);
});

test("ambient kind map never crosses portal fences", () => {
  for (const kinds of Object.values(AMBIENT_RESOLUTION_KINDS)) assert.ok(kinds.length > 0);
  assert.ok(!AMBIENT_RESOLUTION_KINDS.secretaria.includes("prices"));
  assert.ok(!AMBIENT_RESOLUTION_KINDS.finance.includes("teachers"));
  assert.ok(!AMBIENT_RESOLUTION_KINDS.dashboard.includes("assessment-realization"));
  assert.ok(!AMBIENT_RESOLUTION_KINDS.dashboard.includes("council-minutes"));
  assert.deepEqual(AMBIENT_RESOLUTION_KINDS.finance, ["prices", "financial-start", "banking"]);
  assert.deepEqual(AMBIENT_RESOLUTION_KINDS.timetables, ["timetables"]);
});

test("AppShell enables the host on setup-fence portals and Direcção (academic projection)", async () => {
  const { readFileSync } = await import("node:fs");
  const shell = readFileSync(new URL("../../src/components/layout/klasse/AppShell.tsx", import.meta.url), "utf8");
  const enabled = /enabled=\{([^}]+)\}/.exec(shell)?.[1] ?? "";
  for (const role of ["operacoes", "admin", "secretaria", "financeiro"]) {
    assert.ok(enabled.includes(`navRole === "${role}"`), role);
  }
  assert.ok(!enabled.includes("!directorPresentation"));
  assert.ok(!AMBIENT_RESOLUTION_KINDS.direccao.includes("prices"));
  assert.ok(!AMBIENT_RESOLUTION_KINDS.direccao.includes("financial-start"));
  assert.ok(!AMBIENT_RESOLUTION_KINDS.direccao.includes("banking"));
  assert.ok(AMBIENT_RESOLUTION_KINDS.direccao.includes("grades-launch"));
  assert.ok(enabled.includes("!staleDirectionScope"));
  assert.ok(!enabled.includes("professor") && !enabled.includes("aluno"));
  // Escola/ano preservados na montagem do host.
  assert.match(shell, /<OperationalResolutionHost school=\{navEscolaId \?\? null\} actor=\{userScope\} sessionId=\{new URLSearchParams\(currentSearch\)\.get\(ACADEMIC_YEAR_PARAM\)\}/);
});
