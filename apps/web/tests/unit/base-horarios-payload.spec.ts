import assert from "node:assert/strict";
import test from "node:test";
import { buildBaseHorariosPayload, summarizeBaseHorarios } from "../../src/lib/horarios/buildBaseHorariosPayload";

test("builds one bulk payload per unpublished turma and keeps shift mapping", () => {
  const payload = buildBaseHorariosPayload({
    turmas: [
      { id: "turma-a", nome: "A", turno: "M" },
      { id: "turma-b", nome: "B", turno: "N" },
      { id: "turma-published", nome: "C", turno: "T" },
    ],
    published_turma_ids: ["turma-published"],
    subjects: [
      { turma_id: "turma-a", disciplina_id: "disc-1", professor_id: "prof-1", carga_semanal: 2, disciplina_nome: "Matemática" },
      { turma_id: "turma-b", disciplina_id: "disc-2", professor_id: null, carga_semanal: 1, disciplina_nome: "Laboratório" },
    ],
    slots: [
      { id: "a-1", turno_id: "matinal", dia_semana: 1, ordem: 1, is_intervalo: false },
      { id: "a-2", turno_id: "matinal", dia_semana: 1, ordem: 2, is_intervalo: false },
      { id: "a-3", turno_id: "matinal", dia_semana: 1, ordem: 3, is_intervalo: false },
      { id: "n-1", turno_id: "noite", dia_semana: 1, ordem: 1, is_intervalo: false },
    ],
  });

  assert.deepEqual(payload.turmas.map((turma) => turma.turma_id), ["turma-a", "turma-b"]);
  assert.equal(payload.turmas[0].items.length, 3);
  assert.deepEqual(payload.turmas[0].items[0], {
    slot_id: "a-1",
    disciplina_id: "disc-1",
    professor_id: "prof-1",
  });
  assert.equal(payload.turmas[1].items.length, 1);
  assert.equal(payload.turmas[1].items[0].slot_id, "n-1");
  assert.equal(payload.turmas[1].items[0].professor_id, null);
});

test("a turma without matching slots or subjects produces no write", () => {
  const payload = buildBaseHorariosPayload({
    turmas: [{ id: "turma-a", nome: "A", turno: null }],
    subjects: [{ turma_id: "turma-a", disciplina_id: "disc-1", professor_id: null, carga_semanal: 1, disciplina_nome: "História" }],
    slots: [{ id: "t-1", turno_id: "tarde", dia_semana: 1, ordem: 1, is_intervalo: false }],
  });

  assert.deepEqual(payload, { turmas: [] });
});

test("null shift defaults to the matinal slot set", () => {
  const payload = buildBaseHorariosPayload({
    turmas: [{ id: "turma-a", nome: "A", turno: null }],
    subjects: [{ turma_id: "turma-a", disciplina_id: "disc-1", professor_id: null, carga_semanal: 1, disciplina_nome: "História" }],
    slots: [{ id: "m-1", turno_id: "matinal", dia_semana: 1, ordem: 1, is_intervalo: false }],
  });

  assert.equal(payload.turmas.length, 1);
  assert.equal(payload.turmas[0].items[0].slot_id, "m-1");
});

test("preview distinguishes published, prepared and unprepared classes without promising conflict-free publication", () => {
  const prepared = { turmas: [
    {id:"existing",nome:"Publicada",turno:"M"},
    {id:"ready",nome:"Com proposta",turno:"M"},
    {id:"blocked",nome:"Sem proposta",turno:"N"},
  ], published_turma_ids:["existing"], subjects:[{turma_id:"ready",disciplina_id:"d1",professor_id:null,carga_semanal:1,disciplina_nome:"Matemática"}],
  slots:[{id:"s1",turno_id:"matinal",dia_semana:1,ordem:1,is_intervalo:false}] };
  assert.deepEqual(summarizeBaseHorarios(prepared,buildBaseHorariosPayload(prepared)),{pending:2,prepared:1,review:[{id:"blocked",nome:"Sem proposta"}]});
  assert.deepEqual(summarizeBaseHorarios({turmas:[]},{turmas:[]}),{pending:0,prepared:0,review:[]});
});
