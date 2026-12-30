import assert from "node:assert/strict";
import test from "node:test";
import { cascadeSlots, type CascadeSlot } from "../../src/lib/horarios/slot-cascade";
import { janelaSugerida, slotNaJanela, slotsDaJanela, normalizarJanela, slotPermitidoParaDisciplina } from "../../src/lib/horarios/janela-disciplina";
import { mapSlots } from "../../src/hooks/useHorarioData";

const slot = (id: string, dia: number, ordem: number, inicio: string, fim: string, extra: Partial<CascadeSlot> = {}): CascadeSlot =>
  ({ id, turno_id: "matinal", dia_semana: dia, ordem, inicio, fim, is_intervalo: false, ...extra });

// Segunda: 7:00-7:45, 7:50-8:35, intervalo 8:35-8:55, 8:55-9:40 (45 min)
const segunda = [
  slot("a1", 1, 1, "07:00", "07:45"),
  slot("a2", 1, 2, "07:50", "08:35"),
  slot("ai", 1, 3, "08:35", "08:55", { is_intervalo: true }),
  slot("a3", 1, 4, "08:55", "09:40"),
];
const terca = segunda.map((s) => ({ ...s, id: s.id.replace("a", "b"), dia_semana: 2 }));

test("cascata: primeiro tempo 7:00→7:30 desloca todos, duração de 45 min preservada", () => {
  const result = cascadeSlots(segunda, "a1", { inicio: "07:30" }, "dia");
  assert.equal(result.error, null);
  assert.deepEqual(result.changes.map((c) => [c.antes.inicio, c.depois.inicio, c.depois.fim]), [
    ["07:00", "07:30", "08:15"],
    ["07:50", "08:20", "09:05"],
    ["08:35", "09:05", "09:25"],
    ["08:55", "09:25", "10:10"],
  ]);
});

test("cascata: âmbito semana aplica a mesma ordem nos outros dias", () => {
  const result = cascadeSlots([...segunda, ...terca], "a1", { inicio: "07:30" }, "semana");
  assert.equal(result.error, null);
  assert.equal(result.changes.length, 8);
  assert.equal(result.slots.find((s) => s.id === "b1")?.inicio, "07:30");
  const dia = cascadeSlots([...segunda, ...terca], "a1", { inicio: "07:30" }, "dia");
  assert.equal(dia.changes.length, 4);
  assert.equal(dia.slots.find((s) => s.id === "b1")?.inicio, "07:00");
});

test("cascata: mudar o fim (duração) desloca só os seguintes", () => {
  const result = cascadeSlots(segunda, "a1", { fim: "08:00" }, "dia");
  assert.equal(result.error, null);
  assert.deepEqual(result.changes.map((c) => [c.id, c.depois.inicio, c.depois.fim]), [
    ["a1", "07:00", "08:00"],
    ["a2", "08:05", "08:50"],
    ["ai", "08:50", "09:10"],
    ["a3", "09:10", "09:55"],
  ]);
});

test("cascata: sobreposição e meia-noite bloqueiam sem alterar nada", () => {
  const overlap = cascadeSlots(segunda, "a2", { inicio: "07:30" }, "dia");
  assert.ok(overlap.error);
  assert.deepEqual(overlap.slots, segunda);
  const noite = [slot("n1", 1, 1, "22:30", "23:15", { turno_id: "noite" }), slot("n2", 1, 2, "23:15", "23:55", { turno_id: "noite" })];
  const late = cascadeSlots(noite, "n1", { inicio: "23:00" }, "dia");
  assert.ok(late.error);
  assert.deepEqual(late.slots, noite);
});

test("cascata: colisão com o turno seguinte é aviso, não bloqueio", () => {
  const tarde = [slot("t1", 1, 1, "13:00", "13:45", { turno_id: "tarde" })];
  const manha = [slot("m1", 1, 1, "12:00", "12:45"), slot("m2", 1, 2, "12:45", "13:30")];
  const result = cascadeSlots([...manha, ...tarde], "m1", { inicio: "12:30" }, "dia");
  assert.equal(result.error, null);
  assert.ok(result.warnings.some((w) => w.includes("tarde")));
});

test("EF: janela manhã→tarde, tarde→manhã, noite→sábado", () => {
  assert.equal(janelaSugerida("matinal"), "turno_oposto");
  assert.equal(janelaSugerida("tarde"), "turno_oposto");
  assert.equal(janelaSugerida("noite"), "sabado");
  const slots = [
    { turno_id: "tarde", dia_semana: 2 },
    { turno_id: "matinal", dia_semana: 2 },
    { turno_id: "noite", dia_semana: 6 },
    { turno_id: "noite", dia_semana: 3 },
    { turno_id: "tarde", dia_semana: 6 },
  ];
  assert.deepEqual(slotsDaJanela(slots, "matinal", "turno_oposto"), [slots[0]]);
  assert.deepEqual(slotsDaJanela(slots, "tarde", "turno_oposto"), [slots[1]]);
  assert.deepEqual(slotsDaJanela(slots, "noite", "sabado"), [slots[2]]);
  assert.equal(slotNaJanela({ turno_id: "tarde", dia_semana: 2, is_intervalo: true }, "matinal", "turno_oposto"), false);
});

test("sábado: tempos de sábado entram na grelha (noite→sábado)", () => {
  const result = mapSlots([
    { id: "s1", turno_id: "noite", dia_semana: 6, ordem: 1, inicio: "08:00", fim: "08:45", is_intervalo: false },
    { id: "s2", turno_id: "noite", dia_semana: 1, ordem: 1, inicio: "18:00", fim: "18:45", is_intervalo: false },
  ]);
  assert.equal(result.slotLookup["Sábado-1"], "s1");
  assert.equal(result.slotLookup["Segunda-1"], "s2");
});

test("EF: janela persistida restringe a disciplina ao turno oposto ou sábado e preserva o turno da turma", () => {
  const tarde = { turno_id: "tarde", dia_semana: 2, is_intervalo: false };
  const manha = { turno_id: "matinal", dia_semana: 2, is_intervalo: false };
  const sabado = { turno_id: "noite", dia_semana: 6, is_intervalo: false };
  assert.equal(normalizarJanela(null), "turno_da_turma");
  assert.equal(normalizarJanela("turno_oposto"), "turno_oposto");
  assert.equal(normalizarJanela("valor-antigo"), "turno_da_turma");
  assert.equal(slotPermitidoParaDisciplina(manha, "matinal", "turno_da_turma"), true);
  assert.equal(slotPermitidoParaDisciplina(tarde, "matinal", "turno_da_turma"), false);
  assert.equal(slotPermitidoParaDisciplina(tarde, "matinal", "turno_oposto"), true);
  assert.equal(slotPermitidoParaDisciplina(manha, "matinal", "turno_oposto"), false);
  assert.equal(slotPermitidoParaDisciplina(manha, "tarde", "turno_oposto"), true);
  assert.equal(slotPermitidoParaDisciplina(sabado, "noite", "sabado"), true);
  assert.equal(slotPermitidoParaDisciplina({ ...sabado, dia_semana: 1 }, "noite", "sabado"), false);
});

test("grelha: tempos da janela oposta usam chaves próprias sem colidir com o turno da turma", () => {
  const slots = [
    { id: "m1", turno_id: "matinal", dia_semana: 2, ordem: 1, inicio: "07:00", fim: "07:45", is_intervalo: false },
    { id: "t1", turno_id: "tarde", dia_semana: 2, ordem: 1, inicio: "13:00", fim: "13:45", is_intervalo: false },
  ];
  const primary = mapSlots(slots.filter((slot) => slot.turno_id === "matinal"));
  const window = mapSlots(slots.filter((slot) => slot.turno_id === "tarde"), "janela-tarde");
  assert.equal(primary.slotLookup["Terça-1"], "m1");
  assert.equal(window.slotLookup["Terça-janela-tarde-1"], "t1");
  assert.equal(window.slots[0]?.id, "janela-tarde-1");
});
