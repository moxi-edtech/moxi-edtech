import assert from "node:assert/strict";
import { test } from "node:test";
import { listGradeTurmas } from "../../src/lib/secretaria/grade-class-picker";

/**
 * Regressão irmãos do #894: turma arquivada (mesmo com vínculos e
 * professor, caso Curtume) e rascunho não podem aparecer no picker de
 * lançamento de notas. O fake aplica os filtros .eq registados sobre a
 * fixture, como o PostgREST aplicaria na tabela canónica.
 */
test("picker de notas exclui turma arquivada com vínculos e rascunho", async () => {
  const rows = [
    { id: "ativa", nome: "10.ª A", turno: "M", escola_id: "esc", session_id: "ano", status_validacao: "ativo" },
    { id: "arquivada", nome: "10.ª B", turno: "M", escola_id: "esc", session_id: "ano", status_validacao: "arquivado" },
    { id: "rascunho", nome: "10.ª C", turno: "M", escola_id: "esc", session_id: "ano", status_validacao: "rascunho" },
    { id: "outra-escola", nome: "10.ª D", turno: "M", escola_id: "outra", session_id: "ano", status_validacao: "ativo" },
  ];
  const filters: Array<[string, string]> = [];
  const query: any = {
    select: () => query,
    eq: (column: string, value: string) => {
      filters.push([column, value]);
      return query;
    },
    order: () => query,
    range: async (from: number, to: number) => ({
      data: rows
        .filter((row) =>
          filters.every(([column, value]) => (row as any)[column] === value),
        )
        .slice(from, to + 1)
        .map(({ id, nome, turno }) => ({ id, nome, turno })),
      error: null,
    }),
  };
  const source: any = { from: () => ({ select: () => query }) };

  const result = await listGradeTurmas(source, "esc", "ano");
  assert.deepEqual(result.items.map((item) => item.id), ["ativa"]);
  assert.ok(
    filters.some(
      ([column, value]) => column === "status_validacao" && value === "ativo",
    ),
    "picker tem de filtrar status_validacao='ativo' na query, não na UI",
  );
});
