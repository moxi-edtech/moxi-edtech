import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ECRAS_FINANCEIROS, ecraDoLink } from "../../src/lib/financeiro/ecras-modais";

const src = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
const painel = src("lib/financeiro/painel.ts");
const dashboard = src("components/financeiro/FinanceiroDashboard.tsx");
const page = src("app/escola/[id]/(portal)/financeiro/page.tsx");

test("o painel financeiro segue a ordem dos outros portais", () => {
  const ordem = ["<EstadoVitalBanner", 'titulo="Hoje"', 'titulo="Visão geral do financeiro"', "<BuscaBalcaoRapido", 'titulo="Ações rápidas"'].map((parte) => dashboard.indexOf(parte));
  assert.ok(ordem.every((posicao) => posicao > 0));
  assert.deepEqual(ordem, [...ordem].sort((a, b) => a - b));
});

test("todas as leituras do painel e do extracto ficam na escola resolvida", () => {
  for (const codigo of [painel, src("lib/financeiro/extrato-propinas.ts")]) {
    const consultas = codigo.split(/\.from\("/).slice(1);
    assert.ok(consultas.length >= 3);
    for (const consulta of consultas) {
      const limite = consulta.slice(0, 500);
      assert.match(limite, consulta.startsWith("escolas") ? /\.eq\("id", escolaId\)/ : /\.eq\("escola_id", escolaId\)/);
    }
    assert.doesNotMatch(codigo, /service_role|supabaseAdmin|\.insert\(|\.update\(|\.delete\(/);
  }
  assert.match(page, /resolveEscolaIdForUser\(supabase, user\.id, escolaParam\)/);
  assert.doesNotMatch(page, /fetch\(/);
});

test("indisponível nunca é apresentado como zero e a contagem do caixa continua cega", () => {
  assert.match(painel, /canReadCashMovements\(access, fecho\?\.status\)/);
  assert.match(painel, /total: podeVerTotal \? centimos \/ 100 : null/);
  assert.match(dashboard, /caixaDia\.total === null[\s\S]*?Por declarar/);
  assert.doesNotMatch(dashboard, /\?\? 0\)\} icon|value=\{[^}]*\|\| 0/);
});

test("dinheiro em atraso é vermelho; tarefas pendentes continuam âmbar", () => {
  assert.match(dashboard, /label="Em atraso"[^\n]*critical=/);
  assert.match(dashboard, /label="Alunos em atraso"[^\n]*critical=/);
  assert.match(dashboard, /label="Por validar"[^\n]*needsAttention=/);
  assert.match(src("components/shared/OperationalMetricCard.tsx"), /critical && !unavailable \? "critical"/);
});

test("o painel abre tudo em modal e fora dele os ecrãs continuam a navegar", () => {
  assert.doesNotMatch(dashboard, /href=|<Link/);
  const modais = src("components/financeiro/FinanceiroModais.tsx");
  for (const ecra of ECRAS_FINANCEIROS) assert.ok(modais.includes(`actual === "${ecra}"`), ecra);
  for (const [, ecra] of dashboard.matchAll(/abre\("([^"]+)"\)/g)) assert.ok((ECRAS_FINANCEIROS as readonly string[]).includes(ecra!), ecra);
  assert.match(modais, /Sair sem guardar/);
  assert.match(page, /<FinanceiroModais/);
  assert.match(src("app/escola/[id]/(portal)/financeiro/cobrancas/CarteiraCobrancasClient.tsx"), /if \(modais\) \{ modais\.abrir\("turmas-alunos"\); return; \}/);
});

test("os links do Financeiro resolvem para o ecrã certo e os restantes navegam", () => {
  const base = "/escola/escola-x/financeiro";
  assert.deepEqual(ecraDoLink(`${base}/cobrancas?ano_letivo_id=1`), { tipo: "ecra", ecra: "cobrancas" });
  assert.deepEqual(ecraDoLink("/escola/escola-x/operacoes/financeiro/turmas-alunos"), { tipo: "ecra", ecra: "turmas-alunos" });
  assert.deepEqual(ecraDoLink(`${base}/recebimentos?vista=historico&days=1`), { tipo: "ecra", ecra: "historico" });
  assert.deepEqual(ecraDoLink(`${base}/pagamentos`), { tipo: "ecra", ecra: "historico" });
  assert.deepEqual(ecraDoLink(`${base}?aluno=abc`), { tipo: "aluno", id: "abc" });
  assert.deepEqual(ecraDoLink(base), { tipo: "painel" });
  for (const href of [`${base}/pagamentos/export?format=csv`, `${base}/recebimentos?candidatura=1`, `${base}/historico`, "/escola/escola-x/secretaria/alunos", "/api/financeiro/pagamentos", "?q=1", "#topo", "https://exemplo.test/financeiro", "//exemplo.test/financeiro"])
    assert.equal(ecraDoLink(href), null, href);
});

test("cada destino do painel tem um só cartão", () => {
  const destinos = [...dashboard.matchAll(/abre\("([^"]+)"\)/g)].map((item) => item[1]!);
  assert.deepEqual(destinos, [...new Set(destinos)]);
});

test("as listas do painel têm acções e reutilizam o caminho de Cobranças", () => {
  assert.match(dashboard, /cobranca\.receber\(aluno\)/);
  assert.match(dashboard, /cobranca\.avisar\(aluno\)/);
  assert.match(dashboard, /propinaComRecibo\s*\? <AbrirReciboButton[\s\S]*?>Extracto<\/Button>/);
  const carteira = src("app/escola/[id]/(portal)/financeiro/cobrancas/CarteiraCobrancasClient.tsx");
  assert.match(carteira, /useCobrancaAluno\(/);
  assert.doesNotMatch(carteira, /whatsapp\/bulk|ModalPagamentoRapido/);
  assert.match(painel, /from\("mensalidades"\)[\s\S]*?\.eq\("status", "pago"\)/);
});

test("o recibo do extracto usa o mesmo caminho do painel", () => {
  const extracto = src("components/financeiro/ExtratoPropinasTabela.tsx");
  assert.match(extracto, /item\.pagamentoId && \([\s\S]*?<AbrirReciboButton/);
  assert.doesNotMatch(extracto, /ReciboPrintButton|recibos\/emitir/);
});
