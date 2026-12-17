// Explicit manual acceptance gate; never runs against production.
// Real GoTrue-issued sessions, PostgREST and Next.js HTTP; no service role.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServerClient } from "@supabase/ssr";

const required = name => {
  const value = process.env[name];
  if (!value) throw new Error("Missing staging input: " + name);
  return value;
};
assert.equal(process.env.TEST_RECORDS_STAGING, "1", "Explicit staging opt-in required");
const backend = new URL(required("TEST_RECORDS_SUPABASE_URL"));
assert.equal(backend.href, "https://hjmcxqchhqrjxdwrootk.supabase.co/", "Only the designated homologation project is allowed");
const web = new URL(required("TEST_RECORDS_BASE_URL"));
assert(["localhost", "127.0.0.1"].includes(web.hostname) && web.protocol === "http:" && !web.username && !web.password, "Use the isolated loopback Next.js instance");
const anon = required("TEST_RECORDS_PUBLIC_KEY");
if (!anon.startsWith("sb_publishable_")) {
  let claims;
  try { claims = JSON.parse(Buffer.from(anon.split(".")[1] ?? "", "base64url").toString()); }
  catch { throw new Error("A publishable/legacy anon key is required"); }
  assert(claims.role === "anon" && claims.ref === "hjmcxqchhqrjxdwrootk", "Never use a privileged or foreign project key");
}
const uuid = name => {
  const value = required(name);
  assert(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value), "Invalid fixture UUID: " + name);
  return value;
};
const schoolA = uuid("TEST_RECORDS_SCHOOL_A_ID");
const schoolB = uuid("TEST_RECORDS_SCHOOL_B_ID");
const studentA = uuid("TEST_RECORDS_STUDENT_A_ID");
const studentB = uuid("TEST_RECORDS_STUDENT_B_ID");
assert(schoolA !== schoolB && studentA !== studentB, "Distinct synthetic tenants/records required");

const checks = [];
const pass = label => { checks.push(label); console.log("PASS " + label); };
const actors = [];
async function login(label, role, school) {
  const jar = new Map();
  const client = createServerClient(backend.origin, anon, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: values => {
        for (const {name, value, options} of values) {
          if (!value || options?.maxAge === 0) jar.delete(name);
          else jar.set(name, value);
        }
      }
    },
  });
  const email = required("TEST_RECORDS_" + label + "_EMAIL");
  const password = required("TEST_RECORDS_" + label + "_PASSWORD");
  // These must be synthetic accounts provisioned in this project, not production credentials.
  const result = await client.auth.signInWithPassword({email, password});
  assert(!result.error && result.data.session && result.data.user, "GoTrue login failed: " + label);
  const actor = {label, role, school, client, jar, token:result.data.session.access_token};
  actors.push(actor);
  const verified = await client.auth.getUser(actor.token);
  assert(!verified.error && verified.data.user?.id === result.data.user.id, "GoTrue user verification failed: " + label);
  const profile = await client.from("profiles").select("role,escola_id,current_escola_id").eq("user_id",verified.data.user.id).single();
  assert(!profile.error && profile.data?.role === role && (profile.data.current_escola_id ?? profile.data.escola_id) === school, "Incorrect synthetic membership: " + label);
  assert([...jar.keys()].some(key => key.startsWith("sb-hjmcxqchhqrjxdwrootk-auth-token")), "Missing staging SSR auth cookie: " + label);
  pass("signed HTTP login: " + label);
  return actor;
}
const cookie = actor => [...actor.jar].map(([name, value]) => name + "=" + encodeURIComponent(value)).join("; ");
const pupilPath = id => "/api/secretaria/alunos/" + id;
async function webRequest(path, actor, method = "GET", body, staleCookie) {
  const headers = {"Accept":"application/json"};
  if (actor || staleCookie) headers.Cookie = staleCookie ?? cookie(actor);
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(new URL(path, web), {method, headers, redirect:"manual", cache:"no-store", body:body === undefined ? undefined : JSON.stringify(body), signal:AbortSignal.timeout(30000)});
  const payload = response.headers.get("content-type")?.includes("application/json") ? await response.json() : null;
  return {status:response.status,payload,cache:response.headers.get("cache-control") ?? ""};
}
const denied = result => [401,403,404].includes(result.status);
function hidden(result, label) {
  assert(denied(result) || (result.status === 200 && result.payload?.ok === true && result.payload.item?.student_record == null && result.payload.item?.intake_context == null && !("campos_extras" in (result.payload.item ?? {}))), "Private projection exposed or unexpected HTTP response: " + label);
}
function own(result, school, id) {
  assert(result.status === 200 && result.payload?.ok === true, "Own record HTTP read failed");
  const item = result.payload.item;
  assert(item?.id === id && item.escola_id === school && typeof item.nome === "string" && item.nome.startsWith("HML557 "), "Not the designated synthetic student; refusing writes");
  assert(!("campos_extras" in item) && item.student_record && /no-store/i.test(result.cache), "Missing authorized projection or private cache policy");
  return item;
}
const rpcArgs = (school,id) => ({p_escola_id:school,p_aluno_id:id,p_ano_letivo_id:null});
const patch = (actor,id,student_record_patch,staleCookie) => webRequest(pupilPath(id),actor,"PATCH",{student_record_patch},staleCookie);
let secretary, original, changed = false, revoked = false;
try {
  // Authenticate each profile through real Auth, not injected claims.
  secretary = await login("SECRETARIA_A","secretaria",schoolA);
  const foreign = await login("SECRETARIA_B","secretaria",schoolB);
  const teacher = await login("PROFESSOR","professor",schoolA);
  const student = await login("ALUNO","aluno",schoolA);
  const finance = await login("FINANCEIRO","financeiro",schoolA);
  const a = own(await webRequest(pupilPath(studentA),secretary),schoolA,studentA);
  own(await webRequest(pupilPath(studentB),foreign),schoolB,studentB);
  original = a.student_record;
  assert(original.documento_data_emissao === "2020-01-01" && typeof original.encarregado_profissao === "string" && original.encarregado_profissao.startsWith("HML557 "), "Synthetic civil/guardian baseline is missing");
  pass("own school HTTP projections A/B");
  assert(denied(await webRequest(pupilPath(studentB),secretary)), "Secretary A obtained foreign student");
  assert(denied(await webRequest(pupilPath(studentA),foreign)), "Secretary B obtained foreign student");
  assert([401,403,404,307,308].includes((await webRequest(pupilPath(studentA),null)).status), "Anonymous HTTP read accepted");
  pass("HTTP cross-school and anonymous read denied");

  // Verify DB/API agree and raw access fails for real JWTs.
  for (const actor of actors) {
    const raw = await actor.client.from("alunos").select("campos_extras").eq("id",studentA);
    assert(raw.error?.code === "42501", "Raw extras not denied: " + actor.label);
  }
  const ownRpc = await secretary.client.rpc("student_year_intake_get",rpcArgs(schoolA,studentA));
  assert(!ownRpc.error && ownRpc.data?.student_record?.encarregado_profissao === original.encarregado_profissao, "Authorized PostgREST projection differs");
  const foreignRpc = await secretary.client.rpc("student_year_intake_get",rpcArgs(schoolB,studentB));
  assert(foreignRpc.error?.code === "42501", "Cross-tenant RPC accepted");
  pass("PostgREST RPC scope and column ACL");

  const marker = "HML557 " + randomUUID();
  // Restore original fields even if a later assertion fails.
  changed = true;
  const edited = await patch(secretary,studentA,{encarregado_profissao:marker});
  assert(edited.status === 200 && edited.payload?.ok === true, "Authorized HTTP write failed");
  assert(own(await webRequest(pupilPath(studentA),secretary),schoolA,studentA).student_record.encarregado_profissao === marker, "HTTP write not visible");
  const invalid = await patch(secretary,studentA,{documento_data_validade:"2019-01-01"});
  assert(invalid.status === 400 && invalid.payload?.ok === false, "Invalid civil date accepted");
  assert(own(await webRequest(pupilPath(studentA),secretary),schoolA,studentA).student_record.encarregado_profissao === marker, "Invalid write changed committed data");
  pass("authorized HTTP edit and invalid date rollback");

  for (const actor of [teacher,student,finance]) {
    hidden(await webRequest(pupilPath(studentA),actor),actor.label);
    assert(denied(await patch(actor,studentA,{encarregado_profissao:"HML557 FORBIDDEN"})), "Unauthorized HTTP edit accepted: " + actor.label);
    const privateRead = await actor.client.rpc("student_year_intake_get",rpcArgs(schoolA,studentA));
    assert(privateRead.error?.code === "42501", "Unauthorized private RPC accepted: " + actor.label);
    pass("private read/write denied: " + actor.label);
  }
  assert(denied(await patch(foreign,studentA,{encarregado_profissao:"HML557 FORBIDDEN"})), "Cross-school HTTP write accepted");
  assert(own(await webRequest(pupilPath(studentA),secretary),schoolA,studentA).student_record.encarregado_profissao === marker, "Unauthorized write changed student");
  pass("cross-school write denied");

  for (const actor of actors) {
    const log = await actor.client.from("audit_logs").select("before,after").eq("entity","alunos").eq("entity_id",studentA).limit(100);
    if (actor === secretary) assert(!log.error && log.data?.length > 0, "Expected student audit event missing");
    if (log.error) assert(log.error.code === "42501", "Unexpected audit query error");
    else assert(!JSON.stringify(log.data).includes(marker) && !(log.data ?? []).some(row => row.before?.campos_extras?.student_record_v1 || row.after?.campos_extras?.student_record_v1), "Private audit snapshot exposed: " + actor.label);
  }
  pass("audit event preserved without private namespace");

  const restored = await patch(secretary,studentA,{encarregado_profissao:original.encarregado_profissao});
  assert(restored.status === 200 && restored.payload?.ok === true, "Synthetic restore failed");
  assert(own(await webRequest(pupilPath(studentA),secretary),schoolA,studentA).student_record.encarregado_profissao === original.encarregado_profissao, "Synthetic restore not visible");
  changed = false;

  // Real logout revokes the exact session. Test old JWT/cookie, not a new session.
  const staleCookie = cookie(secretary);
  const staleToken = secretary.token;
  const logout = await secretary.client.auth.signOut({scope:"local"});
  assert(!logout.error, "GoTrue session revocation failed");
  revoked = true;
  const oldRpc = await fetch(new URL("/rest/v1/rpc/student_year_intake_get",backend),{
    method:"POST",headers:{apikey:anon,Authorization:"Bearer "+staleToken,"Content-Type":"application/json"},
    body:JSON.stringify(rpcArgs(schoolA,studentA)),signal:AbortSignal.timeout(30000),
  });
  assert([401,403].includes(oldRpc.status), "Revoked real JWT still reads private RPC");
  hidden(await webRequest(pupilPath(studentA),null,"GET",undefined,staleCookie),"revoked session");
  assert(denied(await patch(null,studentA,{encarregado_profissao:"HML557 FORBIDDEN"},staleCookie)), "Revoked real session still writes");
  pass("revoked real JWT and stale SSR cookie denied");
  console.log("STUDENT_RECORDS_HTTP_ACCEPTANCE_PASSED " + checks.length);
} finally {
  if (changed && secretary && original && !revoked) {
    const restore = await patch(secretary,studentA,{encarregado_profissao:original.encarregado_profissao,documento_data_validade:original.documento_data_validade ?? null}).catch(() => null);
    if (restore?.status !== 200 || restore.payload?.ok !== true) process.exitCode = 1;
  }
  await Promise.allSettled(actors.filter(actor => !(actor === secretary && revoked)).map(actor => actor.client.auth.signOut({scope:"local"})));
}
