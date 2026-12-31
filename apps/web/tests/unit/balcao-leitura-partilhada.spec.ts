import assert from "node:assert/strict";
import test from "node:test";
import { guardarPartilhada, lerPartilhada, type LeituraPartilhada } from "../../src/components/secretaria/command-center/BalcaoLeituraPartilhada";

test("reutiliza uma leitura recente e recusa uma expirada", () => {
  const leitura: LeituraPartilhada = new Map();
  guardarPartilhada(leitura, "escola:aluno:ano", 10, 1_000);
  assert.equal(lerPartilhada(leitura, "escola:aluno:ano", 60_999), 10);
  assert.equal(lerPartilhada(leitura, "escola:aluno:ano", 61_000), null);
});

test("nunca cruza alunos, escolas ou anos, nem retém sem âmbito", () => {
  const leitura: LeituraPartilhada = new Map();
  guardarPartilhada(leitura, "e1:a1:y1", 10, 0);
  for (const chave of ["e1:a2:y1", "e2:a1:y1", "e1:a1:y2"]) assert.equal(lerPartilhada(leitura, chave, 1), null);
  guardarPartilhada(null, "e1:a1:y1", 10, 0);
  assert.equal(lerPartilhada(null, "e1:a1:y1", 1), null);
});
