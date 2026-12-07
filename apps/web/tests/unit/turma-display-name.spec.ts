import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { formatTurmaNomeHumano } from "../../src/utils/formatters";

test("legacy turma codes render a human label with the actual course name", () => {
  assert.equal(formatTurmaNomeHumano({
    nome: "TI-10-M-A", turma_codigo: "TI-10-M-A",
    curso_nome: "Técnico de Informática", classe_nome: "10ª Classe", turno: "manha",
  }), "Técnico de Informática — 10ª Classe — Turma A (Manhã)");
  assert.equal(formatTurmaNomeHumano({
    nome: "ESG-7ª Classe-T-B", turma_codigo: "ESG-7ª Classe-T-B",
  }), "7ª Classe — Turma B (Tarde)");
  assert.equal(formatTurmaNomeHumano({
    nome: "PRE-Pré-Escolar-M-A", turno: "sem_turno",
  }), "Pré-Escolar — Turma A (Manhã)");
});

test("custom turma names remain intact and missing names never leak opaque codes", () => {
  assert.equal(formatTurmaNomeHumano({ nome: "Turma Girassol", turma_codigo: "ABC123" }), "Turma Girassol");
  assert.equal(formatTurmaNomeHumano({ nome: "7ª Classe — Turma A", turma_codigo: "ABC123" }), "7ª Classe — Turma A");
  assert.equal(formatTurmaNomeHumano({ nome: "Sem Nome", turma_codigo: "ABC123" }), "Nome não definido");
  assert.equal(formatTurmaNomeHumano({ nome: "ABC123", turma_codigo: "ABC123" }), "Nome não definido");
  assert.equal(formatTurmaNomeHumano({ nome: null, turma_codigo: "ESG-8-M-C" }), "8ª Classe — Turma C (Manhã)");
  assert.equal(formatTurmaNomeHumano(null), "Nome não definido");
});

test("desktop, mobile and transfer list use the same human label", () => {
  const component = readFileSync(new URL("../../src/components/secretaria/TurmasListClient.tsx", import.meta.url), "utf8");
  assert.match(component, /const displayNome = formatTurmaNomeHumano\(\{ \.\.\.turma, compact:/);
  assert.match(component, /const safeNome\s*= formatTurmaNomeHumano\(\{ \.\.\.turma, compact:/);
  assert.match(component, /formatTurmaNomeHumano\(selectedTurmaForTransfer\)/);
  assert.doesNotMatch(component, /\{turma\.nome \?\? turma\.turma_codigo\}/);
});

test("compact labels omit metadata already shown in separate columns", () => {
  assert.equal(formatTurmaNomeHumano({ nome: "TI-10-M-A", curso_nome: "Técnico de Informática", compact: true }), "10ª Classe — Turma A");
  assert.equal(formatTurmaNomeHumano({ nome: "Turma Girassol", compact: true }), "Turma Girassol");
});

test("primary filters remain independent of the result page, class is server scoped and rows are measured", () => {
  const component = readFileSync(new URL("../../src/components/secretaria/TurmasListClient.tsx", import.meta.url), "utf8");
  const api = readFileSync(new URL("../../src/app/api/escolas/[id]/turmas/route.ts", import.meta.url), "utf8");
  assert.match(component, /Mais filtros/);
  assert.match(component, /loadCatalog\("\/cursos"\)/);
  assert.match(component, /loadCatalog\("\/classes"\)/);
  assert.match(component, /params\.set\("classe_id", filters\.classe\)/);
  assert.match(api, /query\.eq\('classe_id', classeId\)/);
  assert.match(api, /fallbackQuery\.eq\('classe_id', classeId\)/);
  assert.match(component, /measureRow=\{rowVirtualizer\.measureElement\}/);
  assert.match(component, /whitespace-normal \[overflow-wrap:anywhere\]/);
});
