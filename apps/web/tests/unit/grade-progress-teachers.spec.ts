import assert from "node:assert/strict";
import { test } from "node:test";
import {
  aggregateTeacherGradeProgress,
  parseGradeProgressPage,
  GRADE_PROGRESS_TEACHER_MAX_TOTAL,
  type GradeProgressPage,
  type GradeProgressRow,
  type GradeProgressState,
} from "../../src/lib/academico/grade-progress-teachers";

let seq = 0;
const row = (
  professor_id: string | null,
  professor_nome: string | null,
  estado: GradeProgressState,
  missing: number | null = null,
): GradeProgressRow => ({
  id: `pauta-${++seq}`,
  turma_id: `turma-${seq}`,
  turma_nome: `Turma ${seq}`,
  disciplina_id: `disciplina-${seq}`,
  disciplina_nome: `Disciplina ${seq}`,
  professor_id,
  professor_nome,
  estado,
  missing,
  expected: estado==="sem_alunos"||estado==="indisponivel"?null:20,
});

const pageOf = (items: GradeProgressRow[], total = items.length): GradeProgressPage => {
  const summary = {
    concluida: 0,
    por_concluir: 0,
    notas_pendentes: 0,
    sem_alunos: 0,
    indisponivel: 0,
  };
  for (const item of items) summary[item.estado] += 1;
  return { trimestre: 2, ano: 2026, total, summary, items };
};

const aggregate = (pages: GradeProgressPage[]) =>
  aggregateTeacherGradeProgress(pages, { trimestre: 2, ano: 2026 });

test("teacher with every actionable pauta concluded finished everything", () => {
  const result = aggregate([
    pageOf([
      row("prof-a", "Ana", "concluida"),
      row("prof-a", "Ana", "concluida"),
      row("prof-a", "Ana", "concluida"),
      row("prof-b", "Bruno", "concluida"),
    ]),
  ]);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(
    result.aggregate.terminaram.map((t) => [t.professor_nome, t.concluidas, t.pautas_total]),
    [
      ["Ana", 3, 3],
      ["Bruno", 1, 1],
    ],
  );
  assert.equal(result.aggregate.faltam.length, 0);
});

test("partial teacher is in faltam with x/y and exactly what is missing", () => {
  const missing = row("prof-a", "Ana", "notas_pendentes", 7);
  const toClose = row("prof-a", "Ana", "por_concluir", 0);
  const result = aggregate([
    pageOf([row("prof-a", "Ana", "concluida"), missing, toClose, row("prof-a", "Ana", "concluida")]),
  ]);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.aggregate.terminaram.length, 0);
  const [ana] = result.aggregate.faltam;
  assert.ok(ana);
  assert.equal(ana.concluidas, 2);
  assert.equal(ana.pautas_total, 4);
  assert.equal(ana.missing_total, 7);
  assert.deepEqual(
    ana.em_falta.map((p) => [p.id, p.estado, p.missing]),
    [
      [missing.id, "notas_pendentes", 7],
      [toClose.id, "por_concluir", 0],
    ],
  );
});

test("sem_alunos and indisponivel are neither missing nor finished", () => {
  const result = aggregate([
    pageOf([
      row("prof-a", "Ana", "sem_alunos"),
      row("prof-a", "Ana", "indisponivel"),
      row("prof-b", "Bruno", "concluida"),
      row("prof-b", "Bruno", "sem_alunos"),
      row("prof-b", "Bruno", "indisponivel"),
      row("prof-c", "Carla", "notas_pendentes", 3),
      row("prof-c", "Carla", "indisponivel"),
    ]),
  ]);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  // Ana has no actionable pauta: in neither main list.
  assert.deepEqual(result.aggregate.sem_pautas_accionaveis.map((t) => t.professor_nome), ["Ana"]);
  assert.equal(result.aggregate.sem_pautas_accionaveis[0]?.sem_alunos, 1);
  assert.equal(result.aggregate.sem_pautas_accionaveis[0]?.indisponivel, 1);
  // Bruno finished his only actionable pauta; the rest is reported apart.
  assert.deepEqual(result.aggregate.terminaram.map((t) => t.professor_nome), ["Bruno"]);
  assert.equal(result.aggregate.terminaram[0]?.pautas_total, 1);
  assert.equal(result.aggregate.terminaram[0]?.sem_alunos, 1);
  // Carla is missing one pauta; indisponivel does not add to the fault.
  assert.deepEqual(result.aggregate.faltam.map((t) => t.professor_nome), ["Carla"]);
  assert.equal(result.aggregate.faltam[0]?.em_falta.length, 1);
  assert.equal(result.aggregate.faltam[0]?.indisponivel, 1);
});

test("rows without a teacher form their own group, never merged by name", () => {
  const result = aggregate([
    pageOf([
      row(null, null, "notas_pendentes", 5),
      row(null, "Ana", "concluida"),
      row("prof-a", "Ana", "concluida"),
      row("prof-b", "Ana", "concluida"),
    ]),
  ]);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  // Same display name, different ids: two teachers, not one.
  assert.equal(result.aggregate.terminaram.length, 2);
  const sem = result.aggregate.sem_professor;
  assert.ok(sem);
  assert.equal(sem.professor_id, null);
  assert.equal(sem.concluidas, 1);
  assert.equal(sem.notas_pendentes, 1);
  assert.equal(sem.em_falta.length, 1);
});

test("divergent names for one id keep one teacher and flag the divergence", () => {
  const result = aggregate([
    pageOf([row("prof-a", "Ana Silva", "concluida"), row("prof-a", "Ana S.", "concluida")]),
  ]);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.aggregate.terminaram.length, 1);
  assert.equal(result.aggregate.terminaram[0]?.nome_divergente, true);
  assert.equal(result.aggregate.terminaram[0]?.concluidas, 2);
});

test("inconsistent pages are rejected instead of aggregated partially", () => {
  const rows = Array.from({ length: 51 }, () => row("prof-a", "Ana", "concluida"));
  const first = pageOf(rows, 51);
  first.items = rows.slice(0, 50);
  const second = pageOf(rows, 51);
  second.items = rows.slice(50);
  assert.equal(aggregate([first, second]).ok, true);

  // Duplicate row id across pages.
  const dupSecond = { ...second, items: rows.slice(0, 1) };
  assert.deepEqual(aggregate([first, dupSecond]), { ok: false, reason: "inconsistent" });

  // Total changed between pages.
  assert.deepEqual(aggregate([first, { ...second, total: 52 }]), {
    ok: false,
    reason: "inconsistent",
  });

  // Summary changed between pages.
  assert.deepEqual(
    aggregate([first, { ...second, summary: { ...second.summary, concluida: 50, por_concluir: 1 } }]),
    { ok: false, reason: "inconsistent" },
  );

  // Wrong trimester, missing page, short page.
  assert.equal(aggregate([{ ...first, trimestre: 3 }, second]).ok, false);
  assert.equal(aggregate([first]).ok, false);
  assert.equal(aggregate([{ ...first, items: rows.slice(0, 49) }, second]).ok, false);

  // Summary that does not add up to the total.
  const lying = pageOf([row("prof-a", "Ana", "concluida")], 2);
  assert.equal(aggregate([lying]).ok, false);
});

test("above the declared ceiling the aggregate refuses instead of truncating", () => {
  const total = GRADE_PROGRESS_TEACHER_MAX_TOTAL + 1;
  const page: GradeProgressPage = {
    trimestre: 2,
    ano: 2026,
    total,
    summary: { concluida: total, por_concluir: 0, notas_pendentes: 0, sem_alunos: 0, indisponivel: 0 },
    items: [],
  };
  assert.deepEqual(aggregate([page]), { ok: false, reason: "too_large" });
});

test("empty trimester aggregates to empty lists", () => {
  const result = aggregate([pageOf([])]);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.aggregate.total, 0);
  assert.deepEqual(result.aggregate.terminaram, []);
  assert.deepEqual(result.aggregate.faltam, []);
  assert.equal(result.aggregate.sem_professor, null);
});

test("page parser rejects shapes that cannot be trusted", () => {
  const valid = {
    ok: true,
    trimestre: 2,
    ano: 2026,
    total: 1,
    summary: { concluida: 1, por_concluir: 0, notas_pendentes: 0, sem_alunos: 0, indisponivel: 0 },
    items: [
      {
        id: "p1",
        turma_id: "t1",
        turma_nome: "10.ª A",
        disciplina_id: "d1",
        disciplina_nome: "Matemática",
        professor_id: "prof-a",
        professor_nome: "Ana",
        estado: "concluida",
        missing: null,
      },
    ],
  };
  assert.ok(parseGradeProgressPage(valid));
  assert.equal(parseGradeProgressPage({ ...valid, ok: false }), null);
  assert.equal(parseGradeProgressPage({ ...valid, total: -1 }), null);
  assert.equal(
    parseGradeProgressPage({ ...valid, items: [{ ...valid.items[0], estado: "outro" }] }),
    null,
  );
  assert.equal(
    parseGradeProgressPage({ ...valid, items: [{ ...valid.items[0], professor_id: 42 }] }),
    null,
  );
  assert.equal(parseGradeProgressPage(null), null);
});

test("notas globais e situação professores",()=>{const r=aggregate([pageOf([row("a","Ana","concluida"),row("b","Bruno","notas_pendentes",20),row("c","Carla","notas_pendentes",5)])]);assert.equal(r.ok,true);if(!r.ok)return;assert.deepEqual(r.aggregate.notas,{previstas:60,preenchidas:35,em_falta:25,percentagem:58.3});assert.deepEqual(r.aggregate.professores,{completos:1,parciais:1,sem_notas:1,por_verificar:0});});
