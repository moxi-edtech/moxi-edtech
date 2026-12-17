import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = (path) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");

test("pre-hydration theme bootstrap forces light on student/teacher URLs", () => {
  const root = source("app/layout.tsx");
  assert.match(root, /LIGHT_ONLY_PORTAL_PATH_PATTERN/);
  assert.match(root, /new RegExp\(\$\{JSON\.stringify\(LIGHT_ONLY_PORTAL_PATH_PATTERN\.source\)\}\)/);
  assert.match(root, /!lightOnlyPortal && \(saved === "dark"/);
});

test("client theme resolver resets the html root when navigating between portals", () => {
  const provider = source("components/providers/ThemeProvider.tsx");
  assert.match(provider, /usePathname\(\)/);
  assert.match(provider, /useLayoutEffect\(\(\) => \{/);
  assert.match(provider, /applyTheme\(preference, lightOnlyPortal\)/);
  assert.match(provider, /\[mounted, preference, lightOnlyPortal\]/);
  assert.match(provider, /!lightOnlyPortal && resolveDarkTheme/);
});

test("the teacher/student topbar does not offer unsupported theme controls", () => {
  const topbar = source("components/layout/klasse/Topbar.tsx");
  assert.match(topbar, /portal !== "aluno" && portal !== "professor"/);
  assert.match(topbar, /showThemeControls && <ThemeToggle/);
  assert.match(topbar, /showThemeControls && \(/);
});


test("institutional landing is isolated from private session providers", () => {
  const wrapper = source("components/providers/AppRouteProviders.tsx");
  assert.match(wrapper, /if \(schoolPublic \|\| recoveryPublic\) return <ThemeProvider>\{children\}<\/ThemeProvider>/);
  assert.match(wrapper, /<UserRoleProvider>\s*<SessionLockProvider>/);
  const landing = source("app/(publico)/escolas/[escolaSlug]/page.tsx");
  assert.match(landing, /\.eq\("slug", slug\)\.eq\("status", "ativa"\)/);
  assert.doesNotMatch(landing, /\.from\("turmas"\)|admissao_turma_ocupacao_reservada/);
});

test("public recovery and institutional pages mount only the theme provider; private routes keep the full provider stack", () => {
  const wrapper = source("components/providers/AppRouteProviders.tsx");
  // Exercise the actual route expressions used by the wrapper, not duplicated matchers.
  const matcher = (name) => {
    const declaration = wrapper.split("\n").find(line => line.trim().startsWith("const " + name + " = "));
    const expression = declaration?.match(/= \/(.*)\/\.test\(pathname \?\? ""\);$/);
    assert.ok(expression, name + " must classify exact public routes");
    return new RegExp(expression[1]);
  };
  const school = matcher("schoolPublic");
  const recovery = matcher("recoveryPublic");
  const publicOnly = (path) => school.test(path) || recovery.test(path);

  for (const path of ["/escolas/colegio-zinga", "/escolas/colegio-zinga/", "/reset-password", "/reset-password/", "/forgot-password", "/forgot-password/"]) {
    assert.equal(publicOnly(path), true, path);
  }
  for (const path of ["", "/", "/login", "/redirect", "/escolas", "/escolas/colegio-zinga/admin", "/escola/colegio-zinga/operacoes/dashboard", "/super-admin/usuarios", "/professor", "/aluno", "/crm", "/reset-password/extra", "/forgot-password-extra", "/api/auth/password-rotation"]) {
    assert.equal(publicOnly(path), false, path);
  }

  const earlyReturn = wrapper.indexOf("if (schoolPublic || recoveryPublic) return <ThemeProvider>{children}</ThemeProvider>;");
  assert.ok(earlyReturn >= 0);
  for (const provider of ["ServiceWorkerRegister", "OfflineSyncRegister", "FeedbackProvider", "SWRProvider", "UserRoleProvider", "SessionLockProvider"]) {
    const mount = wrapper.indexOf("<" + provider);
    assert.ok(mount > earlyReturn, provider + " must mount only after the public return");
    assert.equal(wrapper.split("<" + provider).length - 1, 1, provider + " must have exactly one mount");
  }
  assert.match(wrapper, /<FeedbackProvider>\s*<SWRProvider>\s*<UserRoleProvider>\s*<SessionLockProvider>\{children\}<\/SessionLockProvider>\s*<\/UserRoleProvider>\s*<\/SWRProvider>\s*<\/FeedbackProvider>/);
});

test("admission page avoids per-turma capacity requests but submit retains the check", () => {
  const page = source("app/(publico)/admissoes/[escolaSlug]/candidatar/page.tsx");
  const form = source("app/(publico)/admissoes/[escolaSlug]/AdmissionForm.tsx");
  const submit = source("app/api/public/admissoes/[escolaSlug]/candidatar/route.ts");
  assert.doesNotMatch(page, /admissao_turma_ocupacao_reservada/);
  assert.doesNotMatch(form, /<PublicHero|<CourseCatalog/);
  assert.match(submit, /admissao_turma_ocupacao_reservada/);
  assert.match(submit, /p_escola_id: escolaId/);
  assert.match(submit, /p_turma_id: turma\.id/);
});


test("school website palette is persisted with tenant-scoped reads and writes", () => {
  const landing = source("app/(publico)/escolas/[escolaSlug]/page.tsx");
  const route = source("app/api/escola/[id]/admin/configuracoes/website/route.ts");
  const resolver = source("lib/school-public-theme.ts");
  assert.match(landing, /from\("school_website_theme"\)/);
  assert.match(landing, /\.eq\("escola_id", school.id\)/);
  assert.doesNotMatch(resolver, /colegio-zinga|PILOT_PRESETS/);
  assert.match(route, /db\.auth\.getUser\(\)/);
  assert.match(route, /user_has_role_in_school/);
  assert.match(route, /\.eq\("escola_id", escolaId\)\.eq\("revision", revision\)/);
  assert.match(route, /23505/);
  assert.doesNotMatch(route, /supabaseServerRole/);
});

test("website palette migration enables tenant RLS without granting anonymous writes", () => {
  const sql = readFileSync(new URL("../../../../supabase/migrations/20280126000600_school_public_website_theme.sql", import.meta.url), "utf8");
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON public\.school_website_theme FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /WITH CHECK \(public\.user_has_role_in_school\(escola_id/);
  assert.match(sql, /klasse_auth_session_live\(\)/);
  assert.match(sql, /ON CONFLICT \(escola_id\) DO NOTHING/);
});


test("public candidate choice exposes only academic groups and resolves official turma internally", () => {
  const page = source("app/(publico)/admissoes/[escolaSlug]/candidatar/page.tsx");
  const api = source("app/api/public/admissoes/[escolaSlug]/configuracao/route.ts");
  const form = source("app/(publico)/admissoes/[escolaSlug]/AdmissionForm.tsx");
  const submit = source("app/api/public/admissoes/[escolaSlug]/candidatar/route.ts");
  assert.match(page, /oferta: publicAcademicOptions/);
  assert.match(api, /publicAcademicOptions\(turmasRes\.data \?\? \[\]\)/);
  assert.match(api, /\.eq\("ano_letivo", intake\.year\)/);
  assert.doesNotMatch(api, /admissao_turma_ocupacao_reservada/);
  assert.match(form, /const TOTAL_STEPS = 5/);
  assert.match(form, /name="classe_id"/);
  assert.match(form, /name="turno"/);
  assert.doesNotMatch(form, /name="turma_preferencial_id"/);
  assert.match(submit, /\.eq\("escola_id", escolaId\)\.eq\("curso_id", data.curso_id\)\.eq\("ano_letivo", anoLetivo!\)/);
  assert.match(submit, /\.eq\("status_validacao", "ativo"\)/);
  assert.match(submit, /data.turma_preferencial_id = chosen.id/);
});

test("editorial content uses existing website authority and tenant-bound image paths", () => {
  const route = source("app/api/escola/[id]/admin/configuracoes/website/route.ts");
  const landing = source("app/(publico)/escolas/[escolaSlug]/page.tsx");
  assert.match(route, /websiteContentSchema.optional\(\)/);
  assert.match(route, /websiteGalleryPath\(escolaId, file\)/);
  assert.match(route, /upsert: false/);
  assert.match(landing, /websiteGalleryPath\(school.id, photo.file\)/);
  assert.doesNotMatch(landing, /dangerouslySetInnerHTML/);
  assert.match(landing, /photos.length > 0/);
  assert.match(landing, /content.news.length > 0/);
});


test("legacy admissions URL opens institutional website and explicit CTA opens application", () => {
  const entry = source("app/(publico)/admissoes/[escolaSlug]/page.tsx");
  const landing = source("app/(publico)/escolas/[escolaSlug]/page.tsx");
  assert.match(entry, /redirect\("\/escolas\/" \+ encodeURIComponent\(escolaSlug\)\)/);
  assert.doesNotMatch(entry, /AdmissionForm/);
  assert.match(landing, /const application = admission \+ "\/candidatar"/);
  assert.match(landing, /title: "Matrículas",[^\n]+href: application/);
  assert.match(landing, /href=\{href\} prefetch=\{false\}/);
  assert.ok(landing.indexOf('id="instituicao"') < landing.indexOf('id="servicos"'));
  assert.ok(landing.indexOf('id="oferta"') < landing.indexOf('id="servicos"'));
  assert.match(landing, /href="#instituicao" className=\{primary\}/);
  assert.match(landing, /admission \+ "\/consultar"/);
});


test("candidate journey uses native accessible choice cards and a compact progress header", () => {
  const form = source("app/(publico)/admissoes/[escolaSlug]/AdmissionForm.tsx");
  const upload = source("app/(publico)/admissoes/[escolaSlug]/DocumentUpload.tsx");
  for (const field of ["curso_id", "classe_id", "turno"]) {
    assert.ok(form.includes('type="radio" name="' + field + '"'));
    assert.ok(!form.includes('<select\n                      required\n                      name="' + field + '"'));
  }
  assert.match(form, /Progresso do pedido de matrícula/);
  assert.match(form, /if \(step !== TOTAL_STEPS \|\| loading\) return/);
  assert.match(form, /campo\.required/);
  assert.match(form, /Copiar protocolo/);
  assert.match(upload, /Carregar ficheiro/);
  assert.match(upload, /Remover ficheiro/);
});
