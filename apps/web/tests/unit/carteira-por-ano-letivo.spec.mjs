import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../../../../supabase/migrations/20280326000860_carteira_por_ano_letivo.sql', import.meta.url), 'utf8');

test('a carteira tem uma linha por aluno e ano lectivo e não perde dívidas antigas', () => {
  assert.match(sql, /PARTITION BY m\.escola_id, m\.aluno_id, m\.ano_letivo/);
  assert.match(sql, /matricula\.activa OR COALESCE\(carteira\.valor_em_atraso, 0\) > 0/);
});

test('a carteira mantém a regra de acesso e continua fechada a anónimos', () => {
  assert.match(sql, /public\.pode_consultar_financeiro\(eu\.escola_id\)/);
  assert.match(sql, /REVOKE ALL ON public\.vw_financeiro_carteira_alunos FROM PUBLIC, anon/);
  assert.match(sql, /REVOKE ALL ON internal\.mv_financeiro_carteira_alunos FROM PUBLIC, anon, authenticated/);
});
