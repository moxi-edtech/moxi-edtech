import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Guarda anti-turmas-arquivadas (2026-12-24, irmãos do #894).
 *
 * Caso: 9 turmas arquivadas vazias (Curtume) com vínculos/professor
 * apareciam em superfícies operacionais porque os leitores filtravam
 * escola+ano e esqueciam status_validacao='ativo'. A auditoria encontrou
 * >=20 leitores expostos; esta PR fecha os itens 1-14 e 17-22 e o
 * default de secretaria/turmas.
 *
 * Regra: query nova a turmas/turma_disciplinas/vw_turmas_para_matricula
 * em apps/web/src tem de mencionar status_validacao na janela da query,
 * ou estar escopada por id/turma_id (by-id/by-matrícula, escrita), ou
 * entrar na allowlist com razão auditável (>=20 caracteres).
 * Ficheiros históricos (knownFiles, baseline da auditoria) estão
 * grandfathered; entrada stale (ficheiro já sem query por filtrar ou
 * inexistente) falha — o ratchet só desce. Leitores corrigidos não
 * podem voltar a knownFiles nem perder o filtro (lista FIXED abaixo).
 */

const here = fileURLToPath(new URL(".", import.meta.url));
const webRoot = join(here, "..", "..");
const repoRoot = join(webRoot, "..", "..");
const srcRoot = join(webRoot, "src");
const baselinePath = join(here, "turmas-ativas-guard-baseline.json");

const FIXED_READERS = [
  "apps/web/src/lib/secretaria/grade-class-picker.ts",
  "apps/web/src/app/api/secretaria/relatorios/mapa-aproveitamento/route.ts",
  "apps/web/src/app/api/escolas/[id]/horarios/ocupacao/route.ts",
  "apps/web/src/app/api/escolas/[id]/professores/atribuicoes-em-massa/route.ts",
  "apps/web/src/app/api/secretaria/documentos-oficiais/turmas/route.ts",
  "apps/web/src/app/api/escolas/[id]/admin/turmas/route.ts",
  "apps/web/src/lib/secretaria/dashboard-enrollment-counts.ts",
  "apps/web/src/app/api/escolas/[id]/cursos/stats/route.ts",
  "apps/web/src/app/escola/[id]/(portal)/turmas/page.tsx",
  "apps/web/src/components/academico/GradeOverview.tsx",
  "apps/web/src/lib/assistant/data-copilot/finance-debt-by-class.ts",
  "apps/web/src/app/api/professor/calendario/route.ts",
  "apps/web/src/app/api/professor/aulas/route.ts",
  "apps/web/src/app/api/escolas/[id]/horarios/quadro/route.ts",
  "apps/web/src/lib/secretaria/sugestoes.ts",
  "apps/web/src/app/api/secretaria/rematricula/sugestoes/route.ts",
  "apps/web/src/app/api/secretaria/operacoes-academicas/virada/gerar-pautas-lote/route.ts",
  "apps/web/src/app/api/secretaria/operacoes-academicas/virada/pautas-status/route.ts",
  "apps/web/src/app/api/escolas/[id]/command-center/professores/[professorId]/route.ts",
  "apps/web/src/app/api/escolas/[id]/command-center/disciplinas/[disciplinaId]/route.ts",
  "apps/web/src/app/api/escolas/[id]/command-center/classes/[classeId]/route.ts",
  "apps/web/src/app/escola/[id]/(portal)/admin/alunos/page.tsx",
  "apps/web/src/app/escola/[id]/(portal)/secretaria/(portal-secretaria)/alunos/page.tsx",
  "apps/web/src/app/api/escolas/[id]/admin/turmas/stats-pedagogicos/route.ts",
  "apps/web/src/app/api/secretaria/admissoes/matriculas/route.ts",
];

const QUERY_RE =
  /\.from\(\s*["'`](turmas|turma_disciplinas|vw_turmas_para_matricula)["'`]\s*\)/g;
// Escopo que dispensa filtro de estado: leitura/escrita por id concreto,
// vínculo já escopado pela turma validada a montante, ou escrita.
const SCOPED_RE =
  /\.(eq|in)\(\s*["'`](id|turma_id)["'`]|\.(insert|update|delete|upsert)\(/;

export function unfilteredQueries(source: string): string[] {
  const out: string[] = [];
  for (const match of source.matchAll(QUERY_RE)) {
    const window = source.slice(match.index, match.index + 900);
    if (window.includes("status_validacao")) continue;
    if (SCOPED_RE.test(window)) continue;
    out.push(match[1]);
  }
  return out;
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out.sort();
}

type Baseline = {
  knownFiles: string[];
  allowlist: Array<{ pattern: string; reason: string }>;
};

function loadBaseline(): Baseline {
  assert.ok(existsSync(baselinePath), "turmas-ativas-guard-baseline.json em falta");
  return JSON.parse(readFileSync(baselinePath, "utf8")) as Baseline;
}

test("analisador apanha query sem status e aceita filtrada/by-id (fixture)", () => {
  const bad = `supabase.from("turmas").select("id").eq("escola_id", id).eq("session_id", y)`;
  assert.deepEqual(unfilteredQueries(bad), ["turmas"]);
  const good = `supabase.from("turmas").select("id").eq("escola_id", id).eq("status_validacao", "ativo")`;
  assert.deepEqual(unfilteredQueries(good), []);
  const byId = `supabase.from("turmas").select("id").eq("escola_id", id).eq("id", turmaId).maybeSingle()`;
  assert.deepEqual(unfilteredQueries(byId), []);
  const link = `supabase.from("turma_disciplinas").select("id").eq("turma_id", turmaId)`;
  assert.deepEqual(unfilteredQueries(link), []);
});

test("leitores corrigidos mantêm filtro status_validacao='ativo'", () => {
  for (const rel of FIXED_READERS) {
    const source = readFileSync(join(repoRoot, rel), "utf8");
    assert.match(
      source,
      /status_validacao["'`]\s*,\s*["'`]ativo["'`]/,
      `${rel} perdeu o filtro de turma activa`,
    );
    assert.deepEqual(
      unfilteredQueries(source),
      [],
      `${rel} voltou a ter query a turmas sem status_validacao`,
    );
  }
  // secretaria/turmas: gestão mantém rascunho, arquivada só explícita.
  const secretaria = readFileSync(
    join(repoRoot, "apps/web/src/app/api/secretaria/turmas/route.ts"),
    "utf8",
  );
  assert.match(secretaria, /neq\(['"]status_validacao['"],\s*['"]arquivado['"]\)/);
});

test("query nova a turmas sem status falha; allowlist exige razão", () => {
  const baseline = loadBaseline();
  for (const entry of baseline.allowlist) {
    assert.ok(
      entry.reason.trim().length >= 20,
      `allowlist ${entry.pattern} sem razão auditável`,
    );
  }
  const known = new Set(baseline.knownFiles);
  const offenders: string[] = [];
  const stale: string[] = [];
  const seenKnown = new Set<string>();
  for (const file of sourceFiles(srcRoot)) {
    const rel = relative(repoRoot, file).split("\\").join("/");
    const unfiltered = unfilteredQueries(readFileSync(file, "utf8"));
    if (known.has(rel)) {
      seenKnown.add(rel);
      if (unfiltered.length === 0) stale.push(rel);
      continue;
    }
    if (unfiltered.length === 0) continue;
    if (baseline.allowlist.some((entry) => rel.startsWith(entry.pattern))) continue;
    offenders.push(`${rel} (${unfiltered.join(",")})`);
  }
  for (const rel of baseline.knownFiles) {
    if (!seenKnown.has(rel)) stale.push(`${rel} (inexistente)`);
  }
  assert.deepEqual(
    offenders,
    [],
    `queries a turmas sem status_validacao fora da baseline/allowlist:\n${offenders.join("\n")}`,
  );
  assert.deepEqual(
    stale,
    [],
    `entradas stale na baseline (remover, ratchet só desce):\n${stale.join("\n")}`,
  );
});
