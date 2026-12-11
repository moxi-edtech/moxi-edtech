"use client";

import type { StaffAvailability } from "@/lib/auth/institutional-staff-availability";

const labels: Record<StaffAvailability, string> = {
  idle: "",
  checking: "A carregar cargos…",
  available: "",
  unavailable: "Alguns cargos estão indisponíveis.",
  session: "Sessão expirada. Entre novamente no KLASSE.",
  error: "Não foi possível carregar os cargos.",
};

export function InstitutionalStaffAvailability({ status, retry, disabled = false }: {
  status: StaffAvailability; retry: () => void; disabled?: boolean;
}) {
  if (status === "idle" || status === "available") return null;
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
