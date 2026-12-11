"use client";

import type { StaffAvailability } from "@/lib/auth/institutional-staff-availability";

const labels: Record<StaffAvailability, string> = {
  idle: "Seleccione uma escola para verificar os cargos institucionais.",
  checking: "A verificar a disponibilidade dos cargos institucionais…",
  available: "Cargos institucionais disponíveis.",
  unavailable: "Cargos institucionais indisponíveis nesta escola ou para a sua sessão.",
  session: "Sessão expirada. Entre novamente no KLASSE.",
  error: "Não foi possível verificar os cargos institucionais.",
};

export function InstitutionalStaffAvailability({ status, retry, disabled = false }: {
  status: StaffAvailability; retry: () => void; disabled?: boolean;
}) {
  return (
    <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <span>{labels[status]}</span>
      {(status === "error" || status === "unavailable") && (
        <button type="button" onClick={retry} disabled={disabled}
          className="font-medium underline underline-offset-2 hover:text-foreground disabled:opacity-50">
          Tentar novamente
        </button>
      )}
    </div>
  );
}
