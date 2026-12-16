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
  staleProposalMessage,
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
