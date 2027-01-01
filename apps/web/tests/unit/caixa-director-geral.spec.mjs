import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

// Executa as regras reais do módulo, que só pode ser importado no servidor.
const fonte = readFileSync(new URL('../../src/lib/secretaria/expediente.ts', import.meta.url), 'utf8');
const constantes = fonte.match(/^(?:export )?const [A-Z_]+_ROLES = .*$/gm).join('\n');
const funcao = fonte.slice(fonte.indexOf('export function canReadCashMovements'), fonte.indexOf('type ActivityFilter'));
const acesso = fonte.match(/canSupervise: roles\.some[\s\S]*?(?= \};)/)[0];
const js = ts.transpileModule(`${constantes}\n${funcao}\nconst acesso = (roles: string[]) => ({ ${acesso} });`.replaceAll('export ', ''), {}).outputText;
const ve = new Function(`${js}; return (roles, status) => canReadCashMovements(acesso(roles), status);`)();

test('o Director-Geral vê sempre o valor do caixa', () => {
  for (const papeis of [['admin_financeiro'], ['diretor'], ['secretaria', 'admin_financeiro']])
    for (const estado of [undefined, 'rejected', 'declared', 'approved']) assert.equal(ve(papeis, estado), true, `${papeis} ${estado}`);
});

test('quem conta o dinheiro só vê o valor depois de declarar', () => {
  for (const papel of ['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_escola', 'admin']) {
    assert.equal(ve([papel], undefined), false, papel);
    assert.equal(ve([papel], 'rejected'), false, papel);
    assert.equal(ve([papel], 'declared'), true, papel);
  }
});
