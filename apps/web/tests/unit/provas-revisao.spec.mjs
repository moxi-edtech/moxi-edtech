import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { mutationSchema } = require("../../src/lib/provas/schema.ts");
const { revisionActions, revisionErrorMessage, revisionStateLabel } = require("../../src/lib/provas/revision.ts");

const id = "10000000-0000-4000-8000-000000000001";
const revisaoId = "10000000-0000-4000-8000-000000000002";
const dados = {
  ano_letivo_id: "20000000-0000-4000-8000-000000000001",
  curso_matriz_id: "70000000-0000-4000-8000-000000000001",
  tipo_prova: "trimestral", titulo: "Prova Trimestral", classe: "8.ª Classe",
  disciplina: "Física", ano_lectivo: "2026/2027", trimestre: 1, duracao: 90,
  serie: "A", conteudo: [{ tipo: "discursiva", texto: "Define energia.", linhas: 2, cotacao_cent: 2000 }],
};

test("mutationSchema accepts the six revision actions with double CAS", () => {
  assert.equal(mutationSchema.safeParse({ acao: "iniciar_revisao", id, versao: 3 }).success, true);
  assert.equal(mutationSchema.safeParse({ acao: "guardar_revisao", id, versao: 3, dados: { ...dados, revisao_id: revisaoId, revisao_versao: 1 } }).success, true);
  for (const acao of ["submeter_revisao", "devolver_revisao", "publicar_revisao", "descartar_revisao"]) {
    assert.equal(mutationSchema.safeParse({ acao, id, versao: 3, dados: { revisao_id: revisaoId, revisao_versao: 2 } }).success, true, acao);
  }
});

test("mutationSchema refuses revision actions without CAS or with extra fields", () => {
  assert.equal(mutationSchema.safeParse({ acao: "publicar_revisao", id, versao: 3 }).success, false);
  assert.equal(mutationSchema.safeParse({ acao: "guardar_revisao", id, versao: 3, dados }).success, false);
  assert.equal(mutationSchema.safeParse({ acao: "iniciar_revisao", id, versao: 3, dados: {} }).success, false);
  assert.equal(mutationSchema.safeParse({ acao: "descartar_revisao", id, versao: 0, dados: { revisao_id: revisaoId, revisao_versao: 1 } }).success, false);
});

const prova = { estado: "aprovada" };
const rascunho = { estado: "revisao_rascunho", autor_id: "prof-1" };
const submetida = { estado: "revisao_em_revisao", autor_id: "prof-1" };

test("teacher proposes and submits, never publishes", () => {
  const perms = { author: true, admin: false, revisionAvailable: true, userId: "prof-1" };
  assert.equal(revisionActions(perms, prova, null).canStart, true);
  const a = revisionActions(perms, prova, rascunho);
  assert.equal(a.canEdit, true); assert.equal(a.canSubmit, true);
  assert.equal(a.canPublish, false); assert.equal(a.canReturn, false);
  assert.equal(revisionActions(perms, prova, submetida).canEdit, false);
});

test("competent authority publishes submitted or own draft, returns submitted", () => {
  const perms = { author: false, admin: true, reviewOnly: true, revisionAvailable: true, userId: "dp-1" };
  assert.equal(revisionActions(perms, prova, submetida).canPublish, true);
  assert.equal(revisionActions(perms, prova, submetida).canReturn, true);
  assert.equal(revisionActions(perms, prova, rascunho).canPublish, false);
  assert.equal(revisionActions(perms, prova, { ...rascunho, autor_id: "dp-1" }).canPublish, true);
  assert.equal(revisionActions(perms, prova, null).canStart, true);
});

test("gate closed or non-approved means no revision actions", () => {
  const perms = { author: true, admin: true, revisionAvailable: false, userId: "x" };
  assert.equal(revisionActions(perms, prova, null).canStart, false);
  assert.equal(revisionActions({ ...perms, revisionAvailable: true }, { estado: "arquivada" }, null).available, false);
  assert.equal(revisionActions(null, prova, null).available, false);
});

test("labels and operational error messages hide internal codes", () => {
  assert.equal(revisionStateLabel("revisao_rascunho"), "Revisão em curso");
  assert.equal(revisionStateLabel("revisao_em_revisao"), "Revisão submetida");
  assert.equal(revisionStateLabel(null), null);
  assert.equal(revisionErrorMessage("42501", "provas_revisao_disabled"), "A edição desta prova não está disponível.");
  assert.match(revisionErrorMessage("22023", "prova_ja_realizada"), /já foi realizada/);
  assert.match(revisionErrorMessage("40001", "version_conflict"), /foi alterada/);
  assert.equal(revisionErrorMessage("500", "boom"), null);
});
