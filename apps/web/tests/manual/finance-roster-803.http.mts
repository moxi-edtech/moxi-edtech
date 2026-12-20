// Disposable hosted Auth/PostgREST transport, actual Finance GET and its resolvers.
// The SSR adapter supplies request cookies outside Next's request context.
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { register } from "node:module";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

const work = process.env.KLASSE_803_DISPOSABLE_STACK;
assert.ok(work, "disposable stack required");
const config = JSON.parse(execFileSync("supabase", ["status", "-o", "json"], { cwd: work, encoding: "utf8" }));
const { API_URL: base, DB_URL: db, ANON_KEY: anon, SERVICE_ROLE_KEY: service } = config;
for (const url of [base, db]) assert.equal(new URL(url).hostname, "127.0.0.1");
assert.equal(new URL(base).port, "54321");
assert.equal(new URL(db).port, "54322");
assert.ok(anon && service);
const root = createClient(base, service, { auth: { persistSession: false, autoRefreshToken: false } });
const schoolA = "80300000-0000-4000-8000-000000000001";
const schoolB = "80300000-0000-4000-8000-000000000002";
const yearA = "80300000-0000-4000-8000-000000000011";
const classA = "80300000-0000-4000-8000-000000000021";
const alienClass = "80300000-0000-4000-8000-000000000022";
const users: string[] = [];
const ctx = new AsyncLocalStorage<Map<string, string>>();

function ssr(jar: Map<string, string>) {
  return createServerClient(base, anon, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: entries => {
        for (const { name, value } of entries) value ? jar.set(name, value) : jar.delete(name);
      },
    },
  });
}

async function login(school: string) {
  const email = `homologacao-803-${randomUUID()}@example.invalid`;
  const password = `T!9${randomUUID()}+`;
  const { data: created, error } = await root.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ok(!error && created.user, `fixture Auth account failed: ${error?.code ?? "missing"}`);
  users.push(created.user.id);
  const membership = await root.from("escola_users").insert({ escola_id: school, user_id: created.user.id });
  assert.ok(!membership.error, `fixture tenant membership failed: ${membership.error?.code}`);
  const jar = new Map<string, string>();
  const auth = ssr(jar);
  const signed = await auth.auth.signInWithPassword({ email, password });
  assert.ok(!signed.error && signed.data.session && jar.size > 0, "real GoTrue sign-in failed");
  return { jar, auth };
}

const bridge = Symbol.for("klasse.803.finance.http");
(globalThis as typeof globalThis & Record<symbol, unknown>)[bridge] = () => {
  const jar = ctx.getStore();
  assert.ok(jar, "no request-bound cookie context");
  return ssr(jar);
};
const aliases = Object.fromEntries([
  ["@/lib/tenant/resolveEscolaIdForUser","../../src/lib/tenant/resolveEscolaIdForUser.ts"],
  ["@/lib/academic-year/context","../../src/lib/academic-year/context.ts"],
  ["@/lib/financeiro/roster-pagination","../../src/lib/financeiro/roster-pagination.ts"],
].filter(([, path]) => path).map(([key, path]) => [key,new URL(path,import.meta.url).href]));
register("data:text/javascript," + encodeURIComponent(`
  export async function resolve(specifier, context, next) {
    if (specifier === "@/lib/supabase/server" && context.parentURL?.endsWith("/src/app/api/financeiro/alunos/route.ts"))
      return {shortCircuit:true,url:"data:text/javascript,"+encodeURIComponent("export const createClient=globalThis[Symbol.for('klasse.803.finance.http')];")};
    if (specifier === "next/server" && context.parentURL?.endsWith("/src/app/api/financeiro/alunos/route.ts"))
      return {shortCircuit:true,url:"data:text/javascript,"+encodeURIComponent("export const NextResponse=Response;")};
    const aliases=${JSON.stringify(aliases)};
    if (context.parentURL?.includes("/src/") && aliases[specifier]) return next(aliases[specifier],context);
    return next(specifier,context);
  }
`), import.meta.url);

const { GET } = await import("../../src/app/api/financeiro/alunos/route.ts");
const server = createServer(async (req, res) => {
  try {
    const jar = new Map<string, string>();
    for (const cookie of (req.headers.cookie ?? "").split(/;\s*/)) {
      const delim = cookie.indexOf("=");
      if (delim !== -1) jar.set(cookie.slice(0, delim), cookie.slice(delim + 1));
    }
    const { port } = server.address() as {port:number};
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    if (url.pathname !== "/api/financeiro/alunos") { res.writeHead(404).end(); return; }
    const reply = await ctx.run(jar, () => GET(new Request(url)));
    const headers = Object.fromEntries(reply.headers);
    res.writeHead(reply.status, headers).end(await reply.text());
  } catch {
    res.writeHead(500, { "content-type": "application/json" }).end('{"error":"fixture request failed"}');
  }
});

let finA: Awaited<ReturnType<typeof login>> | undefined;
let finB: Awaited<ReturnType<typeof login>> | undefined;
try {
  finA = await login(schoolA);
  finB = await login(schoolB);
  const boundary = await finA.auth.from("alunos").select("id").eq("escola_id",schoolA).order("id").limit(1000);
  assert.equal(boundary.error,null);
  assert.equal(boundary.data?.length,700,"confirm the standalone PostgREST cap is really 700");
  const hidden = await finA.auth.from("alunos").select("id").eq("escola_id",schoolB);
  assert.equal(hidden.error,null);
  assert.deepEqual(hidden.data,[],"direct PostgREST must not expose the other test school");
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const { port } = server.address() as {port:number};
  const call = (query: Record<string,string>, jar = new Map<string,string>()) =>
    fetch(`http://127.0.0.1:${port}/api/financeiro/alunos?${new URLSearchParams(query)}`, {
      headers: { cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; ") },
      signal: AbortSignal.timeout(60_000),
    });

  assert.equal((await call({ escola_id: schoolA })).status, 401);
  const full = await call({ escola_id: schoolA, turmaId: classA, ano_letivo_id: yearA }, finA.jar);
  assert.equal(full.status, 200);
  assert.equal(full.headers.get("cache-control"), "private, no-store");
  const roster = await full.json();
  assert.equal(roster.length, 1450, "first REST page must not truncate the roster");
  assert.equal(new Set(roster.map((row: {id:string}) => row.id)).size, 1450);
  assert.deepEqual(roster.filter((r: {nome:string}) => r.nome === "Álvaro").map((r: {id:string}) => r.id.slice(-2)), ["02","01"]);
  for (const row of roster) {
    assert.equal(row.turmaId, classA);
    assert.equal(row.matriculaId, row.id.replace("80300000-0001", "80300000-0002"));
    assert.equal(row.valorEmDivida, 170);
    assert.equal(row.qtdMensalidadesAtrasadas, 17);
  }
  const foreignYear = await call({ escola_id: schoolA, turmaId: alienClass, ano_letivo_id: yearA }, finA.jar);
  assert.equal(foreignYear.status, 200);
  assert.deepEqual(await foreignYear.json(), []);
  assert.equal((await call({ escola_id: schoolB }, finA.jar)).status, 403);
  assert.equal((await call({ escola_id: schoolA }, finB.jar)).status, 403);
  const other = await call({ escola_id: schoolB }, finB.jar);
  assert.equal(other.status, 200);
  const own = await other.json();
  assert.equal(own.length, 1);
  assert.equal(own[0].nome, "Aluno fictício B");
  await finA.auth.auth.signOut();
  assert.equal((await call({ escola_id: schoolA }, finA.jar)).status, 401);
  console.info("FINANCE_ROSTER_803_HTTP_PASS: two GoTrue sessions, tenant rejection, PostgREST keyset, 1450 rows, year filter and balances");
} finally {
  await Promise.allSettled([finA?.auth.auth.signOut(), finB?.auth.auth.signOut()]);
  for (const id of users) await root.from("escola_users").delete().eq("user_id",id);
  for (const id of users) await root.auth.admin.deleteUser(id);
  if (server.listening) await new Promise<void>(resolve=>server.close(()=>resolve()));
  delete (globalThis as typeof globalThis & Record<symbol, unknown>)[bridge];
}
