import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";

export type ImportFinancePendency = {
  aluno_id?: string | null;
  matricula_id?: string | null;
  turma_id?: string | null;
  motivo: string;
  mensagem: string;
  detalhes?: Record<string, unknown>;
};

export type ReconcileResult =
  | {
      ok: true;
      inserted: number;
      existing_count: 0;
      snapshot_version: string;
    }
  | {
      ok: false;
      code: "IMPORT_FINANCE_REPORT_RECONCILIATION_REQUIRED";
      existing_count: number;
      message: string;
    };

/**
 * Transactional reconciliation of import finance pendencias.
 * Never deletes a prior diagnostic. When a report already exists the server
 * returns RECONCILIATION_REQUIRED; the caller must decide the explicit path.
 * Optional idempotencyKey makes retries safe under concurrent clients.
 */
export async function reconcileImportFinancePendencias(
  client: SupabaseClient<Database>,
  params: {
    escolaId: string;
    importId: string;
    expectedImported: number;
    pendencias: ImportFinancePendency[];
    idempotencyKey?: string | null;
  }
): Promise<ReconcileResult> {
  const args: Record<string, unknown> = {
    p_escola_id: params.escolaId,
    p_import_id: params.importId,
    p_expected_imported: params.expectedImported,
    p_pendencias: params.pendencias,
  };
  if (params.idempotencyKey != null && String(params.idempotencyKey).trim() !== "") {
    args.p_idempotency_key = String(params.idempotencyKey).trim();
  }

  const { data, error } = await (client as unknown as SupabaseClient).rpc(
    "reconcile_import_finance_pendencias",
    args
  );

  if (error) throw error;
  if (!data || typeof data.ok !== "boolean") {
    throw new Error("Reconciliação de pendências financeiras indisponível.");
  }
  return data as ReconcileResult;
}
