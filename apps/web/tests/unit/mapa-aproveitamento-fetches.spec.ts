import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Mapa estatístico: leituras independentes em paralelo, turmas numa só
// leitura até ao tecto (auditoria de fetches por rota, 2026-12-20).
test("mapa-aproveitamento sem páginas sequenciais de turmas/alunos", () => {
  const source = readFileSync(
    new URL("../../src/app/api/secretaria/relatorios/mapa-aproveitamento/route.ts", import.meta.url),
    "utf8",
  );
  assert.ok(source.includes('.range(0, 199)'), "turmas numa só leitura");
  assert.ok(!source.includes("offset += 50"), "sem páginas de 50 sequenciais");
  assert.ok(source.includes("alunoLotes.map"), "lotes de alunos em paralelo");
  assert.ok(
    source.includes("[escolaRes, territorio, turmasRes, periodos] = await Promise.all"),
    "identidade+turmas+períodos num só estágio paralelo",
  );
});
