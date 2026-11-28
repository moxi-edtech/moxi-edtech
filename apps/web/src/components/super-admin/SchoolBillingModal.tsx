"use client"

import { useSuperAdminWorkspace, useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";
import { useState } from "react"
import { Button } from "@/components/ui/Button"
import { useToast } from "@/components/feedback/FeedbackSystem"

type Props = {
  escolaId: string | number
  onClose: () => void
}

export default function SchoolBillingModal({ escolaId, onClose }: Props) {
  const [valor, setValor] = useState("")
  const [vencimento, setVencimento] = useState("")
  const [sending, setSending] = useState(false)
  const { success, error } = useToast()
  const workspace = useSuperAdminWorkspace()
  useWorkspaceGuard("school-billing", sending, Boolean(valor || vencimento))

  return (
    <div role={workspace ? "region" : "dialog"} aria-modal={workspace ? undefined : true} aria-label="Enviar cobrança" className={workspace ? "flex justify-center py-4" : "fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4"}>
      <div className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-xl border border-border bg-card p-4 text-card-foreground shadow-sm sm:p-5">
        <h3 className="text-lg font-semibold text-foreground mb-2">Enviar cobrança</h3>
        <div className="space-y-3">
          <label htmlFor="billing-amount" className="block text-sm font-medium text-foreground">Valor</label>
          <input
            id="billing-amount"
            type="text"
            placeholder="Valor (R$)"
            value={valor}
            onChange={(e)=>setValor(e.target.value)}
            className="w-full bg-background text-foreground px-3 py-2 rounded-xl border border-border focus:outline-none focus:ring-4 focus:ring-klasse-gold/20 focus:border-klasse-gold"
          />
          <label htmlFor="billing-due-date" className="block text-sm font-medium text-foreground">Vencimento</label>
          <input
            id="billing-due-date"
            type="date"
            value={vencimento}
            onChange={(e)=>setVencimento(e.target.value)}
            className="w-full bg-background text-foreground px-3 py-2 rounded-xl border border-border focus:outline-none focus:ring-4 focus:ring-klasse-gold/20 focus:border-klasse-gold"
          />
        </div>
        <div className="mt-4 flex items-center justify-end gap-2">
          <Button disabled={sending} onClick={onClose} variant="outline" tone="gray" size="sm">Cancelar</Button>
          <Button
            disabled={sending}
            onClick={async ()=>{
              try {
                setSending(true)
                const res = await fetch(`/api/super-admin/escolas/${escolaId}/billing-email`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ valor, vencimento }) })
                const json = await res.json()
                if (!res.ok || !json?.ok) throw new Error(json?.error || 'Falha ao enviar cobrança')
                success('Cobrança enviada')
                workspace?.markChanged()
                onClose()
              } catch (e) {
                const m = e instanceof Error ? e.message : String(e)
                error(`Erro: ${m}`)
              } finally {
                setSending(false)
              }
            }}
            tone="blue"
            size="sm"
          >Enviar</Button>
        </div>
      </div>
    </div>
  )
}
