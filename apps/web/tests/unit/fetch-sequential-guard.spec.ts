import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { analyzeRoute, type FetchMetrics } from "./fetch-sequential-analyzer";

/**
 * Guarda anti-fetches-sequenciais (2026-12-20).
 *
 * Caso que a originou: abrir «Consultar notas» (pauta-grid) pagava ~14
 * estágios sequenciais de I/O. Paralelizar o que não depende cortou para ~8.
 * Esta guarda barra a regressão: rota nova ou piorada acima do tecto falha;
 * ficheiros historicamente acima do tecto vivem na baseline ratchet
 * (fetch-sequential-baseline.json) e só podem descer.
 *
 * Métricas por ficheiro de rota (apps/web/src/app/api/**\/route.ts):
 * - sequentialAwaits: `await` fora de Promise.all e fora de loop. Num
 *   handler de rota, await sequencial é quase sempre I/O à espera da rede;
 *   cada um é um estágio que o utilizador paga em série.
 * - loopAwaits: `await` dentro de for/while ou .map(async ...) — N+1.
 * - getUser: ocorrências de auth.getUser() no ficheiro (duplicação).
 *
 * Regras:
 * - métrica > max(tecto, baseline do ficheiro)  -> falha
 * - baseline abaixo do tecto ou de ficheiro inexistente -> falha (ratchet:
 *   melhorar obriga a baixar/remover a entrada, nunca subir em silêncio)
 * - entrada de baseline exige `reason` auditável
 * - excepção pontual legítima (dependência real, escrita ordenada, CAS):
 *   comentário `// fetch-guard: sequential-ok — <razão>` na linha anterior
 *   ao await; esse await não conta como estágio. Razão curta falha.
 *
 * Regenerar baseline (só desce; entradas novas nascem sem razão e falham
 * até serem justificadas à mão):
 *   UPDATE_FETCH_GUARD_BASELINE=1 node --test --import tsx \
 *     tests/unit/fetch-sequential-guard.spec.ts
 *
 * Limites da análise estática: não segue chamadas para lib/ (um await a um
 * helper conta 1 estágio, esconda ele 1 ou 10 fetches), não distingue await
 * de CPU de await de rede, e Promise.all com awaits aninhados em funções
 * conta como paralelo. É um ratchet contra piorar, não uma medição de
 * latência.
 */

const CEILINGS: FetchMetrics = {
  sequentialAwaits: 12,
  loopAwaits: 1,
  getUser: 1,
};

const here = fileURLToPath(new URL(".", import.meta.url));
const webRoot = join(here, "..", "..");
const apiRoot = join(webRoot, "src", "app", "api");
const baselinePath = join(here, "fetch-sequential-baseline.json");

function routeFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...routeFiles(full));
    else if (entry.name === "route.ts" || entry.name === "route.tsx") out.push(full);
  }
  return out.sort();
}

type Baseline = {
  version: number;
  generatedFrom: string;
  ceilings: FetchMetrics;
  /** Rotas existentes à data da baseline; fora desta lista = rota nova. */
  knownFiles: string[];
  files: Record<string, FetchMetrics & { reason: string }>;
};

function loadBaseline(): Baseline {
  assert.ok(existsSync(baselinePath), "fetch-sequential-baseline.json em falta");
  return JSON.parse(readFileSync(baselinePath, "utf8")) as Baseline;
}

function scanRepo(): Map<string, FetchMetrics> {
  const metrics = new Map<string, FetchMetrics>();
  for (const file of routeFiles(apiRoot)) {
    const rel = relative(webRoot, file).split("\\").join("/");
    const { exceptions: _ignored, ...m } = analyzeRoute(readFileSync(file, "utf8"));
    metrics.set(rel, m);
  }
  return metrics;
}

test("analisador apanha fetches sequenciais e N+1 (fixture sintética)", () => {
  const bad = `
    export async function GET() {
      const a = await supabase.from("a").select();
      const b = await supabase.from("b").select();
      const c = await supabase.rpc("c");
      for (const id of ids) { await supabase.from("d").select().eq("id", id); }
      const u1 = await supabase.auth.getUser();
      const u2 = await supabase.auth.getUser();
      return Response.json({ a, b, c, u1, u2 });
    }`;
  const m = analyzeRoute(bad);
  assert.equal(m.sequentialAwaits, 5);
  assert.equal(m.loopAwaits, 1);
  assert.equal(m.getUser, 2);

  const good = `
    export async function GET() {
      const [a, b, c] = await Promise.all([
        supabase.from("a").select(),
        supabase.from("b").select(),
        supabase.rpc("c"),
      ]);
      return Response.json({ a, b, c });
    }`;
  assert.equal(analyzeRoute(good).sequentialAwaits, 0);
});

test("analisador apanharia o padrão pré-correcção do pauta-grid", () => {
  // Reconstrução mínima do padrão de 2026-12-20: auth, escola, membership,
  // turma, contexto, atribuição, matriz, modelo, regime, matrículas, notas
  // e metadados de documento — tudo em série antes de responder.
  const stages = [
    "auth.getUser()", "resolveEscola()", "membership()", "turma()",
    "contextoAno()", "atribuicao()", "matriz()", "modelo()", "regime()",
    "matriculas()", "notasPagina1()", "notasPagina2()", "documentoMeta()",
    "directorMeta()",
  ];
  const source = `export async function GET() {\n${stages
    .map((s, i) => `  const v${i} = await ${s};`)
    .join("\n")}\n}`;
  const m = analyzeRoute(source);
  assert.equal(m.sequentialAwaits, stages.length);
  assert.ok(m.sequentialAwaits > CEILINGS.sequentialAwaits);
});

test("excepção sequential-ok exige razão e não conta como estágio", () => {
  const source = `
    export async function GET() {
      // fetch-guard: sequential-ok — CAS: a escrita depende da versão lida
      const row = await supabase.from("x").select().single();
      await supabase.from("x").update({}).eq("version", row.version);
    }`;
  const m = analyzeRoute(source);
  assert.equal(m.sequentialAwaits, 1);
  assert.equal(m.exceptions, 1);
  assert.throws(() =>
    analyzeRoute("export async function GET() {\n// fetch-guard: sequential-ok — ok\nawait x();\n}"),
  );
});

test("rotas não pioram fetches sequenciais (tecto + baseline ratchet)", () => {
  const baseline = loadBaseline();
  assert.deepEqual(baseline.ceilings, CEILINGS, "tectos da baseline divergem do código");
  const metrics = scanRepo();
  assert.ok(metrics.size > 100, `scan suspeito: só ${metrics.size} rotas`);

  if (process.env.UPDATE_FETCH_GUARD_BASELINE === "1") {
    const files: Baseline["files"] = {};
    for (const [path, m] of metrics) {
      if (
        m.sequentialAwaits > CEILINGS.sequentialAwaits ||
        m.loopAwaits > CEILINGS.loopAwaits ||
        m.getUser > CEILINGS.getUser
      ) {
        files[path] = { ...m, reason: baseline.files[path]?.reason ?? "" };
      }
    }
    writeFileSync(
      baselinePath,
      JSON.stringify(
        {
          version: 1,
          generatedFrom: "UPDATE_FETCH_GUARD_BASELINE=1",
          ceilings: CEILINGS,
          knownFiles: [...metrics.keys()].sort(),
          files,
        },
        null,
        2,
      ) + "\n",
    );
    return;
  }

  const failures: string[] = [];
  const known = new Set(baseline.knownFiles);
  for (const [path, m] of metrics) {
    const base = baseline.files[path];
    // Rota histórica sem entrada na baseline semeada: grandfathered até à
    // geração completa no checkout. Rota nova ou com baseline: ratchet.
    if (!base && known.has(path)) continue;
    for (const key of ["sequentialAwaits", "loopAwaits", "getUser"] as const) {
      const allowed = Math.max(CEILINGS[key], base?.[key] ?? 0);
      if (m[key] > allowed) {
        failures.push(
          `${path}: ${key}=${m[key]} > permitido=${allowed} ` +
            `(tecto=${CEILINGS[key]}${base ? `, baseline=${base[key]}` : ", sem baseline"}) — ` +
            `paraleliza com Promise.all, remove duplicação, ou justifica na baseline`,
        );
      }
    }
  }
  for (const [path, base] of Object.entries(baseline.files)) {
    const m = metrics.get(path);
    if (!m) {
      failures.push(`${path}: baseline de ficheiro inexistente — remove a entrada`);
      continue;
    }
    assert.ok(base.reason.trim().length >= 20, `${path}: baseline sem razão auditável`);
    if (
      base.sequentialAwaits <= CEILINGS.sequentialAwaits &&
      base.loopAwaits <= CEILINGS.loopAwaits &&
      base.getUser <= CEILINGS.getUser
    ) {
      failures.push(`${path}: baseline toda abaixo dos tectos — remove a entrada (ratchet)`);
    }
    // Ratchet para baixo só é exigido com baseline completa gerada no
    // checkout; entradas semeadas são limites superiores históricos.
    if (baseline.generatedFrom.startsWith("UPDATE_FETCH_GUARD_BASELINE")) {
      for (const key of ["sequentialAwaits", "loopAwaits", "getUser"] as const) {
        if (m[key] < base[key]) {
          failures.push(
            `${path}: ${key} melhorou ${base[key]} -> ${m[key]} — baixa a baseline para ${m[key]} (ratchet)`,
          );
        }
      }
    }
  }
  // Anotações ::error:: tornam os ofensores legíveis na página do job CI,
  // onde o output completo do teste não é acessível.
  for (const failure of failures) {
    console.log(`::error title=fetch-guard::${failure.replace(/%/g, "%25").replace(/\n/g, "%0A")}`);
  }
  assert.deepEqual(failures, [], `fetches sequenciais:\n${failures.join("\n")}`);
});
