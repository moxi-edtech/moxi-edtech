"use client";
import TimetableWorkspace from "@/components/institutional-access/DirectorTimetableModalWorkspace";
import type { TurmaItem } from "~/types/turmas";

interface TurmaHorarioModalProps {
  turma: TurmaItem;
  escolaId: string;
  isOpen: boolean;
  onClose: () => void;
  onUpdated?: () => void;
}

// O mesmo montador das outras entradas; aqui não há escritas próprias.
export default function TurmaHorarioModal({turma,escolaId,isOpen,onClose,onUpdated}:TurmaHorarioModalProps) {
  if (!isOpen) return null;
  return <TimetableWorkspace key={escolaId+":"+turma.id} escolaId={escolaId} modal initialTurmaId={turma.id} onClose={onClose} onUpdated={onUpdated}/>;
}
