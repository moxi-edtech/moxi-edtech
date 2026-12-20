"use client"

import { useSuperAdminWorkspace, useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";
import { useState } from "react"
import { Button } from "@/components/ui/Button"
import { useToast } from "@/components/feedback/FeedbackSystem"

type Props = {
  action: 'suspend' | 'reactivate' | 'delete'
  escolaId: string | number
  escolaNome: string
  onClose: () => void
  onChanged: (newStatus?: 'suspensa'|'ativa'|'deleted', mode?: 'soft'|'hard') => void
}

export default function ConfirmActionModal({ action, escolaId, escolaNome, onClose, onChanged }: Props) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const { success, error } = useToast()
  const workspace = useSuperAdminWorkspace()
  useWorkspaceGuard("school-confirm", busy, Boolean(reason))

  return (
    <div role={workspace ? "region" : "dialog"} aria-modal={workspace ? undefined : true} aria-label="Confirmar ação" className={workspace ? "flex justify-center py-4" : "fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4"}>
      <div className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-xl border border-border bg-card p-4 text-card-foreground shadow-sm sm:p-5">
        <h3 className="text-lg font-semibold text-foreground mb-2">Confirmar ação</h3>
        <p className="text-sm text-foreground/80">
          {action === 'suspend' && (
            <>Deseja realmente suspender a escola <strong>{escolaNome}</strong>? Usuários perderão o acesso até reativação.</>
          )}
          {action === 'reactivate' && (
            <>Deseja reativar a escola <strong>{escolaNome}</strong>? O acesso será restabelecido.</>
          )}
          {action === 'delete' && (
            <>
              <span className="text-destructive font-semibold">Atenção:</span> Esta ação elimina a escola <strong>{escolaNome}</strong>.
              Dependendo de vínculos existentes, pode ser aplicada exclusão definitiva ou marcação como excluída.
            </>
          )}
        </p>
        {action === 'suspend' && (
          <div className="mt-4">
            <label htmlFor="confirmacao-motivo" className="block text-sm text-foreground mb-1">Motivo (opcional)</label>
            <textarea
              id="confirmacao-motivo"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ex: Inadimplência, auditoria em andamento, solicitação da escola, etc."
              rows={3}
              className="w-full bg-background text-foreground px-3 py-2 rounded-xl border border-border focus:outline-none focus:ring-4 focus:ring-klasse-gold/20 focus:border-klasse-gold"
            />
          </div>
        )}
        <div className="mt-5 flex items-center justify-end gap-2">
          <Button disabled={busy} onClick={onClose} variant="outline" tone="gray" size="sm">Cancelar</Button>
          <Button
            disabled={busy}
            onClick={async () => {
              try {
                setBusy(true)
                if (action === 'delete') {
                  const res = await fetch(`/api/super-admin/escolas/${escolaId}/delete`, { method: 'DELETE' })
                  const json = await res.json()
                  if (!res.ok || !json?.ok) throw new Error(json?.error || 'Falha ao eliminar escola')
                  onChanged('deleted', json.mode)
                  success(json.mode === 'soft' ? 'Escola marcada como excluída' : 'Escola eliminada')
                  onClose()
                  return
                }
                const path = action === 'suspend' ? 'suspend' : 'reactivate'
                const init: RequestInit = action === 'suspend'
                  ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ motivo: reason || undefined }) }
                  : { method: 'POST' }
                const res = await fetch(`/api/super-admin/escolas/${escolaId}/${path}`, init)
                const json = await res.json()
                if (!res.ok || !json?.ok) throw new Error(json?.error || 'Falha na operação')
                if (action === 'suspend') {
                  onChanged('suspensa')
                  success('Escola suspensa')
                } else {
                  onChanged('ativa')
                  success('Escola reativada')
                }
                onClose()
              } catch (e) {
                const m = e instanceof Error ? e.message : String(e)
                error(`Erro: ${m}`)
              } finally {
                setBusy(false)
              }
            }}
            tone={action === 'delete' ? 'red' : 'blue'}
            size="sm"
          >Confirmar</Button>
        </div>
      </div>
    </div>
  )
}
