"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { buildContextualPortalHref, getEscolaParamFromPath } from "@/lib/navigation";


import { ModalShell } from "@/components/ui/ModalShell";


type PricingConfigurationModalProps = {
  open: boolean;
  escolaId: string;
  onClose: () => void;
};

export default function PricingConfigurationModal({
  open,
  escolaId,
  onClose,
}: PricingConfigurationModalProps) {
  const pathname=usePathname();
  const href=buildContextualPortalHref(getEscolaParamFromPath(pathname)??escolaId,"/financeiro/tabelas-mensalidade",pathname);
  return (
    <ModalShell
      open={open}
      onClose={onClose}
      size="wide"
      title="Configurar preços"
      description="Defina matrícula, rematrícula e mensalidade na área de taxas e propinas."
    >
      <Link href={href} onClick={onClose} className="inline-flex rounded-xl bg-klasse-gold px-4 py-2 text-sm font-medium text-white">Abrir Taxas e propinas</Link>
    </ModalShell>
  );
}
