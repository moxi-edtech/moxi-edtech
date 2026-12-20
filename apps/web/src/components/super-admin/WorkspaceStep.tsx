"use client";

import type { ReactNode } from "react";
import { ModalShell } from "@/components/ui/ModalShell";
import { useSuperAdminWorkspace } from "./workspace-navigation";

/** In a dashboard workspace, substeps are panels, not extra modal layers. */
export default function WorkspaceStep({ title, onClose, children, busy = false, wide = false }: {
  title: string; onClose: () => void; children: ReactNode; busy?: boolean; wide?: boolean;
}) {
  const workspace = useSuperAdminWorkspace();
  const close = () => { if (!busy) onClose(); };
  if (!workspace) return <ModalShell open title={title} onClose={close} size={wide ? "wide" : "default"} mobileFullscreen keyboardAware>{children}</ModalShell>;
  return <section aria-label={title} className="min-w-0 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      <button type="button" disabled={busy} onClick={close} className="rounded-xl border border-border px-3 py-2 text-sm disabled:opacity-50">Voltar</button>
    </div>
    {children}
  </section>;
}
