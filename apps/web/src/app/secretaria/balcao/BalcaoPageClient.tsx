"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";

import AcademicYearSelector from "@/components/academic/AcademicYearSelector";
import BalcaoAtendimento, { type AlunoDossier } from "@/components/secretaria/BalcaoAtendimento";
import { CommandCenterPanel } from "@/components/secretaria/command-center/CommandCenterPanel";
import { useBalcaoTelemetry } from "@/components/secretaria/command-center/useBalcaoTelemetry";
import { RetainedActionPanels } from "@/components/secretaria/command-center/RetainedActionPanels";
import { useBalcaoKeyboardShortcuts } from "@/components/secretaria/command-center/useBalcaoKeyboardShortcuts";
import { usePerguntaDeSaida } from "@/components/secretaria/command-center/usePerguntaDeSaida";
import type { BalcaoDraftSummary } from "@/components/secretaria/command-center/BalcaoDraftState";
import { CommandCenterShell } from "@/components/secretaria/command-center/CommandCenterShell";
import { useCommandCenterStudent } from "@/components/secretaria/command-center/useCommandCenterStudent";
import { ResumoCaixaSecretaria } from "@/components/secretaria/ResumoCaixaSecretaria";
import {
  BALCAO_WORKSPACE_ACTION_IDS,
  type BalcaoActionId,
} from "@/lib/balcao/action-registry";
import { ACADEMIC_YEAR_PARAM } from "@/lib/academic-year/context";
import { readBalcaoStudentId, setBalcaoLocationContext } from "@/lib/balcao/return-context";

const CurtumeHistoricalExceptionDesk = dynamic(
  () => import("@/components/secretaria/CurtumeHistoricalExceptionDesk")
    .then((module) => module.CurtumeHistoricalExceptionDesk),
  { ssr: false },
);

function parseAction(value: string | null): BalcaoActionId {
  return value && (BALCAO_WORKSPACE_ACTION_IDS as string[]).includes(value)
    ? value as BalcaoActionId
    : "desk";
}

export default function BalcaoPageClient({
  escolaId,
  escolaParam,
  userScope,
}: {
  escolaId: string;
  escolaParam: string;
  userScope: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const academicYearId = searchParams?.get(ACADEMIC_YEAR_PARAM) ?? null;
  const queryAction = parseAction(searchParams?.get("action") ?? null);
  const locationStudentId = readBalcaoStudentId(new URLSearchParams(searchParams?.toString() ?? ""), queryAction);
  const historicMatriculaId = searchParams?.get("historicMatriculaId") ?? null;
  const returnToParam = searchParams?.get("returnTo") ?? null;
  const returnTo = returnToParam?.startsWith("/") && !returnToParam.startsWith("//")
    ? returnToParam
    : null;

  const [selectedAlunoId, setSelectedAlunoId] = useState<string | null>(locationStudentId);
  const [activeAction, setActiveAction] = useState<BalcaoActionId>(queryAction);
  const { markNavigationStart } = useBalcaoTelemetry(activeAction);
  const [caixaRefreshKey, setCaixaRefreshKey] = useState(0);
  const [atendimentoKey, setAtendimentoKey] = useState(0);
  const [refreshRevision, setRefreshRevision] = useState(0);
  const unsavedWorkRef = useRef(false);
  const submittingRef = useRef(false);
  const { podeSair, pergunta } = usePerguntaDeSaida();
  const [actionDraftStatuses, setActionDraftStatuses] = useState<Readonly<Partial<Record<BalcaoActionId, BalcaoDraftSummary>>>>({});
  const handleActionDraftStatuses = useCallback((next: Readonly<Partial<Record<BalcaoActionId, BalcaoDraftSummary>>>) => {
    setActionDraftStatuses(next);
  }, []);
  const pendingActions = Object.entries(actionDraftStatuses)
    .filter(([, summary]) => summary?.dirty)
    .map(([action]) => action as BalcaoActionId);
  const handleUnsavedChange = useCallback((value: boolean) => { unsavedWorkRef.current = value; }, []);
  const handleSubmittingChange = useCallback((value: boolean) => { submittingRef.current = value; }, []);
  const {
    student: commandCenterStudent,
    setStudent: setCommandCenterStudent,
    subtitle: commandCenterSubtitle,
  } = useCommandCenterStudent(selectedAlunoId, academicYearId);

  useEffect(() => {
    setSelectedAlunoId(locationStudentId);
  }, [locationStudentId]);

  useEffect(() => {
    setActiveAction(queryAction);
  }, [queryAction]);

  const aoConcluirPagamento = useCallback(
    () => setCaixaRefreshKey((current) => current + 1),
    [],
  );

  const syncLocation = useCallback((params: {
    alunoId?: string | null;
    actionId?: BalcaoActionId;
    historyMode?: "push" | "replace";
  }) => {
    const nextAlunoId = params.alunoId === undefined ? selectedAlunoId : params.alunoId;
    const nextAction = params.actionId ?? activeAction;
    const next = setBalcaoLocationContext(
      new URLSearchParams(searchParams?.toString() ?? ""),
      nextAlunoId,
      nextAction,
    );

    const query = next.toString();
    const targetPath = pathname || "/secretaria/balcao";
    const targetUrl = query ? `${targetPath}?${query}` : targetPath;
    if (params.historyMode === "push" && typeof window !== "undefined") {
      // Next.js App Router patches the native History API to synchronize
      // useSearchParams without re-executing the authenticated server route.
      // Back/Forward now return to each visited action, preserving student.
      window.history.pushState(window.history.state, "", targetUrl);
    } else {
      router.replace(targetUrl, { scroll: false });
    }
  }, [activeAction, pathname, router, searchParams, selectedAlunoId]);

  const handleCommandCenterSuccess = useCallback((newAlunoId?: string) => {
    setCaixaRefreshKey((current) => current + 1);
    setRefreshRevision((value) => value + 1);
    if (!newAlunoId) return;

    // Matrícula confirmada: o aluno recém-criado passa a ser o atendimento.
    setSelectedAlunoId(newAlunoId);
    setActiveAction("desk");
    syncLocation({ alunoId: newAlunoId, actionId: "desk" });
  }, [syncLocation]);

  const handleActionChange = useCallback(async (actionId: BalcaoActionId) => {
    if (actionId === activeAction) return;
    if (activeAction === "enrollment" && unsavedWorkRef.current &&
      (!await podeSair() || submittingRef.current)) return;

    markNavigationStart();
    // Ao entrar na Matrícula, preservamos o atendimento para regressar,
    // sem apresentar esse aluno como o destinatário da nova inscrição.
    setActiveAction(actionId);
    syncLocation({ alunoId: selectedAlunoId, actionId, historyMode: "push" });
  }, [activeAction, selectedAlunoId, syncLocation, markNavigationStart, podeSair]);

  const handleSwitchStudent = useCallback(async () => {
    if (submittingRef.current) return; // Never change student during an in-flight write.
    // Este aviso protege a transição entre módulos. Ações já submetidas
    // continuam sob a autoridade do backend; não declarar sucesso localmente.
    if (unsavedWorkRef.current && (!await podeSair("Trocar sem guardar") || submittingRef.current)) return;

    unsavedWorkRef.current = false;
    setAtendimentoKey((key) => key + 1);
    setSelectedAlunoId(null);
    setCommandCenterStudent(null);
    setActiveAction("desk");
    syncLocation({ alunoId: null, actionId: "desk" });
  }, [podeSair, setCommandCenterStudent, syncLocation]);

  const handleAlunoSelected = useCallback((aluno: AlunoDossier | null) => {
    if (submittingRef.current) return;
    const nextAlunoId = aluno?.id ?? null;
    setSelectedAlunoId(nextAlunoId);
    if (!aluno) {
      setCommandCenterStudent(null);
      setActiveAction("desk");
      syncLocation({ alunoId: null, actionId: "desk" });
      return;
    }

    setCommandCenterStudent({
      id: aluno.id,
      label: aluno.nome,
      numeroProcesso: aluno.numero_processo,
      classe: aluno.classe ?? null,
      turma: aluno.turma_codigo ?? null,
      turmaId: aluno.turma_id ?? null,
    });
    syncLocation({ alunoId: nextAlunoId });
  }, [setCommandCenterStudent, syncLocation]);

  const shortcuts = useBalcaoKeyboardShortcuts({
    onSearch: () => {
      const search = document.querySelector<HTMLInputElement>('input[placeholder^="Buscar aluno"]');
      if (search) search.focus();
      else handleSwitchStudent(); // Same unsaved-work confirmation as the UI
    },
    onSwitch: handleSwitchStudent,
  });

  return (
    <CommandCenterShell
      variant="page"
      escolaId={escolaId}
      student={commandCenterStudent ? {
        id: commandCenterStudent.id,
        label: commandCenterStudent.label,
        subtitle: commandCenterSubtitle,
      } : null}
      activeAction={activeAction}
      onActionChange={handleActionChange}
      pendingActions={pendingActions}
      shortcuts={shortcuts}
      onSwitchStudent={handleSwitchStudent}
      leading={
        <Link
          href={`/escola/${escolaParam}/secretaria`}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition hover:bg-muted hover:text-foreground"
          aria-label="Voltar à Secretaria"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
      }
      aboveActions={pergunta}
      trailing={<AcademicYearSelector escolaId={escolaId} />}
    >
      {activeAction !== "admissions" && <ResumoCaixaSecretaria escolaId={escolaId} refreshKey={caixaRefreshKey} />}

      <section className="mt-4 min-w-0 pb-2">
        {selectedAlunoId && activeAction === "reenrollment" && historicMatriculaId &&
          escolaId === "3744879f-2e19-4671-8995-78604302d8c5" && (
          <CurtumeHistoricalExceptionDesk
            key={[escolaId, selectedAlunoId, historicMatriculaId].join(":")}
            escolaId={escolaId}
            escolaParam={escolaParam}
            alunoId={selectedAlunoId}
            matriculaId={historicMatriculaId}
            returnTo={returnTo}
          />
        )}
        {selectedAlunoId || activeAction === "enrollment" || activeAction === "admissions" ? (
          <RetainedActionPanels
            key={`${userScope}:${escolaId}:${searchParams?.get("polo_id") ?? "-"}:${selectedAlunoId ?? "-"}:${atendimentoKey}`}
            activeAction={activeAction}
            contextSignature={`${userScope}:${escolaId}:${selectedAlunoId ?? "-"}:${commandCenterStudent?.turmaId ?? "-"}:${academicYearId ?? "-"}:${refreshRevision}`}
            leituraRevision={refreshRevision}
            podeSair={podeSair}
            onUnsavedChange={handleUnsavedChange}
            onSubmittingChange={handleSubmittingChange}
            onActionStatusesChange={handleActionDraftStatuses}
            renderAction={(panelAction) => (
              <CommandCenterPanel
                escolaId={escolaId}
                draftScope={`${userScope}:${searchParams?.get("polo_id") ?? "-"}`}
                alunoId={panelAction === "enrollment" ? null : selectedAlunoId}
                turmaId={commandCenterStudent?.turmaId ?? null}
                turmaLabel={commandCenterStudent?.turma ?? null}
                actionId={panelAction}
                visible={panelAction === activeAction}
                refreshRevision={refreshRevision}
                returnTo={returnTo}
                onActionChange={handleActionChange}
                onAlunoSelected={panelAction === activeAction ? (aluno) => {
                  // An inactive/loading panel must never clear another action's student.
                  if (aluno?.id) handleAlunoSelected(aluno);
                } : undefined}
                onSuccess={handleCommandCenterSuccess}
              />
            )}
          />
        ) : (
          <BalcaoAtendimento
            key={`search-${atendimentoKey}`}
            escolaId={escolaId}
            selectedAlunoId={null}
            showSearch
            embedded
            view="overview"
            onNavigateAction={handleActionChange}
            onAlunoSelected={handleAlunoSelected}
            onPagamentoConcluido={aoConcluirPagamento}
          />
        )}
      </section>
    </CommandCenterShell>
  );
}
