/**
 * Fluxos completos de pagamento nos balcões, com os componentes reais e um
 * servidor sintético com estado. Nenhum pedido sai do browser.
 *
 *   vite --config apps/web/visual-harness/vite.config.mjs --port 6006
 *   node apps/web/scripts/visual/balcao-pagamentos.mjs
 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const mod = process.env.PLAYWRIGHT_MODULE || "playwright";
const { chromium } = await import(mod.startsWith("/") ? pathToFileURL(mod).href : mod);
const base = process.env.STORYBOOK_BASE_URL || "http://127.0.0.1:6006";
const dir = process.env.EVIDENCE_DIR || "apps/web/visual-evidence/balcao-pagamentos";
await mkdir(dir, { recursive: true });

const escola = "00000000-0000-4000-8000-000000000402";
const aluno = "00000000-0000-4000-8000-000000000401";
const ano = "00000000-0000-4000-8000-000000000404";
const matricula = "00000000-0000-4000-8000-000000000021";
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const viewports = { desktop: { width: 1366, height: 768 }, mobile: { width: 390, height: 844 } };
const browser = await chromium.launch();

function servidor(opcoes = {}) {
  const meses = [[9, 2026, "2026-10-05"], [10, 2026, "2026-11-05"], [11, 2026, "2026-12-05"], [6, 2099, "2099-06-10"], [7, 2099, "2099-07-10"]];
  const estado = {
    mensalidades: meses.map(([mes, a, vencimento], i) => ({ id: uuid(100 + i), mes, ano: a, valor: 10000, pago: 0, vencimento, recibo_id: null })),
    pagamentos: [], porChave: new Map(), posts: [], pedidos: [], falharSaldo: false, saidasEnviadas: [],
    fichas: [], folhas: [], recibos: [], pagosSalario: new Map(),
    funcionarios: [
      { id: uuid(911), userId: uuid(912), nome: "Ana Professora", funcao: null, papel: "professor", entrada: "2024-09-01", saida: null, versao: 2, salario: { tipo: "hora", valor: 2500, desde: "2026-09-01" }, historico: [{ tipo: "hora", valor: 2500, desde: "2026-09-01" }, { tipo: "hora", valor: 2000, desde: "2024-09-01" }] },
      { id: null, userId: uuid(913), nome: "Carlos Secretário", funcao: null, papel: "secretaria", entrada: null, saida: null, versao: 0, salario: null, historico: [] },
    ],
    saidas: [{ id: uuid(901), dia: new Date().toISOString().slice(0, 10), valor: 75000, motivo: "Conta da luz", metodo: "transfer", temRecibo: false, por: "Tesouraria", anulada: null }], ...opcoes,
  };
  const vencidas = () => estado.mensalidades.filter((m) => m.ano < 2099 && m.pago < m.valor);
  const financeiro = () => ({
    total_em_atraso: vencidas().reduce((t, m) => t + m.valor - m.pago, 0),
    total_pago: estado.pagamentos.filter((p) => p.status === "settled").reduce((t, p) => t + p.valor, 0),
    mensalidades: estado.mensalidades.map((m) => ({ ...m, status: m.pago >= m.valor ? "pago" : m.pago > 0 ? "pago_parcial" : "pendente" })),
  });
  const processar = (body, chave) => {
    const impressao = JSON.stringify(body);
    const anterior = estado.porChave.get(chave);
    if (anterior) return anterior.impressao === impressao
      ? { status: 200, json: { ...anterior.json, idempotent: true } }
      : { status: 409, json: { ok: false, code: "IDEMPOTENCY_KEY_CONFLICT", error: "Chave usada com outro checkout." } };
    if (estado.recusar) return { status: 403, json: { ok: false, error: "Sem permissão para registar pagamentos." } };
    const status = body.metodo_pagamento === "tpa" && estado.tpaPendente ? "pending" : "settled";
    const valor = body.itens.reduce((t, i) => t + i.preco, 0);
    if (status === "settled") for (const item of body.itens) {
      const m = estado.mensalidades.find((x) => x.id === item.id);
      if (m) { assert.ok(item.preco <= m.valor - m.pago, "nunca cobrar acima do saldo"); m.pago += item.preco; }
    }
    const id = uuid(900 + estado.pagamentos.length);
    const ultimo = estado.mensalidades.find((m) => m.id === body.itens.at(-1).id);
    const comRecibo = status === "settled" && (!ultimo || ultimo.pago >= ultimo.valor);
    if (comRecibo && ultimo) ultimo.recibo_id = id;
    estado.pagamentos.push({ id, valor, status, comRecibo });
    const json = { ok: true, data: { id, status }, pagamentos: [{ id, status }],
      recibo: comRecibo ? { ok: true, doc_id: id, print_url: `/secretaria/documentos/${id}/recibo/print` } : { ok: false, error: "Recibo não aplicável" } };
    estado.porChave.set(chave, { impressao, json });
    return { status: 200, json };
  };
  estado.responder = async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    estado.pedidos.push(`${req.method()} ${p}`);
    const json = (body, status = 200) => route.fulfill({ status, json: body, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } });
    if (req.method() === "OPTIONS") return json({});
    if (p.startsWith("/api/financeiro/conciliacao/")) return conciliacao(estado, req, url, json);
    if (p.includes("/rpc/get_aluno_dossier")) {
      if (estado.falharSaldo) return json({ message: "indisponível" }, 500);
      return json({ aluno: { id: aluno, nome: "Aluno Sintético" }, perfil: { nome_completo: "Aluno Sintético", numero_processo: "2026/0001" },
        matricula_ativa: { id: matricula, turma_id: uuid(11), turma_codigo: "7.ª A", classe: "7.ª Classe" }, historico: [], financeiro: financeiro() });
    }
    if (p === "/rest/v1/anos_letivos") return json({ id: uuid(26), ano: 2026, data_inicio: "2026-09-01", data_fim: "2027-07-31" });
    if (p === "/rest/v1/financeiro_inicio_cobranca") return json(opcoes.semInicio ? [{ inicio: "infinity" }] : [{ inicio: "2026-11-01" }]);
    if (p === "/rest/v1/matriculas") return json({ id: matricula, ano_letivo: 2025, status: "ativo", turma_id: uuid(11) });
    if (p === "/rest/v1/mensalidades") return json(estado.mensalidades.map((m) => ({ id: m.id, matricula_id: matricula, turma_id: uuid(11), ano_letivo: 2026 })));
    if (p === "/rest/v1/turmas") return json([{ id: uuid(11), nome: "7.ª A", turma_codigo: "7.ª A" }]);
    if (p === "/rest/v1/servicos_escola") return json([
      { id: uuid(201), codigo: "SERV_UNIFORME", nome: "Uniforme", descricao: null, valor_base: 4500 },
      { id: uuid(202), codigo: "SERV_TRANSPORTE", nome: "Transporte", descricao: null, valor_base: 3000 },
      ...(estado.pesquisaComAtendido ? [
        { id: uuid(203), codigo: "SERV_COPIA", nome: "Cópia de documentos", descricao: null, valor_base: 2000 },
        { id: uuid(204), codigo: "DOC_DECLARACAO_FREQ", nome: "Declaração de frequência", descricao: null, valor_base: 1500 },
      ] : []),
    ]);
    if (p.startsWith("/rest/v1/")) return json([]);
    if (p === "/api/secretaria/pagamentos/processar") {
      const chave = req.headers()["idempotency-key"];
      assert.ok(chave, "todo o checkout leva Idempotency-Key");
      const body = req.postDataJSON();
      estado.posts.push({ chave, body });
      const r = processar(body, chave);
      await new Promise((ok) => setTimeout(ok, 120));
      if (estado.perderResposta) { estado.perderResposta = false; return route.abort("connectionreset"); }
      return json(r.json, r.status);
    }
    if (p.endsWith("/reverter")) {
      const m = estado.mensalidades.find((x) => p.includes(x.id));
      estado.reversoes = [...(estado.reversoes ?? []), req.postDataJSON().motivo];
      m.pago = 0;
      return json({ ok: true });
    }
    if (p.endsWith("/recibos") && !p.endsWith("/funcionarios/recibos")) return json({ ok: true, nextOffset: null, nextPaymentOffset: null,
      recibos: estado.pagamentos.filter((x) => x.comRecibo).map((x, i) => ({ id: x.id, label: "Mensalidade", description: "Recibo sintético", amount: x.valor, number: i + 1, emittedAt: "2026-12-30T10:00:00Z" })),
      pagamentos: estado.pagamentos.filter((x) => x.status === "settled").map((x) => ({ id: x.id, registeredAt: "2026-12-30T10:00:00Z", amount: x.valor, kind: "mensalidade" })) });
    if (p.endsWith("/dossier")) {
      const academicOnly = url.searchParams.get("context") === "academic";
      const f = financeiro();
      const mensalidades = f.mensalidades.map((m) => ({ ...m, saldo: m.valor - m.pago, pago_em: m.pago ? "2026-12-30" : null, pagamento_reversivel_id: m.pago ? m.id : null, atrasada: m.ano < 2099 && m.pago < m.valor }));
      return json({ ok: true, academicOnly, canReadGrades: false, canReadAttendance: false, servicos: academicOnly ? [] : [
        { id: "s1", pagamento_id: uuid(301), protocolo: "PRT-1", nome: "Declaração", valor: 1500, status: "pendente", estado_label: "Pendente", mensagem_estado: "Aguarda pagamento.", proximo_passo: "Confirmar o pagamento.", data: "2026-12-01", acao: null, servico_codigo: null },
        { id: "s2", pagamento_id: uuid(302), protocolo: "PRT-2", nome: "Cartão", valor: 2000, status: "pago", estado_label: "Pago", mensagem_estado: "Concluído.", proximo_passo: "Nenhum.", data: "2026-10-01", acao: null, servico_codigo: null },
      ], aluno: { id: aluno, perfil: { nome: "Aluno Sintético", status: "ativo", numero_processo: "2026/0001", escola_id: escola }, historico: [], matricula_atual: null, pendencias: [],
        financeiro: academicOnly ? { total_em_atraso: 0, total_pago: 0, situacao: "em_dia", mensalidades: [], mensalidades_pendentes: [], mensalidades_atrasadas: [] }
          : { ...f, situacao: f.total_em_atraso > 0 ? "inadimplente" : "em_dia", mensalidades, mensalidades_pendentes: mensalidades.filter((m) => m.saldo > 0), mensalidades_atrasadas: mensalidades.filter((m) => m.atrasada) } } });
    }
    if (p.endsWith("/matricula-corrente")) {
      const nova = (estado.transferencias ?? 0) > 0;
      return json({ ok: true, estado: "ativa", canRectifyClass: true, anoLetivo: { id: ano, ano: 2026, label: "2026/2027" }, matricula: { id: matricula, status: "ativo", turmaId: uuid(nova ? 13 : 11), turmaNome: nova ? "8.ª A" : "7.ª A", classeNome: nova ? "8.ª Classe" : "7.ª Classe", ano: 2026, anoLetivoId: ano, origemId: null } });
    }
    if (p.endsWith("/academico/organizacao-turmas")) {
      const q = url.searchParams;
      if (q.get("ready")) return json({ ok: true, ready: true, course_ready: true });
      if (req.method() === "POST") {
        estado.transferencias = (estado.transferencias ?? 0) + 1;
        estado.correcao = req.postDataJSON();
        if (estado.perderResposta) { estado.perderResposta = false; return route.abort(); }
        return json({ ok: true, transferred: 1 });
      }
      if (q.has("history") || !q.has("kind")) return json({ ok: true, items: [] });
      const aplicada = (estado.transferencias ?? 0) > 0;
      const contexto = { ok: true, matricula_id: matricula, turma_atual_id: aplicada ? estado.correcao.target : uuid(11), ano_letivo_id: ano, ano_letivo: 2026 };
      const alvo = q.get("target");
      if (alvo) return json({ ...contexto, allow: alvo !== uuid(14), revision: "a".repeat(32), blockers: alvo === uuid(14) ? ["A nova classe não tem propina definida. O Financeiro tem de a definir em Preços."] : [], vagas_restantes: 5, mudanca_turno: false,
        ...(q.get("kind") === "correction" ? { summary: { notes_count: 4, disciplines: ["História", "Matemática"], reports_source: 2, reports_target: 1, fees_paid: 2, fees_open: 9, fees_review: 0, fee_old: 25000, fee_new: 31000 } } : {}) });
      const turma = (n, nome, classe, kind, curso_nome = "Ensino Geral") => ({ id: uuid(n), nome, turma_codigo: null, turno: "M", ano_letivo: 2026, curso_nome, classe_nome: `${classe}.ª Classe`, classe_num: classe, vagas: 5, kind });
      return json({ ...contexto, items: [
        turma(11, "7.ª A", 7, aplicada ? "correction" : "current"), turma(12, "7.ª B", 7, "individual"), turma(13, "8.ª A", 8, "correction"), turma(14, "9.ª A", 9, "correction"), turma(15, "7.ª C", 7, "course_denied", "Outro Curso"),
      ] });
    }
    if (p === "/api/financeiro/saidas" && req.method() === "POST") {
      estado.saidasEnviadas.push(req.postDataBuffer().toString("latin1"));
      if (estado.saidasEnviadas.length === 1) return json({ ok: false, error: "Não foi possível registar a saída. Tente novamente." }, 503);
      estado.saidas.unshift({ id: "00000000-0000-4000-8000-000000000903", dia: new Date().toISOString().slice(0, 10), valor: 5000, motivo: "Papel para a secretaria", metodo: "cash", temRecibo: true, por: "Tesouraria", anulada: null });
      return json({ ok: true });
    }
    if (/^\/api\/financeiro\/saidas\/[^/]+\/anular$/.test(p)) {
      const saida = estado.saidas.find((item) => item.id === p.split("/")[4]);
      saida.anulada = JSON.parse(req.postData()).motivo;
      return json({ ok: true });
    }
    if (p === "/api/financeiro/funcionarios/pagar") {
      if (req.method() === "POST") {
        const corpo = req.postDataJSON();
        estado.folhas.push(corpo);
        if (estado.folhas.length === 1) return json({ ok: false, error: "Não foi possível registar o pagamento. Tente novamente." }, 503);
        for (const linha of corpo.linhas) estado.pagosSalario.set(linha.id, { valor: Number(linha.valor), horas: linha.horas ? Number(linha.horas) : null, dia: corpo.dia });
        return json({ ok: true });
      }
      const linhas = [{ id: uuid(921), nome: "Ana Professora", funcao: null, papel: "professor", tipo: "hora", valor: 2500, horas: 42.5 }, { id: uuid(922), nome: "Bento Professor", funcao: null, papel: "professor", tipo: "hora", valor: 2000, horas: null }, { id: uuid(923), nome: "Carlos Secretário", funcao: null, papel: "secretaria", tipo: "mes", valor: 150000, horas: null, descontaInss: true, alimentacao: 1800, transporte: 1000 }]
        .map((linha) => ({ descontaInss: false, alimentacao: null, transporte: null, dias: 22, anterior: null, ...linha, pago: estado.pagosSalario.get(linha.id) ?? null }));
      return json({ ok: true, gere: true, total: linhas.length, linhas });
    }
    if (p === "/api/financeiro/funcionarios/recibos") {
      estado.recibos.push(url.searchParams.get("id"));
      if (estado.recibos.length === 1) return json({ ok: false, error: "Não foi possível preparar o recibo. Tente novamente." }, 503);
      return route.fulfill({ status: 200, contentType: "application/pdf", body: "%PDF-1.7 sintético" });
    }
    if (p === "/api/financeiro/funcionarios") {
      if (req.method() === "POST") {
        const ficha = req.postDataJSON();
        estado.fichas.push(ficha);
        if (estado.fichas.length === 1) return json({ ok: false, error: "Não foi possível guardar. Tente novamente." }, 503);
        const salario = ficha.salario && { ...ficha.salario, valor: Number(ficha.salario.valor), desde: `${ficha.salario.desde}-01` };
        const antes = estado.funcionarios.find((item) => item.id === ficha.id || (ficha.userId && item.userId === ficha.userId));
        const nova = { papel: null, historico: [], ...antes, ...ficha, nome: ficha.nome || antes.nome, funcao: ficha.funcao || null, versao: ficha.versao + 1, salario: salario ?? antes?.salario ?? null };
        nova.historico = salario ? [salario, ...nova.historico] : nova.historico;
        estado.funcionarios = [...estado.funcionarios.filter((item) => item !== antes), nova].sort((x, y) => x.nome.localeCompare(y.nome));
        return json({ ok: true });
      }
      const q = new URL(req.url()).searchParams;
      const linhas = estado.funcionarios.filter((item) => item.nome.toLowerCase().includes(q.get("q").toLowerCase()) && (q.get("filtro") === "por_definir" ? !item.salario : q.get("filtro") !== "sairam"));
      return json({ ok: true, gere: true, encontrados: linhas.length, pessoas: estado.funcionarios.length, porDefinir: estado.funcionarios.filter((item) => !item.salario).length,
        porHora: estado.funcionarios.filter((item) => item.salario?.tipo === "hora").length, porMes: estado.funcionarios.reduce((total, item) => total + (item.salario?.tipo === "mes" ? item.salario.valor : 0), 0), linhas });
    }
    if (p.endsWith("/admin/configuracoes/financeiro")) {
      estado.regras ??= { dia_vencimento_padrao: 10, multa_atraso_percent: 10, juros_diarios_percent: 0, bloquear_inadimplentes: false, aceita_pagamento_parcial: false, moeda: "AOA", desconto_familiar_2_filhos: 0, desconto_familiar_3_filhos: 0 };
      if (req.method() === "POST") estado.regras = req.postDataJSON();
      return json({ ok: true, data: estado.regras });
    }
    if (p.endsWith("/admin/financeiro/agregados-familiares")) return json({ ok: true, agregados: [] });
    if (p.endsWith("/admin/setup/commit")) return json({ ok: true });
    if (p === "/api/migracao/alunos/importar") { estado.importacao = JSON.parse(req.postData()); return json({ error: "Tente novamente." }, 503); }
    if (p === "/api/financeiro/inicio-cobranca") {
      const pedido = req.method() === "PUT" ? JSON.parse(req.postData()) : { mes: url.searchParams.get("mes"), dia: Number(url.searchParams.get("dia")) || null, ultimo: url.searchParams.get("ultimo") };
      const { mes, dia, ultimo } = pedido;
      if (req.method() === "PUT") {
        estado.inicioEnviado = (estado.inicioEnviado ?? 0) + 1;
        if (estado.inicioEnviado === 1) return json({ ok: false, error: "Não foi possível guardar. Tente novamente." }, 503);
        estado.inicio = mes ?? estado.inicio; estado.dia = dia ?? estado.dia; estado.ultimo = ultimo ?? estado.ultimo; estado.decisao = pedido;
      }
      return json({ ok: true, dias: estado.dia ? [estado.dia] : [5, 10], podeMudarDia: true, contaDia: dia ? { dia, mudam: 5736, mantidas: 2 } : null, ultimo: estado.ultimo ?? "2027-08", ultimos: ["2027-07", "2027-08"],
        contaUltimo: ultimo ? { mes: ultimo, deixam: ultimo === "2027-07" ? 126 : 0, deixamValor: ultimo === "2027-07" ? 1623132 : 0, voltam: ultimo === "2027-08" ? 126 : 0, mantidas: 0 } : null, inicio: estado.inicio ?? null, podeEsperar: true, meses: ["2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03"],
        conta: mes === "por-comecar" ? { mes, deixam: 9844, deixamValor: 98669622, voltam: 0, mantidas: 0 } : mes ? { mes, deixam: mes > "2026-09" ? 3173 : 0, deixamValor: mes > "2026-09" ? 31243074 : 0, voltam: 0, mantidas: mes > "2026-09" ? 1 : 0 } : null });
    }
    if (p === "/api/financeiro/saidas") {
      const saiu = estado.saidas.filter((item) => !item.anulada).reduce((total, item) => total + item.valor, 0);
      return json({ ok: true, saidas: estado.saidas, haMais: false, saiu, quantidade: estado.saidas.length, entrou: 1250000, podeRegistar: true });
    }
    if (p === "/api/financeiro/relatorios/propinas-mes") {
      const mes = url.searchParams.get("mes") ?? "2026-12";
      if (estado.falharPropinas) { estado.falharPropinas = false; return json({ ok: false, error: "Não foi possível carregar as propinas." }, 500); }
      const turmas = mes === "2026-12"
        ? [[11, "7.ª A", 30, 6, 450000, 270000, 180000], [12, "8.ª B", 25, 3, 300000, 200000, 100000], [13, "9.ª A", 10, 0, 150000, 150000, 0]]
        : [[11, "7.ª A", 30, 1, 450000, 435000, 15000]];
      const linhas = turmas.map(([id, nome, alunos, alunosEmAtraso, previsto, pago, emAtraso]) => ({ id: uuid(id), nome, classe: `${nome.slice(0, 3)} Classe`, alunos, alunosEmAtraso, previsto, pago, emAtraso }));
      const soma = (k) => linhas.reduce((t, x) => t + x[k], 0);
      return json({ ok: true, escola: "Escola Sintética", ano: { id: uuid(26), ano: 2026 }, meses: ["2026-11", "2026-12", "2027-01"], mes, turmas: linhas,
        total: { alunos: soma("alunos"), alunosEmAtraso: soma("alunosEmAtraso"), previsto: soma("previsto"), pago: soma("pago"), emAtraso: soma("emAtraso") } });
    }
    if (p === "/api/financeiro/pagamentos" && /^\d{4}-\d{2}$/.test(url.searchParams.get("days"))) return json({ ok: true, mes: url.searchParams.get("metodo") === "tpa" ? { total: 300000, quantidade: 20 } : { total: 1250000, quantidade: 68 }, items: [1, 2, 3].map((n) => (
      { id: uuid(980 + n), aluno_id: aluno, aluno_nome: `Aluno Sintético ${n}`, mensalidade_id: uuid(970), mes_referencia: 12, ano_referencia: 2026, status: "settled", valor_pago: 15000, metodo: n === 2 ? "tpa" : "cash", referencia: null, created_at: "2026-12-30T10:00:00Z" })) });
    if (p === "/api/financeiro/pagamentos" && url.searchParams.get("status") === "realizados") return opcoes.falharRegras ? json({ ok: false, error: "x" }, 503) : json({ ok: true, items: [], aceita_parcial: Boolean(opcoes.aceitaPartes) });
    if (p === "/api/financeiro/carteira") estado.turmaPedida = url.searchParams.get("turma_id");
    if (p === "/api/financeiro/carteira") return devedores(estado, url, json);
    if (p === "/api/financeiro/turmas") return json([{ id: uuid(11), nome: "7.ª A", turno: "M", cursoNome: "Ensino geral" }, { id: uuid(12), nome: "8.ª B", turno: "T", cursoNome: "Ensino geral" }]);
    if (p === "/api/financeiro/alunos") return json([
      { id: uuid(1000), nome: "Devedor 001", bi: "", turmaId: uuid(11), turmaNome: "7.ª A", statusFinanceiro: "atrasada", possuiMensalidades: true, valorEmDivida: 50000, diasAtraso: 40 },
      { id: uuid(1900), nome: "Aluno em Dia", bi: "", turmaId: uuid(12), turmaNome: "8.ª B", statusFinanceiro: "paga", possuiMensalidades: true, valorEmDivida: 0 },
    ]);
    if (p === "/api/financeiro/mensalidades") return json(estado.semPropinas ? [] : estado.propinasPorPagar ? estado.propinasPorPagar.map(([mes, valor]) => ({ id: uuid(950 + mes), mesReferencia: mes, anoReferencia: 2026, valor, dataVencimento: `2026-${mes}-10`, status: "atrasada" })) : [{ id: uuid(949), mesReferencia: 8, anoReferencia: 2026, valor: 0, dataVencimento: "2026-08-10", status: "isenta" }, { id: uuid(950), mesReferencia: 10, anoReferencia: 2026, valor: 25000, dataVencimento: "2026-10-10", status: "atrasada" }]);
    if (p === "/api/financeiro/radar/case-history") return json({ ok: true, events: estado.contactos ?? [] });
    if (p === "/api/financeiro/radar/actions") {
      const body = req.postDataJSON();
      estado.situacoes = { ...estado.situacoes, [body.aluno_id]: body.status_operacional ?? "em_contato" };
      estado.contactos = [{ id: uuid(960), event_type: body.action === "registrar_contato" ? "contato" : "status_change", payload: body, created_at: "2026-12-30T10:00:00Z" }, ...(estado.contactos ?? [])];
      return json({ ok: true, case: { status_operacional: estado.situacoes[body.aluno_id] } });
    }
    if (p.endsWith("/comunicacao/whatsapp/bulk")) {
      estado.avisos = req.postDataJSON();
      if (estado.falharAviso) { estado.falharAviso = false; return json({ ok: false, error: "WhatsApp da escola está desconectado." }, 409); }
      return json({ ok: true, data: { created: estado.avisos.filters.alunoIds.length - 1, skippedInvalidPhone: 1, requiresApproval: true } });
    }
    if (p.startsWith("/api/secretaria/admissoes/")) {
      estado.candidatos ??= [["Ana Teste", "submetida"], ["Beto Teste", "submetida"]].map(([nome_candidato, status], i) => ({ id: uuid(601 + i), escola_id: escola, nome_candidato, status, created_at: "2026-12-20T10:00:00Z", updated_at: "2026-12-20T10:00:00Z", dados_candidato: {}, pendencias_historico: [] }));
      estado.rascunhos ??= [{ id: uuid(701), nome_candidato: "Rascunho Um", status: "rascunho" }, { id: uuid(702), nome_candidato: "Rascunho Dois", status: "rascunho" }];
      estado.decisoes ??= [];
      const accao = p.split("/").at(-1);
      if (accao === "radar") return json({ ok: true, counts: {}, items: estado.candidatos, meta: {} });
      if (accao === "lead") return json({ ok: true, item: estado.candidatos.find((c) => c.id === url.searchParams.get("id")) });
      const novo = { archive: "arquivada", reject: "rejeitada", approve: "aprovada" }[accao];
      if (novo) {
        const body = req.postDataJSON();
        estado.decisoes.push({ accao, ...body });
        estado.candidatos.find((c) => c.id === body.candidatura_id).status = novo;
        return json({ ok: true, status: novo });
      }
      if (accao === "rascunhos") {
        if (req.method() === "DELETE") {
          const body = req.postDataJSON();
          estado.decisoes.push({ accao, ...body });
          estado.rascunhos = body.all ? [] : estado.rascunhos.filter((r) => r.id !== body.id);
        }
        return json({ ok: true, items: estado.rascunhos });
      }
    }
    if (p === "/api/secretaria/balcao/alunos/search") {
      if (estado.falharPesquisa) return json({ ok: false, error: "indisponível" }, 500);
      if (url.searchParams.get("query") === "ninguém") return json({ ok: true, alunos: [] });
      return json({ ok: true, alunos: [
        ...(estado.pesquisaComAtendido ? [{ id: aluno, nome: "Aluno Sintético", numero_processo: "2026/0001", turma: "7.ª A", total_em_atraso: 30000 }] : []),
        { id: uuid(499), nome: "Outro Aluno", label: "Outro Aluno", numero_processo: "2026/0002", turma: "8.ª B", total_em_atraso: estado.pesquisaComAtendido ? null : 0 }] });
    }
    if (p === `/api/financeiro/alunos/${aluno}/extrato`) {
      if (estado.falharExtrato) return json({ ok: false }, 500);
      return json({ ok: true, extrato: { alunoNome: "Aluno Sintético", propinas: estado.mensalidades.map((m) => ({ id: m.id, mes: m.mes, ano: m.ano, vencimento: m.vencimento, valor: m.valor, saldo: m.valor - m.pago,
        estado: m.pago >= m.valor ? "pago" : m.ano < 2099 ? "atraso" : "aberto", pagamentoId: m.pago >= m.valor ? m.id : null })) } });
    }
    if (estado.precos) {
      const anoActivo = uuid(26);
      const aZero = !estado.gratuidadeConfirmada;
      if (p === "/api/financeiro/missing-pricing") return json({ ok: true, items: aZero ? [{ curso_id: null, classe_id: uuid(71), curso_nome: null, classe_nome: "7.ª Classe", missing_type: "gratuidade_por_confirmar" }] : [] });
      if (p === "/api/financeiro/mensalidades/gerar") {
        const ano = ["2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07", "2027-08"];
        const turma = (n, nome, numero, curso, exame) => ({ id: uuid(600 + n), nome, classe: `${numero}.ª Classe`, numero, curso, isClasseExame: exame,
          months: ano.filter((mes) => estado.inicio !== "por-comecar" && mes >= (estado.inicio ?? "2026-09") && mes <= (estado.ultimo ?? "2027-08") && (exame || mes < "2027-08")) });
        const cursos = ["Ciências Económicas e Jurídicas", "Informática de Gestão"];
        const items = [turma(1, "12.ª A", 12, cursos[0], true), turma(2, "7.ª B", 7, null, false), turma(3, "7.ª A", 7, null, false), turma(4, "8.ª A", 8, null, false), turma(5, "9.ª A", 9, null, true), turma(6, "9.ª B", 9, null, true),
          turma(7, "10.ª A", 10, cursos[0], false), turma(8, "10.ª A Inf", 10, cursos[1], false), turma(9, "11.ª A", 11, cursos[0], false), turma(10, "12.ª Inf", 12, cursos[1], true)];
        return json({ ok: true, items, year: { data_inicio: "2026-09-01", data_fim: "2027-08-31", ativo: true }, inicio: estado.inicio ?? null, ultimo: estado.ultimo ?? null, next_page: null });
      }
      if (p === "/api/secretaria/school-sessions") return json({ ok: true, data: [{ id: anoActivo, nome: "2026/2027", ano_letivo: 2026, data_inicio: "2026-09-01", data_fim: "2027-08-31", status: "ativa" }] });
      if (p === `/api/escolas/${escola}/classes`) return json({ ok: true, data: [71, 72].map((n) => ({ id: uuid(n), nome: `${n - 64}.ª Classe`, curso_id: null, ano_letivo_id: null })), page: { nextCursor: null } });
      if (p === `/api/escolas/${escola}/cursos`) return json({ ok: true, data: [], page: { nextCursor: null } });
      if (p === "/api/financeiro/tabelas" && req.method() === "PATCH") {
        const corpo = req.postDataJSON();
        if (corpo.confirmar_propina_zero) { estado.confirmacao = corpo; estado.gratuidadeConfirmada = true; }
        else estado.propinaOitava = corpo.valor_mensalidade;
        return json({ ok: true });
      }
      if (p === "/api/financeiro/tabelas" && url.searchParams.has("collection_policy")) return json({ ok: true, escola_id: escola, session_id: anoActivo, ano_letivo: 2026, active: true, common_day: 10 });
      if (p === "/api/financeiro/tabelas") return json({ ok: true, next_page: null, items: [[71, 0], [72, estado.propinaOitava ?? 20000]].map(([n, valor]) => ({ id: uuid(n + 100), escola_id: escola, ano_letivo: 2026, curso_id: null, classe_id: uuid(n), valor_mensalidade: valor, propina_zero_confirmada: n === 71 && !aZero, valor_matricula: 5000, valor_confirmacao: null, dia_vencimento: 10, multa_atraso_percentual: 0, updated_at: "2026-12-01T00:00:00Z" })) });
    }
    if (p === "/api/academic-context") return json({ ok: true, context: { anoLetivoId: ano } });
    if (p === "/api/secretaria/balcao/rematriculas/status") return json({ ok: true, status: vencidas().length ? "DEBT_BLOCKED" : "TARGET_YEAR_NOT_CONFIGURED", service: null, debt: null, pedido: null, comprovante: null, ano_letivo: null });
    if (p === `/api/secretaria/alunos/${aluno}`) return json({ ok: true, item: { id: aluno, nome: "Aluno Sintético", numero_processo: "2026/0001" } });
    return json({ ok: false, error: "Não simulado" }, 404);
  };
  return estado;
}

/** 60 alunos em atraso, em páginas de 25, como a rota da carteira. */
function devedores(estado, url, json) {
  const f = Object.fromEntries(url.searchParams);
  if (f.q && estado.falharPesquisa) return json({ ok: false, error: "Não foi possível carregar a carteira financeira" }, 500);
  const todos = Array.from({ length: 60 }, (_, i) => ({
    escola_id: escola, matricula_id: uuid(2000 + i), aluno_id: uuid(1000 + i), numero_matricula: `2026/${1000 + i}`, nome_aluno: `Devedor ${String(i + 1).padStart(3, "0")}`, responsavel: `Encarregado ${i + 1}`, telefone: "923000000",
    turma_id: uuid(11), nome_turma: "7.ª A", nome_classe: "7.ª Classe", valor_previsto_total: 250000, valor_pago_total: 100000, valor_em_aberto: 150000, valor_em_atraso: 50000 - i * 100,
    dias_maximo_atraso: 40, status_financeiro: "atrasado", status_risco: "critico", situacao: estado.situacoes?.[uuid(1000 + i)] ?? "novo",
  })).filter((d) => (!f.q || `${d.nome_aluno} ${d.responsavel}`.toLowerCase().includes(f.q.toLowerCase())) && (!f.status || f.status === d.status_financeiro) && (!f.situacao || f.situacao === d.situacao));
  const pagina = Number(f.page), limite = Number(f.limit);
  return json({ ok: true, items: todos.slice((pagina - 1) * limite, pagina * limite), smsEnabled: false, anoLetivoId: ano, podeEscrever: !estado.soConsulta,
    pagination: { page: pagina, limit: limite, total: todos.length, totalPages: Math.max(1, Math.ceil(todos.length / limite)) } });
}

/** Extracto sintético com estado: 26 entradas e 1 saída, para haver segunda página. */
function conciliacao(estado, req, url, json) {
  const acto = url.pathname.split("/").pop();
  estado.movimentos ??= estado.extractoVazio ? [] : [
    { id: uuid(700), data: "2026-12-10", descricao: "Transferência recebida", referencia: "TRF-001", valor: 10000, tipo: "credito", banco: "BAI", status: "pendente" },
    ...Array.from({ length: 25 }, (_, i) => ({ id: uuid(701 + i), data: "2026-12-09", descricao: `Depósito ${i + 1}`, referencia: `DEP-${i + 1}`, valor: 12500.5, tipo: "credito", banco: "BAI", status: "pendente" })),
    { id: uuid(799), data: "2026-12-08", descricao: "Comissão bancária", referencia: "", valor: -350, tipo: "debito", banco: "BAI", status: "pendente" },
  ];
  if (acto === "transacoes") {
    if (estado.falharMovimentos) return json({ ok: false, error: "x" }, 500);
    const f = Object.fromEntries(url.searchParams);
    const lista = estado.movimentos.filter((m) => m.status === f.status && (!f.tipo || m.tipo === f.tipo) && (!f.q || m.descricao.toLowerCase().includes(f.q.toLowerCase())));
    return json({ ok: true, total: lista.length, podeOperar: !estado.soConsulta, transactions: lista.slice((f.pagina - 1) * 25, f.pagina * 25) });
  }
  if (acto === "repetidos") {
    if (req.method() === "GET") return json({ ok: true, items: estado.repetidos ?? [], total: estado.repetidos?.length ?? 0 });
    assert.equal(req.postDataJSON().chave, "k:2");
    estado.repetidos = [];
    return json({ ok: true });
  }
  if (acto === "propinas") return json({ ok: true, propinas: estado.mensalidades.filter((m) => m.pago < m.valor).map((m) => ({ id: m.id, mes: m.mes, ano: m.ano, saldo: m.valor - m.pago })) });
  if (acto === "upload") {
    const decisao = req.headers()["x-decisao"];
    if (estado.extractoParecido && !decisao) return json({ error: "x", estado: "v1", duvidas: [
      { linha: 2, data: "2026-12-10", descricao: "Transferência recebida", referencia: "TRF-001", valor: 10000, saldo: 50000, saldo_igual: true },
      { linha: 3, data: "2026-12-10", descricao: "Transferência recebida", referencia: "TRF-001", valor: 10000, saldo: 60000, saldo_igual: false }] }, 409);
    if (estado.extractoParecido) { assert.deepEqual(JSON.parse(decisao), { estado: "v1", novos: [3] }); estado.repetidos = [{ chave_movimento: "k:2", data: "2026-12-10", descricao: "Marcado como repetido", referencia: "", valor: 10000, banco: "BFA", conta: null, ficheiro: "extracto.csv" }]; }
    if (estado.recusarExtracto) return json({ error: "O ficheiro não tem movimentos com data e valor." }, 422);
    estado.movimentos.push({ id: uuid(800), data: "2026-12-11", descricao: "Importado agora", referencia: "", valor: 5000, tipo: "credito", banco: "BFA", status: "pendente" });
    return json({ ok: true, importados: 1, repetidos: 0, linhasNaoLidas: [] });
  }
  const body = req.postDataJSON();
  const m = estado.movimentos.find((x) => x.id === body.transacaoId);
  if (acto === "ignorar") { m.status = body.ignorar ? "ignorado" : "pendente"; return json({ ok: true, status: m.status }); }
  assert.equal(acto, "confirmar");
  const propina = estado.mensalidades.find((x) => x.id === body.mensalidadeId);
  assert.equal(propina.valor - propina.pago, m.valor, "só concilia o saldo exacto");
  propina.pago = propina.valor; m.status = "conciliado";
  return json({ ok: true });
}

async function abrir(superficie, viewport, opcoes = {}) {
  const context = await browser.newContext({ viewport: viewports[viewport], deviceScaleFactor: 2, hasTouch: viewport === "mobile", isMobile: viewport === "mobile" });
  const srv = servidor(opcoes);
  await context.route(/fixture\.invalid|\/api\//, srv.responder);
  await context.route(/\/recibo\/print/, (route) => route.fulfill({ contentType: "text/html", body: "<p>Recibo sintético</p>" }));
  // O Playwright não mostra o corpo de um envio com ficheiro; a escolha segue também num cabeçalho.
  if (opcoes.extractoParecido) await context.addInitScript(() => {
    const original = window.fetch;
    window.fetch = (url, init) => original(url, init?.body instanceof FormData && init.body.has("decisao") ? { ...init, headers: { "x-decisao": init.body.get("decisao") } } : init);
  });
  if (opcoes.bloquearPopups) await context.addInitScript(() => { window.open = () => null; });
  // Sessão sintética: o ecrã da importação lê a escola da sessão.
  if (superficie === "importacao") await context.addInitScript((escola) => {
    const b64 = (valor) => btoa(JSON.stringify(valor)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
    const user = { id: "00000000-0000-4000-8000-000000000001", app_metadata: { escola_id: escola }, user_metadata: {}, aud: "authenticated" };
    const exp = Math.floor(Date.now() / 1000) + 86400;
    const sessao = { access_token: `${b64({ alg: "none" })}.${b64({ sub: user.id, exp })}.x`, refresh_token: "x", token_type: "bearer", expires_in: 86400, expires_at: exp, user };
    document.cookie = `sb-fixture-auth-token=base64-${b64(sessao)}; path=/`;
  }, "00000000-0000-4000-8000-000000000402");
  const page = await context.newPage();
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  const nativos = [];
  page.on("dialog", (d) => { nativos.push(d.type()); void d.accept(); });
  const query = { superficie, ...(superficie === "importacao" ? { importId: "00000000-0000-4000-8000-000000000555", step: "5" } : {}), ...(superficie === "secretaria-pagina" ? { alunoId: aluno, action: "payment" } : {}), ...(opcoes.precos ? { precos: "1" } : {}), ...(opcoes.avisos ? { avisos: "1" } : {}), ...(opcoes.semInicio ? { semInicio: "1" } : {}), ...(opcoes.emdia ? { emdia: "1" } : {}) };
  await page.goto(`${base}/balcao-pagamentos.html?${new URLSearchParams(query)}`);
  const movel = viewport === "mobile";
  const barra = page.locator("[data-balcao-barra-pagamento]");
  const ui = {
    page, srv, movel, barra, nativos,
    pronto: () => page.getByText("Dados financeiros atualizados").first().waitFor(),
    item: (nome) => page.getByRole("button", { name: nome }).first(),
    confirmar: () => movel ? barra.getByRole("button") : page.locator("#payment-checkout").getByRole("button", { name: /Confirmar pagamento/ }),
    pagarDivida: () => movel ? barra.getByRole("button") : page.locator("#payment-debt").getByRole("button", { name: /Liquidar saldo|Registar pagamento/ }),
    metodo: (nome) => page.locator("#payment-checkout").getByRole("button", { name: nome }).click(),
    foto: (nome) => page.screenshot({ path: `${dir}/${viewport}-${nome}.png` }),
    // Marca o nó real: se o balcão remontar, a marca desaparece.
    marcar: () => page.locator('h2:has-text("O que será pago agora?")').evaluate((n) => { n.__marca = true; }),
    intacto: () => page.locator('h2:has-text("O que será pago agora?")').evaluate((n) => n.__marca === true),
    async fechar() { assert.deepEqual(erros, [], "sem erros de execução"); await context.close(); },
  };
  return ui;
}

/** O total e a confirmação estão no ecrã, por cima de tudo, em qualquer scroll. */
async function barraSempreAcessivel(ui) {
  const deslizar = (f) => ui.page.evaluate((f) => {
    const modal = document.querySelector("[data-balcao-workspace-modal] .overflow-y-auto");
    const alvo = modal ?? document.scrollingElement;
    alvo.scrollTo({ top: (alvo.scrollHeight - alvo.clientHeight) * f, behavior: "instant" });
  }, f);
  for (const f of [0, 0.5, 1]) {
    await deslizar(f);
    await ui.page.waitForTimeout(80);
    const ok = await ui.barra.evaluate((n) => {
      const r = n.getBoundingClientRect();
      const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return r.top >= 0 && r.bottom <= innerHeight + 1 && n.contains(topo);
    });
    assert.ok(ok, `barra acessível com scroll ${f}`);
  }
  await deslizar(0);
  const largura = await ui.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(largura <= 0, "sem deslize horizontal");
}

/** Nunca há uma janela sobre outra: só o próprio balcão, se abrir em modal. */
async function semJanelas(ui, maximo) {
  const abertas = await ui.page.locator('[role="dialog"], [role="alertdialog"], [aria-modal="true"]').count();
  assert.ok(abertas <= maximo, `janelas abertas: ${abertas}`);
}

/** O resultado do pagamento está à vista sem o operador ter de deslizar. */
async function aVista(ui, alvo) {
  await ui.page.waitForTimeout(700);
  const ok = await alvo.evaluate((n) => {
    const r = n.getBoundingClientRect();
    const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return Boolean(topo && (n.contains(topo) || topo.contains(n)));
  });
  assert.ok(ok, "resultado do pagamento à vista");
}

const cenarios = {
  async "checkout: recibo e saldo no contexto"(v, superficie = "secretaria-modal") {
    const ui = await abrir(superficie, v);
    await ui.pronto();
    await ui.marcar();
    if (ui.movel) await barraSempreAcessivel(ui);
    await ui.item(/set.*2026/i).click();
    await ui.item(/Uniforme/).click();
    await ui.metodo("Numerário");
    if (ui.movel) assert.match(await ui.barra.innerText(), /14\s?500[\s\S]*Numerário/);
    await ui.foto(`${superficie}-1-seleccao`);
    await ui.confirmar().dblclick();
    await ui.page.locator("#payment-checkout").getByText("Continuam").waitFor();
    assert.equal(ui.srv.posts.length, 1, "um clique duplo é uma só cobrança");
    assert.ok(await ui.intacto(), "o balcão não remonta");
    const recibo = (ui.movel ? ui.barra : ui.page.locator("#payment-checkout")).getByRole("link", { name: "Abrir recibo" });
    await recibo.waitFor();
    await aVista(ui, recibo);
    assert.match(await ui.page.locator("#payment-checkout").innerText(), /Continuam 20\s?000/);
    assert.equal(await ui.page.getByRole("button", { name: /set.*2026/i }).count(), 0, "a mensalidade paga sai da lista");
    await ui.foto(`${superficie}-2-pago`);
    await ui.fechar();
  },
  "sem identidade: também não remonta": (v) => cenarios["checkout: recibo e saldo no contexto"](v, "sem-identidade"),
  "página da Secretaria": (v) => cenarios["checkout: recibo e saldo no contexto"](v, "secretaria-pagina"),

  async "regularização parcial preserva a selecção"(v) {
    const ui = await abrir("secretaria-modal", v, { bloquearPopups: true });
    await ui.pronto();
    await ui.item(/set.*2026/i).click();
    await ui.item(/out.*2026/i).click();
    await ui.item(/Transporte/).click();
    await ui.marcar();
    await ui.page.getByRole("button", { name: "Regularizar dívida" }).click();
    const painel = ui.page.locator("#payment-debt");
    await painel.waitFor();
    assert.equal(await ui.page.getByRole("dialog").count(), 1, "sem segundo modal");
    assert.ok(await ui.page.getByText("Emolumentos e serviços").isVisible(), "a lista continua visível");
    await painel.getByLabel("Valor a pagar agora").fill("15000");
    await ui.page.waitForTimeout(500);
    if (ui.movel) await barraSempreAcessivel(ui);
    await ui.foto("3-regularizar");
    // Voltar e reabrir não perde o que foi escrito.
    await painel.getByRole("button", { name: /Voltar à selecção \(3\)/ }).click();
    await ui.page.getByRole("button", { name: "Regularizar dívida" }).click();
    assert.equal(await painel.getByLabel("Valor a pagar agora").inputValue(), "15000");
    await ui.pagarDivida().click();
    await painel.getByText(/Continuam 15\s?000/).waitFor();
    assert.equal(ui.srv.posts[0].body.itens.length, 2);
    await aVista(ui, painel.getByText("Pagamento confirmado"));
    await ui.foto("4-regularizado-parcial");
    await painel.getByRole("button", { name: /Voltar à selecção \(2\)/ }).last().click();
    const carrinho = await ui.page.locator("#payment-checkout").innerText();
    assert.match(carrinho, /out[\s\S]*5\s?000[\s\S]*Transporte[\s\S]*3\s?000/i, "o saldo parcial substitui o valor antigo");
    assert.doesNotMatch(carrinho, /set.*2026/i, "a mensalidade paga sai da selecção");
    assert.ok(await ui.intacto());
    await ui.fechar();
  },

  async "regularização total mantém o recibo com popups bloqueados"(v) {
    const ui = await abrir("secretaria-modal", v, { bloquearPopups: true });
    await ui.pronto();
    await ui.page.getByRole("button", { name: "Regularizar dívida" }).click();
    await ui.pagarDivida().dblclick();
    const painel = ui.page.locator("#payment-debt");
    await painel.getByText("Sem mensalidades em atraso.").waitFor();
    assert.ok(await painel.getByRole("link", { name: /Abrir recibo/ }).isVisible());
    assert.equal(ui.srv.posts.length, 1);
    await aVista(ui, painel.getByText("Pagamento confirmado"));
    await ui.foto("5-regularizado-total");
    await ui.fechar();
  },

  async "resposta perdida: repetir não cobra duas vezes"(v) {
    const ui = await abrir("secretaria-modal", v, { perderResposta: true });
    await ui.pronto();
    await ui.page.getByRole("button", { name: "Regularizar dívida" }).click();
    const painel = ui.page.locator("#payment-debt");
    await ui.pagarDivida().click();
    await painel.getByRole("alert").waitFor();
    await painel.getByRole("button", { name: /Voltar/ }).click();
    await ui.page.getByRole("button", { name: "Regularizar dívida" }).click();
    await ui.pagarDivida().click();
    await painel.getByText("Pagamento confirmado").waitFor();
    assert.equal(ui.srv.posts.length, 2);
    assert.equal(ui.srv.posts[0].chave, ui.srv.posts[1].chave, "mesma chave depois de fechar e reabrir");
    assert.equal(ui.srv.pagamentos.length, 1, "um só pagamento");
    await ui.fechar();
  },

  async "resposta perdida e valor alterado: relê o saldo antes de cobrar"(v) {
    const ui = await abrir("secretaria-modal", v, { perderResposta: true });
    await ui.pronto();
    await ui.page.getByRole("button", { name: "Regularizar dívida" }).click();
    const painel = ui.page.locator("#payment-debt");
    await painel.getByLabel("Valor a pagar agora").fill("10000");
    await ui.pagarDivida().click();
    await painel.getByRole("alert").waitFor();
    await painel.getByLabel("Valor a pagar agora").fill("5000");
    await ui.pagarDivida().click();
    await painel.getByText("já tinha sido registada").waitFor();
    assert.equal(ui.srv.pagamentos.length, 1);
    assert.equal(await painel.getByLabel("Valor a pagar agora").inputValue(), "20000", "valor acompanha o saldo real");
    await ui.fechar();
  },

  async "saldo por confirmar: não permite repetir, permite reler"(v) {
    const ui = await abrir("secretaria-modal", v);
    await ui.pronto();
    await ui.page.getByRole("button", { name: "Regularizar dívida" }).click();
    ui.srv.falharSaldo = true;
    await ui.pagarDivida().click();
    const painel = ui.page.locator("#payment-debt");
    await painel.getByText("ainda não foi confirmado").waitFor();
    assert.equal(await painel.getByRole("button", { name: /Liquidar|Registar/ }).count(), 0);
    assert.ok(await painel.getByRole("link", { name: /Abrir recibo/ }).isEnabled());
    ui.srv.falharSaldo = false;
    await painel.getByRole("button", { name: "Confirmar saldo" }).click();
    await painel.getByText("Sem mensalidades em atraso.").waitFor();
    assert.equal(ui.srv.posts.length, 1, "reler o saldo nunca cobra");
    await ui.fechar();
  },

  async "TPA por validar não aparece como pago"(v) {
    const ui = await abrir("secretaria-modal", v, { tpaPendente: true });
    await ui.pronto();
    await ui.page.getByRole("button", { name: "Regularizar dívida" }).click();
    const painel = ui.page.locator("#payment-debt");
    await painel.getByRole("button", { name: "TPA" }).click();
    assert.ok(await ui.pagarDivida().isDisabled(), "TPA exige referência");
    await painel.getByLabel(/Referência/).fill("TPA-1");
    await ui.pagarDivida().click();
    await painel.getByText("aguarda validação").waitFor();
    assert.equal(await painel.getByText("Pagamento confirmado").count(), 0);
    await painel.getByText(/Continuam 30\s?000/).waitFor();
    await ui.fechar();
  },

  async "recusa do servidor: nada muda e a selecção fica"(v) {
    const ui = await abrir("secretaria-modal", v, { recusar: true });
    await ui.pronto();
    await ui.item(/Uniforme/).click();
    await ui.metodo("Numerário");
    await ui.confirmar().click();
    await ui.page.getByText("Sem permissão para registar pagamentos.").first().waitFor();
    assert.match(await ui.page.locator("#payment-checkout").innerText(), /Uniforme/);
    assert.equal(ui.srv.pagamentos.length, 0);
    await ui.fechar();
  },

  async "atalho não cobra a partir de outro separador"(v) {
    const ui = await abrir("secretaria-modal", v);
    await ui.pronto();
    await ui.item(/Uniforme/).click();
    await ui.metodo("Numerário");
    await ui.page.getByRole("button", { name: /^Visão geral/ }).click();
    await ui.page.keyboard.press("Control+Enter");
    await ui.page.waitForTimeout(300);
    assert.equal(ui.srv.posts.length, 0);
    await ui.page.getByRole("button", { name: /^Pagar/ }).click();
    assert.match(await ui.page.locator("#payment-checkout").innerText(), /Uniforme/, "selecção preservada");
    await ui.fechar();
  },

  async "Situação académica: dívida em linha, à frente do balcão"(v) {
    const ui = await abrir("secretaria-modal", v);
    await ui.pronto();
    await ui.page.getByRole("button", { name: /^Situação académica/ }).click();
    await ui.page.getByRole("button", { name: "Regularizar dívida" }).last().click();
    const painel = ui.page.locator("#payment-debt");
    await painel.waitFor();
    assert.equal(await ui.page.getByRole("dialog").count(), 1);
    await ui.page.waitForTimeout(600);
    await ui.pagarDivida().click();
    await painel.getByText("Sem mensalidades em atraso.").waitFor();
    await ui.foto("6-situacao-academica");
    await ui.fechar();
  },

  async "ficha: pendências e recibos à vista"(v) {
    const ui = await abrir("secretaria-modal", v);
    await ui.pronto();
    await ui.page.getByRole("button", { name: /^Perfil/ }).click();
    await ui.page.getByRole("button", { name: /^Financeiro/ }).click();
    const pendencias = ui.page.getByRole("region", { name: "Pendências" });
    assert.match(await pendencias.innerText(), /Pendências \(4\)/);
    const recibos = ui.page.getByRole("region", { name: "Histórico de recibos" });
    await recibos.getByText("Ainda não existem recibos").waitFor();
    await ui.foto("7-ficha-financeiro");
    // Pagar a partir da ficha e voltar: o recibo novo já lá está.
    await ui.page.getByRole("button", { name: "Regularizar em Pagamentos" }).click();
    await ui.page.getByRole("button", { name: "Regularizar dívida" }).click();
    await ui.pagarDivida().click();
    await ui.page.locator("#payment-debt").getByText("Sem mensalidades em atraso.").waitFor();
    await ui.page.getByRole("button", { name: /^Perfil/ }).click();
    await recibos.getByRole("link", { name: /Reimprimir/ }).waitFor();
    assert.match(await pendencias.innerText(), /Pendências \(1\)/);
    const largura = await ui.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(largura <= 0, "sem deslize horizontal");
    await ui.foto("8-ficha-actualizada");
    await ui.fechar();
  },

  async "Matrícula no Pedagógico: operações no próprio separador"(v) {
    for (const superficie of ["pedagogico", "direccao"]) {
      const ui = await abrir(superficie, v);
      await ui.page.getByRole("button", { name: "Matrícula", exact: true }).click();
      const abrirCorrecao = ui.page.getByRole("button", { name: "Corrigir matrícula", exact: true });
      const dialogo = ui.page.getByRole("region", { name: "Corrigir matrícula", exact: true });
      await abrirCorrecao.click();
      await semJanelas(ui, superficie === "pedagogico" ? 1 : 0);
      const lista = dialogo.getByLabel("Turma certa");
      await lista.waitFor();
      await aVista(ui, dialogo.getByRole("heading", { name: "Corrigir matrícula" }));
      assert.equal(await lista.locator("option").count(), 5, "a turma actual não é destino");
      await ui.page.keyboard.press("Escape");
      await dialogo.waitFor({ state: "detached" });
      await abrirCorrecao.evaluate((n) => { n.__marca = true; });
      await abrirCorrecao.click();
      const guardar = dialogo.getByRole("button", { name: "Corrigir matrícula", exact: true });
      await lista.selectOption(uuid(15));
      await dialogo.getByText(/é feita pela Direcção/).waitFor();
      assert.ok(await guardar.isDisabled());
      await lista.selectOption(uuid(14));
      await dialogo.getByText(/não tem propina definida/).waitFor();
      assert.ok(await guardar.isDisabled());
      await ui.foto(`10-${superficie}-correcao-bloqueada`);
      await lista.selectOption(uuid(13));
      await dialogo.getByText(/4 notas da turma actual saem da pauta e ficam no histórico/).waitFor();
      await dialogo.getByText(/9 propinas por pagar passam de/).waitFor();
      await dialogo.getByLabel("Motivo").fill("Matriculado na classe errada");
      assert.ok(await guardar.isDisabled(), "sem confirmação não grava");
      await dialogo.getByLabel(/Confirmo a mudança/).check();
      await ui.foto(`10-${superficie}-correcao-prevista`);
      // A resposta perde-se depois de gravar: a releitura reconhece a mudança e não repete.
      ui.srv.perderResposta = superficie === "pedagogico";
      await guardar.click();
      await ui.page.getByText("Matrícula corrigida.").waitFor();
      await ui.page.waitForTimeout(500);
      assert.ok(await ui.page.getByText("Matrícula corrigida.").isVisible(), "a confirmação não desaparece");
      assert.ok(await abrirCorrecao.evaluate((n) => n.__marca === true), "a ficha não remonta");
      assert.equal(ui.srv.transferencias, 1);
      assert.equal(ui.srv.correcao.kind, "correction");
      assert.equal(ui.srv.correcao.confirm, true);
      await ui.foto(`11-${superficie}-actualizada`);
      await ui.fechar();
    }
  },

  async "Matrícula na Secretaria: corrigir a classe actualiza a ficha no lugar"(v) {
    const ui = await abrir("secretaria-modal", v);
    await ui.pronto();
    await ui.page.getByRole("button", { name: /^Perfil/ }).click();
    const abrirCorrecao = ui.page.getByRole("button", { name: "Corrigir matrícula", exact: true }).first();
    await abrirCorrecao.evaluate((n) => { n.__marca = true; });
    await abrirCorrecao.click();
    const dialogo = ui.page.getByRole("region", { name: "Corrigir matrícula", exact: true });
    await dialogo.getByLabel("Turma certa").selectOption(uuid(13));
    await dialogo.getByLabel("Motivo").fill("Matriculado na classe errada");
    await dialogo.getByLabel(/Confirmo a mudança/).check();
    await ui.foto("12-secretaria-correcao");
    await dialogo.getByRole("button", { name: "Corrigir matrícula", exact: true }).click();
    await ui.page.getByText("Matrícula corrigida.").first().waitFor();
    await ui.page.getByText(/8\.ª Classe/).first().waitFor();
    assert.ok(await abrirCorrecao.evaluate((n) => n.__marca === true), "o painel não remonta");
    assert.equal(ui.srv.transferencias, 1);
    await ui.foto("13-secretaria-corrigida");
    await ui.fechar();
  },

  async "listas de turmas trocam a vista, sem janela nem perda"(v) {
    const ui = await abrir("secretaria-modal", v);
    await ui.pronto();
    await ui.item(/Uniforme/).click();
    const painel = ui.page.locator("#payment-checkout");
    await painel.evaluate((n) => { n.__marca = true; });
    for (const sair of ["Escape", "Voltar"]) {
      await ui.page.getByRole("button", { name: "Listas de turmas" }).click();
      await ui.page.getByRole("region", { name: "Listas de turmas" }).waitFor();
      await semJanelas(ui, 1);
      assert.equal(await painel.isVisible(), false);
      await ui.foto("12-listas");
      if (sair === "Escape") await ui.page.keyboard.press("Escape");
      else await ui.page.getByRole("button", { name: "Voltar ao atendimento" }).click();
      await painel.waitFor();
      assert.ok(await painel.evaluate((n) => n.__marca === true), "o atendimento não remonta");
      assert.match(await painel.innerText(), /Uniforme/);
    }
    await ui.fechar();
  },

  async "reverter na ficha: motivo na linha e releitura só do necessário"(v) {
    const ui = await abrir("secretaria-modal", v, { bloquearPopups: true });
    await ui.pronto();
    await ui.page.getByRole("button", { name: "Regularizar dívida" }).click();
    await ui.pagarDivida().click();
    await ui.page.locator("#payment-debt").getByText("Sem mensalidades em atraso.").waitFor();
    await ui.page.getByRole("button", { name: /^Perfil/ }).click();
    await ui.page.getByRole("button", { name: /^Financeiro/ }).click();
    await ui.page.locator("summary", { hasText: "mensalidades" }).first().click();
    const resumo = ui.page.getByRole("region", { name: "Resumo financeiro" });
    await resumo.evaluate((n) => { n.__marca = true; });
    await ui.page.getByRole("button", { name: "Reverter", exact: true }).first().click();
    await semJanelas(ui, 1);
    await ui.page.getByLabel("Motivo da reversão").fill("Pagamento no aluno errado");
    await ui.foto("13-reverter");
    await ui.page.getByRole("button", { name: "Confirmar reversão" }).click();
    await resumo.getByText(/10\s?000/).first().waitFor();
    assert.equal(ui.srv.reversoes.length, 1);
    assert.ok(await resumo.evaluate((n) => n.__marca === true), "a ficha não remonta");
    // O separador Pagar, retido, também passa a mostrar a dívida reposta.
    await ui.page.getByRole("button", { name: /^Pagar/ }).click();
    await ui.page.getByText(/1 mensalidade[^s].*10\s?000/).first().waitFor();
    await ui.fechar();
  },

  async "admissões: decisões confirmadas no lugar"(v) {
    const ui = await abrir("admissoes", v);
    const { page, srv } = ui;
    const escolher = async (nome) => {
      const voltar = page.getByRole("button", { name: "← Voltar às candidaturas" });
      if (await voltar.isVisible()) await voltar.click();
      await page.getByText(nome).first().click();
      await page.getByText("Mais ações").waitFor();
    };
    const mais = async (nome) => { await page.getByText("Mais ações").click(); await page.getByRole("button", { name: nome }).click(); };
    const pergunta = (nome) => page.getByRole("form", { name: nome });
    await escolher("Ana Teste");

    // Cancelar e Escape não gravam nem fecham o balcão.
    await mais("Arquivar candidatura");
    await semJanelas(ui, 1);
    await aVista(ui, pergunta(/Arquivar/).getByRole("button", { name: "Arquivar candidatura" }));
    await ui.foto("14-admissoes-arquivar");
    await pergunta(/Arquivar/).getByRole("button", { name: "Cancelar" }).click();
    await mais("Rejeitar candidatura");
    await page.keyboard.press("Escape");
    await pergunta(/Rejeitar/).waitFor({ state: "detached" });
    assert.notEqual(await page.title(), "balcão fechado", "Escape só fecha a pergunta");
    assert.deepEqual(srv.decisoes, []);

    // A pergunta de um candidato não passa para o seguinte.
    await mais("Rejeitar candidatura");
    await escolher("Beto Teste");
    assert.equal(await page.getByRole("form", { name: /Rejeitar/ }).count(), 0);
    assert.deepEqual(srv.decisoes, []);

    await mais("Rejeitar candidatura");
    const rejeitar = pergunta(/Beto Teste/);
    const botao = rejeitar.getByRole("button", { name: "Rejeitar candidatura" });
    assert.ok(await botao.isDisabled(), "sem motivo não rejeita");
    await rejeitar.getByLabel("Motivo").fill("  Vaga ocupada ");
    await ui.foto("15-admissoes-rejeitar");
    await botao.dblclick();
    await page.getByText("Candidatura rejeitada").first().waitFor();
    assert.deepEqual(srv.decisoes, [{ accao: "reject", candidatura_id: uuid(602), motivo: "Vaga ocupada" }]);

    // O motivo do arquivo é opcional.
    await escolher("Ana Teste");
    await mais("Arquivar candidatura");
    await pergunta(/Arquivar/).getByRole("button", { name: "Arquivar candidatura" }).click();
    await page.getByText("Candidatura arquivada").first().waitFor();
    assert.deepEqual(srv.decisoes[1], { accao: "archive", candidatura_id: uuid(601) });
    await semJanelas(ui, 1);
    await ui.fechar();
  },

  async "admissões: aprovar no lugar"(v) {
    const ui = await abrir("admissoes", v);
    const { page, srv } = ui;
    await page.getByText("Ana Teste").first().click();
    await page.getByRole("tab", { name: "Documentos" }).click();
    await page.getByRole("button", { name: /^Aprovar/ }).click();
    const form = page.getByRole("form", { name: /Aprovar a candidatura de Ana Teste/ });
    await semJanelas(ui, 1);
    await ui.foto("16-admissoes-aprovar");
    assert.deepEqual(srv.decisoes, []);
    await form.getByRole("button", { name: "Aprovar candidatura" }).click();
    await page.getByText("Candidatura aprovada").first().waitFor();
    assert.equal(srv.decisoes.length, 1);
    await ui.fechar();
  },

  async "nova matrícula: apagar rascunho na própria linha"(v) {
    const ui = await abrir("nova-matricula", v);
    const { page, srv } = ui;
    await page.getByRole("button", { name: "Retomar rascunho" }).click();
    await page.getByRole("button", { name: "Limpar", exact: true }).first().click();
    const form = page.getByRole("form", { name: "Apagar o rascunho de Rascunho Um?" });
    await semJanelas(ui, 1);
    await ui.foto("17-rascunho");
    await page.keyboard.press("Escape");
    await form.waitFor({ state: "detached" });
    assert.notEqual(await page.title(), "balcão fechado");
    assert.deepEqual(srv.decisoes, []);
    await page.getByRole("button", { name: "Limpar", exact: true }).first().click();
    await form.getByRole("button", { name: "Apagar", exact: true }).click();
    await page.getByText("Rascunho Um").first().waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Limpar tudo" }).click();
    await page.getByRole("form", { name: "Apagar todos os rascunhos?" }).getByRole("button", { name: "Apagar todos" }).click();
    await page.getByText("Nenhum rascunho encontrado.").waitFor();
    assert.deepEqual(srv.decisoes, [{ accao: "rascunhos", id: uuid(701) }, { accao: "rascunhos", all: true }]);
    await ui.fechar();
  },

  async "sair com alterações: pergunta no balcão, sem aviso do browser"(v) {
    const ui = await abrir("secretaria-modal", v);
    const { page } = ui;
    const saida = page.locator("[data-balcao-saida]");
    const fechar = () => page.getByRole("button", { name: "Fechar central de atendimento" }).last().click();
    const continuar = () => saida.getByRole("button", { name: "Continuar aqui" }).click();
    await ui.pronto();
    await ui.item(/Uniforme/).click();
    await ui.marcar();
    await fechar();
    await semJanelas(ui, 1);
    await aVista(ui, saida.getByRole("button", { name: "Sair sem guardar" }));
    await ui.foto("18-sair");
    await continuar();
    await fechar();
    await page.keyboard.press("Escape");
    await saida.waitFor({ state: "detached" });
    assert.notEqual(await page.title(), "balcão fechado");

    // Pesquisar outro aluno e desistir devolve o atendimento intacto.
    await page.getByRole("button", { name: /Trocar aluno em/ }).click();
    const pesquisa = page.getByPlaceholder(/Buscar|Pesquisar/i).filter({ visible: true }).first();
    await pesquisa.fill("Outro");
    assert.equal(await ui.barra.filter({ visible: true }).count(), 0, "a barra não tapa a pesquisa");
    await page.getByText("Outro Aluno", { exact: true }).first().click();
    await saida.getByText("Há alterações por guardar.").waitFor();
    await ui.foto("19-trocar");
    await continuar();
    await page.getByRole("button", { name: /Voltar|Cancelar/ }).filter({ visible: true }).first().click();
    assert.ok(await ui.intacto(), "o atendimento não remonta");
    assert.match(await page.locator("#payment-checkout").innerText(), /Uniforme/);

    await fechar();
    await saida.getByRole("button", { name: "Sair sem guardar" }).click();
    await page.waitForFunction(() => document.title === "balcão fechado");
    assert.deepEqual(ui.nativos, []);
    await ui.fechar();
  },

  async "botão Voltar do browser: pergunta e respeita a resposta"(v) {
    const ui = await abrir("secretaria-pagina", v);
    const { page } = ui;
    await ui.pronto();
    // Rota anterior e balcão como duas entradas do mesmo documento.
    await page.evaluate(() => { const url = location.href; history.replaceState({}, "", "/rota-anterior"); history.pushState({}, "", url); });
    const url = page.url();
    await ui.item(/Uniforme/).click();
    await page.waitForFunction(() => history.state?.__balcaoProtectedHistory === true);
    const saida = page.locator("[data-balcao-saida]");
    for (let i = 0; i < 3; i += 1) {
      await page.evaluate(() => history.back());
      await saida.getByRole("button", { name: "Continuar aqui" }).click();
      await saida.waitFor({ state: "detached" });
      await page.waitForTimeout(150);
      assert.equal(await saida.count(), 0, "não repete a pergunta sozinha");
      assert.equal(page.url(), url);
    }
    assert.match(await page.locator("#payment-checkout").innerText(), /Uniforme/);
    await page.evaluate(() => history.back());
    await saida.getByRole("button", { name: "Sair sem guardar" }).click();
    await page.waitForFunction(() => location.pathname === "/rota-anterior");
    assert.deepEqual(ui.nativos, []);
    await ui.fechar();
  },

  async "recarregar: o browser só avisa com um pagamento a meio"(v) {
    const ui = await abrir("secretaria-modal", v);
    const { page } = ui;
    await ui.pronto();
    await ui.item(/Uniforme/).click();
    await page.reload();
    await ui.pronto();
    assert.deepEqual(ui.nativos, [], "sem aviso com alterações por guardar");
    await ui.item(/Uniforme/).click();
    await ui.metodo("Numerário");
    let libertar;
    const espera = new Promise((ok) => { libertar = ok; });
    await page.route("**/pagamentos/processar", async (route) => { await espera; await route.abort().catch(() => {}); });
    await ui.confirmar().click();
    await page.waitForTimeout(200);
    await page.reload();
    libertar();
    assert.deepEqual(ui.nativos, ["beforeunload"]);
    await ui.fechar();
  },

  async "fluidez: sem remontar nem recarregar o que já está aberto"(v) {
    const ui = await abrir("secretaria-modal", v, { bloquearPopups: true });
    await ui.pronto();
    await ui.page.waitForTimeout(500);
    const desde = () => { const n = ui.srv.pedidos.length; return () => ui.srv.pedidos.slice(n).filter((p) => !p.startsWith("OPTIONS")); };
    assert.ok(!ui.srv.pedidos.some((p) => p.includes("audit_logs")), "histórico fechado não é carregado");
    const painel = ui.page.locator("#payment-checkout");
    await painel.evaluate((n) => { n.__marca = true; });
    const alternar = desde();
    await ui.page.getByRole("button", { name: "Regularizar dívida" }).click();
    await ui.page.locator("#payment-debt").getByRole("button", { name: /Voltar/ }).first().click();
    assert.ok(await painel.evaluate((n) => n.__marca === true), "o painel de pagamento não é reconstruído");
    await ui.page.getByRole("button", { name: /^Visão geral/ }).click();
    await ui.page.getByRole("button", { name: /^Pagar/ }).click();
    await ui.page.waitForTimeout(400);
    const visaoGeral = alternar().filter((p) => /anos_letivos|get_aluno_dossier|servicos_escola/.test(p));
    assert.deepEqual(visaoGeral, [], "abrir outro separador do mesmo aluno não carrega tudo de novo");
    const pagar = desde();
    await ui.page.getByRole("button", { name: "Regularizar dívida" }).click();
    await ui.pagarDivida().click();
    await ui.page.locator("#payment-debt").getByText("Sem mensalidades em atraso.").waitFor();
    await ui.page.waitForTimeout(500);
    const pedidos = pagar();
    for (const [nome, maximo] of [["processar", 1], ["get_aluno_dossier_contextual", 1], ["anos_letivos", 0], ["servicos_escola", 0], ["audit_logs", 0], ["/dossier", 0]]) {
      assert.ok(pedidos.filter((p) => p.endsWith(nome)).length <= maximo, `${nome}: no máximo ${maximo} depois de pagar`);
    }
    // Um pagamento anula a leitura partilhada: um separador novo vai ao servidor.
    const situacao = desde();
    await ui.page.getByRole("button", { name: /^Situação académica/ }).click();
    await ui.page.waitForTimeout(600);
    assert.ok(situacao().some((p) => p.endsWith("get_aluno_dossier_contextual")), "saldo relido depois de pagar");
    await ui.fechar();
  },

  async "Financeiro: pesquisa clara e balcão só com Pagar e Extracto"(v) {
    const ui = await abrir("financeiro", v, { bloquearPopups: true, pesquisaComAtendido: true, falharPesquisa: true, falharExtrato: true });
    const { page, srv } = ui;
    const pesquisa = page.getByPlaceholder(/Digite o nome/);
    const nenhum = page.getByText("Nenhum aluno encontrado.");
    await pesquisa.fill("a");
    await page.waitForTimeout(500);
    assert.equal(await nenhum.count(), 0, "uma letra ainda não é uma pesquisa");
    await pesquisa.fill("aluno");
    assert.equal(await nenhum.count(), 0, "não responde antes do servidor");
    await page.getByText("Não foi possível pesquisar.").waitFor();
    assert.equal(await nenhum.count(), 0, "uma falha não é ausência de alunos");
    srv.falharPesquisa = false;
    await page.getByRole("button", { name: "Tentar novamente" }).click();
    await page.getByText("7.ª A").waitFor();
    await page.getByText(/Deve 30.000/).waitFor();
    assert.equal(await page.getByText("Em dia").count(), 0, "dívida por ler não é estar em dia");
    await ui.foto("20-financeiro-pesquisa");
    await pesquisa.fill("ninguém");
    await nenhum.waitFor();
    await pesquisa.fill("aluno");
    await page.getByText("7.ª A").waitFor();
    await pesquisa.press("Enter");

    await ui.pronto();
    const separadores = await page.locator("button[aria-pressed][aria-label]").evaluateAll((n) => n.map((b) => b.getAttribute("aria-label")).filter((l) => !/talhos/.test(l)));
    assert.deepEqual(separadores, ["Pagar", "Extracto"]);
    assert.equal(await page.getByRole("button", { name: /Listas de turmas|matrícula/i }).count(), 0);
    await ui.item(/Cópia de documentos/).waitFor();
    assert.equal(await page.getByRole("button", { name: /Declaração de frequência/ }).count(), 0, "o documento cobra-se no pedido da Secretaria");
    await ui.item(/Uniforme/).click();
    await ui.foto("21-financeiro-pagar");

    const extracto = page.getByRole("button", { name: "Extracto", exact: true });
    await extracto.click();
    await page.getByText("Não foi possível carregar o extracto.").waitFor();
    srv.falharExtrato = false;
    await page.getByRole("button", { name: "Tentar novamente" }).filter({ visible: true }).click();
    await page.getByRole("cell", { name: /setembro 2026/i }).waitFor();
    await semJanelas(ui, 1);
    await ui.foto("22-financeiro-extracto");
    await page.getByRole("button", { name: "Receber", exact: true }).first().click();
    assert.match(await page.locator("#payment-checkout").innerText(), /Uniforme/, "ir ao extracto não perde a cobrança");

    await page.getByRole("button", { name: "Regularizar dívida" }).click();
    await ui.pagarDivida().click();
    await page.locator("#payment-debt").getByText("Sem mensalidades em atraso.").waitFor();
    await extracto.click();
    await page.getByRole("cell", { name: "Pago", exact: true }).first().waitFor();
    assert.equal(await page.getByRole("cell", { name: "Pago", exact: true }).count(), 3);
    await page.getByRole("button", { name: "Reverter" }).first().click();
    await semJanelas(ui, 1);
    await page.getByLabel("Motivo da reversão").fill("aluno errado");
    await page.getByRole("button", { name: "Confirmar reversão" }).click();
    await page.getByRole("cell", { name: "Em atraso", exact: true }).waitFor();
    assert.ok(!srv.pedidos.some((p) => p.includes("/dossier")), "não lê a ficha académica");
    assert.deepEqual(ui.nativos, []);
    await ui.fechar();
  },

  async "Cobranças: receber com troco, sem passar pela propina isenta"(v) {
    const ui = await abrir("cobrancas", v);
    const { page, srv } = ui;
    await page.getByRole("button", { name: "Receber" }).first().click();
    const valor = page.getByLabel("Valor recebido em AOA");
    await valor.waitFor();
    assert.equal(await valor.inputValue(), "25000", "a propina isenta não entra na cobrança");
    await valor.fill("0");
    assert.equal(await page.getByRole("button", { name: /^Confirmar —/ }).isDisabled(), true, "sem dinheiro não há pagamento");
    await valor.fill("30000");
    await ui.foto("23-receber-troco");
    await page.getByRole("button", { name: /^Confirmar —/ }).click();
    await page.getByRole("heading", { name: "Pagamento concluído" }).waitFor();
    assert.deepEqual(srv.posts.at(-1).body.itens.map((i) => i.preco), [25000], "o troco não é registado como pagamento");
    await page.waitForTimeout(500);
    assert.ok(await page.getByRole("heading", { name: "Pagamento concluído" }).isVisible(), "actualizar a lista não repõe o formulário");
    assert.equal(await page.getByText(/30\s000/).count(), 0, "mostra o que foi registado, não o dinheiro entregue");
    await ui.foto("24-receber-concluido");
    await ui.fechar();

    const pago = await abrir("cobrancas", v, { semPropinas: true });
    await pago.page.getByRole("button", { name: "Receber" }).first().click();
    await pago.page.getByText(/já não tem nada por pagar/).waitFor();
    await pago.fechar();
  },

  async "Cobranças: receber em partes, do mês mais antigo para o mais recente"(v) {
    const ui = await abrir("cobrancas", v, { propinasPorPagar: [[10, 25000], [11, 25000]], aceitaPartes: true });
    const { page, srv } = ui;
    await page.getByRole("button", { name: "Receber" }).first().click();
    const valor = page.getByLabel("Valor recebido em AOA");
    await valor.waitFor();
    await valor.fill("10000");
    await page.getByText("Fica a dever", { exact: true }).scrollIntoViewIfNeeded();
    await ui.foto("23-receber-parte");
    await page.getByLabel(/Nov/i).first().click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Valor recebido em AOA"]').value === "50000");
    await valor.fill("40000");
    await page.getByText("Fica a dever", { exact: true }).scrollIntoViewIfNeeded();
    await ui.foto("23-receber-varios-meses");
    await page.getByRole("button", { name: /^Confirmar — .*40\s000/ }).click();
    await page.getByRole("heading", { name: "Pagamento concluído" }).waitFor();
    assert.deepEqual(srv.posts.at(-1).body.itens.map((i) => i.preco), [25000, 15000]);
    await page.getByText(/40\s000/).first().waitFor();
    await ui.foto("24-receber-parte-concluido");
    await ui.fechar();
  },

  async "Cobranças: sem a opção ligada, só o valor completo"(v) {
    for (const falharRegras of [false, true]) {
      const ui = await abrir("cobrancas", v, { propinasPorPagar: [[10, 25000], [11, 25000]], falharRegras });
      const { page, srv } = ui;
      await page.getByRole("button", { name: "Receber" }).first().click();
      const valor = page.getByLabel("Valor recebido em AOA");
      const confirmar = page.getByRole("button", { name: /^Confirmar —/ });
      await valor.waitFor();
      // A janela abre com o valor completo já escrito: confirma-se sem tocar em nada.
      await page.waitForFunction(() => document.querySelector('[aria-label="Valor recebido em AOA"]').value === "25000");
      await confirmar.and(page.locator(":enabled")).waitFor();
      await valor.fill("24999");
      await page.getByText("Em falta", { exact: true }).scrollIntoViewIfNeeded();
      assert.equal(await page.getByText("Fica a dever").count(), 0);
      assert.equal(await confirmar.isDisabled(), true);
      await page.locator("h2, h3").first().click({ force: true });
      await page.keyboard.press("Enter");
      await page.waitForTimeout(200);
      assert.equal(srv.posts.length, 0, "a tecla Enter não contorna o botão");
      if (!falharRegras) await ui.foto("23-receber-so-completo");
      await valor.fill("25000");
      await confirmar.click();
      await page.getByRole("heading", { name: "Pagamento concluído" }).waitFor();
      assert.deepEqual(srv.posts.at(-1).body.itens.map((i) => i.preco), [25000]);
      await ui.fechar();
    }
  },

  async "Conciliação: importar, conciliar, ignorar e repor"(v) {
    const ui = await abrir("conciliacao", v, { extractoVazio: true, recusarExtracto: true, falharMovimentos: true });
    const { page, srv } = ui;
    await page.getByText("Não foi possível carregar os movimentos").waitFor();
    assert.equal(await page.getByText("Nada por conciliar.").count(), 0, "uma falha não é uma lista vazia");
    srv.falharMovimentos = false;
    await page.getByRole("button", { name: "Tentar novamente" }).click();
    await page.getByText("Nada por conciliar.").waitFor();
    await page.getByRole("button", { name: "Importar extracto" }).click();
    const importar = page.getByRole("button", { name: "Importar", exact: true });
    await page.locator('input[type="file"]').setInputFiles({ name: "extracto.csv", mimeType: "text/csv", buffer: Buffer.from("data;valor") });
    await page.getByText("extracto.csv").waitFor();
    assert.ok(await importar.isDisabled(), "sem banco não importa");
    await page.getByLabel("Banco", { exact: true }).selectOption("BFA");
    await importar.click();
    await page.getByText("O ficheiro não tem movimentos com data e valor.").waitFor();
    await ui.foto("23-conciliacao-importar");
    srv.recusarExtracto = false;
    await importar.click();
    await page.getByRole("cell", { name: /Importado agora/ }).waitFor();
    assert.equal(await page.getByRole("dialog").count(), 0);
    await ui.fechar();

    const cheio = await abrir("conciliacao", v, { pesquisaComAtendido: true });
    const p = cheio.page;
    const linha = (texto) => p.getByRole("row", { name: texto });
    await linha(/Transferência recebida/).waitFor();
    await p.getByText("1–25 de 26 resultados").waitFor();
    await cheio.foto("24-conciliacao-lista");
    await p.getByRole("button", { name: "Seguinte" }).click();
    await linha(/Depósito 25/).getByRole("button", { name: "Ignorar" }).click();
    await linha(/Transferência recebida/).waitFor();
    await p.getByRole("button", { name: "Ignorados" }).click();
    await linha(/Depósito 25/).getByRole("button", { name: "Repor" }).click();
    await p.getByText("Nenhum movimento ignorado.").waitFor();
    await p.getByRole("button", { name: "Saídas" }).click();
    await linha(/Comissão bancária/).waitFor();
    assert.equal(await p.getByRole("button", { name: /^(Conciliar|Ignorar)$/ }).count(), 0, "uma saída não se concilia");
    await p.getByRole("button", { name: "Por conciliar" }).click();

    const escolherAluno = async () => { await p.getByPlaceholder(/Nome, processo/).fill("aluno"); await p.getByText("7.ª A").first().click(); };
    await linha(/Depósito 1 /).getByRole("button", { name: "Conciliar" }).click();
    await escolherAluno();
    await p.getByText(/A propina mais antiga é de/).waitFor();
    const confirmar = p.getByRole("dialog").getByRole("button", { name: "Conciliar", exact: true });
    assert.ok(await confirmar.isDisabled(), "valor diferente não se concilia");
    await cheio.foto("25-conciliacao-valor-diferente");
    await p.getByRole("button", { name: "Fechar" }).first().click();
    await linha(/Transferência recebida/).getByRole("button", { name: "Conciliar" }).click();
    await escolherAluno();
    await p.getByText("Propina de Setembro de 2026").waitFor();
    await cheio.foto("26-conciliacao-propina");
    await confirmar.click();
    await linha(/Transferência recebida/).waitFor({ state: "detached" });
    await p.getByRole("button", { name: "Conciliados" }).click();
    await linha(/Transferência recebida/).waitFor();
    await cheio.fechar();

    const consulta = await abrir("conciliacao", v, { soConsulta: true });
    await consulta.page.getByRole("row", { name: /Transferência recebida/ }).waitFor();
    assert.equal(await consulta.page.getByRole("button", { name: /^(Conciliar|Ignorar|Importar extracto)$/ }).count(), 0, "quem só consulta não vê acções");
    await consulta.fechar();
  },

  async "Conciliação: movimentos parecidos perguntam antes de gravar"(v) {
    const ui = await abrir("conciliacao", v, { extractoVazio: true, extractoParecido: true });
    const { page } = ui;
    await page.getByRole("button", { name: "Importar extracto" }).click();
    await page.locator('input[type="file"]').setInputFiles({ name: "extracto.csv", mimeType: "text/csv", buffer: Buffer.from("data;valor") });
    await page.getByLabel("Banco", { exact: true }).selectOption("BFA");
    const importar = page.getByRole("button", { name: "Importar", exact: true });
    await importar.click();
    await page.getByRole("heading", { name: "Movimentos parecidos" }).waitFor();
    await page.getByRole("button", { name: "Fechar" }).click();
    await page.getByText("extracto.csv").waitFor();
    assert.equal(await page.getByLabel("Banco", { exact: true }).inputValue(), "BFA", "voltar atrás não perde o que foi escolhido");
    await importar.click();
    await page.getByRole("checkbox", { name: /diferente/ }).check();
    await ui.foto("27-conciliacao-parecidos");
    await page.getByRole("button", { name: "Importar 1 novo" }).click();
    await page.getByRole("cell", { name: /Importado agora/ }).waitFor();
    await page.getByRole("button", { name: "Ignorados" }).click();
    await page.getByRole("button", { name: "Rever repetidos" }).click();
    await page.getByText("Marcado como repetido").waitFor();
    await ui.foto("28-conciliacao-repetidos");
    await page.getByRole("button", { name: "É novo" }).click();
    await page.getByText("Nenhum movimento marcado como repetido.").waitFor();
    await ui.fechar();
  },

  async "Cobranças: avisar vários, acompanhar e pesquisar num só ecrã"(v) {
    const ui = await abrir("cobrancas", v, { falharPesquisa: true, falharAviso: true });
    const { page, srv } = ui;
    const caixa = (n) => page.getByRole("checkbox", { name: `Seleccionar Devedor ${n}` });
    await page.getByText("60 alunos · página 1 de 3").waitFor();
    assert.ok(srv.pedidos.includes("GET /api/financeiro/carteira"));
    assert.equal(await page.getByRole("button", { name: "Em atraso", exact: true }).getAttribute("aria-pressed"), "true");
    assert.equal(await page.getByRole("button", { name: "Avisar vários" }).isDisabled(), true);
    await ui.foto("29-cobrancas");
    await page.getByRole("checkbox", { name: /^Seleccionar todos/ }).check();
    await page.getByRole("button", { name: "Seguinte" }).click();
    await caixa("026").check();
    await page.getByRole("button", { name: "Avisar 26 alunos" }).click();
    const dialogo = page.getByRole("dialog", { name: "Avisar 26 encarregados" });
    await dialogo.getByLabel("Mensagem").waitFor();
    await ui.foto("30-cobrancas-avisar");
    await dialogo.getByRole("button", { name: "Enviar" }).click();
    await page.getByText("WhatsApp da escola está desconectado.").waitFor();
    await dialogo.getByRole("button", { name: "Enviar" }).click();
    await page.getByText("25 avisos à espera de aprovação. 1 sem telefone válido.").waitFor();
    assert.equal(srv.avisos.expectedCount, 26);
    assert.match(srv.avisos.body, /\{studentName\}/);
    await dialogo.waitFor({ state: "detached" });
    assert.equal(await caixa("026").isChecked(), false, "depois de enviar a selecção fica limpa");

    await page.getByRole("button", { name: /Devedor 026/ }).first().click();
    await page.getByText("10/2026", { exact: true }).waitFor();
    await page.getByText("Ainda sem contactos.").waitFor();
    await page.getByRole("button", { name: "Já contactei" }).click();
    await page.getByText("Encarregado contactado.").waitFor();
    await page.getByLabel("Situação de Devedor 026").selectOption("promessa");
    await page.getByText("Prometeu pagar.", { exact: true }).waitFor();
    await ui.foto("31-cobrancas-aluno");
    await page.getByLabel("Situação", { exact: true }).selectOption("promessa");
    await page.getByText("1 aluno · página 1 de 1").waitFor();
    await page.getByLabel("Situação", { exact: true }).selectOption("todas");

    const pesquisa = page.getByPlaceholder("Pesquisar aluno ou encarregado");
    await pesquisa.fill("Encarregado 60");
    await page.getByRole("button", { name: "Tentar novamente" }).waitFor();
    srv.falharPesquisa = false;
    await page.getByRole("button", { name: "Tentar novamente" }).click();
    await page.getByText("Devedor 060").waitFor();
    await ui.fechar();

    const antigo = await abrir("cobrancas", v, { soConsulta: true });
    await antigo.page.getByText("Devedor 001").waitFor();
    assert.equal(await antigo.page.getByRole("button", { name: /Avisar/ }).count(), 0, "anos anteriores não recebem avisos");
    assert.equal(await antigo.page.getByRole("button", { name: "Receber" }).count(), 25, "receber dívida antiga continua possível");
    await antigo.fechar();
  },

  async "Painel: a fazer agora diz por onde começar e cada botão abre o ecrã certo"(v) {
    const ui = await abrir("painel", v);
    const { page } = ui;
    const lista = page.getByRole("region", { name: "A fazer agora" });
    const botoes = lista.getByRole("button");
    await botoes.first().waitFor();
    assert.deepEqual(await botoes.allTextContents(), ["Fechar", "Validar", "Conciliar", "Fechar", "Cobrar"]);
    await ui.foto("47-a-fazer-agora");
    await lista.getByRole("button", { name: /^Validar/ }).click();
    const fila = page.getByRole("dialog", { name: "Validar comprovativos" });
    await fila.getByText("Aguardando Validação").waitFor();
    await ui.foto("48-validar-directo-na-lista");
    await page.keyboard.press("Escape");
    await fila.waitFor({ state: "detached" });
    const pedidoDoDia = page.waitForRequest((item) => item.url().includes("/expediente?") && item.url().includes("date=2026-10-14"));
    await lista.getByRole("button", { name: /^Fechar: Caixa de 14\/10/ }).click();
    const fecho = page.getByRole("dialog", { name: "Fecho diário" });
    await fecho.waitFor();
    await pedidoDoDia;
    await ui.fechar();
  },

  async "Painel: da turma à cobrança, com os alunos em atraso já escolhidos"(v) {
    const ui = await abrir("painel", v);
    const { page, srv } = ui;
    await page.getByRole("button", { name: /^Cobrar: / }).click();
    const cobrancas = page.getByRole("dialog", { name: "Cobranças" });
    await cobrancas.getByText("Devedor 001").waitFor();
    assert.equal(await cobrancas.getByRole("button", { name: "Avisar vários" }).isDisabled(), true, "sem turma, a escolha é de quem cobra");
    await cobrancas.getByRole("button", { name: "Ver por turma" }).click();
    const turmas = page.getByRole("dialog", { name: "Turmas e alunos" });
    const cobrar = turmas.getByRole("button", { name: /^Cobrar / });
    await cobrar.first().waitFor();
    assert.equal(await cobrar.count(), 1, "a turma em dia não tem nada a cobrar");
    await ui.foto("49-turmas-com-cobrar");
    await cobrar.click();
    await cobrancas.getByRole("button", { name: "Avisar 50 alunos" }).waitFor();
    assert.equal(srv.turmaPedida, "00000000-0000-4000-8000-000000000011");
    assert.ok(!srv.pedidos.some((pedido) => pedido.startsWith("POST")), "nada é enviado sem confirmar");
    await ui.foto("50-cobrar-a-turma");
    await ui.fechar();
  },

  async "Painel: a escola define quando começa a cobrar"(v) {
    const ui = await abrir("painel", v, { semInicio: true });
    const { page, srv } = ui;
    const lista = page.getByRole("region", { name: "A fazer agora" });
    await lista.getByRole("button").first().waitFor();
    const botoes = await lista.getByRole("button").allTextContents();
    assert.equal(botoes[0], "Definir", "é por aqui que se começa");
    assert.ok(!botoes.includes("Cobrar"), "não se cobra antes de saber quando começa");
    await page.getByText("cobranças por começar").waitFor();
    await lista.getByRole("button", { name: /^Definir/ }).click();
    const janela = page.getByRole("dialog", { name: "Início das cobranças" });
    const guardar = janela.getByRole("button", { name: "Guardar" });
    await guardar.waitFor();
    assert.equal(await guardar.isDisabled(), true);
    await janela.getByLabel("Começar a cobrar propinas em").selectOption({ label: "Ainda não começou" });
    await janela.getByText(`${(9844).toLocaleString("pt-AO")} propinas deixam de se cobrar`).waitFor();
    await ui.foto("61-ainda-nao-comecou");
    await janela.getByLabel("Começar a cobrar propinas em").selectOption("2027-02");
    await janela.getByText("3173 propinas anteriores deixam de se cobrar".replace("3173", (3173).toLocaleString("pt-AO"))).waitFor();
    await janela.getByLabel("Vencem no").selectOption("15");
    await janela.getByText(`${(5736).toLocaleString("pt-AO")} propinas por pagar passam para o dia 15`).waitFor();
    await janela.getByText("2 mantêm a data que já tinham").waitFor();
    await janela.getByLabel("Último mês das classes de exame").selectOption({ label: "Julho de 2027" });
    await janela.getByText("126 propinas depois de Julho de 2027 deixam de se cobrar").waitFor();
    await ui.foto("60-inicio-das-cobrancas");
    assert.equal(srv.inicioEnviado, undefined, "ver não grava");
    await page.keyboard.press("Escape");
    await janela.getByText("Há alterações por guardar.").waitFor();
    await janela.getByRole("button", { name: "Continuar" }).click();
    await guardar.click();
    await janela.getByRole("alert").waitFor();
    assert.equal(await janela.getByLabel("Começar a cobrar propinas em").inputValue(), "2027-02", "a escolha mantém-se depois de falhar");
    await guardar.click();
    await janela.getByText("A escola cobra a partir de Fevereiro de 2027. Vencem no dia 15. As classes de exame pagam até Julho de 2027.").waitFor();
    assert.equal(srv.inicioEnviado, 2);
    assert.deepEqual([srv.decisao.mes, srv.decisao.dia, srv.decisao.ultimo], ["2027-02", 15, "2027-07"]);
    await janela.getByLabel("Vencem no").selectOption("20");
    await guardar.click();
    await janela.getByText("Vencem no dia 20.").waitFor();
    assert.deepEqual([srv.decisao.mes, srv.decisao.dia], [null, 20], "mudar só o dia não mexe no mês");
    assert.equal(srv.decisao.ultimo, null);
    await janela.getByLabel("Último mês das classes de exame").selectOption("2027-08");
    await janela.getByText("126 propinas de Agosto de 2027 voltam a cobrar-se").waitFor();
    await guardar.click();
    await janela.getByText("As classes de exame pagam até Agosto de 2027.").waitFor();
    assert.deepEqual([srv.decisao.mes, srv.decisao.dia, srv.decisao.ultimo], [null, null, "2027-08"]);
    await page.keyboard.press("Escape");
    await janela.waitFor({ state: "detached" });
    await ui.fechar();
  },

  async "Onboarding: a escola diz quando começa a cobrar"(v) {
    const ui = await abrir("onboarding-precos", v);
    const inicio = ui.page.getByLabel("Quando começa a cobrar propinas?");
    assert.equal(await inicio.inputValue(), "por-comecar", "por omissão ninguém fica a dever");
    await inicio.scrollIntoViewIfNeeded();
    await ui.foto("70-onboarding-inicio");
    await inicio.selectOption({ label: "Outubro de 2026" });
    await ui.fechar();
    const definido = await abrir("onboarding-precos", v, { emdia: true });
    await definido.page.getByText("A escola cobra propinas a partir de Outubro de 2026.").waitFor();
    assert.equal(await definido.page.getByLabel("Quando começa a cobrar propinas?").count(), 0, "não se pergunta duas vezes");
    await definido.fechar();
  },

  async "Importação: os alunos seguem o início da escola"(v) {
    for (const semInicio of [true, false]) {
      const ui = await abrir("importacao", v, { semInicio });
      const { page, srv } = ui;
      const propinas = page.getByLabel("Propinas destes alunos");
      await propinas.getByRole("option", { name: semInicio ? "Quando a escola começar a cobrar" : "Com a escola, a partir de Novembro de 2026" }).waitFor({ state: "attached" });
      assert.equal(await propinas.getByRole("option", { name: "Só a partir de Novembro de 2026" }).count(), semInicio ? 1 : 0);
      if (semInicio) { await page.waitForTimeout(600); await ui.foto("71-importacao-propinas"); }
      const importar = page.getByRole("button", { name: "Processar Importação" });
      assert.equal(await importar.isDisabled(), false, "não é preciso escolher um mês");
      await importar.click();
      await page.getByText("Tente novamente.").first().waitFor();
      assert.equal(srv.importacao.dataInicioFinanceiro, null);
      await propinas.selectOption({ label: "Só a partir de Janeiro de 2027" });
      await importar.click();
      await page.waitForFunction(() => !document.querySelector("button .animate-spin"));
      assert.equal(srv.importacao.dataInicioFinanceiro, "2027-01-01");
      await page.getByText("Apenas Cadastro").click();
      assert.equal(await propinas.count(), 0);
      await ui.fechar();
    }
  },

  async "Painel: sem pendências di-lo numa linha"(v) {
    const ui = await abrir("painel", v, { emdia: true });
    const lista = ui.page.getByRole("region", { name: "A fazer agora" });
    await lista.getByText("Nada pendente no caixa nem nas cobranças.").waitFor();
    assert.equal(await lista.getByRole("button").count(), 0);
    await ui.fechar();
  },

  async "Painel: o aviso de gratuidade abre o preçário e confirma"(v) {
    const ui = await abrir("painel", v, { precos: true });
    const { page, srv } = ui;
    await page.getByRole("button", { name: "Confirmar gratuidade" }).click();
    const taxas = page.getByRole("dialog", { name: "Taxas e propinas" });
    await taxas.getByText("Por confirmar").first().waitFor();
    assert.equal(await taxas.getByText("8.ª Classe").count(), 0, "abre só com as gratuidades por confirmar");
    await ui.foto("44-gratuidade-por-confirmar");
    await taxas.getByRole("button", { name: "Confirmar gratuidade" }).click();
    const pergunta = page.getByRole("dialog", { name: "Confirmar propina gratuita" });
    await pergunta.getByRole("button", { name: "Confirmar gratuidade" }).click();
    await taxas.getByText("Propina gratuita confirmada.").waitFor();
    assert.equal(srv.confirmacao.confirmar_propina_zero, true);
    assert.ok(!srv.pedidos.some((pedido) => pedido.includes("/admin/setup/")), "não depende do estado geral da escola");
    await page.keyboard.press("Escape");
    await taxas.waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Confirmar gratuidade" }).waitFor({ state: "detached" });
    await ui.fechar();
  },

  async "Taxas e propinas: o calendário mostra os meses de cada classe"(v) {
    const ui = await abrir("painel", v, { precos: true, gratuidadeConfirmada: true });
    const { page } = ui;
    await page.getByRole("button", { name: /^Taxas e propinas/ }).first().click();
    const taxas = page.getByRole("dialog", { name: "Taxas e propinas" });
    await taxas.getByRole("button", { name: "Calendário", exact: true }).click();
    const tabela = taxas.getByRole("table");
    const linhas = tabela.locator("tbody tr");
    await linhas.first().waitFor();
    assert.deepEqual(await linhas.locator("th > span:first-child > span:first-child").allTextContents(), ["7.ª Classe", "8.ª Classe", "9.ª Classe", "10.ª Classe", "10.ª Classe", "11.ª Classe", "12.ª Classe", "12.ª Classe"]);
    await linhas.first().getByText("7.ª A · 7.ª B").waitFor();
    assert.deepEqual(await linhas.locator("td:last-child").allTextContents(), ["11", "11", "12", "11", "11", "11", "12", "12"]);
    await ui.foto("62-calendario");
    await taxas.getByRole("button", { name: "De exame" }).click();
    assert.equal(await linhas.count(), 3);
    await taxas.getByLabel("Pesquisar classe ou turma").fill("informatica");
    assert.equal(await linhas.count(), 1);
    await taxas.getByLabel("Pesquisar classe ou turma").fill("nada");
    await taxas.getByText("Nenhuma turma encontrada.").waitFor();
    await taxas.getByLabel("Pesquisar classe ou turma").fill("");
    await taxas.getByRole("button", { name: "Todas" }).click();
    const mesma = await tabela.elementHandle();
    await taxas.getByRole("button", { name: "Alterar" }).click();
    const janela = page.getByRole("dialog", { name: "Início das cobranças" });
    await janela.getByLabel("Começar a cobrar propinas em").selectOption("2027-02");
    const guardar = janela.getByRole("button", { name: "Guardar" });
    await guardar.click();
    await janela.getByRole("alert").waitFor();
    await guardar.click();
    await janela.getByText("A escola cobra a partir de Fevereiro de 2027.", { exact: false }).waitFor();
    await page.keyboard.press("Escape");
    await janela.waitFor({ state: "detached" });
    await linhas.first().getByText("6", { exact: true }).waitFor();
    await taxas.getByText("Fevereiro de 2027").waitFor();
    assert.equal(await mesma.evaluate((el) => el.isConnected), true, "actualiza sem desmontar a grelha");
    await ui.foto("63-calendario-desde-fevereiro");
    await ui.fechar();
  },

  async "Taxas e propinas: a escola liga o recebimento em partes"(v) {
    const ui = await abrir("painel", v, { precos: true, gratuidadeConfirmada: true });
    const { page, srv } = ui;
    await page.getByRole("button", { name: /^Taxas e propinas/ }).first().click();
    const taxas = page.getByRole("dialog", { name: "Taxas e propinas" });
    await taxas.getByText("Descontos e atrasos").first().click();
    const opcao = taxas.getByLabel("Receber propinas em partes");
    await opcao.waitFor();
    assert.equal(await opcao.isChecked(), false, "vem desligada");
    await opcao.check();
    await taxas.getByText("Receber propinas em partes: Não → Sim").waitFor();
    assert.equal(await taxas.getByText(/Pode recalcular/).count(), 0, "esta opção não mexe nas propinas");
    await taxas.getByText("O que muda ao guardar").scrollIntoViewIfNeeded();
    await ui.foto("61-receber-em-partes");
    await taxas.getByRole("button", { name: "Guardar", exact: true }).click();
    await page.getByText("Descontos e atrasos guardados.").first().waitFor();
    assert.equal(srv.regras.aceita_pagamento_parcial, true);
    await ui.fechar();
  },

  async "Painel: o aviso de pagamento abre em modal e a fila não desaparece"(v) {
    const ui = await abrir("painel", v, { avisos: true });
    const { page } = ui;
    const endereco = page.url();
    await page.evaluate(() => { window.__painel = document.querySelector("main"); });
    await page.getByRole("link", { name: "Abrir" }).click();
    const fila = page.getByRole("dialog", { name: "Validar comprovativos" });
    await fila.getByText("Candidatura seleccionada").waitFor();
    assert.equal(page.url(), endereco, "não sai do painel");
    assert.equal(await page.evaluate(() => window.__fila[0].candidaturaId), "00000000-0000-4000-8000-000000000777");
    await fila.getByText("Aluno Sintético 2").locator("visible=true").first().waitFor();
    await ui.foto("46-aviso-em-modal");
    await fila.getByRole("heading", { name: "Recebimentos", exact: true }).evaluate((n) => { window.__titulo = n; });
    await fila.getByRole("button", { name: /Rejeitar/ }).locator("visible=true").first().click();
    await page.getByRole("radio").first().check();
    await page.getByRole("dialog").filter({ has: page.getByRole("radio") }).last().getByRole("button", { name: /rejei/i }).last().click();
    await fila.getByText("Aluno Sintético 1").first().waitFor({ state: "detached" });
    assert.ok(await page.evaluate(() => window.__titulo.isConnected), "a fila não remonta depois da decisão");
    assert.ok(await page.evaluate(() => window.__painel.isConnected), "o painel continua montado");
    await ui.fechar();
  },

  async "Painel: guardar um preço actualiza a lista no lugar"(v) {
    const ui = await abrir("painel", v, { precos: true, gratuidadeConfirmada: true });
    const { page, srv } = ui;
    await page.getByRole("button", { name: /^Taxas e propinas/ }).first().click();
    const taxas = page.getByRole("dialog", { name: "Taxas e propinas" });
    await taxas.getByText("20 000 Kz").or(taxas.getByText(/20.000 Kz/)).first().waitFor();
    await taxas.getByLabel("Pesquisar curso ou classe").fill("8.ª");
    const editar = taxas.getByRole("button", { name: "Editar" }).first();
    await editar.scrollIntoViewIfNeeded();
    await editar.evaluate((el) => {
      window.__linha = el;
      let caixa = el.parentElement;
      while (caixa && !(caixa.scrollHeight > caixa.clientHeight && /auto|scroll/.test(getComputedStyle(caixa).overflowY))) caixa = caixa.parentElement;
      window.__caixa = caixa; window.__topo = caixa?.scrollTop ?? 0;
    });
    const catalogos = () => srv.pedidos.filter((pedido) => /\/(classes|cursos)$/.test(pedido)).length;
    const antes = catalogos();
    await editar.click();
    const form = page.getByRole("dialog", { name: "Editar preços da classe" });
    await form.getByLabel(/Propina/).first().fill("21000");
    await form.getByRole("button", { name: "Guardar valores" }).click();
    await taxas.getByText(/21.000 Kz/).first().waitFor();
    assert.equal(catalogos(), antes, "não volta a pedir classes e cursos");
    assert.ok(await page.evaluate(() => window.__linha.isConnected), "a lista não é desmontada");
    assert.ok(await page.evaluate(() => Math.abs((window.__caixa?.scrollTop ?? 0) - window.__topo) < 120), "mantém a posição");
    assert.equal(await taxas.getByLabel("Pesquisar curso ou classe").inputValue(), "8.ª");
    await ui.foto("45-preco-guardado");
    await ui.fechar();
  },

  async "Painel: registar e anular uma saída de dinheiro"(v) {
    const ui = await abrir("painel", v);
    const { page, srv } = ui;
    await page.getByRole("button", { name: "Registar saída" }).waitFor();
    await ui.foto("49-painel-com-saidas");
    await page.getByRole("button", { name: "Registar saída" }).click();
    const modal = page.getByRole("dialog", { name: "Saídas" });
    await modal.getByLabel("Valor (Kz)").fill("5000");
    await modal.getByLabel("Motivo").fill("Papel para a secretaria");
    await modal.getByLabel("Recibo").setInputFiles({ name: "recibo.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 recibo") });
    await ui.foto("50-registar-saida");
    await page.keyboard.press("Escape");
    await modal.getByText("Há alterações por guardar.").waitFor();
    await modal.getByRole("button", { name: "Continuar" }).click();
    await modal.getByRole("button", { name: "Registar saída" }).click();
    await modal.getByRole("alert").waitFor();
    assert.equal(await modal.getByLabel("Valor (Kz)").inputValue(), "5000", "o erro não apaga o que foi escrito");
    await modal.getByRole("button", { name: "Registar saída" }).click();
    await modal.getByText("Saída registada.").waitFor();
    const numero = (corpo) => /name="pedido"\r\n\r\n([0-9a-f-]{36})/.exec(corpo)[1];
    assert.equal(numero(srv.saidasEnviadas[0]), numero(srv.saidasEnviadas[1]), "repetir é a mesma saída");
    assert.match(srv.saidasEnviadas[1], /name="recibo"/);
    await modal.getByText(/1.170.000,00 Kz/).waitFor();
    await ui.foto("51-saidas-do-mes");
    await modal.getByRole("button", { name: "Anular Conta da luz" }).click();
    await modal.getByLabel("Motivo da anulação").fill("Lançada duas vezes");
    await modal.getByRole("button", { name: "Anular saída" }).click();
    await modal.getByText("Anulada: Lançada duas vezes").waitFor();
    await modal.getByText(/1.245.000,00 Kz/).waitFor();
    await ui.foto("52-saida-anulada");
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "detached" });
    await ui.fechar();
  },

  async "Painel: funcionários e salários"(v) {
    const ui = await abrir("painel", v);
    const { page, srv } = ui;
    await page.getByRole("button", { name: /^Salários/ }).click();
    const modal = page.getByRole("dialog", { name: "Funcionários e salários" });
    await modal.getByText("Ana Professora").waitFor();
    await modal.getByText("Mais 1 pago à hora").waitFor();
    await ui.foto("53-salarios");
    await modal.getByRole("button", { name: "Editar Carlos Secretário" }).click();
    assert.equal(await modal.getByLabel("Nome").count(), 0, "o nome de quem tem conta não se escreve");
    await modal.getByLabel("Salário (Kz)").fill("150000");
    await modal.getByLabel("Alimentação por dia (Kz)").fill("1800");
    assert.equal(await modal.getByLabel("Descontar 3% para a Segurança Social").isChecked(), true);
    await page.keyboard.press("Escape");
    await modal.getByText("Há alterações por guardar.").waitFor();
    await modal.getByRole("button", { name: "Continuar" }).click();
    await ui.foto("54-definir-salario");
    await modal.getByRole("button", { name: "Guardar", exact: true }).click();
    await modal.getByRole("alert").waitFor();
    assert.equal(await modal.getByLabel("Salário (Kz)").inputValue(), "150000", "o erro não apaga o que foi escrito");
    await modal.getByRole("button", { name: "Guardar", exact: true }).click();
    await modal.getByText("Guardado.").waitFor();
    assert.equal(srv.fichas[0].id, srv.fichas[1].id, "repetir é a mesma ficha");
    assert.deepEqual([srv.fichas[1].alimentacao, srv.fichas[1].transporte, srv.fichas[1].descontaInss], ["1800", "", true]);
    await modal.getByText(/150.000,00 Kz por mês/).waitFor();
    await modal.getByRole("button", { name: "Novo funcionário" }).click();
    await modal.getByLabel("Nome").fill("Zito Guarda");
    await modal.getByLabel("Função").fill("Guarda");
    await modal.getByRole("button", { name: "Guardar", exact: true }).click();
    await modal.getByText("Zito Guarda").waitFor();
    assert.equal(srv.fichas.at(-1).salario, null, "sem valor não há salário");
    await modal.getByRole("button", { name: "Editar Ana Professora" }).click();
    await modal.getByRole("list", { name: "Salários registados" }).waitFor();
    await ui.foto("55-ficha-com-historico");
    const inicio = modal.getByLabel("A partir de");
    const mesActual = new Date().toISOString().slice(0, 7);
    assert.equal(await inicio.inputValue(), "2026-09", "mostra quando o salário começou");
    await modal.getByLabel("Salário (Kz)").fill("3000");
    assert.equal(await inicio.inputValue(), mesActual, "um aumento começa neste mês");
    await modal.getByLabel("Salário (Kz)").fill("2500");
    await inicio.selectOption("2026-10");
    await modal.getByRole("button", { name: "Guardar", exact: true }).click();
    await modal.getByText("Guardado.").waitFor();
    assert.deepEqual(srv.fichas.at(-1).salario, { tipo: "hora", valor: "2500", desde: "2026-10", corrige: "2026-09" }, "mudar só o mês corrige o início");
    await modal.getByRole("button", { name: "Editar Ana Professora" }).click();
    await modal.getByRole("button", { name: "Cancelar" }).click();
    await modal.getByLabel("Procurar funcionário").fill("zito");
    await modal.getByText("Ana Professora").waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "detached" });
    await ui.fechar();
  },

  async "Painel: pagar os salários do mês"(v) {
    const ui = await abrir("painel", v);
    const { page, srv } = ui;
    await page.getByRole("button", { name: /^Salários/ }).click();
    const modal = page.getByRole("dialog", { name: "Funcionários e salários" });
    await modal.getByRole("button", { name: "Pagar salários" }).click();
    await modal.getByRole("button", { name: /^Pagar 2 · 311.502,00 Kz$/ }).waitFor();
    assert.equal(await modal.getByLabel("Pagar a Bento Professor").isChecked(), false, "sem horas não se paga");
    await modal.getByLabel("Horas de Bento Professor").fill("10");
    await modal.getByLabel("Salário de Carlos Secretário").fill("140000");
    await modal.getByLabel("Imposto de Carlos Secretário").fill("999999");
    assert.equal(await modal.getByRole("button", { name: "Os descontos passam o salário" }).isDisabled(), true);
    await modal.getByLabel("Imposto de Carlos Secretário").fill("5000");
    assert.equal(await modal.getByLabel("Dias de Carlos Secretário").inputValue(), "22");
    assert.equal(await modal.getByLabel("Dias de Ana Professora").count(), 0, "sem subsídio não se pedem dias");
    await modal.getByRole("button", { name: /^Pagar 3 · 316.802,00 Kz$/ }).waitFor();
    await ui.foto("57-pagar-salarios");
    await page.keyboard.press("Escape");
    await modal.getByText("Há alterações por guardar.").waitFor();
    await modal.getByRole("button", { name: "Continuar" }).click();
    await modal.getByLabel("Mês dos salários").selectOption({ index: 3 });
    await modal.getByText("Há alterações por guardar.").first().waitFor();
    assert.equal(await modal.getByLabel("Salário de Carlos Secretário").inputValue(), "140000", "mudar de mês não deita fora o que se escreveu");
    await modal.getByRole("button", { name: "Continuar" }).first().click();
    await modal.getByLabel("Horas de Bento Professor").fill("0");
    assert.equal(await modal.getByLabel("Pagar a Bento Professor").isChecked(), false, "zero horas não se paga, nem impede os outros");
    await modal.getByRole("button", { name: /^Pagar 2 · / }).click();
    await modal.getByRole("alert").waitFor();
    await modal.getByRole("button", { name: /^Pagar 2 · 296.802,00 Kz$/ }).click();
    await modal.getByText("Pagamento registado. Está nas saídas do mês.").waitFor();
    assert.deepEqual(srv.folhas[0], srv.folhas[1], "repetir é o mesmo pagamento");
    assert.deepEqual(srv.folhas[1].linhas.map((linha) => [linha.valor, linha.horas, linha.salario, linha.dias, linha.imposto]), [["106250", "42.5", "106250", 0, ""], ["190552", null, "140000", 22, "5000"]]);
    await modal.getByText(/Já pago: 296.802,00 Kz/).waitFor();
    assert.equal(await modal.getByText(/^Pago em/).count(), 2);
    await ui.foto("58-salarios-pagos");
    await modal.getByRole("button", { name: "Recibo de Ana Professora" }).click();
    await modal.getByText("Não foi possível preparar o recibo. Tente novamente.").waitFor();
    for (const nome of ["Recibo de Ana Professora", "Todos os recibos"]) {
      const [ficheiro] = await Promise.all([page.waitForEvent("download"), modal.getByRole("button", { name: nome }).click()]);
      assert.match(ficheiro.suggestedFilename(), /^recibo-salario-\d{4}-\d{2}\.pdf$/);
    }
    assert.deepEqual(srv.recibos.map(Boolean), [true, true, false]);
    assert.equal(await modal.getByRole("button", { name: "Recibo de Bento Professor" }).count(), 0, "só quem recebeu tem recibo");
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "detached" });
    await ui.fechar();
  },

  async "Painel: recebido no mês e propinas por mês, até à turma a cobrar"(v) {
    const ui = await abrir("painel", v, { falharPropinas: true });
    const { page, srv } = ui;
    await page.getByRole("button", { name: /^Recebido no mês/ }).click();
    const recebido = page.getByRole("dialog", { name: "Recebido no mês" });
    await recebido.getByText("68 pagamentos").waitFor();
    assert.equal(await recebido.getByText(/1.250.000/).count(), 1, "o total é o do cartão");
    assert.equal(await recebido.getByRole("group", { name: "Período" }).count(), 0);
    assert.match(await recebido.getByRole("link", { name: "Exportar" }).getAttribute("href"), /days=\d{4}-\d{2}&/);
    await ui.foto("40-recebido-no-mes");
    assert.equal(await recebido.getByLabel("Mês").locator("option").count(), 12);
    await recebido.getByLabel("Forma de pagamento").selectOption("tpa");
    await recebido.getByText("20 pagamentos").waitFor();
    assert.match(await recebido.getByRole("link", { name: "Exportar" }).getAttribute("href"), /&metodo=tpa$/);
    await recebido.getByLabel("Tipo de pagamento").selectOption("outros");
    assert.match(await recebido.getByRole("link", { name: "Exportar" }).getAttribute("href"), /&metodo=tpa&tipo=outros$/);
    await ui.foto("40b-recebido-filtrado");
    await recebido.getByRole("button", { name: "Limpar filtros" }).click();
    await recebido.getByText("68 pagamentos").waitFor();
    await page.keyboard.press("Escape");
    await recebido.waitFor({ state: "detached" });

    await page.getByRole("button", { name: /^Propinas previstas no mês/ }).click();
    const propinas = page.getByRole("dialog", { name: "Propinas por mês" });
    await propinas.getByRole("button", { name: "Tentar novamente" }).click();
    await propinas.getByRole("table", { name: "Propinas de Dezembro de 2026, por turma" }).waitFor();
    await ui.foto("41-propinas-por-mes");
    assert.equal(await propinas.getByRole("button", { name: /^Cobrar a turma/ }).count(), 2, "turma em dia não leva a Cobranças");

    await propinas.getByLabel("Classe").selectOption("8.ª Classe");
    assert.equal(await propinas.getByRole("row").count(), 2);
    assert.equal(await propinas.getByText(/^300.000/).count(), 2, "o cartão soma só o que o filtro mostra");
    await propinas.getByLabel("Classe").selectOption("");
    await propinas.getByLabel("Situação").selectOption("em-dia");
    assert.equal(await propinas.getByRole("button", { name: /^Cobrar a turma/ }).count(), 0);
    await propinas.getByLabel("Situação").selectOption("atraso");
    await ui.foto("41b-propinas-filtradas");
    assert.equal(await propinas.getByRole("row").count(), 3);
    await propinas.getByRole("button", { name: "Limpar filtros" }).click();
    assert.equal(await propinas.getByRole("row").count(), 4);

    await page.evaluate(() => {
      const criar = document.createElement.bind(document);
      document.createElement = (tag, o) => {
        const e = criar(tag, o);
        if (tag === "iframe") queueMicrotask(() => { window.__papel = e.contentDocument.documentElement.outerHTML; });
        return e;
      };
    });
    await propinas.getByRole("button", { name: "Imprimir" }).click();
    const papel = await page.evaluate(() => window.__papel);
    assert.match(papel, /Propinas de Dezembro de 2026/);
    assert.match(papel, /Escola Sintética · Ano lectivo 2026\/2027/);
    assert.equal((papel.match(/<tr>/g) ?? []).length, 5);
    const folha = await page.context().newPage();
    await folha.setContent(papel);
    await folha.screenshot({ path: `${process.env.EVIDENCE_DIR}/42-folha-${v}.png` });
    await folha.close();
    const [excel] = await Promise.all([page.waitForEvent("download"), propinas.getByRole("button", { name: "Excel" }).click()]);
    assert.equal(excel.suggestedFilename(), "propinas-2026-12.xlsx");

    await propinas.getByLabel("Mês").selectOption("2026-11");
    await propinas.getByRole("table", { name: "Propinas de Novembro de 2026, por turma" }).waitFor();
    await propinas.getByLabel("Mês").selectOption("2027-01");
    await propinas.getByRole("table", { name: "Propinas de Janeiro de 2027, por turma" }).waitFor();
    await propinas.getByRole("button", { name: "Cobrar a turma 7.ª A" }).click();
    const cobrancas = page.getByRole("dialog", { name: "Cobranças" });
    await cobrancas.getByText("Devedor 001").waitFor();
    assert.equal(srv.turmaPedida, "00000000-0000-4000-8000-000000000011");
    await cobrancas.getByRole("button", { name: "Avisar 50 alunos" }).waitFor();
    await ui.foto("43-cobrancas-da-turma");
    await cobrancas.getByRole("button", { name: "Propinas por mês" }).click();
    await page.getByRole("table", { name: "Propinas de Janeiro de 2027, por turma" }).waitFor();
    await ui.fechar();

    const fora = await abrir("propinas-mes", v);
    const ligacao = fora.page.getByRole("link", { name: "Cobrar a turma 7.ª A" });
    await ligacao.waitFor();
    assert.match(await ligacao.getAttribute("href"), /\?ano_letivo_id=[^&]+&turma_id=00000000-0000-4000-8000-000000000011$/);
    await fora.fechar();
  },

  async "Pedagógico e Direcção académica: sem operações financeiras"(v) {
    for (const superficie of ["pedagogico", "direccao"]) {
      const ui = await abrir(superficie, v);
      await ui.page.getByRole("button", { name: "Perfil académico" }).waitFor();
      assert.equal(await ui.page.getByRole("button", { name: /Financeiro|Pagar|Regularizar/ }).count(), 0);
      assert.equal(await ui.barra.count(), 0);
      assert.ok(!ui.srv.pedidos.some((p) => /pagamentos|recibos|servicos_escola|get_aluno_dossier/.test(p)), "sem leituras financeiras");
      await ui.foto(`9-${superficie}`);
      await ui.fechar();
    }
  },
};

const tarefas = Object.keys(cenarios).flatMap((nome) => Object.keys(viewports).map((v) => ({ nome, v })))
  .filter(({ nome, v }) => !process.env.SO || `${v} ${nome}`.includes(process.env.SO));
let falhas = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let t = tarefas.shift(); t; t = tarefas.shift()) {
    try {
      await cenarios[t.nome](t.v);
      console.log(`ok    ${t.v} · ${t.nome}`);
    } catch (e) {
      falhas += 1;
      console.log(`FALHA ${t.v} · ${t.nome}\n      ${String(e.message).slice(0, 700)}`);
    }
  }
}));
await browser.close();
process.exitCode = falhas ? 1 : 0;
