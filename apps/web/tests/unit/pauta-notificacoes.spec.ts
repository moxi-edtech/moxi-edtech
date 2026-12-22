import assert from "node:assert/strict";
import test from "node:test";
import { buildDirectorNotificacao } from "../../src/lib/notificacoes/directores";
import { buildProfessorNotificacao } from "../../src/lib/notificacoes/professores";
import { pautaDisponivelFinding } from "../../src/lib/assist/pauta-disponivel";

const turma = "12.ª Classe · Ciências Humanas · Manhã · Turma C";

test("alunos novos: nome completo, contagem de alunos, agrupado", () => {
  const d = buildDirectorNotificacao("PAUTA_ALUNOS_NOVOS_SEM_NOTAS", {
    trimestre: 1, turmaNome: turma, disciplinaNome: "História", alunosNovos: 3, actionUrl: "/lancar",
  });
  assert.match(d.corpo ?? "", /Ciências Humanas/);
  assert.match(d.corpo ?? "", /3 alunos novos sem notas/);
  assert.equal(d.action_label, "Lançar notas");
  const p = buildProfessorNotificacao("PAUTA_ALUNOS_NOVOS_SEM_NOTAS", {
    trimestre: 1, turmaNome: turma, disciplinaNome: "História", alunosNovos: 1, actionUrl: "/lancar",
  });
  assert.match(p.corpo ?? "", /1 aluno novo sem notas/);
});

test("pauta disponível: download directo", () => {
  const d = buildDirectorNotificacao("PAUTA_TRIMESTRAL_DISPONIVEL", {
    trimestre: 1, turmaNome: turma, disciplinaNome: "História", actionUrl: "/api/pauta",
  });
  assert.equal(d.action_label, "Baixar pauta");
  assert.equal(d.action_url, "/api/pauta");
});

test("Assist: advisory com download, sem facto sem finding", () => {
  const f = pautaDisponivelFinding({ trimestre: 1, pautasConcluidas: 5, downloadUrl: "/docs" });
  assert.equal(f?.advisory, true);
  assert.equal(f?.fix_cta?.label, "Baixar pauta");
  assert.equal(pautaDisponivelFinding({ trimestre: 1, pautasConcluidas: 0, downloadUrl: "/docs" }), null);
});
