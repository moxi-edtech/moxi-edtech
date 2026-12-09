"use client";

import {useRef} from "react";
import {toast} from "sonner";
import { ModalShell } from "@/components/ui/ModalShell";
import { SistemaStatusContent } from "./SistemaStatusContent";

type SistemaStatusModalProps = { open: boolean; onClose: () => void };

export function SistemaStatusModal({ open, onClose }: SistemaStatusModalProps) {
  const closeGuardRef=useRef<(()=>boolean)|null>(null);
  const close=()=>{if(closeGuardRef.current?.()){toast.info("Volte às turmas ou guarde a edição antes de sair.");return;}onClose();};
  return <ModalShell open={open} onClose={close} title="Estado do sistema" description="Configuração e operação escolar.">
    {open && <SistemaStatusContent embedded closeGuardRef={closeGuardRef} />}
  </ModalShell>;
}
