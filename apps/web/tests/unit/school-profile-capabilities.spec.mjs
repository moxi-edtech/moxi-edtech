import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";

// Runs the real modules. Only Next, the session and the database client are synthetic.
const root = new URL("../../src/", import.meta.url);
const data = (source) => "data:text/javascript," + encodeURIComponent(source);
const boundary = {
  "server-only": "",
  "next/server": "export const NextResponse={json:(v,init)=>Response.json(v,init)}",
  "@/lib/auth/requireSuperAdminRoute": "export const requireSuperAdminRoute=async()=>globalThis.__profile.auth",
  "@/lib/supabaseServer": "export const supabaseServer=async()=>globalThis.__profile.db",
  "@/lib/authz": "export const requireRoleInSchool=async()=>({error:null})",
  "@/lib/tenant/resolveEscolaIdForUser": "export const resolveEscolaIdForUser=async()=>globalThis.__profile.school",
  "@/lib/financeiro/tabela-preco": "export const normalizeAnoLetivo=()=>2027;export const resolveTabelaPreco=async()=>({tabela:globalThis.__profile.price,origem:'geral'})",
};
boundary["./tabela-preco"] = boundary["@/lib/financeiro/tabela-preco"];
const cache = new Map();
function compile(path) {
  if (cache.has(path)) return cache.get(path);
  const url = new URL(path, root);
  const js = ts.transpileModule(readFileSync(url, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText.replace(/(from\s+|^import\s+)["']([^"']+)["']/gm, (_, head, spec) => {
    if (spec === "zod") return `${head}${JSON.stringify(import.meta.resolve("zod"))}`;
    const target = spec in boundary ? data(boundary[spec])
      : compile(spec.startsWith("@/") ? spec.slice(2) + ".ts" : new URL(spec + ".ts", url).href.slice(root.href.length));
    return `${head}${JSON.stringify(target)}`;
  });
  cache.set(path, data(js));
  return cache.get(path);
}

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const row = (school_id, school_sector, finance_model, emoluments_authorized) => ({
  id: school_id, school_id, school_sector, finance_model, emoluments_authorized, status: "active",
  assessment_policy: "custom", regulatory_profile: "r", document_profile: "d", effective_from: "2026-01-01", effective_until: null,
});
function database({ rows = [], rpc = {}, tableError = null } = {}) {
  const calls = [];
  const query = (table, filters = {}) => new Proxy({}, { get: (_, key) => {
    if (key === "then") return undefined;
    if (key === "eq") return (column, value) => query(table, { ...filters, [column]: value });
    if (key === "maybeSingle" || key === "single") return async () => table === "school_operating_profiles"
      ? { data: tableError ? null : rows.find((item) => item.school_id === filters.school_id) ?? null, error: tableError }
      : { data: null, error: null };
    return () => query(table, filters);
  } });
  return {
    calls,
    from: (table) => query(table),
    auth: { getUser: async () => ({ data: { user: { id: "u" } } }) },
    rpc: async (name, args) => { calls.push({ name, args }); return rpc[name]?.(args) ?? { data: null, error: { code: "PGRST202" } }; },
  };
}
const installed = { school_profile_enforced_v1: () => ({ data: true, error: null }) };
const load = (path) => import(compile(path));

test("capabilities follow the stored choice and never the sector", async () => {
  const { deriveSchoolFinanceCapabilities: derive } = await load("lib/school-profile/finance-capabilities.ts");
  const { PRIVATE_DEFAULT_PROFILE, MISSING_PROFILE, isValidSchoolFinanceCombination } = await load("lib/school-profile/types.ts");
  const of = (financeModel, emolumentsAuthorized) => derive({ ...PRIVATE_DEFAULT_PROFILE(A), financeModel, emolumentsAuthorized });
  assert.deepEqual(Object.values(of("tuition")), [true, true, true, false, true, true]);
  assert.deepEqual(Object.values(of("budget", false)), [false, false, false, true, false, false]);
  assert.deepEqual(Object.values(of("budget", true)), [false, false, false, true, true, true]);
  for (const model of ["emoluments_only", "mixed"]) assert.deepEqual(Object.values(of(model)), [false, false, false, false, true, true]);
  assert.ok(Object.values(derive(MISSING_PROFILE(A))).every((value) => value === false));
  assert.equal(isValidSchoolFinanceCombination("public", "tuition"), false);
  assert.equal(isValidSchoolFinanceCombination("private", "budget"), true);
});

test("the screens and the database share one rule", async () => {
  const sql = readFileSync(new URL("../../../../supabase/ops/candidates/school_finance_capabilities_v1.sql", import.meta.url), "utf8");
  assert.match(sql, /WHEN 'recurring_tuition' THEN v_model='tuition'/);
  assert.match(sql, /WHEN 'financial_suspension' THEN v_model='tuition'/);
  assert.match(sql, /WHEN 'emolument' THEN v_model<>'budget' OR v_emoluments/);
});

test("a school without profile is private only until the database requires one; a failed read is never a profile", async () => {
  const { resolveSchoolOperatingProfile: resolve } = await load("lib/school-profile/resolve-school-profile.ts");
  const fresh = { bypassCache: true };
  assert.equal((await resolve(database(), A, fresh)).financeModel, "tuition");
  assert.equal((await resolve(database({ rpc: installed }), A, fresh)).missing, true);
  await assert.rejects(resolve(database({ tableError: { code: "57014" } }), A, fresh));
  await assert.rejects(resolve(database({ rpc: { school_profile_enforced_v1: () => ({ error: { code: "57014" } }) } }), A, fresh));
  const db = database({ rows: [row(A, "public", "budget", true), row(B, "private", "tuition", false)] });
  assert.equal((await resolve(db, A, fresh)).emolumentsAuthorized, true);
  assert.equal((await resolve(db, B, fresh)).financeModel, "tuition");
});

test("enrolment quote: no monthly fee, no price error and nothing to pay where nothing is charged", async () => {
  const { GET } = await load("app/api/financeiro/orcamento/matricula/route.ts");
  const { invalidateSchoolOperatingProfile } = await load("lib/school-profile/resolve-school-profile.ts");
  const price = { valor_matricula: 4000, valor_mensalidade: 30000, dia_vencimento: 5, multa_atraso_percentual: 10 };
  const quote = async (profile, value) => {
    invalidateSchoolOperatingProfile(A);
    globalThis.__profile = { school: A, price: value, db: database({ rows: [profile] }) };
    globalThis.__profile.db.from = ((from) => (table) => table === "profiles"
      ? { select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [{ escola_id: A }] }) }) }) }) } : from(table))(globalThis.__profile.db.from);
    const response = await GET(new Request("http://qa.test/x?ano=2027"));
    return { status: response.status, ...(await response.json()).data };
  };
  const free = await quote(row(A, "public", "budget", false), price);
  assert.deepEqual([free.valor_matricula, free.valor_mensalidade, free.mensalidades.length, free.cobra_servicos], [0, 0, 0, false]);
  const authorised = await quote(row(A, "public", "budget", true), price);
  assert.deepEqual([authorised.valor_matricula, authorised.valor_mensalidade, authorised.cobra_mensalidades], [4000, 0, false]);
  assert.equal((await quote(row(A, "public", "budget", false), null)).status, 200);
  const tuition = await quote(row(A, "private", "tuition", false), price);
  assert.deepEqual([tuition.valor_matricula, tuition.valor_mensalidade, tuition.cobra_mensalidades], [4000, 30000, true]);
  assert.equal((await quote(row(A, "private", "tuition", false), null)).status, 404);
});

test("re-enrolment price is zero only where one-off services are not charged", async () => {
  const { resolveValorConfirmacao } = await load("lib/financeiro/resolve-confirmacao.ts");
  globalThis.__profile = { price: { valor_confirmacao: 3000 } };
  const db = database({ rows: [row("s1", "public", "budget", false), row("s2", "public", "budget", true), row("s3", "private", "tuition", false)] });
  const values = await Promise.all(["s1", "s2", "s3"].map(async (escolaId) => (await resolveValorConfirmacao(db, { escolaId, anoLetivo: 2027, valorGlobal: 1 })).valor));
  assert.deepEqual(values, [0, 3000, 3000]);
});

test("profile route: clear answers, no raw database text, no lost choice before installation", async () => {
  const { GET, PUT } = await load("app/api/super-admin/escolas/[id]/operating-profile/route.ts");
  const put = async (db, body, id = A) => {
    globalThis.__profile = { auth: { ok: true, supabase: db } };
    const response = await PUT(new Request("http://qa.test", { method: "PUT", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
    return { status: response.status, body: await response.json(), cache: response.headers.get("cache-control") };
  };
  const body = { profileId: null, schoolSector: "public", financeModel: "budget", emolumentsAuthorized: true, reason: "Piloto fictício" };
  const ok = await put(database({ rpc: { ...installed, set_school_operating_profile_v2: () => ({ data: row(A, "public", "budget", true), error: null }) } }), body);
  assert.deepEqual([ok.status, ok.body.profile.emolumentsAuthorized, ok.cache], [200, true, "private, no-store"]);
  for (const [error, status] of [[{ code: "42501" }, 403], [{ code: "40001", message: "PROFILE_STALE" }, 409], [{ code: "P0002" }, 404],
    [{ code: "23514", message: "PROFILE_PENDING_PAYMENTS" }, 409], [{ code: "XX000", message: "segredo interno" }, 503]]) {
    const answer = await put(database({ rpc: { ...installed, set_school_operating_profile_v2: () => ({ data: null, error }) } }), body);
    assert.equal(answer.status, status);
    assert.doesNotMatch(JSON.stringify(answer.body.error), /PROFILE_|segredo/);
  }
  assert.equal((await put(database(), { ...body, financeModel: "tuition" })).status, 400);
  assert.equal((await put(database(), body, "x")).status, 400);
  const before = database();
  assert.equal((await put(before, body)).status, 503, "the authorisation cannot be stored yet");
  assert.ok(!before.calls.some((call) => call.name === "set_school_operating_profile"));
  const stored = row(A, "private", "tuition", false);
  const legacy = database({ rows: [stored], rpc: { set_school_operating_profile: () => ({ data: A, error: null }) } });
  assert.equal((await put(legacy, { ...body, emolumentsAuthorized: false })).status, 409, "a stale screen never overwrites");
  assert.equal((await put(legacy, { ...body, profileId: A, emolumentsAuthorized: false })).status, 200);
  assert.equal(legacy.calls.at(-1).args.p_assessment_policy, "custom");
  globalThis.__profile = { auth: { ok: false, response: Response.json({}, { status: 403 }) } };
  assert.equal((await GET(new Request("http://qa.test"), { params: Promise.resolve({ id: A }) })).status, 403);
});
