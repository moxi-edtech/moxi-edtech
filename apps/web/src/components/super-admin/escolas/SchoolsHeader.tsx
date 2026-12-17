"use client";
import { useSuperAdminWorkspace, useWorkspaceNavigate } from "@/components/super-admin/workspace-navigation";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { Plus, Settings } from "lucide-react";

type SchoolsHeaderProps = {
  fallbackSource?: string | null;
  onRepairAdmins: (dryRun: boolean) => void;
  loading: boolean;
};

export function SchoolsHeader({ fallbackSource, onRepairAdmins, loading }: SchoolsHeaderProps) {
  const navigate = useWorkspaceNavigate();
  const workspace = useSuperAdminWorkspace();
  const actions = <>
    <button type="button" onClick={() => onRepairAdmins(true)} disabled={loading}
      className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50">
      <Settings size={16} aria-hidden /> Verificar administradores
    </button>
    <button type="button" onClick={() => navigate("/super-admin/escolas/nova")}
      className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-klasse-gold px-3 text-sm font-medium text-klasse-gold-900 hover:brightness-95">
      <Plus size={16} aria-hidden /> Nova escola
    </button>
  </>;
  return <div className="mb-4 space-y-2">
    {workspace ? <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div> : <DashboardHeader title="Escolas" actions={actions} />}
    {fallbackSource && <p role="status" className="text-sm text-muted-foreground">Modo de contingência</p>}
  </div>;
}
