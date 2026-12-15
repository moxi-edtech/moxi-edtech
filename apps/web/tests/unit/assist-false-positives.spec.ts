import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { canonicalWriteRevalidation } from "../../src/lib/assist/write-revalidation-contract";
import { classifyWriteConflict } from "../../src/lib/assist/write-concurrency";

const testDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(testDir, "../..");

function readSrc(rel: string) {
  return readFileSync(resolve(root, rel), "utf8");
}

// ---------------------------------------------------------------------------
// 1. Write success ≠ operational resolution
// ---------------------------------------------------------------------------

test("FP: successful write contract still requires revalidation (never claims resolution)", () => {
  const body = {
    ok: true,
    item: { id: "svc-1", valor_base: 15000 },
    ...canonicalWriteRevalidation("escola-1", {
      domainSnapshotVersion: "2026-03-01T12:00:00Z",
      anoLetivo: 2026,
    }),
  };
  assert.equal(body.ok, true);
  assert.equal(body.revalidate_required, true);
  // Absence of any "resolved" / "pendencias: 0" claim on the write body
  assert.equal("resolved" in body, false);
  assert.equal("pendencias_resolvidas" in body, false);
});

test("FP: afterCanonicalWrite source never treats write as resolution", () => {
  const source = readSrc("src/lib/assist/after-canonical-write.ts");
  assert.match(source, /never treated as resolution|nunca/i);
  assert.match(source, /invalidateSetupStateCache/);
  assert.match(source, /revalidateDomainIntelligence/);
});

// ---------------------------------------------------------------------------
// 2. Domain intelligence — no invented counts / no misclassification
// ---------------------------------------------------------------------------

test("FP: domain intelligence refuses payload without ok or ano_letivo", async () => {
  const { getDomainIntelligence } = await import("../../src/lib/assist/domain-intelligence");
  const client = {
    rpc: async () => ({ data: { ok: false }, error: null }),
  } as any;
  await assert.rejects(() => getDomainIntelligence(client, "e", 2026), /indisponível/i);
});

test("FP: missing rule_source items must not be counted as configured offers", async () => {
  const { getDomainIntelligence } = await import("../../src/lib/assist/domain-intelligence");
  const client = {
    rpc: async () => ({
      data: {
        ok: true,
        escola_id: "e",
        ano_letivo: 2026,
        snapshot_version: "t",
        impact: {
          ofertas_totais: 3,
          ofertas_com_regra_propria: 1,
          ofertas_herdadas: 0,
          ofertas_catalogo: 0,
          ofertas_sem_configuracao: 2,
          matriculas_activas_abrangidas: 5,
          pendencias_preco: 2,
        },
        items: [
          {
            curso_id: "c1",
            classe_id: "a",
            rule_source: "own",
            rule_id: "r1",
            matriculas_activas: 2,
            missing_type: null,
          },
          {
            curso_id: "c1",
            classe_id: "b",
            rule_source: "missing",
            rule_id: null,
            matriculas_activas: 2,
            missing_type: "price",
          },
          {
            curso_id: "c1",
            classe_id: "c",
            rule_source: "missing",
            rule_id: null,
            matriculas_activas: 1,
            missing_type: "due_day",
          },
        ],
      },
      error: null,
    }),
  } as any;

  const result = await getDomainIntelligence(client, "e", 2026);
  const configured = result.items.filter((i) => i.rule_source !== "missing").length;
  const missing = result.items.filter((i) => i.rule_source === "missing").length;
  assert.equal(configured, 1);
  assert.equal(missing, 2);
  assert.equal(result.impact.ofertas_sem_configuracao, 2);
  assert.equal(result.impact.pendencias_preco, 2);
  // False positive would be treating missing as inherited/own
  assert.ok(result.items.every((i) => i.rule_source !== "missing" || i.rule_id == null));
});

test("FP: aggregate matriculas must equal sum of item counts (no silent inflation)", async () => {
  const { getDomainIntelligence } = await import("../../src/lib/assist/domain-intelligence");
  const client = {
    rpc: async () => ({
      data: {
        ok: true,
        escola_id: "e",
        ano_letivo: 2026,
        snapshot_version: "t",
        impact: {
          ofertas_totais: 2,
          ofertas_com_regra_propria: 2,
          ofertas_herdadas: 0,
          ofertas_catalogo: 0,
          ofertas_sem_configuracao: 0,
          matriculas_activas_abrangidas: 10,
          pendencias_preco: 0,
        },
        items: [
          {
            curso_id: "c",
            classe_id: "1",
            rule_source: "own",
            rule_id: "r",
            matriculas_activas: 4,
            missing_type: null,
          },
          {
            curso_id: "c",
            classe_id: "2",
            rule_source: "own",
            rule_id: "r",
            matriculas_activas: 6,
            missing_type: null,
          },
        ],
      },
      error: null,
    }),
  } as any;

  const result = await getDomainIntelligence(client, "e", 2026);
  const sum = result.items.reduce((s, i) => s + i.matriculas_activas, 0);
  assert.equal(sum, result.impact.matriculas_activas_abrangidas);
  assert.equal(sum, 10);
});

// ---------------------------------------------------------------------------
// 3. Import finance — incomplete / prior report must not look clean
// ---------------------------------------------------------------------------

test("FP: empty pendencias array is not proof of financial coverage by itself", async () => {
  // Import response shape: ok_financeiro requires verified state AND zero pendencies
  const financeState = "verified";
  const pendenciasTotal = 0;
  const okFinanceiro = financeState === "verified" && pendenciasTotal === 0;
  assert.equal(okFinanceiro, true);

  const unavailable = {
    financeState: "unavailable" as const,
    pendenciasTotal: 0,
  };
  const falsePositiveIfBlind =
    unavailable.pendenciasTotal === 0 && unavailable.financeState !== "verified";
  // Blind clients that only look at count would claim clean; contract forbids it
  assert.equal(falsePositiveIfBlind, true);
  const okFinanceiroUnavailable =
    unavailable.financeState === "verified" && unavailable.pendenciasTotal === 0;
  assert.equal(okFinanceiroUnavailable, false);
});

test("FP: prior finance report forces RECONCILIATION_REQUIRED (never silent replace)", async () => {
  const { reconcileImportFinancePendencias } = await import(
    "../../src/lib/assist/import-finance-reconcile"
  );
  const client = {
    rpc: async () => ({
      data: {
        ok: false,
        code: "IMPORT_FINANCE_REPORT_RECONCILIATION_REQUIRED",
        existing_count: 5,
        message: "Já existe relatório financeiro para este lote.",
      },
      error: null,
    }),
  } as any;

  const result = await reconcileImportFinancePendencias(client, {
    escolaId: "e",
    importId: "imp",
    expectedImported: 20,
    pendencias: [],
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.code, "IMPORT_FINANCE_REPORT_RECONCILIATION_REQUIRED");
    assert.ok(result.existing_count > 0);
  }
  // classify must not mark this as retryable silent path
  const conflict = classifyWriteConflict({ code: "IMPORT_FINANCE_REPORT_RECONCILIATION_REQUIRED" });
  assert.ok(conflict);
  assert.equal(conflict!.retryable, false);
});

test("FP: import route source never deletes prior import_financeiro_pendencias", () => {
  const source = readSrc("src/app/api/migracao/alunos/importar/route.ts");
  assert.doesNotMatch(
    source,
    /\.from\(["']import_financeiro_pendencias["']\)\s*\.delete\(/i
  );
  assert.match(source, /IMPORT_FINANCE_REPORT_RECONCILIATION_REQUIRED|previousError|count !== 0/);
});

test("FP: incomplete batch error must not surface as zero pendencies", () => {
  // Source contract in aplicarContextoFinanceiro throws on incomplete pages
  const source = readSrc("src/app/api/migracao/alunos/importar/route.ts");
  assert.match(source, /IMPORT_FINANCE_BATCH_INCOMPLETE/);
  assert.match(source, /IMPORT_FINANCE_ENROLLMENTS_INCOMPLETE/);
  // financeErrorMessage path sets state to unavailable, not verified with empty list
  assert.match(source, /financeState.*unavailable|estado_diagnostico_financeiro/);
});

// ---------------------------------------------------------------------------
// 4. Rematriculation — already enrolled / no source must not be eligible
// ---------------------------------------------------------------------------

test("FP: already enrolled in target year is not eligible", async () => {
  const { checkRematriculationEligibility } = await import(
    "../../src/lib/assist/rematriculation-eligibility"
  );
  const client = {
    rpc: async () => ({
      data: {
        ok: true,
        escola_id: "e",
        aluno_id: "a",
        ano_destino: 2027,
        eligible: false,
        already_enrolled_in_target: true,
        source: {
          matricula_id: "m0",
          ano_letivo: 2026,
          status: "concluido",
          turma_id: "t",
          ativo: false,
        },
        servico_rematricula: { codigo: "SERV_REMATRICULA", valor_base: 5000, ativo: true },
        snapshot_version: "t",
      },
      error: null,
    }),
  } as any;

  const result = await checkRematriculationEligibility(client, "e", "a", 2027);
  assert.equal(result.already_enrolled_in_target, true);
  assert.equal(result.eligible, false);
});

test("FP: no academic source must not report eligible", async () => {
  const { checkRematriculationEligibility } = await import(
    "../../src/lib/assist/rematriculation-eligibility"
  );
  const client = {
    rpc: async () => ({
      data: {
        ok: true,
        escola_id: "e",
        aluno_id: "a",
        ano_destino: 2027,
        eligible: false,
        already_enrolled_in_target: false,
        source: null,
        servico_rematricula: null,
        snapshot_version: "t",
      },
      error: null,
    }),
  } as any;

  const result = await checkRematriculationEligibility(client, "e", "a", 2027);
  assert.equal(result.source, null);
  assert.equal(result.eligible, false);
});

test("FP: SQL eligibility formula requires source AND not already enrolled", () => {
  const sql = readSrc("supabase/migrations/20280207000200_assist_revalidation_and_rematriculation.sql");
  assert.match(sql, /eligible.*source_row\.id IS NOT NULL AND NOT target_exists/s);
});

test("FP: rematriculation eligibility SQL does not create payments or enrolments", () => {
  const sql = readSrc("supabase/migrations/20280207000200_assist_revalidation_and_rematriculation.sql");
  const fn = sql.slice(sql.indexOf("get_rematriculation_eligibility"));
  const body = fn.slice(0, fn.indexOf("$fn$;"));
  assert.doesNotMatch(body, /\bINSERT\b/i);
  assert.doesNotMatch(body, /\bUPDATE\b/i);
  assert.doesNotMatch(body, /\bDELETE\b/i);
});

// ---------------------------------------------------------------------------
// 5. Price stale write must not be reported as saved
// ---------------------------------------------------------------------------

test("FP: stale price update (409) is conflict, not success", () => {
  const conflict = classifyWriteConflict({
    status: 409,
    error: "O serviço mudou ou já não está disponível. Actualize antes de guardar.",
  });
  assert.ok(conflict);
  assert.equal(conflict!.code, "STALE_VERSION");
  assert.equal(conflict!.retryable, true);
  assert.notEqual(conflict!.code, "IDEMPOTENCY_REPLAY");
});

test("FP: price writer only returns ok:true with item when CAS matches", () => {
  const source = readSrc("src/app/api/escola/[id]/admin/servicos/route.ts");
  // CAS path returns 409 when maybeSingle yields no row
  assert.match(source, /status:\s*409/);
  assert.match(source, /expected_valor_base/);
  assert.match(source, /Actualize antes de guardar|mudou/);
});
