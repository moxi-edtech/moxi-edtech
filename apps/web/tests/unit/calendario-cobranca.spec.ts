import assert from "node:assert/strict";
import { test } from "node:test";
import { agruparCalendario, type TurmaCalendario } from "../../src/lib/financeiro/calendario-cobranca";

const turma = (id: string, nome: string, numero: number | null, meses: string[], resto: Partial<TurmaCalendario> = {}): TurmaCalendario =>
  ({ id, nome, classe: numero ? `${numero}.ª Classe` : null, numero, curso: null, isClasseExame: false, months: meses, ...resto });

test("turmas com os mesmos meses são uma linha, por ordem de classe", () => {
  const linhas = agruparCalendario([
    turma("1", "10.ª A", 10, ["2026-09"]), turma("2", "7.ª B", 7, ["2026-09"]), turma("3", "7.ª A", 7, ["2026-09"]),
    turma("4", "7.ª C", 7, ["2026-10"]), turma("5", "Sem", null, []), turma("6", "10.ª I", 10, ["2026-09"], { curso: "Informática" }),
  ]);
  assert.deepEqual(linhas.map((linha) => [linha.classe, linha.turmas.map((t) => t.nome).join("+")]),
    [["7.ª Classe", "7.ª A+7.ª B"], ["7.ª Classe", "7.ª C"], ["10.ª Classe", "10.ª A"], ["10.ª Classe", "10.ª I"], ["Sem classe", "Sem"]]);
});

test("a pesquisa ignora acentos e junta-se ao tipo de classe", () => {
  const turmas = [turma("1", "12.ª I", 12, ["2027-08"], { curso: "Informática", isClasseExame: true }), turma("2", "10.ª I", 10, ["2026-09"], { curso: "Informática" })];
  assert.equal(agruparCalendario(turmas, "informatica").length, 2);
  assert.deepEqual(agruparCalendario(turmas, "INFORMATICA", "exame").map((l) => l.classe), ["12.ª Classe"]);
  assert.deepEqual(agruparCalendario(turmas, "informatica 10").map((l) => l.classe), ["10.ª Classe"]);
  assert.equal(agruparCalendario(turmas, "", "regulares").length, 1);
});
