import React from "react";
import { createRoot } from "react-dom/client";
import BalcaoPageClient from "../src/app/secretaria/balcao/BalcaoPageClient";
import { BalcaoWorkspace } from "../src/components/secretaria/BalcaoWorkspace";
import { BuscaBalcaoRapido } from "../src/components/secretaria/BuscaBalcaoRapido";
import CarteiraCobrancasClient from "../src/app/escola/[id]/(portal)/financeiro/cobrancas/CarteiraCobrancasClient";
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
  "cobrancas": () => <main className="p-6"><CarteiraCobrancasClient schoolId={escolaId} /></main>,
  "conciliacao": () => <main className="p-6"><ConciliacaoBancaria /></main>,
  "pedagogico": () => <BalcaoWorkspace open academicOnly userScope="fixture-actor" escolaId={escolaId} aluno={aluno} onClose={() => {}} />,
  "direccao": () => <BalcaoWorkspace open academicOnly variant="page" userScope="fixture-actor" escolaId={escolaId} aluno={aluno} />,
};

createRoot(document.getElementById("root")!).render(
  <FeedbackProvider>{superficies[superficie]?.() ?? "Superfície desconhecida"}</FeedbackProvider>,
);
