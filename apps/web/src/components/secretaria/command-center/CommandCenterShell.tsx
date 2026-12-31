"use client";

import { useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { ArrowLeft, ArrowLeftRight, Keyboard, X } from "lucide-react";

import { OperacaoNoContexto } from "@/components/ui/operacao-no-contexto";
import { CommandCenterActionBar } from "@/components/secretaria/command-center/CommandCenterActionBar";
import { type BalcaoActionId } from "@/lib/balcao/action-registry";

const QuickDocHub = dynamic(() => import("@/components/secretaria/QuickDocHub"), { ssr: false });

export type CommandCenterStudent = {
  id: string;
  label: string;
  subtitle?: string | null;
};

type Props = {
  variant: "modal" | "page";
  escolaId?: string;
  student: CommandCenterStudent | null;
  activeAction: BalcaoActionId;
  onActionChange: (actionId: BalcaoActionId) => void;
  pendingActions?: ReadonlyArray<BalcaoActionId>;
  shortcuts?: { enabled: boolean; setEnabled: (enabled: boolean) => void };
  onSwitchStudent?: () => void;
  onClose?: () => void;
  leading?: ReactNode;
  trailing?: ReactNode;
  aboveActions?: ReactNode;
  academicOnly?: boolean;
  /** Limita os separadores; as listas de turmas ficam só no conjunto completo. */
  actions?: ReadonlyArray<BalcaoActionId>;
  children: ReactNode;
};

export function CommandCenterShell({
  variant,
  escolaId,
  student,
  activeAction,
  onActionChange,
  pendingActions = [],
  shortcuts,
  onSwitchStudent,
  onClose,
  leading,
  trailing,
  aboveActions,
  academicOnly = false,
  actions,
  children,
}: Props) {
  const [rosterOpen, setRosterOpen] = useState(false);
  const mostrarListas = rosterOpen && !academicOnly && Boolean(escolaId);
  const studentSubtitle = student?.subtitle?.trim();
  const header = (
    <>
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          {leading}
          <div className="min-w-0">
            <h1 className="truncate text-lg font-semibold text-foreground">
              {activeAction === "enrollment" ? "Nova matrícula" : activeAction === "admissions" ? "Admissões" : (student?.label || "Atendimento")}
            </h1>
            {(activeAction !== "enrollment" && activeAction !== "admissions" && studentSubtitle) ? (
              <p className="mt-0.5 truncate text-xs text-muted-foreground">{studentSubtitle}</p>
            ) : !student && activeAction !== "enrollment" && activeAction !== "admissions" ? (
              <p className="mt-0.5 text-xs text-muted-foreground">Selecione um aluno</p>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          {shortcuts && (
            <button type="button" onClick={() => shortcuts.setEnabled(!shortcuts.enabled)}
              aria-pressed={shortcuts.enabled}
              aria-label={shortcuts.enabled ? "Desativar atalhos do Balcão" : "Ativar atalhos do Balcão"}
              title="Ctrl+Alt+Shift+F: pesquisar aluno · Ctrl+Alt+Shift+T: trocar aluno"
              className="inline-flex min-h-9 items-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-medium text-muted-foreground transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber">
              <Keyboard className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Atalhos {shortcuts.enabled ? "ligados" : "desligados"}</span>
              <span className="sm:hidden">Atalhos</span>
            </button>
          )}
          {student && activeAction !== "enrollment" && activeAction !== "admissions" && onSwitchStudent ? (
            <button
              type="button"
              onClick={onSwitchStudent}
              className="inline-flex min-h-9 items-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-bold text-foreground transition hover:border-amber hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber"
              aria-label={`Trocar aluno em atendimento: ${student.label}`}
            >
              <ArrowLeftRight className="h-4 w-4" />
              <span className="hidden sm:inline">Trocar aluno</span>
              <span className="sm:hidden">Trocar</span>
            </button>
          ) : null}
          {trailing}
          {variant === "modal" && onClose ? (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-muted-foreground transition hover:bg-muted hover:text-foreground"
              aria-label="Fechar central de atendimento"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </div>

      {aboveActions}


      {!academicOnly && <CommandCenterActionBar
        value={activeAction}
        onChange={(next) => { setRosterOpen(false); onActionChange(next); }}
        rosterActive={mostrarListas}
        label={activeAction === "enrollment" ? "Novo atendimento" : activeAction === "admissions" ? "Candidaturas" : student ? "Atendimento" : "Iniciar"}
        hasStudent={Boolean(student)}
        pendingActions={pendingActions}
        actions={actions}
        onOpenRoster={escolaId && !actions ? () => setRosterOpen(true) : undefined}
      />}
    </>
  );

  // As listas trocam a vista do atendimento, que continua montado por trás.
  const conteudo = (
    <OperacaoNoContexto.Provider value>
      {mostrarListas && escolaId ? (
        <section aria-label="Listas de turmas" className="space-y-4">
          <div>
            <button type="button" onClick={() => setRosterOpen(false)}
              className="-ml-1 mb-1 inline-flex min-h-9 items-center gap-1.5 rounded-lg px-1 text-xs font-bold text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Voltar ao atendimento
            </button>
            <h2 className="text-base font-semibold text-foreground">Listas de turmas</h2>
            <p className="text-xs text-muted-foreground">Selecione o ano letivo, a turma e o formato de emissão.</p>
          </div>
          <QuickDocHub escolaId={escolaId} initialNominal nominalOnly />
        </section>
      ) : null}
      <div hidden={mostrarListas}>{children}</div>
    </OperacaoNoContexto.Provider>
  );

  if (variant === "modal") {
    return (
      <div
        className="fixed inset-0 z-[70] flex items-center justify-center bg-klasse-dark/45 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-sm sm:p-5"
        role="dialog"
        data-balcao-workspace-modal=""
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented) return;
          if ((event.target as HTMLElement).closest?.('[role="dialog"]') !== event.currentTarget) return;
          event.preventDefault();
          event.stopPropagation();
          if (mostrarListas) { setRosterOpen(false); return; }
          onClose?.(); // Balcão validates unsaved work before actually closing.
        }}
        aria-modal="true"
        aria-label={`KLASSE · Central de atendimento — ${activeAction === "enrollment" ? "Nova matrícula" : activeAction === "admissions" ? "Admissões" : student?.label || "Atendimento"}`}
      >
        <button
          type="button"
          className="absolute inset-0 cursor-default"
          onClick={onClose}
          aria-label="Fechar central de atendimento"
        />
        <div className="relative flex h-[min(94dvh,calc(100dvh-1rem))] w-full max-w-[1540px] min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
          <header className="flex shrink-0 flex-col gap-3 border-b border-border bg-card px-4 py-3 sm:px-6 sm:py-4">
            {header}
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto bg-muted/60">
            <div className="mx-auto min-h-full w-full max-w-[1440px] px-3 py-4 sm:px-5 sm:py-6 xl:px-8">
              {conteudo}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-w-0 bg-muted pb-6 sm:pb-8">
      <header className="relative z-20 border-b border-border bg-card/90 px-3 py-3 backdrop-blur sm:px-5 lg:px-6 2xl:px-8">
        <div className="mx-auto flex w-full max-w-[1440px] min-w-0 flex-col gap-3">
          {header}
        </div>
      </header>
      <main className="mx-auto mt-4 w-full max-w-[1440px] min-w-0 px-3 sm:mt-5 sm:px-5 lg:px-6 2xl:px-8">
        {conteudo}
      </main>
    </div>
  );
}

export default CommandCenterShell;
