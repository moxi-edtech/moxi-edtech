"use client";

import { ModalShell } from "@/components/ui/ModalShell";
import { SistemaStatusContent } from "./SistemaStatusContent";

type SistemaStatusModalProps = { open: boolean; onClose: () => void };

export function SistemaStatusModal({ open, onClose }: SistemaStatusModalProps) {
  return <ModalShell open={open} onClose={onClose} title="Estado do sistema" description="Configuração e operação escolar.">
    {open && <SistemaStatusContent embedded />}
  </ModalShell>;
}
