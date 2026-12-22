// Contrato estático: garante que a migração de hardening e a rota de conciliação
// mantêm as garantias de autorização. NÃO substitui testes negativos contra a base de dados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');

const migrationsDir = resolve(root, 'supabase/migrations');
const migrationFile = readdirSync(migrationsDir).find((f) => f.endsWith('harden_confirmar_conciliacao_authz.sql'));
const migration = readFileSync(resolve(migrationsDir, migrationFile), 'utf8');
const route = readFileSync(resolve(root, 'apps/web/src/app/api/financeiro/conciliacao/confirmar/route.ts'), 'utf8');

test('RPC deriva o actor de auth.uid() e não confia em p_user_id', () => {
  assert.match(migration, /v_actor_id uuid := public\.safe_auth_uid\(\)/);
  assert.doesNotMatch(migration, /COALESCE\(p_user_id/);
});

test('RPC exige sessão autenticada antes de qualquer leitura ou escrita', () => {
  const authIdx = migration.indexOf('IF v_actor_id IS NULL');
  const firstSelect = migration.indexOf('SELECT * INTO v_transacao_importada');
  assert.ok(authIdx > 0, 'verificação de sessão em falta');
  assert.ok(authIdx < firstSelect, 'verificação deve preceder o SELECT');
});

test('RPC verifica papel na escola p_escola_id antes de escrever', () => {
  const roleIdx = migration.indexOf('public.user_has_role_in_school(');
  const firstInsert = migration.indexOf('INSERT INTO public.financeiro_lancamentos');
  assert.ok(roleIdx > 0, 'verificação de papel em falta');
  assert.ok(roleIdx < firstInsert, 'verificação de papel deve preceder escritas');
});

test('RPC mantém SECURITY DEFINER com search_path fixado', () => {
  assert.match(migration, /SECURITY DEFINER\s+SET search_path TO 'public'/);
});

test('permissões: anon e PUBLIC sem EXECUTE; authenticated com EXECUTE', () => {
  assert.match(migration, /REVOKE EXECUTE ON FUNCTION public\.confirmar_conciliacao_transacao\(uuid, uuid, uuid, uuid, uuid\) FROM PUBLIC, anon/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.confirmar_conciliacao_transacao\(uuid, uuid, uuid, uuid, uuid\) TO authenticated/);
});

test('rota não envia p_user_id ao cliente RPC', () => {
  assert.doesNotMatch(route, /p_user_id/);
});

test('rota não trata data.ok=false como sucesso', () => {
  assert.match(route, /if \(result\.ok !== true\)/);
  assert.doesNotMatch(route, /message: 'Transação conciliada com sucesso!' \}\);\n\s*\}\s*\n\s*catch/);
});

const fluxoMigFile = readdirSync(migrationsDir).find((f) => f.endsWith('fluxo_mensal_debitos_nao_sao_saidas.sql'));
const fluxoMig = readFileSync(resolve(migrationsDir, fluxoMigFile), 'utf8');
const relatorioRoute = readFileSync(resolve(root, 'apps/web/src/app/api/financeiro/relatorios/escolar/full/route.ts'), 'utf8');

test('fluxo mensal: débitos do ledger não contam como saídas nem reduzem o saldo', () => {
  assert.match(fluxoMig, /0::numeric\(14,2\) AS saidas_total/);
  assert.doesNotMatch(fluxoMig, /WHEN fl\.tipo = 'debito' THEN -fl\.valor/);
  assert.doesNotMatch(fluxoMig, /FILTER \(WHERE fl\.tipo = 'debito'\)/);
});

test('relatório escolar: filtro inexistente tipo=saida removido e despesas marcadas indisponíveis', () => {
  assert.doesNotMatch(relatorioRoute, /eq\("tipo", "saida"\)/);
  assert.match(relatorioRoute, /despesasDisponivel/);
});
