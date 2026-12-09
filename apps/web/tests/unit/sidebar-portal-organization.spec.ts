import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { sidebarConfig } from "../../src/lib/sidebarNav";

const expected = {
  admin: [
    ["", "Dashboard"],
    ["Gestão escolar", "Alunos", "Matrículas", "Turmas", "Professores"],
    ["Académico", "Académico", "Horários", "Virada do ano letivo", "Documentos Oficiais"],
    ["Financeiro", "Fecho diário", "Taxas e propinas", "Políticas financeiras"],
    ["Comunicação", "KLASSE Connect", "Avisos", "Comunicações"],
    ["Gestão", "Relatórios", "Central IA", "Configurações"],
  ],
  secretaria: [
    ["", "Dashboard"],
    ["Gestão escolar", "Alunos", "Admissões", "Turmas", "Acesso ao Portal"],
    ["Académico", "Operações Acadêmicas", "Horários", "Calendário"],
    ["Financeiro", "Recebimentos", "Fecho diário"],
    ["Documentação", "Documentos Oficiais"],
    ["Comunicação", "Comunicações"],
    ["Gestão", "Relatórios", "Histórico de Importações", "Exportações"],
  ],
  financeiro: [
    ["", "Dashboard"],
    ["Operações", "Pagamentos", "Candidaturas"],
    ["Gestão financeira", "Tabelas", "Relatórios", "Fiscal & Compliance"],
    ["Gestão escolar", "Turmas & Alunos"],
    ["Académico", "Calendário escolar", "Reclassificação de Finalistas", "Pendências pós-virada"],
    ["Comunicação", "WhatsApp KLASSE"],
  ],
} as const;

for (const role of Object.keys(expected) as (keyof typeof expected)[]) {
  test(role + " preserves the dashboard and contiguous institutional sections", () => {
    const items = sidebarConfig[role]!;
    assert.deepEqual(items.map(item => [item.section ?? "", item.label]),
      expected[role].flatMap(([section, ...labels]) => labels.map(label => [section, label])));
  });
}

test("admin retains the existing conditional academic rollover menu", () => {
  const wizard = sidebarConfig.admin!.find(item => item.label === "Virada do ano letivo");
  assert.equal(wizard?.whenAcademicYearRollover, true);
});

test("admin shell displays the Pedagógico label without changing its internal role", () => {
  const shell = readFileSync(new URL("../../src/components/layout/klasse/AppShell.tsx", import.meta.url), "utf8");
  assert.match(shell, /admin: \{ title: "Pedagógico", subtitle: "Portal pedagógico" \}/);
  assert.ok(sidebarConfig.admin?.length);
  assert.match(shell, /portalTitle=\{topbarLabels\?\.title\}/);
});

test("direction dashboard and shell use the same visible institutional title", () => {
  const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
  assert.match(read("components/layout/klasse/AppShell.tsx"), /operacoes: \{ title: "Direção"/);
  assert.match(read("components/layout/escola-admin/EscolaAdminDashboardContent.tsx"), /isOperacoes \? "Direção" : dashboardTitle/);
  assert.match(read("components/aluno/DossierHeader.tsx"), /\? "Direção"/);
});
