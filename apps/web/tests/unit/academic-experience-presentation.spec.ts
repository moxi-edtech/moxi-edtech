import assert from "node:assert/strict";
import { test } from "node:test";
import {
  averageState,
  canSaveProfessorProfile,
  directedGradeLabel,
  emptyProfessorProfile,
  failureKind,
  failureMessage,
  materialLinkError,
  planStatusLabel,
  recentGradesAverageLabel,
  reopeningDecisionConfirmed,
  reopeningDecisionImpact,
  reopeningDecisionMatches,
  reopeningStatusLabel,
  staleProposalMessage,
  unsupportedFilterMessage,
  unsupportedInstitutionalFilters,
} from "../../src/lib/academico/experience-presentation";

test("profile starts unknown: no invented workload, qualification or contract", () => {
  const profile = emptyProfessorProfile();
  assert.equal(profile.carga_horaria_maxima, null);
  assert.equal(profile.habilitacoes, null);
  assert.equal(profile.vinculo_contratual, null);
  assert.deepEqual(profile.turnos_disponiveis, []);
  assert.deepEqual(profile.disciplinas_habilitadas, []);
});

test("profile cannot be saved before load or while saving", () => {
  assert.equal(canSaveProfessorProfile({ loaded: false, saving: false }), false);
  assert.equal(canSaveProfessorProfile({ loaded: true, saving: true }), false);
  assert.equal(canSaveProfessorProfile({ loaded: true, saving: false }), true);
});

test("permission, unavailability, conflict and session are distinct states", () => {
  const fallback = "Não foi possível consultar.";
  assert.equal(failureKind(403), "permission");
  assert.equal(failureKind(503), "unavailable");
  assert.equal(failureKind(409), "conflict");
  assert.equal(failureKind(401), "session");
  assert.notEqual(failureMessage(403, fallback), failureMessage(503, fallback));
  assert.match(failureMessage(403, fallback), /Sem permissão/);
  assert.match(failureMessage(403, fallback), /Não é uma pendência/);
  assert.match(failureMessage(503, fallback), /indisponível/);
  assert.equal(failureMessage(500, fallback), fallback);
  assert.equal(failureMessage(null, fallback), fallback);
});

test("average completeness follows the declared components only", () => {
  const complete = averageState(["MAC", "NPP", "NPT"], { mac: 12, npp: 10, npt: 14, mt: 12 });
  assert.equal(complete.kind, "complete");

  const provisional = averageState(["MAC", "NPP", "NPT"], { mac: 12, npp: null, npt: 14, mt: 13 });
  assert.equal(provisional.kind, "provisional");
  assert.deepEqual(provisional.missingComponents, ["NPP"]);
  assert.match(provisional.label, /provisória/);

  const inProgress = averageState(["MAC", "NPT"], { mac: 12, npt: null, mt: null });
  assert.equal(inProgress.kind, "in-progress");
  assert.deepEqual(inProgress.missingComponents, ["NPT"]);

  const awaiting = averageState(["MAC", "PT"], { mac: 12, npt: 14, mt: null });
  assert.equal(awaiting.kind, "awaiting-average");
});

test("empty component declaration never assumes MAC and NPT are active", () => {
  const unknown = averageState([], { mac: 12, npt: 14, mt: 13 });
  assert.equal(unknown.kind, "unknown-components");
  assert.deepEqual(unknown.activeComponents, []);
  assert.match(unknown.label, /não é possível dizer se a média está completa/);
});

test("directed grades declare unknown and incomplete states", () => {
  assert.equal(directedGradeLabel({ nota_final: 12, status: null, needs_config: false, has_missing: false }), null);
  assert.match(
    directedGradeLabel({ nota_final: 12, status: null, needs_config: false, has_missing: true }) ?? "",
    /pode mudar/,
  );
  assert.equal(
    directedGradeLabel({ nota_final: null, status: "ALGO_NOVO", needs_config: false, has_missing: false }),
    "Sem classificação neste resumo",
  );
  assert.equal(directedGradeLabel({ nota_final: null, status: "ISENTO", needs_config: false, has_missing: false }), "Isento");
  assert.equal(directedGradeLabel({ nota_final: null, status: null, needs_config: true, has_missing: false }), "Por configurar");
});

test("plan status is plain Portuguese, never a raw code", () => {
  assert.equal(planStatusLabel("rascunho"), "Rascunho");
  assert.equal(planStatusLabel("enviado"), "Enviado para revisão");
  assert.equal(planStatusLabel("devolvido"), "Devolvido para correcção");
  assert.equal(planStatusLabel("aprovado"), "Aprovado");
  assert.equal(planStatusLabel("ESTADO_INTERNO_X"), "Estado por confirmar");
  assert.equal(planStatusLabel(null), "Estado por confirmar");
});

test("material link: empty is absent, only http(s) links pass", () => {
  assert.equal(materialLinkError(""), null);
  assert.equal(materialLinkError("   "), null);
  assert.equal(materialLinkError("https://exemplo.ao/material.pdf"), null);
  assert.equal(materialLinkError("http://exemplo.ao/material"), null);
  assert.match(materialLinkError("exemplo.ao/material") ?? "", /link válido/);
  assert.match(materialLinkError("javascript:alert(1)") ?? "", /link válido/);
  assert.match(materialLinkError("ftp://exemplo.ao/material") ?? "", /link válido/);
});

test("stale proposal explanation tells each side what to do next", () => {
  assert.match(staleProposalMessage("director"), /nova proposta sobre o horário actual/);
  assert.match(staleProposalMessage("manager"), /não pode ser aceite como está/);
  assert.notEqual(staleProposalMessage("director"), staleProposalMessage("manager"));
});

test("reopening status is plain language and expiry is its own state", () => {
  const future = new Date(Date.now() + 3600_000).toISOString();
  const past = new Date(Date.now() - 3600_000).toISOString();
  assert.equal(reopeningStatusLabel("PENDENTE", future), "Aguarda decisão");
  assert.equal(reopeningStatusLabel("PENDENTE", past), "Pedido com prazo terminado");
  assert.match(reopeningStatusLabel("APROVADO", future), /^Aprovado pela escola · válido até /);
  assert.equal(reopeningStatusLabel("APROVADO", past), "Autorização com prazo terminado");
  assert.equal(reopeningStatusLabel("EXPIRADO", future), "Autorização revogada");
  assert.equal(reopeningStatusLabel("CODIGO_INTERNO"), "Estado por confirmar");
});

test("approval impact is one factual line: who, turma, disciplina, duration", () => {
  const impact = reopeningDecisionImpact("APROVADO", {
    professor: "Ana Miguel", turma: "7ª A", disciplina: "Matemática", anoLectivo: 2026, trimestre: 2,
  }, 24);
  assert.equal(impact, "Aprovar a reabertura para Ana Miguel · 7ª A · Matemática · 2.º trimestre · ano lectivo 2026, durante 24 horas. O professor é avisado com esta validade.");
  assert.doesNotMatch(impact, /ofertas|servidor|garante|não altera/i);
  const revoke = reopeningDecisionImpact("EXPIRADO", { professor: "Ana Miguel", turma: "7ª A", disciplina: "Matemática", trimestre: 2 });
  assert.equal(revoke, "Revogar a autorização de Ana Miguel · 7ª A · Matemática · 2.º trimestre.");
  assert.equal(reopeningDecisionImpact("REJEITADO", { professor: "Ana Miguel", turma: "7ª A", disciplina: "Matemática", trimestre: 2 }), "Rejeitar o pedido de Ana Miguel · 7ª A · Matemática · 2.º trimestre. O professor vê o motivo.");
});

test("decision success requires the server item in the requested state", () => {
  assert.equal(reopeningDecisionMatches({ ok: true, item: { id: "r1", status: "APROVADO" } }, "r1", "APROVADO"), true);
  assert.equal(reopeningDecisionMatches({ ok: true, item: { id: "r1", status: "PENDENTE" } }, "r1", "APROVADO"), false);
  assert.equal(reopeningDecisionMatches({ ok: true }, "r1", "APROVADO"), false);
  assert.equal(reopeningDecisionMatches(null, "r1", "APROVADO"), false);
  assert.equal(reopeningDecisionConfirmed("APROVADO", 24), "Reabertura aprovada por 24 horas.");
  assert.equal(reopeningDecisionConfirmed("APROVADO", 1), "Reabertura aprovada por 1 hora.");
  assert.equal(reopeningDecisionConfirmed("EXPIRADO"), "Autorização revogada.");
  assert.equal(reopeningDecisionConfirmed("REJEITADO"), "Pedido rejeitado. O professor vê o motivo.");
});

test("institutional consultation declares unsupported filters instead of failing generically", () => {
  assert.deepEqual(unsupportedInstitutionalFilters({ professor: "p1", turma: "t1" }), ["professor"]);
  assert.deepEqual(unsupportedInstitutionalFilters({ ano: 2026, classe: "c1" }), ["ano lectivo sem turma", "classe sem turma"]);
  assert.deepEqual(unsupportedInstitutionalFilters({ ano: 2026, classe: "c1", turma: "t1" }), []);
  assert.deepEqual(unsupportedInstitutionalFilters({ turma: "t1", professor: null }), []);
  assert.match(unsupportedFilterMessage(["professor"]), /ainda não permite filtrar por professor/);
  assert.match(unsupportedFilterMessage(["professor"]), /Não é um erro dos dados/);
});

test("student recent average is declared provisional and never official", () => {
  assert.equal(recentGradesAverageLabel(0), "Sem notas publicadas");
  assert.match(recentGradesAverageLabel(1), /provisória de 1 nota recente; não é a média oficial/);
  assert.match(recentGradesAverageLabel(5), /provisória de 5 notas recentes; não é a média oficial/);
});
