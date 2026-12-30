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
  const cards = readFileSync(new URL("../../src/components/secretaria/TurmaDirectoryCards.tsx", import.meta.url), "utf8");
  assert.match(component, /<SecretaryCardView/);
  assert.match(cards, /const displayNome = formatTurmaNomeHumano\(\{\s*\.\.\.turma,\s*compact:/);
  assert.doesNotMatch(cards, /\{turma\.nome \?\? turma\.turma_codigo\}/);
  const table = readFileSync(new URL("../../src/components/secretaria/TurmaDirectoryTable.tsx", import.meta.url), "utf8");
  assert.match(table, /const safeNome\s*= formatTurmaNomeHumano\(\{ \.\.\.turma, compact:/);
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
  const filters = readFileSync(new URL("../../src/components/secretaria/TurmaDirectoryFilters.tsx", import.meta.url), "utf8");
  assert.match(component, /import FilterBar, .*from "\.\/TurmaDirectoryFilters"/);
  assert.match(component, /<FilterBar\b/);
  assert.match(filters, /Mais filtros/);
  assert.match(component, /loadCatalog\("\/cursos"\)/);
  assert.match(component, /loadCatalog\("\/classes"\)/);
  assert.match(component, /params\.set\("classe_id", filters\.classe\)/);
  const reader = readFileSync(new URL("../../src/lib/academico/live-class-directory.ts", import.meta.url), "utf8");
  assert.match(api, /readLiveClassDirectory\(supabase,/);
  assert.match(reader, /query\.eq\("classe_id", o\.classeId\)/);
  assert.doesNotMatch(reader, /vw_turmas_para_matricula/);
  assert.match(component, /measureRow=\{rowVirtualizer\.measureElement\}/);
  const table = readFileSync(new URL("../../src/components/secretaria/TurmaDirectoryTable.tsx", import.meta.url), "utf8");
  assert.match(table, /whitespace-normal \[overflow-wrap:anywhere\]/);
});

test("new turma form submits academic choices rather than a client-generated identifier", () => {
  const form = readFileSync(new URL("../../src/components/secretaria/TurmaForm.tsx", import.meta.url), "utf8");
  const list = readFileSync(new URL("../../src/components/secretaria/TurmasListClient.tsx", import.meta.url), "utf8");
  const start = form.indexOf("if (isNew) {", form.indexOf("const handleSubmit"));
  const end = form.indexOf("const codigoNorm", start);
  assert.ok(start >= 0 && end > start);
  const create = form.slice(start, end);
  assert.match(create, /classe_id: selectedClass\.id/);
  assert.match(create, /ano_letivo_id: selectedSession\.id/);
  assert.match(create, /opcoes_curriculares_turma: cohort\?\.choices/);
  assert.doesNotMatch(create, /turma_codigo:|nome_turma:|migracao_financeira:/);
  assert.match(list, /academicYearId=\{academicYearId\}/);
});

test("server validates school, academic context and class before building the turma identity", () => {
  const action = readFileSync(new URL("../../src/features/turmas/actions.ts", import.meta.url), "utf8");
  assert.match(action, /authorizeTurmasManage/);
  assert.match(action, /resolveAcademicYearScope/);
  assert.match(action, /validarCurriculoParaTurma/);
  assert.match(action, /parseCohortChoices/);
  assert.match(action, /buildTurmaCode\(\{ courseCode, classNum: classeNumeroNormalizado/);
  assert.match(action, /nomeTurma = .*classIdentity\.nome.*Turma.*letraNormalizada/);
  assert.match(action, /result\.error\?\.code === "23505"/);
});

test("official documents use human class identity for the primary title, actions and related views", () => {
  const title = formatTurmaNomeHumano({
    nome: "COMS-13-T-B", turma_codigo: "COMS-13-T-B",
    curso_nome: "Comunicação Social", classe_nome: "13ª Classe", turno: "T",
  });
  assert.equal(title, "Comunicação Social — 13ª Classe — Turma B (Tarde)");
  assert.equal(formatTurmaNomeHumano({ nome: "Turma Girassol", turma_codigo: "OEM-12-M-X", curso_nome: "Ciências" }), "Turma Girassol");

  const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
  const register = read("components/secretaria/DocumentosOficiaisBatchClient.tsx");
  assert.match(register, /const documentTurmaName = \(turma: TurmaItem\) => formatTurmaNomeHumano/);
  assert.match(register, /curso_nome: turma\.curso === "—" \? null : turma\.curso/);
  assert.match(register, /const displayName = documentTurmaName\(turma\)/);
  assert.match(register, /font-bold text-foreground whitespace-normal[^>]*>\{displayName\}/);
  assert.match(register, /aria-label=\{\x60Selecionar \$\{displayName\}\x60\}/);
  assert.match(register, /turmaLabel:documentTurmaName\(turma\)/);
  assert.match(register, /initialTurmaLabel=\{activeTurma \? documentTurmaName\(activeTurma\)/);
  assert.match(register, /documentTurmaName\(t\)\} \$\{t\.turma_codigo/);
  assert.doesNotMatch(register, /turma\.turma_codigo\s*\|\|\s*turma\.nome/);

  for (const view of ["OfficialTrimesterPauta", "ActivityPautaPreview"]) {
    const source = read("components/academico/" + view + ".tsx");
    assert.match(source, /formatTurmaNomeHumano\(\{/);
    assert.match(source, /curso:cursos!turmas_curso_id_fkey\(nome\),classe:classes!turmas_classe_id_fkey\(nome\)/);
    assert.match(source, /curso_nome: turma\.curso\?\.nome, classe_nome: turma\.classe\?\.nome/);
  }
  const closing = read("components/academico/AcademicClosingReadinessWorkspace.tsx");
  assert.match(closing, /formatTurmaNomeHumano\(found\)/);
  assert.match(closing, /formatTurmaNomeHumano\(t\)/);
});
