"use client";
import { AlertCircle } from "lucide-react";
import { ModalShell } from "@/components/ui/ModalShell";
export default function ConfirmDialog({
  open,
  message,
  error,
  loading,
  confirmLabel = "Confirmar",
  confirmLoadingLabel = "A fechar…",
  onConfirm,
  onCancel,
}: {
  open: boolean;
  message: string;
  error?:string;
  loading: boolean;
  confirmLabel?: string;
  confirmLoadingLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <ModalShell
      open={open}
      title="Confirmar operação"
      onClose={onCancel}
      closeDisabled={loading}
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-klasse-gold-700 dark:text-klasse-gold-300 flex-shrink-0 mt-0.5" />
          <p className="text-sm font-medium text-foreground">{message}</p>
        </div>
        {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-3">
          <button
            onClick={onCancel}
            disabled={loading}
            className="px-4 py-2 rounded-xl border border-border text-sm font-semibold text-muted-foreground hover:bg-muted disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            onClick={onConfirm}
            disabled={loading}
            className="px-4 py-2 rounded-xl bg-klasse-gold text-klasse-gold-900 text-sm font-bold hover:brightness-95 disabled:opacity-60 transition-colors"
          >
            {loading ? confirmLoadingLabel : confirmLabel}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
