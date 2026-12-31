import type { SupabaseClient } from "@supabase/supabase-js";
import { ExtratoPropinasTabela } from "@/components/financeiro/ExtratoPropinasTabela";
import { lerExtratoPropinas } from "@/lib/financeiro/extrato-propinas";

export async function ExtratoAlunoFinanceiro({ supabase, escolaId, alunoId }: { supabase: SupabaseClient<any>; escolaId: string; alunoId: string }) {
  const extrato = await lerExtratoPropinas(supabase, escolaId, alunoId);
  if (!extrato || extrato === "inexistente") {
    return (
      <p role="status" className="rounded-xl border border-border bg-card px-5 py-10 text-center text-sm text-muted-foreground">
        {extrato ? "Aluno não encontrado nesta escola." : "Não foi possível carregar o extracto. Actualize a página."}
      </p>
    );
  }
  return (
    <div className="space-y-4">
      <h3 className="text-base font-semibold text-foreground">{extrato.alunoNome}</h3>
      <ExtratoPropinasTabela escolaId={escolaId} alunoId={alunoId} extrato={extrato} />
    </div>
  );
}
