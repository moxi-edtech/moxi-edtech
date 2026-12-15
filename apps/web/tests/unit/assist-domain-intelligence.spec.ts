import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { canonicalWriteRevalidation } from "../../src/lib/assist/write-revalidation-contract";

const testDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(testDir, "../..");

function readSrc(rel: string) {
  return readFileSync(resolve(root, rel), "utf8");
}

test("canonicalWriteRevalidation always marks revalidate_required", () => {
  const payload = canonicalWriteRevalidation("11111111-1111-1111-1111-111111111111", {
    domainSnapshotVersion: "2026-01-01T00:00:00Z",
    anoLetivo: 2026,
  });
  assert.equal(payload.revalidate_required, true);
  assert.equal(payload.escola_id, "11111111-1111-1111-1111-111111111111");
  assert.equal(payload.domain_snapshot_version, "2026-01-01T00:00:00Z");
  assert.equal(payload.ano_letivo, 2026);
});

test("canonicalWriteRevalidation without snapshot still obliges client revalidation", () => {
  const payload = canonicalWriteRevalidation("22222222-2222-2222-2222-222222222222");
  assert.equal(payload.revalidate_required, true);
  assert.equal(payload.domain_snapshot_version, null);
  assert.equal(payload.ano_letivo, null);
});

test("domain-intelligence reader rejects invalid year before any RPC", async () => {
  const { getDomainIntelligence } = await import("../../src/lib/assist/domain-intelligence");
  const client = {
    rpc: async () => {
      throw new Error("RPC must not be called for invalid year");
    },
  } as any;

  await assert.rejects(
    () => getDomainIntelligence(client, "escola", "not-a-year"),
    (err: any) => err?.code === "22023" || /inválido/i.test(String(err?.message))
  );
});

test("domain-intelligence reader never invents enrolment counts", async () => {
  const { getDomainIntelligence } = await import("../../src/lib/assist/domain-intelligence");
  let called = false;
  const client = {
    rpc: async (_name: string, args: Record<string, unknown>) => {
      called = true;
      assert.equal(args.p_escola_id, "escola-a");
      assert.equal(args.p_ano_letivo, 2026);
      return {
        data: {
          ok: true,
          escola_id: "escola-a",
          ano_letivo: 2026,
          snapshot_version: "ts",
          impact: {
            ofertas_totais: 2,
            ofertas_com_regra_propria: 1,
            ofertas_herdadas: 1,
            ofertas_catalogo: 0,
            ofertas_sem_configuracao: 0,
            matriculas_activas_abrangidas: 7,
            pendencias_preco: 0,
          },
          items: [
            {
              curso_id: "c1",
              classe_id: "cl1",
              rule_source: "own",
              rule_id: "r1",
              matriculas_activas: 4,
              missing_type: null,
            },
            {
              curso_id: "c1",
              classe_id: "cl2",
              rule_source: "inherited",
              rule_id: "r2",
              matriculas_activas: 3,
              missing_type: null,
            },
          ],
        },
        error: null,
      };
    },
  } as any;

  const result = await getDomainIntelligence(client, "escola-a", 2026);
  assert.equal(called, true);
  assert.equal(result.impact.matriculas_activas_abrangidas, 7);
  assert.equal(
    result.items.reduce((s, i) => s + i.matriculas_activas, 0),
    7,
    "aggregate must equal sum of factual item counts"
  );
  assert.ok(result.items.every((i) => ["own", "inherited", "catalog", "missing"].includes(i.rule_source)));
});

test("rematriculation eligibility rejects out-of-range target year without RPC", async () => {
  const { checkRematriculationEligibility } = await import(
    "../../src/lib/assist/rematriculation-eligibility"
  );
  const client = {
    rpc: async () => {
      throw new Error("RPC must not run");
    },
  } as any;
  await assert.rejects(() => checkRematriculationEligibility(client, "e", "a", 1800));
  await assert.rejects(() => checkRematriculationEligibility(client, "e", "a", 4000));
});

test("import finance reconcile surfaces RECONCILIATION_REQUIRED without deleting", async () => {
  const { reconcileImportFinancePendencias } = await import(
    "../../src/lib/assist/import-finance-reconcile"
  );
  const client = {
    rpc: async () => ({
      data: {
        ok: false,
        code: "IMPORT_FINANCE_REPORT_RECONCILIATION_REQUIRED",
        existing_count: 3,
        message: "Já existe relatório",
      },
      error: null,
    }),
  } as any;

  const result = await reconcileImportFinancePendencias(client, {
    escolaId: "e",
    importId: "i",
    expectedImported: 10,
    pendencias: [],
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.code, "IMPORT_FINANCE_REPORT_RECONCILIATION_REQUIRED");
    assert.equal(result.existing_count, 3);
  }
});

test("SQL domain intelligence enforces tenant fence before projection", () => {
  const sql = readSrc("supabase/migrations/20280207000100_assist_domain_intelligence.sql");
  const fence = sql.indexOf("current_tenant_escola_id()");
  const role = sql.indexOf("user_has_role_in_school");
  const projection = sql.indexOf("school_domain_impact_rows");
  assert.ok(fence > 0 && role > 0 && projection > 0);
  // Public API body: fence checks appear before the FROM impact_rows aggregation path
  const publicFn = sql.indexOf("get_school_domain_intelligence");
  const fenceInPublic = sql.indexOf("current_tenant_escola_id()", publicFn);
  const impactCall = sql.indexOf("school_domain_impact_rows(p_escola_id, y)", publicFn);
  assert.ok(fenceInPublic > publicFn && impactCall > fenceInPublic, "tenant check before impact projection");
});

test("SQL rematriculation eligibility does not mutate payments", () => {
  const sql = readSrc("supabase/migrations/20280207000200_assist_revalidation_and_rematriculation.sql");
  assert.equal(/\b(UPDATE|INSERT|DELETE)\b/i.test(sql.split("get_rematriculation_eligibility")[1]?.split("$")[0] ?? "UPDATE"), false);
  assert.match(sql, /SERV_REMATRICULA/);
  assert.match(sql, /already_enrolled_in_target/);
});

test("SQL reconcile never deletes prior import finance diagnostics", () => {
  const sql = readSrc("supabase/migrations/20280207000200_assist_revalidation_and_rematriculation.sql");
  const fn = sql.slice(sql.indexOf("reconcile_import_finance_pendencias"));
  assert.doesNotMatch(fn.slice(0, 2500), /\bDELETE\s+FROM\s+public\.import_financeiro_pendencias\b/i);
  assert.match(fn, /IMPORT_FINANCE_REPORT_RECONCILIATION_REQUIRED/);
});

test("price writer returns revalidate_required after successful update_price", () => {
  const source = readSrc("src/app/api/escola/[id]/admin/servicos/route.ts");
  const updateBlock = source.indexOf('payload?.action === "update_price"');
  const revalidate = source.indexOf("revalidate_required", updateBlock);
  const returnOk = source.indexOf("ok:true,item:data", updateBlock);
  assert.notEqual(updateBlock, -1);
  assert.notEqual(revalidate, -1);
  assert.ok(returnOk > updateBlock, "successful update must return item");
  assert.match(source, /canonicalWriteRevalidation|postWriteRevalidation/);
});

test("import writer signals revalidate_required after successful import", () => {
  const source = readSrc("src/app/api/migracao/alunos/importar/route.ts");
  assert.match(source, /canonicalWriteRevalidation/);
  assert.match(source, /revalidate_required|\.\.\.revalidation/);
  assert.match(source, /getDomainIntelligence/);
});

test("afterCanonicalWrite invalidates setup cache before re-reading intelligence", () => {
  const source = readSrc("src/lib/assist/after-canonical-write.ts");
  const inv = source.indexOf("invalidateSetupStateCache");
  const rev = source.indexOf("revalidateDomainIntelligence");
  assert.ok(inv > 0 && rev > inv, "cache invalidation must precede intelligence re-read");
});

test("performance: impact projection is set-based (no per-offer loop in SQL)", () => {
  const sql = readSrc("supabase/migrations/20280207000100_assist_domain_intelligence.sql");
  // school_domain_impact_rows is a single SQL statement with JOIN/GROUP BY, not plpgsql loops
  const fnBody = sql.slice(
    sql.indexOf("school_domain_impact_rows"),
    sql.indexOf("$fn$;", sql.indexOf("school_domain_impact_rows"))
  );
  assert.doesNotMatch(fnBody, /\bLOOP\b/);
  assert.doesNotMatch(fnBody, /\bFOR\s+\w+\s+IN\b/i);
  assert.match(fnBody, /LEFT JOIN/i);
  assert.match(fnBody, /GROUP BY/i);
});
