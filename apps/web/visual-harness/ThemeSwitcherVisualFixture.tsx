import { useState } from "react";
import { ThemeProvider } from "../src/components/providers/ThemeProvider";
import ThemeToggle from "../src/components/ThemeToggle";
import ThemePreferences from "../src/components/ThemePreferences";
import { Activity } from "lucide-react";
import { OperationalMetricCard } from "../src/components/shared/OperationalMetricCard";
import { ModalShell } from "../src/components/ui/ModalShell";
import ChartsSection from "../src/components/super-admin/ChartsSection";
import { ReportDetails } from "../src/components/super-admin/OperationalReport";
import { PORTAL_PAGE_INSET } from "../src/lib/layout/portal-page";
import { SchoolsTable } from "../src/components/super-admin/escolas/SchoolsTable";
import type { School } from "../src/components/super-admin/escolas/types";

const fixtureSchool: School = {
  id: "00000000-0000-4000-8000-000000000001", name: "Escola de teste",
  status: "suspensa", plan: "Profissional", lastAccess: null, students: 0,
  teachers: 0, city: "Luanda", state: "Luanda", email: "", telefone: "", responsavel: "Responsável de teste",
};
const noop = () => {};

function SuperAdminThemeFixture() {
  const [open, setOpen] = useState(false);
  return <ThemeProvider>
    <main className={PORTAL_PAGE_INSET + " space-y-4 bg-background text-foreground"} data-testid="super-admin-theme-frame">
      <h1 className="text-xl font-semibold">Super Admin</h1>
      <ThemeToggle />
      <ThemePreferences />
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <OperationalMetricCard label="Utilizadores activos · 5 min" value={0} icon={Activity}
          onClick={() => setOpen(true)} dialogOpen={open} />
        <OperationalMetricCard label="Falhas na fila de processamento" value={null} icon={Activity} />
      </div>
      <div data-testid="super-admin-chart-error"><ChartsSection /></div>
      <section aria-label="Escolas de exemplo" data-testid="super-admin-school-table" className="min-w-0">
        <SchoolsTable schools={[fixtureSchool]} progress={{}} loading={false} editingId={null} editForm={{}} saving={null}
          onEdit={noop} onSave={noop} onCancel={noop} onInputChange={noop} onViewDetails={noop}
          onEnterPortal={noop} onSendBilling={noop} onSuspend={noop} onDelete={noop} />
      </section>
      <ModalShell open={open} title="Utilização do produto" onClose={() => setOpen(false)} size="wide" mobileFullscreen>
        <ReportDetails report={{ section: "usage", data: { visits: 3, people: 2, ranking: [{ portal: "professor", entity: "home", views: 3, people: 2 }], desk: { started: 1, closed: 1, cancelled: 0 } } }} />
      </ModalShell>
    </main>
  </ThemeProvider>;
}

/**
 * Synthetic visual contract exercising the real theme provider and KLASSE
 * design tokens. It never requests or represents data from a real school.
 */
export default function ThemeSwitcherVisualFixture() {
  const [detailsOpen, setDetailsOpen] = useState(false);
  if (new URLSearchParams(window.location.search).get("portal") === "super-admin") return <SuperAdminThemeFixture />;
  return (
    <ThemeProvider>
      <main className="min-h-screen w-full min-w-0 bg-background p-3 text-foreground sm:p-6" data-testid="theme-surface">
        <div className="mx-auto max-w-5xl space-y-5">
          <div className="rounded-xl border border-border bg-card p-4 sm:p-6" data-testid="operations-card">
            <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h1 className="text-xl font-bold text-foreground">KLASSE · Aparência operacional</h1>
                <p className="text-sm text-muted-foreground">Dados sintéticos para homologação de tema.</p>
              </div>
              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                <ThemeToggle />
                <ThemePreferences />
              </div>
            </div>
            <div className="mt-4 rounded-xl border border-border bg-muted p-3 text-foreground" data-testid="operations-muted">
              A escolha do tema não altera notas, pagamentos ou permissões.
            </div>
          </div>

          <section aria-label="Indicadores e estado financeiro" className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <article className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-sm" data-testid="operations-stat">
              <p className="text-sm text-muted-foreground">Matrículas confirmadas</p>
              <p className="mt-1 text-2xl font-semibold text-foreground">128</p>
            </article>
            <article className="min-w-0 rounded-xl border border-border bg-rose-50 p-4 text-rose-900 shadow-sm dark:border-rose-900/50 dark:bg-rose-950 dark:text-rose-100"
              data-testid="operations-overdue">
              <p className="text-sm font-semibold">Propinas vencidas</p>
              <p className="mt-1 text-xl font-bold">5.000 Kz</p>
            </article>
            <article className="min-w-0 rounded-xl border border-border bg-emerald-50 p-4 text-emerald-900 shadow-sm dark:border-emerald-900/50 dark:bg-emerald-950 dark:text-emerald-100"
              data-testid="operations-success">
              <p className="text-sm font-semibold">Pagamento confirmado</p>
              <p className="mt-1 text-xl font-bold">2.000 Kz</p>
            </article>
          </section>

          <section className="min-w-0 rounded-xl border border-border bg-card p-3 sm:p-5" data-testid="operations-table-card">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-foreground">Turmas · Estado académico</h2>
              <button type="button" onClick={() => setDetailsOpen(true)}
                className="rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-klasse-gold"
                data-testid="operations-open-modal">
                Ver situação
              </button>
            </div>
            <div className="min-w-0 max-w-full overflow-x-auto rounded-xl border border-border" tabIndex={0} role="region" aria-label="Tabela de situação académica" data-testid="operations-table-scroll">
              <table className="w-full min-w-[540px] border-collapse bg-card text-sm text-foreground" data-testid="operations-table">
                <thead className="bg-muted text-foreground">
                  <tr>
                    <th scope="col" className="p-3 text-left font-semibold">Aluno</th>
                    <th scope="col" className="p-3 text-left font-semibold">Turma</th>
                    <th scope="col" className="p-3 text-left font-semibold">Situação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-card text-foreground">
                  <tr><td className="p-3">Aluno de exemplo A</td><td className="p-3">6.ª A</td>
                    <td className="p-3"><span className="font-semibold text-rose-800 dark:text-rose-300">Por regularizar</span></td></tr>
                  <tr><td className="p-3">Aluno de exemplo B</td><td className="p-3">5.ª B</td>
                    <td className="p-3"><span className="font-semibold text-emerald-800 dark:text-emerald-300">Concluída</span></td></tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>
        {detailsOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-6"
            data-testid="operations-backdrop">
            <section role="dialog" aria-modal="true" aria-labelledby="operations-modal-title"
              className="w-full max-w-md rounded-xl border border-border bg-card p-5 text-foreground shadow-xl"
              data-testid="operations-modal">
              <h2 id="operations-modal-title" className="text-lg font-semibold">Situação financeira</h2>
              <p className="mt-2 text-sm text-muted-foreground">Verificação sintética de contraste e responsividade.</p>
              <p className="mt-3 rounded-xl border border-border bg-muted p-3 text-foreground"
                data-testid="operations-modal-content">Nenhum dado real é apresentado.</p>
              <button type="button" onClick={() => setDetailsOpen(false)}
                className="mt-4 rounded-xl border border-border bg-card px-4 py-2 font-semibold text-foreground hover:bg-muted"
                data-testid="operations-close-modal">Fechar</button>
            </section>
          </div>
        )}
      </main>
    </ThemeProvider>
  );
}
