import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) => readFileSync(new URL('../../src/' + path, import.meta.url), 'utf8');
const fluxos = read('app/escola/[id]/(portal)/admin/configuracoes/fluxos/AcademicFlowSettingsWorkspace.tsx');
const fecho = read('components/academico/AcademicClosingWorkspace.tsx');
const direccao = read('app/escola/[id]/direccao/page.tsx');
const verificacao = read('app/api/secretaria/fechamento-academico/sanidade/route.ts');

// Fatia A — confirmações com impacto no funil único de cada workspace:
// botão, submit e Enter passam pelo mesmo handler confirmado.
test('fluxos: abrir, agendar, cancelar e guardar confirmam impacto antes do pedido', () => {
  assert.match(fluxos, /useConfirm/);
  const confirmAt = fluxos.indexOf('await confirm(');
  const fetchAt = fluxos.indexOf('fetch("/api/secretaria/admissoes/config"');
  assert.ok(confirmAt > 0 && fetchAt > confirmAt, 'confirmação antes do PATCH');
  for (const label of ['Abrir matrículas', 'Agendar mudança', 'Cancelar agendamento', 'Guardar regras']) {
    assert.ok(fluxos.includes(label), label);
  }
  // Cancelar a confirmação não envia nada.
  assert.match(fluxos, /if \(!accepted\) return;/);
});

test('fecho: iniciar confirma âmbito e irreversibilidade antes do pedido', () => {
  assert.match(fecho, /useConfirm/);
  const confirmAt = fecho.indexOf('await confirm(');
  const fetchAt = fecho.indexOf('fetch("/api/secretaria/fechamento-academico"');
  assert.ok(confirmAt > 0 && fetchAt > confirmAt, 'confirmação antes do POST');
  assert.match(fecho, /reabertura/);
});

// Fatia A — linguagem operacional, sem códigos nem erros crus.
test('linguagem: sem sanidade, fechamento, severidade ou turma crus visíveis', () => {
  assert.doesNotMatch(fecho, /Valide a sanidade|Falha ao validar sanidade|Fechamento Acadêmico|Pendências Críticas|Exceção permitida/);
  assert.doesNotMatch(fecho, /\{p\.turma_id|\{p\.severidade\}/);
  assert.match(fecho, /turma_nome/);
  assert.match(fecho, /Bloqueia o fecho/);
  assert.doesNotMatch(fluxos, /data\.error|missing\.join/);
  assert.doesNotMatch(fecho, /json\?\.error|json\.error/);
});

test('estados: sem permissão não é pendência nem falha genérica', () => {
  assert.match(fluxos, /não é uma pendência da escola/);
  assert.match(fecho, /403/);
  assert.match(direccao, /fluxosIndisponivel/);
  assert.match(direccao, /Não é uma pendência da escola nem falta de permissão/);
  assert.doesNotMatch(direccao, /query\.area==="fluxos"&&!flowsAllowed\)notFound/);
});

test('alvos de 44px nas superfícies da #743', () => {
  assert.doesNotMatch(fluxos, /min-h-10/);
  assert.doesNotMatch(fecho, /min-h-10|text-\[10px\]/);
  assert.match(fecho, /aria-live/);
  assert.match(fluxos, /aria-live/);
});

// Fatia B — pendências resolvem no contexto, sem relatório noutra tela.
test('fecho: cada pendência liga à resolução existente na mesma escola', () => {
  assert.doesNotMatch(fecho, /relatório completo|Prontidão do fecho|Ver pendências do fecho/);
  for (const route of ['/operacoes/notas', '/operacoes/academico/frequencia', '/operacoes/configuracoes/excecoes', '/operacoes/configuracoes/calendario']) {
    assert.ok(fecho.includes(route), route);
  }
  // Sem resolvedor nesta tela: honesto, sem link fingido.
  assert.match(fecho, /secretaria/);
  assert.match(fecho, /Verificar novamente/);
});

test('verificação devolve nome legível da turma, nunca só o identificador', () => {
  assert.match(verificacao, /turma_nome/);
  assert.match(verificacao, /\.from\("turmas"\)\.select\("id,nome"\)\.eq\("escola_id", escolaId\)/);
});
