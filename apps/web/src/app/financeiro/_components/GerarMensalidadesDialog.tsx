// apps/web/src/app/financeiro/_components/GerarMensalidadesDialog.tsx
'use client'

import { useState } from 'react'
import { CalendarDays, Loader2 } from 'lucide-react'
import { Button } from "@/components/ui/Button"
import { ModalShell } from "@/components/ui/ModalShell"
import { useToast } from "@/components/feedback/FeedbackSystem"

export function GerarMensalidadesDialog() {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const { success, error, toast: rawToast } = useToast()
  
  // Mês corrente por omissão
  const today = new Date()
  const [ano, setAno] = useState(today.getFullYear())
  const [mes, setMes] = useState(today.getMonth() + 1) // 1-12

  async function handleGerar() {
    setLoading(true)
    try {
      const res = await fetch('/api/financeiro/mensalidades/gerar', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify({
          ano_letivo: Number(ano),
          mes_referencia: Number(mes)
        })
      })

      const json = await res.json()
      
      if (!res.ok) throw new Error(json.error || 'Erro ao processar')

      const geradas = json.stats?.geradas || 0
      
      if (geradas > 0) {
        success(`${geradas} ${geradas === 1 ? "propina gerada" : "propinas geradas"}.`)
        setOpen(false)
      } else {
        rawToast({
          variant: "info",
          title: "Nada a gerar",
          message: "As propinas deste mês já estão criadas.",
        })
      }

    } catch (e: any) {
      error(e.message)
    } finally {
      setLoading(false)
    }
  }

  const campo = "mt-1.5 h-11 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring disabled:opacity-60"

  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>
        <CalendarDays aria-hidden="true" className="h-4 w-4" /> Gerar propinas
      </Button>
      <ModalShell
        open={open}
        title="Gerar propinas"
        description="Cria as propinas em falta para todos os alunos activos."
        onClose={() => setOpen(false)}
        closeDisabled={loading}
        footer={
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={loading}>Cancelar</Button>
            <Button type="button" onClick={handleGerar} disabled={loading}>
              {loading && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}
              {loading ? "A gerar…" : "Gerar propinas"}
            </Button>
          </div>
        }
      >
        <div className="grid grid-cols-2 gap-4">
          <label className="text-sm font-medium text-foreground">
            Mês
            <select value={mes} onChange={e => setMes(Number(e.target.value))} disabled={loading} className={`${campo} capitalize`}>
              {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                <option key={m} value={m}>{new Date(2000, m - 1, 1).toLocaleString("pt-AO", { month: "long" })}</option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium text-foreground">
            Ano lectivo
            <input type="number" value={ano} onChange={e => setAno(Number(e.target.value))} disabled={loading} className={campo} />
          </label>
        </div>
      </ModalShell>
    </>
  )
}
