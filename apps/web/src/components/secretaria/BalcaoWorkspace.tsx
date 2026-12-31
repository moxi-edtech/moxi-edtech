"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";

import { CommandCenterPanel } from "@/components/secretaria/command-center/CommandCenterPanel";
import { useBalcaoTelemetry } from "@/components/secretaria/command-center/useBalcaoTelemetry";
import { RetainedActionPanels } from "@/components/secretaria/command-center/RetainedActionPanels";
import { useBalcaoKeyboardShortcuts } from "@/components/secretaria/command-center/useBalcaoKeyboardShortcuts";
import { usePerguntaDeSaida } from "@/components/secretaria/command-center/usePerguntaDeSaida";
import type { BalcaoDraftSummary } from "@/components/secretaria/command-center/BalcaoDraftState";
import { CommandCenterShell } from "@/components/secretaria/command-center/CommandCenterShell";
import { CommandCenterStudentPicker } from "@/components/secretaria/command-center/CommandCenterStudentPicker";
import { useCommandCenterStudent } from "@/components/secretaria/command-center/useCommandCenterStudent";
import { FINANCEIRO_BALCAO_ACTION_IDS, type BalcaoActionId } from "@/lib/balcao/action-registry";

const CommandCenterStudentDossier = dynamic(() => import("@/components/secretaria/command-center/CommandCenterStudentDossier").then(m=>m.CommandCenterStudentDossier), {ssr:false,loading:()=> <p role="status" className="text-sm text-muted-foreground">A carregar ficha académica…</p>});

type Student = { id: string; label: string };

type Props = {
  open: boolean;
  academicOnly?: boolean;
  academicYearId?: string;
  variant?: "modal" | "page";
  escolaId: string;
  userScope?: string | null;
  poloScope?: string;
  aluno: Student;
  actionId?: BalcaoActionId;
  /** O Financeiro usa o mesmo atendimento, só com Pagar e Extracto. */
  area?: "financeiro";
  onClose?: () => void;
  onSuccess?: () => void;
};

function ScopedBalcaoWorkspace({
  open,
  escolaId,
  userScope,
  poloScope = "-",
  aluno,
  actionId = "desk",
  area,
  onClose,
  onSuccess,
}: Props) {
  const accoes = area === "financeiro" ? FINANCEIRO_BALCAO_ACTION_IDS : undefined;
  const inicial: BalcaoActionId = accoes && !accoes.includes(actionId) ? "payment" : actionId;
  // Selecionar "Nova matrícula" muda a operação, nunca o aluno em atendimento.
  const [selectedStudent, setSelectedStudent] = useState<Student>(aluno);
  const [activeAction, setActiveAction] = useState<BalcaoActionId>(inicial);
  // Após uma operação gravada no servidor, invalidar apenas o painel de leitura.
  const { markNavigationStart } = useBalcaoTelemetry(activeAction);
  const [refreshRevision, setRefreshRevision] = useState(0);
  const [switchingStudent, setSwitchingStudent] = useState(false);
  // Old asynchronous academic-context responses must never be used after
  // switching school or closing the modal.
  const [yearResult, setYearResult] = useState<{ scope: string; id: string | null }>({
    scope: escolaId, id: null,
  });
  const academicYearId = open && yearResult.scope === escolaId ? yearResult.id : null;
  // Keep the existing student's read-only context stable while a fresh
  // enrollment is open. Toggling this hook to null and back invalidates
  // retained tabs and causes duplicate dossier/academic requests on every
  // navigation. The enrollment panel itself receives alunoId=null below,
  // so no selected-student data becomes a candidate or prefilled admission.
  const { student: studentContext, subtitle } = useCommandCenterStudent(
    selectedStudent.id, academicYearId, selectedStudent.label,
  );
  const currentStudent = studentContext?.id === selectedStudent.id ? studentContext : null;
  const completedEnrollmentRef = useRef(false);
  const studentRequestRef = useRef(0);
  const hasUnsavedWorkRef = useRef(false);
  const submittingRef = useRef(false);
  const { podeSair, pergunta } = usePerguntaDeSaida();
  const [actionDraftStatuses, setActionDraftStatuses] = useState<Readonly<Partial<Record<BalcaoActionId, BalcaoDraftSummary>>>>({});
  const handleActionDraftStatuses = useCallback((next: Readonly<Partial<Record<BalcaoActionId, BalcaoDraftSummary>>>) => {
    setActionDraftStatuses(next);
  }, []);
  const pendingActions = Object.entries(actionDraftStatuses)
    .filter(([, summary]) => summary?.dirty)
    .map(([action]) => action as BalcaoActionId);
  const enrollmentDirty = Boolean(actionDraftStatuses.enrollment?.dirty);
  const otherTabsDirty = Object.entries(actionDraftStatuses)
    .some(([action, summary]) => action !== "enrollment" && summary?.dirty);
  const handleUnsavedChange = useCallback((value: boolean) => { hasUnsavedWorkRef.current = value; }, []);
  const handleSubmittingChange = useCallback((value: boolean) => { submittingRef.current = value; }, []);

  useEffect(() => () => {
    studentRequestRef.current += 1;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    if (!open) return () => controller.abort();
    void fetch("/api/academic-context", { cache: "no-store", signal: controller.signal })
      .then(async (response) => response.ok ? response.json() : null)
      .then((payload) => {
        if (!controller.signal.aborted) setYearResult({
          scope: escolaId,
          id: payload?.ok && typeof payload.context?.anoLetivoId === "string"
            ? payload.context.anoLetivoId : null,
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) setYearResult({ scope: escolaId, id: null });
      });
    return () => controller.abort();
  }, [escolaId, open]);

  const handleActionChange = useCallback(async (next: BalcaoActionId) => {
    if (next === activeAction || submittingRef.current || (accoes && !accoes.includes(next))) return;
    if (activeAction === "enrollment" && !completedEnrollmentRef.current && enrollmentDirty &&
      (!await podeSair() || submittingRef.current)) return;
    if (next === "enrollment") completedEnrollmentRef.current = false;
    markNavigationStart();
    setSwitchingStudent(false);
    setActiveAction(next);
  }, [accoes, activeAction, enrollmentDirty, markNavigationStart, podeSair]);

  const handleSwitchStudent = useCallback(() => {
    if (activeAction === "enrollment" || submittingRef.current) return;
    // Opening the picker never discards work or changes the student.
    setSwitchingStudent(true);
  }, [activeAction]);

  const handleStudentPicked = useCallback(async (next: Student) => {
    if (submittingRef.current) return;
    if (next.id === selectedStudent.id) {
      setSwitchingStudent(false);
      return;
    }
    // Confirm only when actually selecting another student. Cancelling the
    // picker never loses an unsaved grade, payment or enrollment draft.
    if (hasUnsavedWorkRef.current && (!await podeSair("Trocar sem guardar") || submittingRef.current)) return;
    studentRequestRef.current += 1;
    completedEnrollmentRef.current = false;
    hasUnsavedWorkRef.current = false;
    setSelectedStudent(next);
    setActiveAction(accoes ? "payment" : "desk"); // reset all student-bound panels and drafts
    setSwitchingStudent(false);
  }, [accoes, selectedStudent.id, podeSair]);

  const handleClose = useCallback(async () => {
    if (submittingRef.current) return;
    // A matrícula não deve herdar o estado sujo de outras abas, mas fechar
    // o Workspace também não pode perder trabalho pendente nessas abas.
    const porGuardar = activeAction === "enrollment"
      ? otherTabsDirty || (enrollmentDirty && !completedEnrollmentRef.current)
      : hasUnsavedWorkRef.current;
    if (porGuardar && (!await podeSair() || submittingRef.current)) return;
    onClose?.();
  }, [activeAction, enrollmentDirty, onClose, otherTabsDirty, podeSair]);

  const handleSuccess = useCallback((originAction: BalcaoActionId, newAlunoId?: string) => {
    setRefreshRevision((value) => value + 1);
    if (originAction === "enrollment" && newAlunoId) {
      completedEnrollmentRef.current = true;
      // Só depois do backend confirmar a matrícula mudamos para o aluno criado.
      setSelectedStudent({ id: newAlunoId, label: "Aluno matriculado" });
      setActiveAction("desk");
      const version = ++studentRequestRef.current;
      void fetch(`/api/secretaria/alunos/${encodeURIComponent(newAlunoId)}`, { cache: "no-store" })
        .then((response) => response.ok ? response.json() : null)
        .then((payload) => {
          if (version !== studentRequestRef.current || !payload?.ok || payload.item?.id !== newAlunoId) return;
          const label = payload.item.nome || payload.item.nome_completo;
          if (typeof label === "string" && label.trim()) {
            setSelectedStudent({ id: newAlunoId, label: label.trim() });
          }
        })
        .catch(() => {
          // O nome temporário é seguro; os restantes dados são carregados pelos painéis.
        });
    }
    onSuccess?.();
  }, [onSuccess]);

  const shortcuts = useBalcaoKeyboardShortcuts({
    onSearch: handleSwitchStudent,
    onSwitch: handleSwitchStudent, // never bypasses pending/submit guard
  });

  if (!open) return null;

  return (
    <CommandCenterShell
      variant="modal"
      escolaId={escolaId}
      student={{ ...selectedStudent, subtitle: currentStudent ? subtitle : null }}
      activeAction={activeAction}
      onActionChange={handleActionChange}
      actions={accoes}
      pendingActions={pendingActions}
      shortcuts={shortcuts}
      onSwitchStudent={switchingStudent ? undefined : handleSwitchStudent}
      onClose={handleClose}
      aboveActions={pergunta}
    >
      {switchingStudent && (
        <CommandCenterStudentPicker
          escolaId={escolaId}
          currentAlunoId={selectedStudent.id}
          onSelect={handleStudentPicked}
          onCancel={() => setSwitchingStudent(false)}
        />
      )}
      {/* Pesquisar outro aluno não desmonta o atendimento: cancelar devolve tudo. */}
      <div hidden={switchingStudent}>{!userScope ? (
        // Alternate entrypoints without an authenticated identity must not
        // retain private student panels (conservative security fallback).
        <CommandCenterPanel
          key={`${escolaId}:${selectedStudent.id}:${activeAction}`}
          escolaId={escolaId}
          inModal
          alunoId={activeAction === "enrollment" ? null : selectedStudent.id}
          turmaId={currentStudent?.turmaId ?? null}
          turmaLabel={currentStudent?.turma ?? null}
          actionId={activeAction}
          soFinanceiro={Boolean(accoes)}
          // Actualiza os dados sem remontar: o recibo e a selecção ficam no ecrã.
          refreshRevision={refreshRevision}
          onActionChange={handleActionChange}
          onSuccess={(newAlunoId) => handleSuccess(activeAction, newAlunoId)}
        />
      ) : (
        <RetainedActionPanels
          key={`${userScope}:${escolaId}:${poloScope}:${selectedStudent.id}`}
          activeAction={activeAction}
          contextSignature={`${userScope}:${escolaId}:${poloScope}:${selectedStudent.id}:${currentStudent?.turmaId ?? "-"}:${academicYearId ?? "-"}:${refreshRevision}:${switchingStudent}`}
          leituraRevision={refreshRevision}
          podeSair={podeSair}
          onUnsavedChange={handleUnsavedChange}
          onSubmittingChange={handleSubmittingChange}
          onActionStatusesChange={handleActionDraftStatuses}
          renderAction={(panelAction) => (
            <CommandCenterPanel
              escolaId={escolaId}
              draftScope={`${userScope}:${poloScope}`}
              inModal
              alunoId={panelAction === "enrollment" ? null : selectedStudent.id}
              turmaId={currentStudent?.turmaId ?? null}
              turmaLabel={currentStudent?.turma ?? null}
              actionId={panelAction}
              soFinanceiro={Boolean(accoes)}
              visible={panelAction === activeAction && !switchingStudent}
              refreshRevision={refreshRevision}
              onActionChange={handleActionChange}
              onSuccess={(newAlunoId) => handleSuccess(panelAction, newAlunoId)}
            />
          )}
        />
      )}</div>
    </CommandCenterShell>
  );
}

/** Changing the selected external pupil remounts the entire operation.
 * Drafts within the SAME pupil continue to be preserved in this component.
 * No reset-of-props effect or previously loaded learner data is carried over. */
function AcademicBalcaoWorkspace({open,escolaId,userScope,aluno,academicYearId,variant="modal",onClose,onSuccess}:Props) {
  const [student,setStudent]=useState<{id:string;label:string;subtitle?:string|null}>(aluno);
  const updateStudent=useCallback((next:{id:string;label:string;subtitle?:string|null})=>setStudent(next),[]);
  if(!open || !userScope) return null;
  return <CommandCenterShell variant={variant} escolaId={escolaId} student={student}
    activeAction="profile" onActionChange={()=>{}} academicOnly
    onClose={onClose}>
    <CommandCenterStudentDossier escolaId={escolaId} alunoId={aluno.id} academicOnly academicYearId={academicYearId} onAcademicStudent={updateStudent} onAcademicEnrollmentChanged={onSuccess}/>
  </CommandCenterShell>;
}
export function BalcaoWorkspace(props: Props) {
  const key = [props.userScope ?? "-", props.escolaId, props.poloScope ?? "-", props.aluno.id, props.aluno.label,
    props.actionId ?? "desk",props.area??"-",props.academicOnly?"academic":"operations",props.academicYearId??"-",props.variant??"modal"].join(":");
  return props.academicOnly ? <AcademicBalcaoWorkspace key={key} {...props}/> : <ScopedBalcaoWorkspace key={key} {...props} />;
}

export default BalcaoWorkspace;
