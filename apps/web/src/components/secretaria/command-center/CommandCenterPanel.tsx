"use client";

import { useState } from "react";
import dynamic from "next/dynamic";

import { AlunoProfilePanel } from "@/components/secretaria/AlunoProfilePanel";
import BalcaoAtendimento, {
  type AlunoDossier,
} from "@/components/secretaria/BalcaoAtendimento";
import {
  getBalcaoAction,
  type BalcaoActionId,
} from "@/lib/balcao/action-registry";

// Only the frequent reception/payment workspace is included in the initial
// route. Large matrícula, profile and grade modules load on first use.
const AdmissoesInboxClient = dynamic(() => import("@/components/secretaria/AdmissoesInboxClient"), {
  ssr: false,
  loading: () => <div role="status" className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">A carregar candidaturas...</div>,
});

const AdmissaoWizardClient = dynamic(() => import("@/components/secretaria/AdmissaoWizardClient"), {
  ssr: false,
  loading: () => <p role="status" className="p-5 text-sm text-muted-foreground">A abrir nova matrícula...</p>,
});
const CommandCenterStudentDossier = dynamic(() => import("@/components/secretaria/command-center/CommandCenterStudentDossier").then(m => m.CommandCenterStudentDossier), {
  ssr: false,
  loading: () => <p role="status" className="p-5 text-sm text-muted-foreground">A abrir perfil integral...</p>,
});
const PautaRapidaModal = dynamic(() => import("@/components/secretaria/PautaRapidaModal").then(m => m.PautaRapidaModal), {
  ssr: false,
  loading: () => <p role="status" className="p-5 text-sm text-muted-foreground">A abrir lançamento de notas...</p>,
});

const ExtratoBalcao = dynamic(() => import("@/components/financeiro/ExtratoBalcao").then(m => m.ExtratoBalcao), {
  ssr: false,
  loading: () => <p role="status" className="p-5 text-sm text-muted-foreground">A abrir o extracto...</p>,
});

type Props = {
  escolaId: string;
  draftScope?: string | null;
  alunoId?: string | null;
  turmaId?: string | null;
  turmaLabel?: string | null;
  actionId: BalcaoActionId;
  visible?: boolean;
  refreshRevision?: number;
  inModal?: boolean;
  returnTo?: string | null;
  /** Balcão do Financeiro: cobra e consulta, sem levar a operações da Secretaria. */
  soFinanceiro?: boolean;
  onActionChange: (actionId: BalcaoActionId) => void;
  onAlunoSelected?: (aluno: AlunoDossier | null) => void;
  onSuccess?: (alunoId?: string) => void;
};

export function CommandCenterPanel({
  escolaId,
  draftScope,
  alunoId,
  turmaId = null,
  turmaLabel = null,
  actionId,
  visible = true,
  refreshRevision = 0,
  inModal = false,
  returnTo = null,
  soFinanceiro = false,
  onActionChange,
  onAlunoSelected,
  onSuccess,
}: Props) {
  const action = getBalcaoAction(actionId);
  const [profileRefreshKey, setProfileRefreshKey] = useState(0);
  const handleProfileSuccess = () => {
    setProfileRefreshKey((value) => value + 1);
    onSuccess?.();
  };

  if (action.panel === "admissions") {
    return (
      <AdmissoesInboxClient
        escolaId={escolaId}
        embedded
        inModal={inModal}
        onNewAdmission={() => onActionChange("enrollment")}
      />
    );
  }

  if (action.panel === "enrollment") {
    return (
      <AdmissaoWizardClient
        escolaId={escolaId}
        draftScope={draftScope}
        embedded
        modalContext={inModal}
        newCandidateOnly
        onSuccess={(newAlunoId) => onSuccess?.(newAlunoId)}
        onActionChange={onActionChange}
      />
    );
  }

  if (!alunoId) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center">
        <p className="text-sm font-black text-foreground">Selecione um aluno</p>
      </div>
    );
  }

  if (action.panel === "statement") {
    return (
      <ExtratoBalcao
        key={alunoId}
        escolaId={escolaId}
        alunoId={alunoId}
        refreshRevision={refreshRevision}
        onReceber={() => onActionChange("payment")}
        onAlterado={onSuccess ? () => onSuccess() : undefined}
      />
    );
  }

  if (action.panel === "profile") {
    return (
      <section className="min-w-0 space-y-3" aria-label="Perfil integral do aluno">
        <CommandCenterStudentDossier
          key={alunoId}
          escolaId={escolaId}
          alunoId={alunoId}
          refreshKey={profileRefreshKey + refreshRevision}
          onPagar={() => onActionChange("payment")}
          onFinanceiroAlterado={onSuccess ? () => onSuccess() : undefined}
        />
        <details className="group min-w-0 rounded-xl border border-border bg-card">
          <summary className="cursor-pointer px-4 py-3 text-xs font-semibold text-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber sm:px-5">
            Editar dados pessoais
          </summary>
          <div className="min-w-0 border-t border-border p-3 sm:p-5">
            <AlunoProfilePanel alunoId={alunoId} onSuccess={handleProfileSuccess} />
          </div>
        </details>
      </section>
    );
  }

  if (action.panel === "grade") {
    return (
      <PautaRapidaModal
        initialTurmaId={turmaId ?? undefined}
        initialTurmaLabel={turmaLabel ?? undefined}
        lockTurma={Boolean(turmaId)}
        focusAlunoId={alunoId}
        hideNavigation
      />
    );
  }

  return (
    <BalcaoAtendimento
      escolaId={escolaId}
      draftScope={draftScope}
      selectedAlunoId={alunoId}
      showSearch={false}
      embedded
      view={action.balcaoView ?? "overview"}
      visible={visible}
      refreshRevision={refreshRevision}
      focusAction={action.focusAction ?? null}
      returnTo={returnTo}
      soFinanceiro={soFinanceiro}
      onNavigateAction={soFinanceiro ? undefined : onActionChange}
      onAlunoSelected={onAlunoSelected}
      onPagamentoConcluido={onSuccess}
    />
  );
}

export default CommandCenterPanel;
