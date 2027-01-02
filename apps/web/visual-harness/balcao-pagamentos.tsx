import React from "react";
import { createRoot } from "react-dom/client";
import BalcaoPageClient from "../src/app/secretaria/balcao/BalcaoPageClient";
import { BalcaoWorkspace } from "../src/components/secretaria/BalcaoWorkspace";
import { BuscaBalcaoRapido } from "../src/components/secretaria/BuscaBalcaoRapido";
import { FinanceiroDashboard } from "../src/components/financeiro/FinanceiroDashboard";
import { FinanceiroModais } from "../src/components/financeiro/FinanceiroModais";
import { PropinasPorMes } from "../src/components/financeiro/PropinasPorMes";
import { setSetupStateAuthScope } from "../src/lib/setupStateClient";
import { aFazerAgora } from "../src/lib/financeiro/a-fazer-agora";
import type { PainelFinanceiro } from "../src/lib/financeiro/painel";
import CarteiraCobrancasClient from "../src/app/escola/[id]/(portal)/financeiro/cobrancas/CarteiraCobrancasClient";
import AcademicStepFinancial from "../src/components/escola/onboarding/AcademicStepFinancial";
import AlunoMigrationWizard from "../src/app/migracao/alunos/wizard";
import { POR_COMECAR } from "../src/lib/financeiro/inicio-cobranca";
import { ConciliacaoBancaria } from "../src/components/financeiro/ConciliacaoBancaria";
import { FeedbackProvider } from "../src/components/feedback/FeedbackSystem";
import "./fixture.css";
import "../src/app/globals.css";

/**
 * Componentes reais dos balcões. Toda a rede é simulada pelo teste
 * scripts/visual/balcao-pagamentos.mjs; nenhum pagamento sai do browser.
 */
const escolaId = "00000000-0000-4000-8000-000000000402";
const aluno = { id: "00000000-0000-4000-8000-000000000401", label: "Aluno Sintético" };
const superficie = new URLSearchParams(window.location.search).get("superficie") ?? "secretaria-modal";

// O preçário só lê com uma sessão identificada, como no portal.
setSetupStateAuthScope("fixture-actor", false, "fixture-actor");

const pendente = !new URLSearchParams(window.location.search).has("emdia");
const painel = {
  agora: aFazerAgora({ hoje: "2026-10-15", porValidar: pendente ? 3 : 0, porConciliar: pendente ? 12 : 0, inicioPorDefinir: new URLSearchParams(window.location.search).has("semInicio"), divida: pendente ? { total: 380000, alunos: 9 } : { total: 0, alunos: 0 },
    caixa: { porCorrigir: [], porAprovar: [], porFechar: pendente ? ["2026-10-14", "2026-10-15"] : [] } }),
  ano: { id: "00000000-0000-4000-8000-000000000026", ano: 2026, activo: true }, inicioCobranca: new URLSearchParams(window.location.search).has("semInicio") ? "por-comecar" : pendente ? null : "2027-02", estado: null,
  caixaDia: { total: 45000, quantidade: 2 }, recebidoMes: 1250000, saidas: { total: 75000, podeRegistar: true }, salarios: true, previstoMes: 900000,
  divida: { total: 380000, alunos: 9 }, pagamentos: [], devedores: [],
  avisos: new URLSearchParams(window.location.search).has("avisos") ? [{
    id: "aviso-1", escola_id: escolaId, titulo: "Pagamento aguardando compensação", mensagem: null, lida: false, tipo: "candidatura_pagamento",
    target_role: "financeiro", created_at: "2026-10-01T09:00:00.000Z", link_acao: "/financeiro/candidaturas?candidatura=00000000-0000-4000-8000-000000000777",
  }] : [],
} satisfies PainelFinanceiro;

function PrecosDoOnboarding() {
  const [inicio, setInicio] = React.useState(POR_COMECAR);
  const [dia, setDia] = React.useState<number | null>(null);
  const nada = () => {};
  return <main className="mx-auto max-w-5xl p-6"><AcademicStepFinancial valorMatricula={5000} onValorMatriculaChange={nada} valorMensalidade={15000} onValorMensalidadeChange={nada}
    dueMode="common" onDueModeChange={nada} commonDueDay={dia} onCommonDueDayChange={setDia} specificDueDays={{}} onSpecificDueDayChange={nada} onApplyDueDayToAllScopes={nada}
    existingDue={{ status: "loaded", commonDay: null, currentDayByScopeId: {}, existingRuleCount: 0 }} generalDueDay={null} onGeneralDueDayChange={nada}
    inicioCobranca={inicio} onInicioCobrancaChange={setInicio} mesesDeCobranca={["2026-09", "2026-10", "2026-11"]} inicioDefinido={new URLSearchParams(window.location.search).has("emdia") ? "2026-10" : null}
    pricingRules={[]} onPricingRuleChange={nada} onApplyDefaultsToAll={nada} /></main>;
}

const superficies: Record<string, () => React.ReactNode> = {
  // Balcão da Secretaria, sob a barra superior fixa do portal.
  "secretaria-pagina": () => <>
    <header className="sticky top-0 z-30 h-16 border-b border-border bg-background" />
    <BalcaoPageClient escolaId={escolaId} escolaParam="escola-de-testes" userScope="fixture-actor" />
  </>,
  "secretaria-modal": () => <BalcaoWorkspace open userScope="fixture-actor" escolaId={escolaId} aluno={aluno} actionId="payment" onClose={() => { document.title = "balcão fechado"; }} />,
  "admissoes": () => <BalcaoWorkspace open userScope="fixture-actor" escolaId={escolaId} aluno={aluno} actionId="admissions" onClose={() => { document.title = "balcão fechado"; }} />,
  "nova-matricula": () => <BalcaoWorkspace open userScope="fixture-actor" escolaId={escolaId} aluno={aluno} actionId="enrollment" onClose={() => { document.title = "balcão fechado"; }} />,
  // Entradas que ainda não fornecem identidade (dashboard e busca rápida).
  "sem-identidade": () => <BalcaoWorkspace open escolaId={escolaId} aluno={aluno} actionId="payment" onClose={() => {}} />,
  // Pesquisa do painel do Financeiro e o balcão que ela abre.
  "financeiro": () => <section className="m-4 min-h-96 rounded-xl border border-border bg-card p-5 shadow-sm">
    <h2 className="mb-4 text-base font-semibold text-foreground">Receber pagamento</h2>
    <BuscaBalcaoRapido inline area="financeiro" userScope="fixture-actor" escolaId={escolaId} initialAction="payment" />
  </section>,
  // O painel inteiro, para provar o que cada cartão abre.
  "painel": () => <FinanceiroModais escolaId={escolaId} anoLetivoId="00000000-0000-4000-8000-000000000026" podeGerirPrecos={new URLSearchParams(window.location.search).has("precos")} alunoAberto={null} extrato={null}>
    <main className="space-y-6 p-6"><FinanceiroDashboard escolaId={escolaId} userId="fixture-actor" painel={painel} /></main>
  </FinanceiroModais>,
  "propinas-mes": () => <main className="p-6"><PropinasPorMes escolaId={escolaId} /></main>,
  "cobrancas": () => <main className="p-6"><CarteiraCobrancasClient schoolId={escolaId} /></main>,
  "onboarding-precos": () => <PrecosDoOnboarding />,
  "importacao": () => <AlunoMigrationWizard />,
  "conciliacao": () => <main className="p-6"><ConciliacaoBancaria /></main>,
  "pedagogico": () => <BalcaoWorkspace open academicOnly userScope="fixture-actor" escolaId={escolaId} aluno={aluno} onClose={() => {}} />,
  "direccao": () => <BalcaoWorkspace open academicOnly variant="page" userScope="fixture-actor" escolaId={escolaId} aluno={aluno} />,
};

createRoot(document.getElementById("root")!).render(
  <FeedbackProvider>{superficies[superficie]?.() ?? "Superfície desconhecida"}</FeedbackProvider>,
);
