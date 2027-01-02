import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const sql=readFileSync(new URL("../../../../supabase/ops/candidates/financeiro_recebimentos_historicos_v1.sql",import.meta.url),"utf8");
const route=readFileSync(new URL("../../src/app/api/financeiro/recebimentos-historicos/route.ts",import.meta.url),"utf8");
test("historical receipts are not operational cash or fiscal payments",()=>{
 assert.doesNotMatch(sql,/\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+public\.(?:pagamentos|mensalidades|financeiro_ledger|fiscal_documentos|outbox_events)\b/i);
 assert.match(sql,/UNIQUE \(escola_id,aluno_id,competencia\)/);
 assert.match(sql,/p_confirmar IS DISTINCT FROM true/);
 assert.match(sql,/ENABLE ROW LEVEL SECURITY/g);
 assert.match(sql,/HISTORICO_RECONCILIAR_ANTES_DE_REABRIR/);
 assert.match(route,/financeiro_importar_historico_v1/);
 assert.match(route,/financeiro_ler_historico_v1/);
});
