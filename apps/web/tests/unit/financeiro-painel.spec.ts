import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { aFazerAgora } from "../../src/lib/financeiro/a-fazer-agora";
import { destinoFinanceiroAntigo, ECRAS_FINANCEIROS, ecraDoLink } from "../../src/lib/financeiro/ecras-modais";

const src = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
const painel = src("lib/financeiro/painel.ts");
const dashboard = src("components/financeiro/FinanceiroDashboard.tsx");
const page = src("app/escola/[id]/(portal)/financeiro/page.tsx");

test("o painel financeiro mostra primeiro o trabalho e depois os números", () => {
  const ordem = ["<EstadoVitalBanner", "<AFazerAgora", "<BuscaBalcaoRapido", 'titulo="Maiores atrasos"', 'titulo="Resumo"', 'titulo="Ações rápidas"'].map((parte) => dashboard.indexOf(parte));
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

test("dinheiro em atraso é vermelho", () => {
  assert.match(dashboard, /label="Em atraso"[^\n]*critical=/);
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
  for (const href of [`${base}/pagamentos/export?format=csv`, `${base}/historico`, "/escola/escola-x/secretaria/alunos", "/api/financeiro/pagamentos", "?q=1", "#topo", "https://exemplo.test/financeiro", "//exemplo.test/financeiro"])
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

test("o aviso de pagamento por compensar abre o pedido em modal, também no endereço antigo", () => {
  const destino = { tipo: "ecra", ecra: "recebimentos", foco: "abc" };
  for (const href of ["/financeiro/candidaturas?candidatura=abc", "/financeiro/candidaturas/abc", "/escola/x/financeiro/recebimentos?tipo=matricula&candidatura=abc"])
    assert.deepEqual(ecraDoLink(href), destino, href);
  assert.deepEqual(ecraDoLink("/financeiro/candidaturas"), { tipo: "ecra", ecra: "recebimentos", foco: "matriculas" });
  const avisos = src("components/financeiro/FinanceiroAlerts.tsx");
  assert.match(avisos, /href=\{buildPortalHref\(escola, notif\.link_acao\)\}/);
  assert.doesNotMatch(avisos, /router\.refresh/);
  for (const ficheiro of ["app/api/secretaria/admissoes/approve/route.ts", "app/api/migracao/alunos/importar/route.ts", "features/turmas/actions.ts"])
    assert.doesNotMatch(src(ficheiro), /link_acao: ["`]\/financeiro/, ficheiro);
});

test("endereços antigos seguem para o portal da escola com os filtros", () => {
  const ir = (caminho: string[], filtros = "") => destinoFinanceiroAntigo("escola-x", caminho, new URLSearchParams(filtros));
  assert.equal(ir([]), "/escola/escola-x/financeiro");
  assert.equal(ir(["dashboard"]), "/escola/escola-x/financeiro/dashboard");
  assert.equal(ir(["candidaturas"], "candidatura=1&_rsc=abc"), "/escola/escola-x/financeiro/candidaturas?candidatura=1");
  assert.equal(ir(["radar"], "ano_letivo_id=2"), "/escola/escola-x/financeiro/cobrancas?ano_letivo_id=2");
  assert.equal(ir(["relatorios", "propinas"]), "/escola/escola-x/financeiro/relatorios/mensal-escolar");
  assert.equal(ir(["..", "//fora.test"]), "/escola/escola-x/financeiro/../%2F%2Ffora.test");
});

test("as listas do Financeiro só mostram o esqueleto na primeira leitura", () => {
  const base = "app/escola/[id]/(portal)/financeiro/";
  for (const ficheiro of [base + "cobrancas/CarteiraCobrancasClient.tsx", base + "turmas-alunos/page.tsx", base + "relatorios/reconciliacao-mensalidades/page.tsx", "components/financeiro/PagamentosListClient.tsx", "app/secretaria/(portal-secretaria)/rematricula/reconciliacao/page.tsx"]) {
    const codigo = src(ficheiro);
    assert.match(codigo, /loading && !carregado/, ficheiro);
    assert.match(codigo, /aria-busy=\{loading\} className=\{`[^`]*\$\{A_ACTUALIZAR\}/, ficheiro);
  }
  const fila = src("components/financeiro/FilaValidacaoPagamentos.tsx");
  assert.doesNotMatch(fila.slice(fila.indexOf("const handleReject"), fila.indexOf("const allCount")), /loadPagamentos\(\)/);
});

test("a fazer agora: uma lista ordenada, com um destino por tarefa", () => {
  const { tarefas, completo } = aFazerAgora({
    hoje: "2026-10-15", porValidar: 3, porConciliar: 1, divida: { total: 1000, alunos: 2 },
    caixa: { porCorrigir: ["2026-10-10", "2026-10-12"], porAprovar: ["2026-10-13"], porFechar: ["2026-10-14", "2026-10-15"] },
  });
  assert.equal(completo, true);
  assert.deepEqual(tarefas.map((item) => item.chave), ["corrigir-caixa", "fechar-anterior", "validar", "conciliar", "aprovar-fechos", "fechar-hoje", "cobrar"]);
  assert.equal(tarefas[0]!.titulo, "2 caixas por corrigir, desde 10/10");
  assert.equal(tarefas[1]!.foco, "2026-10-14");
  assert.equal(tarefas[3]!.titulo, "1 movimento do banco por conciliar");
  assert.equal(tarefas[4]!.foco, "pendencias");
  for (const item of tarefas) assert.ok((ECRAS_FINANCEIROS as readonly string[]).includes(item.ecra));
});

test("a fazer agora: dias anteriores por fechar contam todos e começam pelo mais antigo", () => {
  const { tarefas } = aFazerAgora({ hoje: "2026-10-15", porValidar: 0, porConciliar: 0, divida: { total: 0, alunos: 0 }, caixa: { porCorrigir: [], porAprovar: [], porFechar: ["2026-10-12", "2026-10-14"] } });
  assert.deepEqual(tarefas.map((item) => [item.titulo, item.foco]), [["2 caixas por fechar, desde 12/10", "2026-10-12"]]);
  // Os dias com fecho saem antes de procurar recebimentos, para não esconderem outros.
  assert.match(painel, /!comFecho\.has\(item\)[\s\S]*?semFecho\.map/);
});

test("a fazer agora: leitura em falta nunca passa por tudo em dia", () => {
  const limpo = { hoje: "2026-10-15", porValidar: 0, porConciliar: 0, divida: { total: 0, alunos: 0 }, caixa: { porCorrigir: [], porAprovar: [], porFechar: [] } };
  assert.deepEqual(aFazerAgora(limpo), { tarefas: [], completo: true });
  for (const campo of ["porValidar", "porConciliar", "divida", "caixa"]) assert.equal(aFazerAgora({ ...limpo, [campo]: null }).completo, false, campo);
  assert.match(src("components/financeiro/AFazerAgora.tsx"), /!completo[\s\S]*?Não foi possível verificar tudo/);
});

test("só se pede o fecho a quem o pode fazer e a aprovação a quem não o declarou", () => {
  assert.match(painel, /const semFecho = podeDeclarar/);
  assert.match(painel, /\(item\.declared_by \?\? item\.operador_id\) !== access\.userId/);
});

test("o balcão aberto nas pendências guarda o que está a ser preenchido", () => {
  const pagina = src("app/secretaria/(portal-secretaria)/rematricula/reconciliacao/page.tsx");
  assert.match(pagina, /escolaResolvida && userScope \? \(\s*<BalcaoWorkspace open userScope=\{userScope\}/);
});

test("da turma cobra-se sem voltar a procurar os alunos", () => {
  const turmas = src("app/escola/[id]/(portal)/financeiro/turmas-alunos/page.tsx");
  assert.match(turmas, /modais\.abrir\("cobrancas", turmaId\)/);
  assert.match(turmas, /stats\.atrasadas > 0 && \([\s\S]*?cobrarTurma\(turma\.id\)/);
  const carteira = src("app/escola/[id]/(portal)/financeiro/cobrancas/CarteiraCobrancasClient.tsx");
  assert.match(carteira, /if \(semAvisos\) return;\s*setSeleccao/);
});
