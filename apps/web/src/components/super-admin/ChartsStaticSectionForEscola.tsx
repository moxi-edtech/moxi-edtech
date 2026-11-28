import { supabaseServer } from "@/lib/supabaseServer"

type Props = {
  escolaId: string
}

export default async function ChartsStaticSectionForEscola({ escolaId }: Props) {
  const supabase = await supabaseServer()

  // Views may not exist in all environments; guard errors
  
  const { data: p } = await supabase
    .from('vw_pagamentos_status' as unknown as never)
    .select('status, total')
    .eq('escola_id', escolaId)

  
  const pagamentos = (p as { status: string | null; total: number | null }[] | null) ?? []

  return (
    <section className="grid gap-4">
      <div className="bg-card p-4 rounded-xl border border-border">
        <h2 className="text-lg font-semibold mb-4 text-foreground">Pagamentos por status</h2>
        {pagamentos.length ? (
          <ul className="text-sm space-y-2">
            {pagamentos.map((r, i) => (
              <li key={i} className="flex justify-between"><span>{r.status ?? 'desconhecido'}</span><span className="font-medium">{Number(r.total ?? 0)}</span></li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Sem dados</p>
        )}
      </div>
    </section>
  )
}
