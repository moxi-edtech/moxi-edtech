import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
const painel = src("lib/financeiro/painel.ts");
const dashboard = src("components/financeiro/FinanceiroDashboard.tsx");
const page = src("app/escola/[id]/(portal)/financeiro/page.tsx");

test("o painel financeiro segue a ordem dos outros portais", () => {
  const ordem = ["<EstadoVitalBanner", 'titulo="Hoje"', 'titulo="Visão geral do financeiro"', "<BuscaBalcaoRapido", 'titulo="Ações rápidas"', 'titulo="Gestão"'].map((parte) => dashboard.indexOf(parte));
  assert.ok(ordem.every((posicao) => posicao > 0));
  assert.deepEqual(ordem, [...ordem].sort((a, b) => a - b));
});

test("todas as leituras do painel e do extracto ficam na escola resolvida", () => {
  for (const codigo of [painel, src("components/financeiro/ExtratoAlunoFinanceiro.tsx")]) {
    const consultas = codigo.split(/\.from\("/).slice(1);
    assert.ok(consultas.length > 3);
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
