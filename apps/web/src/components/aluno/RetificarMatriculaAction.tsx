"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpDown } from "lucide-react";
import { ModalShell } from "@/components/ui/ModalShell";
import TransferForm from "@/components/secretaria/TransferForm";

type Session = { id: string; ano_letivo?: string | number | null; nome?: string | null; data_inicio?: string | null };

export function RetificarMatriculaAction({ matriculaId, turmaId, anoLetivo, anoLetivoId, canRectifyClass, onChanged, legacyAcademicScope, refreshPage = true }: { matriculaId: string; turmaId: string; anoLetivo: number; anoLetivoId?: string | null; canRectifyClass: boolean; onChanged?: () => void; legacyAcademicScope?: {schoolId:string;studentId:string}; refreshPage?: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    // Reuse the already validated current-year ID. Only legacy callers need a lookup.
    if (!open || anoLetivoId) return;
    let active = true;
    fetch("/api/secretaria/school-sessions")
      .then((response) => response.json())
      .then((data) => {
        const sessions: Session[] = Array.isArray(data) ? data : (data.data ?? data.items ?? data.sessions ?? []);
        const selected = sessions.find((session) => Number(session.ano_letivo ?? String(session.nome ?? session.data_inicio ?? "").match(/20\d{2}/)?.[0]) === anoLetivo);
        if (active) setSessionId(selected?.id ?? null);
      })
      .catch(() => { if (active) setSessionId(null); });
    return () => { active = false; };
  }, [open, anoLetivo, anoLetivoId]);

  return (
    <>
      <button type="button" aria-expanded={open} onClick={() => setOpen(true)} className="inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-foreground hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500">
        <ArrowUpDown size={16} /> Corrigir classe
      </button>
      <ModalShell open={open} title="Corrigir classe ou turma" onClose={() => setOpen(false)} closeDisabled={busy}>
        <TransferForm legacyAcademicScope={legacyAcademicScope} matriculaId={matriculaId} currentTurmaId={turmaId} anoLetivo={anoLetivo} anoLetivoId={anoLetivoId ?? sessionId} canRectifyClass={canRectifyClass} defaultRectifyClass={canRectifyClass} onCancel={() => setOpen(false)} onSubmittingChange={setBusy} onSuccess={() => { setOpen(false); onChanged?.(); if (refreshPage) router.refresh(); }} />
      </ModalShell>
    </>
  );
}
